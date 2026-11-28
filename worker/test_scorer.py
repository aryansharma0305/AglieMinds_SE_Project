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


class ProtocolTests(unittest.TestCase):
    def test_unknown_op(self):
        self.assertFalse(scorer.handle('{"id":"1","op":"nope"}')["ok"])

    def test_bad_json(self):
        self.assertFalse(scorer.handle("{not json")["ok"])


if __name__ == "__main__":
    unittest.main()
