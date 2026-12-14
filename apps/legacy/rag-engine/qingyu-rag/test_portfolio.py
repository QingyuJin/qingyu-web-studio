"""No cloud account, model, dependency download or permanent database required."""
import json
from copy import deepcopy
import unittest
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from portfolio import Handler, Library, SOURCES, ThreadingHTTPServer
from portfolio_eval import evaluate


class RetrievalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.library = Library()

    def test_regressions_and_challenges_have_full_evidence(self):
        report = evaluate()
        self.assertEqual(report["total"], 46)
        for row in report["results"]:
            with self.subTest(question=row["question"]):
                self.assertGreaterEqual(row["latencyMs"], 0)
                self.assertTrue(row["passed"], row["outcome"])

    def test_original_benchmark_preserves_questions_facts_and_source_ids(self):
        before = Path(__file__).resolve().parents[4] / "docs" / "rag-evaluation-before.json"
        baseline = json.loads(before.read_text(encoding="utf-8"))
        current = evaluate(original=True)
        self.assertEqual((baseline["passed"], baseline["total"]), (24, 26))
        self.assertEqual((current["passed"], current["total"]), (26, 26))
        self.assertEqual(current["sourceSHA256"], baseline["sourceSHA256"])
        for old, new in zip(baseline["results"], current["results"], strict=True):
            for field in ("group", "lang", "question", "expectedSources", "expectedFacts"):
                self.assertEqual(old[field], new[field])

    def test_paraphrases_cannot_retrieve_missing_or_ambiguous_evidence(self):
        questions = [
            ("zh-Hant", "出差到海外住一宿可以拿回多少錢？"),
            ("en", "What must I submit for overnight stays?"),
            ("en", "What should I provide for a hotel?"),
            ("en", "What proof do I need to get my laundry expenses back?"),
        ]
        for lang, question in questions:
            with self.subTest(question=question):
                result = self.library.ask(question, lang)
                self.assertTrue(result["refused"])
                self.assertEqual(result["citations"], [])

    def test_oral_variants_follow_changed_source_and_refuse_tied_matches(self):
        records = json.loads(SOURCES.read_text(encoding="utf-8"))
        travel = next(r for r in records if r["key"] == "travel" and r["lang"] == "zh-Hant" and r["version"] == 2)
        travel["paragraphs"][0] = travel["paragraphs"][0].replace("3,000", "3,125")
        guide = next(r for r in records if r["key"] == "expenses" and r["lang"] == "en")
        guide["paragraphs"].append("An expense claim requires a signed form.")
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "changed.json"
            path.write_text(json.dumps(records), encoding="utf-8")
            library = Library(path)
        self.assertIn("3,125", library.ask("出差住一個晚上能領回幾元？", "zh-Hant")["answer"])
        result = library.ask("What evidence should I submit to get my travel costs back?", "en")
        self.assertTrue(result["refused"])
        self.assertEqual(result["citations"], [])

    def test_every_sample_quote_points_to_the_exact_source_paragraph(self):
        catalog = self.library.catalog()
        paragraphs = {part["id"]: (doc, part) for doc in catalog["documents"] for part in doc["paragraphs"]}
        self.assertEqual(len(paragraphs), 12)
        for sample in catalog["examples"]:
            result = self.library.ask(**sample)
            if result["refused"]:
                self.assertFalse(result["citations"])
                continue
            self.assertEqual(result["answer"].splitlines(), [c["text"] for c in result["citations"]])
            for citation in result["citations"]:
                doc, part = paragraphs[citation["id"]]
                self.assertEqual((doc["lang"], doc["id"], doc["version"], part["text"]),
                                 (sample["lang"], citation["documentId"], citation["version"], citation["text"]))

    def test_new_version_changes_answer_but_preserves_history(self):
        records = json.loads(SOURCES.read_text(encoding="utf-8"))
        added = deepcopy(next(r for r in records if r["lang"] == "en" and r["key"] == "travel" and r["version"] == 2))
        added["version"] = 3
        added["paragraphs"][0] = added["paragraphs"][0].replace("3,000", "3,125")
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "source.json"
            path.write_text(json.dumps([added, *records]), encoding="utf-8")
            newer = Library(path)
        self.assertIn("3,125", newer.ask("Lodging cap?", "en")["answer"])
        self.assertIn("3,000", newer.ask("v2 lodging cap?", "en")["answer"])
        self.assertIn("3,000", newer.ask("Previous lodging cap?", "en")["answer"])
        self.assertIn("2,400", newer.ask("v1 lodging cap?", "en")["answer"])

    def test_unsupported_qualifiers_and_conflicts_fail_closed(self):
        for question in ["v1 v2 meal cap?", "Overseas meal cap?", "When?", "Expense claim and train fare?"]:
            with self.subTest(question=question):
                self.assertTrue(self.library.ask(question, "en")["refused"])


class RouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.server.library = Library()
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def call(self, method, path, body=None, expected=200, mime="application/json"):
        conn = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            conn.request(method, "/api/portfolio-rag/" + path, body=body, headers={"Content-Type": mime})
            response = conn.getresponse()
            self.assertEqual(response.status, expected)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return json.loads(response.read())
        finally:
            conn.close()

    def test_http_retrieval_and_refusal(self):
        catalog = self.call("GET", "documents")
        self.assertEqual(len(catalog["documents"]), 6)
        for sample in catalog["examples"]:
            payload = json.dumps(sample, ensure_ascii=False).encode("utf-8")
            result = self.call("POST", "ask", payload)
            self.assertEqual(result["refused"], not result["citations"])
            self.assertEqual(result["answer"], self.server.library.ask(**sample)["answer"])

    def test_invalid_requests(self):
        self.call("GET", "unknown", expected=404)
        for payload in [b"{", b"[]", b'{"lang":"en","question":" "}', b'{"lang":"fr","question":"hello"}',
                        b'{"lang":["en"]}', json.dumps({"lang":"en","question":"x" * 241})]:
            self.call("POST", "ask", payload, 400)
        self.call("POST", "ask", b"x" * 4097, 413)
        self.call("POST", "ask", b"{}", 415, "text/plain")


if __name__ == "__main__":
    unittest.main()
