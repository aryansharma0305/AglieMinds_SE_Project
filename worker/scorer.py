"""Private scoring worker (DC-02).

Runs as a child process of the Node server and speaks newline-delimited JSON
over stdin/stdout. Logs go to stderr only, so stdout stays a clean protocol
stream. Every response carries the preprocessing/scoring version (DC-02).

Request:  {"id": "...", "op": "rank" | "rank_profile" | "keywords" | "ping", "params": {...}}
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

VERSION = {"preprocess": "pre-1.0", "scoring": "tfidf-cosine-1.0", "profile_scoring": "equal-source-tfidf-cosine-1.0", "sklearn": sklearn.__version__}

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


def op_rank_profile(params: dict[str, Any]) -> dict[str, Any]:
    """Equal source influence: unit document vectors -> unit source centroids -> mean cosine."""
    docs = params.get("docs") or []
    zero = {"scores": [{"id": d["id"], "score": 0.0, "terms": [], "source_scores": []} for d in docs]}
    sources = []
    for source in params.get("sources") or []:
        unique = {}
        for doc in source.get("docs") or []:
            unique.setdefault(doc["id"], doc.get("text") or "")
        texts = [text for text in unique.values() if op_keywords({"text": text})["terms"]]
        if texts:
            sources.append((source["id"], texts))
    if not docs or not sources:
        return zero
    texts = [text for _, group in sources for text in group]
    vec = TfidfVectorizer(preprocessor=preprocess, stop_words=list(STOP_WORDS),
                          token_pattern=r"(?u)\b[a-z][a-z0-9]+\b", sublinear_tf=True, norm="l2")
    try:
        matrix = vec.fit_transform(texts + [doc.get("text") or "" for doc in docs])
    except ValueError:
        return zero
    vocab = vec.get_feature_names_out()
    candidates = matrix[len(texts):]
    signals = [[] for _ in docs]
    contributions = np.zeros((len(docs), len(vocab)))
    offset = 0
    top = max(0, min(20, int(params.get("top_terms", 5))))
    for source_id, group in sources:
        centroid = np.asarray(matrix[offset:offset + len(group)].mean(axis=0)).ravel()
        offset += len(group)
        norm = np.linalg.norm(centroid)
        if norm:
            centroid /= norm
        similarities = cosine_similarity(centroid.reshape(1, -1), candidates).ravel()
        for index in range(len(docs)):
            overlap = centroid * candidates[index].toarray().ravel()
            terms = [str(vocab[i]) for i in np.argsort(-overlap, kind="stable") if overlap[i] > 0][:top]
            signals[index].append({"source": source_id, "score": round(float(np.clip(similarities[index], 0, 1)), SCORE_DIGITS), "terms": terms})
            contributions[index] += overlap / len(sources)
    out = []
    for index, doc in enumerate(docs):
        score = round(sum(signal["score"] for signal in signals[index]) / len(sources), SCORE_DIGITS)
        terms = [str(vocab[i]) for i in np.argsort(-contributions[index], kind="stable") if contributions[index][i] > 0][:top]
        out.append({"id": doc["id"], "score": score, "terms": terms, "source_scores": signals[index]})
    return {"scores": out}


def op_compare(params: dict[str, Any]) -> dict[str, Any]:
    """Compare two source documents; zero vectors have no defined cosine score."""
    texts = [params.get("text_a") or "", params.get("text_b") or ""]
    result = {"score": None, "unavailable_reason": "insufficient_topic_text",
              "shared_terms": [], "unique_terms_a": [], "unique_terms_b": []}
    vec = TfidfVectorizer(preprocessor=preprocess, stop_words=sorted(STOP_WORDS),
                          token_pattern=r"(?u)\b[a-z][a-z0-9]+\b", sublinear_tf=True, norm="l2")
    try:
        matrix = vec.fit_transform(texts)
    except ValueError:
        return result
    vocab = vec.get_feature_names_out()
    a, b = (matrix[index].toarray().ravel() for index in (0, 1))
    result["shared_terms"] = [str(term) for index, term in enumerate(vocab) if a[index] > 0 and b[index] > 0]
    result["unique_terms_a"] = [str(term) for index, term in enumerate(vocab) if a[index] > 0 and b[index] == 0]
    result["unique_terms_b"] = [str(term) for index, term in enumerate(vocab) if b[index] > 0 and a[index] == 0]
    if matrix[0].nnz and matrix[1].nnz:
        result["score"] = round(float(np.clip(cosine_similarity(matrix[0], matrix[1])[0, 0], 0, 1)), SCORE_DIGITS)
        result["unavailable_reason"] = None
    return result


def op_topic_graph(params: dict[str, Any]) -> dict[str, Any]:
    """Positive undirected TF-IDF edges in one corpus; endpoint-only edges are forbidden."""
    docs = sorted(params.get("docs") or [], key=lambda doc: doc["id"])
    if len(docs) > 100:
        raise ValueError("too_many_topic_candidates")
    ids = ["topic:a", "topic:b"] + [doc["id"] for doc in docs]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate_graph_node")
    texts = [params.get("topic_a") or "", params.get("topic_b") or ""] + [doc.get("text") or "" for doc in docs]
    vec = TfidfVectorizer(preprocessor=preprocess, stop_words=sorted(STOP_WORDS),
                          token_pattern=r"(?u)\b[a-z][a-z0-9]+\b", sublinear_tf=True, norm="l2")
    try:
        matrix = vec.fit_transform(texts)
    except ValueError:
        return {"edges": []}
    vocab = vec.get_feature_names_out()
    similarities = cosine_similarity(matrix)
    vectors = [matrix.getrow(index) for index in range(len(ids))]
    edges = []
    for left in range(len(ids)):
        for right in range(max(left + 1, 2), len(ids)):
            score = round(float(np.clip(similarities[left, right], 0, 1)), SCORE_DIGITS)
            if score <= 0:
                continue
            # Intersect sparse supports, not every term in the entire corpus for every pair.
            # intersect1d returns lexical vocabulary-index order, keeping equal-weight ties stable.
            shared, left_indices, right_indices = np.intersect1d(
                vectors[left].indices, vectors[right].indices, assume_unique=True, return_indices=True)
            contributions = vectors[left].data[left_indices] * vectors[right].data[right_indices]
            order = np.argsort(-contributions, kind="stable")[:5]
            terms = [str(vocab[shared[index]]) for index in order if contributions[index] > 0]
            if terms:
                edges.append({"from": ids[left], "to": ids[right], "score": score, "terms": terms})
    return {"edges": edges}


VERSION["comparison_scoring"] = "two-source-tfidf-cosine-1.0"

VERSION["topic_graph"] = "joint-topic-tfidf-cosine-1.0"

OPS = {"topic_graph": op_topic_graph, "compare": op_compare, "rank": op_rank, "rank_profile": op_rank_profile, "keywords": op_keywords, "ping": lambda _p: {"pong": True}}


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
