"""Unit tests for the scoring worker (TQ-1). Run: npm run test:py"""

import unittest

import scorer


class RankTests(unittest.TestCase):
    def test_related_doc_scores_higher(self):
        res = scorer.op_rank({
            "query": "python programming for beginners",
            "docs": [
                {"id": "b", "text": "learn python programming basics"},
                {"id": "a", "text": "chocolate cake baking recipe"},
            ],
        })
        scores = {s["id"]: s["score"] for s in res["scores"]}
        self.assertGreater(scores["b"], 0)
        self.assertEqual(scores["a"], 0)
        self.assertIn("python", res["scores"][0]["terms"])

    def test_repeatable(self):
        params = {"query": "linear algebra matrices", "docs": [{"id": "x", "text": "matrices and vectors in linear algebra"}]}
        self.assertEqual(scorer.op_rank(params), scorer.op_rank(params))

    def test_missing_text_does_not_fail(self):
        res = scorer.op_rank({"query": "", "docs": [{"id": "x", "text": ""}, {"id": "y"}]})
        self.assertTrue(all(s["score"] == 0 for s in res["scores"]))

    def test_only_stop_words_does_not_fail(self):
        res = scorer.op_rank({"query": "the video", "docs": [{"id": "x", "text": "a the"}]})
        self.assertEqual(res["scores"][0]["score"], 0)

    def test_scores_in_range(self):
        res = scorer.op_rank({"query": "calculus", "docs": [{"id": "x", "text": "calculus calculus"}]})
        self.assertTrue(0 <= res["scores"][0]["score"] <= 1)


class KeywordTests(unittest.TestCase):
    def test_keywords_drop_stop_words(self):
        res = scorer.op_keywords({"text": "The best Python video for the python beginner"})
        self.assertEqual(res["terms"][0], "python")
        self.assertNotIn("the", res["terms"])
        self.assertNotIn("video", res["terms"])


class ProfileTests(unittest.TestCase):
    def rank(self, sources, docs):
        result = scorer.handle(__import__("json").dumps({"id": "profile", "op": "rank_profile", "params": {"sources": sources, "docs": docs}}))
        self.assertTrue(result["ok"], result)
        return result["result"]["scores"]

    def test_large_source_does_not_outweigh_small_source(self):
        scores = self.rank([
            {"id": "likes", "docs": [{"id": str(i), "text": "python"} for i in range(200)]},
            {"id": "subscriptions", "docs": [{"id": "s", "text": "astronomy"}]},
        ], [{"id": "p", "text": "python"}, {"id": "a", "text": "astronomy"}])
        self.assertEqual([s["score"] for s in scores], [0.5, 0.5])
        self.assertEqual(scores[0]["source_scores"][0], {"source": "likes", "score": 1.0, "terms": ["python"]})

    def test_duplicate_ids_do_not_change_profile(self):
        docs = [{"id": "p", "text": "python"}, {"id": "a", "text": "astronomy"}]
        source = {"id": "likes", "docs": [{"id": "x", "text": "python"}, {"id": "y", "text": "astronomy"}]}
        once = self.rank([source], docs)
        repeated = self.rank([{**source, "docs": source["docs"] + [{"id": "x", "text": "python"}] * 20}], docs)
        self.assertEqual(once, repeated)

    def test_empty_and_stopword_sources_do_not_dilute_real_signal(self):
        scores = self.rank([
            {"id": "likes", "docs": [{"id": "x", "text": "python"}]},
            {"id": "subscriptions", "docs": []},
            {"id": "playlists", "docs": [{"id": "empty", "text": "the video"}]},
        ], [{"id": "p", "text": "python"}, {"id": "z", "text": ""}])
        self.assertEqual([s["score"] for s in scores], [1.0, 0.0])
        self.assertEqual(len(scores[0]["source_scores"]), 1)

    def test_no_sources_gives_no_invented_scores(self):
        scores = self.rank([], [{"id": "p", "text": "python"}])
        self.assertEqual(scores, [{"id": "p", "score": 0.0, "terms": [], "source_scores": []}])


class ProtocolTests(unittest.TestCase):
    def test_unknown_op(self):
        self.assertFalse(scorer.handle('{"id":"1","op":"nope"}')["ok"])

    def test_bad_json(self):
        self.assertFalse(scorer.handle("{not json")["ok"])


if __name__ == "__main__":
    unittest.main()
