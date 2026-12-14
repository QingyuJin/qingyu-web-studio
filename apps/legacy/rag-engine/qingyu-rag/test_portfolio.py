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
        self.assertEqual(report["total"], 26)
        for row in report["results"]:
            with self.subTest(question=row["question"]):
                self.assertGreaterEqual(row["latencyMs"], 0)
                if row["group"] == "regression":
                    self.assertTrue(row["passed"], row["outcome"])
                else:
                    self.assertIn(row["outcome"], ("correct-answer", "false-refusal"))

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
