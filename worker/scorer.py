"""Private scoring worker (DC-02).

Runs as a child process of the Node server and speaks newline-delimited JSON
over stdin/stdout. Logs go to stderr only, so stdout stays a clean protocol
stream. Every response carries the preprocessing/scoring version (DC-02).

Request:  {"id": "...", "op": "rank" | "keywords" | "ping", "params": {...}}
Response: {"id": "...", "ok": true, "result": {...}, "version": {...}}
          {"id": "...", "ok": false, "error": "..."}
"""

from __future__ import annotations

import json
import re
import sys
from typing import Any

import numpy as np
import sklearn
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS, TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

VERSION = {"preprocess": "pre-1.0", "scoring": "tfidf-cosine-1.0", "sklearn": sklearn.__version__}

_URL_RE = re.compile(r"https?://\S+")
_NON_WORD_RE = re.compile(r"[^0-9a-z\s]+")
_WS_RE = re.compile(r"\s+")
# Terms common in YouTube metadata that carry no topic signal.
_EXTRA_STOP = {
    "video", "videos", "subscribe", "channel", "like", "watch", "youtube",
    "http", "https", "www", "com", "full", "new", "official", "episode", "part",
    "explained", "tutorial", "easy", "simple", "best",
}
STOP_WORDS = frozenset(ENGLISH_STOP_WORDS | _EXTRA_STOP)
SCORE_DIGITS = 6


def preprocess(text: str | None) -> str:
    """Deterministic normalisation: lowercase, strip URLs/punctuation, collapse spaces."""
    if not text:
        return ""
    text = _URL_RE.sub(" ", text.lower())
    text = _NON_WORD_RE.sub(" ", text)
    return _WS_RE.sub(" ", text).strip()


def op_rank(params: dict[str, Any]) -> dict[str, Any]:
    """Rank docs against a query text by TF-IDF cosine similarity (0..1) with shared top terms."""
    query: str = params.get("query") or ""
    docs: list[dict[str, str]] = params.get("docs") or []
    top_terms = int(params.get("top_terms", 5))
    zero = {"scores": [{"id": d["id"], "score": 0.0, "terms": []} for d in docs]}
    if not docs or not preprocess(query):
        return zero
    vec = TfidfVectorizer(
        preprocessor=preprocess,
        stop_words=list(STOP_WORDS),
        token_pattern=r"(?u)\b[a-z][a-z0-9]+\b",
        sublinear_tf=True,
        norm="l2",
    )
    try:
        matrix = vec.fit_transform([query] + [d.get("text") or "" for d in docs])
    except ValueError:  # empty vocabulary after stop-word removal
        return zero
    vocab = vec.get_feature_names_out()
    sims = cosine_similarity(matrix[0], matrix[1:]).ravel()
    q = matrix[0].toarray().ravel()
    out = []
    for k, d in enumerate(docs):
        score = round(float(sims[k]), SCORE_DIGITS)
        terms: list[str] = []
        if score > 0:
            contrib = q * matrix[k + 1].toarray().ravel()
            terms = [str(vocab[i]) for i in np.argsort(-contrib, kind="stable") if contrib[i] > 0][:top_terms]
        out.append({"id": d["id"], "score": score, "terms": terms})
    return {"scores": out}


def op_keywords(params: dict[str, Any]) -> dict[str, Any]:
    """Top distinctive terms of a text (used to build the search query)."""
    text: str = params.get("text") or ""
    top = int(params.get("top", 6))
    words = [w for w in preprocess(text).split() if w not in STOP_WORDS and len(w) > 1 and w[0].isalpha()]
    counts: dict[str, int] = {}
    first_pos: dict[str, int] = {}
    for pos, w in enumerate(words):
        counts[w] = counts.get(w, 0) + 1
        first_pos.setdefault(w, pos)
    # Frequency desc, then first appearance (title words come first by construction).
    return {"terms": sorted(counts, key=lambda w: (-counts[w], first_pos[w]))[:top]}


OPS = {"rank": op_rank, "keywords": op_keywords, "ping": lambda _p: {"pong": True}}


def handle(line: str) -> dict[str, Any]:
    try:
        req = json.loads(line)
    except json.JSONDecodeError:
        return {"id": None, "ok": False, "error": "invalid_json"}
    rid = req.get("id")
    fn = OPS.get(req.get("op"))
    if fn is None:
        return {"id": rid, "ok": False, "error": "unknown_op"}
    try:
        return {"id": rid, "ok": True, "result": fn(req.get("params") or {}), "version": VERSION}
    except Exception as exc:  # noqa: BLE001 - one bad request must not kill the worker
        print(f"scorer error op={req.get('op')}: {type(exc).__name__}", file=sys.stderr, flush=True)
        return {"id": rid, "ok": False, "error": type(exc).__name__}


def main() -> None:
    print(json.dumps({"id": "ready", "ok": True, "result": {"ready": True}, "version": VERSION}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if line:
            print(json.dumps(handle(line)), flush=True)


if __name__ == "__main__":
    main()
