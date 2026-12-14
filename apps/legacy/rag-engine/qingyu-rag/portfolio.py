"""Offline extractive QA for the bilingual, fictional portfolio corpus only."""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

from chunking import chunk_text
from documents import DocumentVersionStore

SOURCES = Path(__file__).with_name("portfolio_sources.json")
EXAMPLES = {
    "zh-Hant": ["出差住宿費上限是多少？", "v1 的住宿上限是多少？", "住宿上限和報銷期限是什麼？", "有育嬰補助嗎？"],
    "en": ["What is the lodging cap?", "What was the v1 lodging cap?",
           "What are the lodging cap and expense claim deadline?", "Do we offer childcare benefits?"],
}

# The domain glossary normalizes terms, not question/answer pairs. Unknown
# qualifiers are retained so that e.g. an overseas cap is never inferred.
GLOSSARY = {
    "lodging": r"住宿費用|住宿費|住宿|旅館費?|房費|飯店費?|酒店費?|lodging|accommodations?|hotels?|rooms?",
    "meals": r"餐費|伙食費|餐飲費|meals?|food",
    "cap": r"上限|限額|最多|最高|caps?|limits?|maximum",
    "night": r"每晚|一晚|每夜|nightly|nights?",
    "day": r"每天|一天|每日|日曆日|daily|days?",
    "claim": r"報銷|核銷|報帳|請款|reimbursements?|expenses?|claims?",
    "deadline": r"期限|截止日|時限|幾天內?|多久|最晚|deadlines?|due|when|how long|how many days",
    "receipt": r"收據|receipts?",
    "photo": r"照片|相片|photos?|pictures?",
    "required": r"需附|需提供|附上|檢附|附件|必備|文件|需備|附|證明|憑證|require[ds]?|attachments?|(?:supporting )?documents?|attach|proof|evidence|paperwork",
    "dates": r"日期|dates?",
}
TOKEN = re.compile("|".join(f"(?P<{key}>{pattern})" for key, pattern in GLOSSARY.items())
                   + r"|[a-z]+|\d+|[^\W_]")
IGNORE = re.compile(
    r"請問|出差|目前|現行|現在|公司|規定|金額|費用|多少錢?|是什麼|什麼|如何|哪些|申請|需要|每人|"
    r"[要為的嗎呢有可我以請是元了在能]|"
    r"\b(?:how much|what|which|the|a|an|is|was|are|were|our|my|i|we|do|does|can|for|per|on|"
    r"business|trips?|travel|of|policy|under|please|show|me|about|to|need|have|file|costs?|amount|current|currently)\b"
)
VERSION = re.compile(r"\bversion\s*(\d+)|v\s*(\d+)|第\s*(\d+)\s*版")
PREVIOUS = re.compile(r"舊版|上一版|前一版|\b(?:old|previous)\b\s*(?:version|policy)?")
CURRENT = re.compile(r"最新版|新版|最新|\b(?:latest|current)\b\s*(?:version|policy)?")
SPLIT = re.compile(r"以及|還有|和|與|及|[、，,;；]|(?:\band\b|\bplus\b)")

# Normalize multiword concepts before removing function words. Keep modifiers
# outside the phrase, e.g. "overseas", "two nights" or "train", as constraints.
PHRASES = [
    (re.compile(r"出差[到去在]外地|[到去在]?外地出差"), "出差"),
    (re.compile(r"住(?:一宿|一晚|一夜|一個晚上)|過一?夜"), "住宿 每晚"),
    (re.compile(r"(?:拿回|領回|報回|報銷?|請領)(?:多少錢?|幾元)"), "上限"),
    (re.compile(r"\b(?:overnight stays?|stay(?:ing)? overnight)\b"), "lodging night"),
    (re.compile(r"\b(?:get|be) reimbursed\b"), "claim"),
    (re.compile(r"\b(?:get|receive|claim) (?:(?:my|our|the) )?"
                r"(?:(?:travel|trip|business) )?(?:spending|expenses?|costs?) back\b"), "claim"),
]


def terms(text):
    normalized = " ".join(text.lower().split())
    for phrase, replacement in PHRASES:
        normalized = phrase.sub(replacement, normalized)
    tokens = {match.lastgroup or match.group() for match in TOKEN.finditer(IGNORE.sub(" ", normalized))}
    # Only drop submission verbs when a document requirement or due date
    # remains explicit. A lodging cap cannot tell someone what to submit.
    if tokens & {"required", "deadline", "receipt", "photo", "dates"}:
        tokens -= {"must", "should", "submit", "provide", "include"}
    return tokens


def load_documents(path=SOURCES):
    """Import a fixed source manifest and derive the active versions from the existing registry."""
    docs = []
    with TemporaryDirectory(prefix="qingyu-rag-") as directory:
        store = DocumentVersionStore(str(Path(directory) / "registry.sqlite"))
        records = json.loads(path.read_text(encoding="utf-8"))
        for record in sorted(records, key=lambda row: row["version"]):
            key = record["lang"] + "-" + record["key"]
            version = record["version"]
            if version != store.next_version(tenant_id="demo", doc_id=key):
                raise ValueError(f"Missing or duplicate version for {key}")
            source = "\n\n".join(record["paragraphs"])
            store.record_version(tenant_id="demo", doc_id=key, version=version, title=record["title"],
                                 source_filename=path.name, content_text=source,
                                 chunk_count=len(record["paragraphs"]), request_id="offline-import")

        for doc in store.list_documents(tenant_id="demo"):
            key = doc["doc_id"]
            for meta in store.list_versions(tenant_id="demo", doc_id=key):
                version = meta["version"]
                raw = store.get_version(tenant_id="demo", doc_id=key, version=version)
                doc_id = f"{key}-v{version}"
                paragraphs = []
                for position, paragraph in enumerate(raw["content_text"].split("\n\n"), 1):
                    chunks = chunk_text(paragraph, doc_id=doc_id, chunk_size=512, chunk_overlap=0)
                    if len(chunks) != 1 or chunks[0].text != paragraph:
                        raise ValueError(f"Expected one short, complete paragraph in {doc_id}")
                    paragraphs.append({"id": f"{doc_id}-p{position}", "text": chunks[0].text})
                docs.append({"id": doc_id, "title": raw["title"], "version": f"v{version}",
                             "current": version == doc["active_version"], "previous": version == doc["active_version"] - 1,
                             "lang": key.rsplit("-", 1)[0],
                             "paragraphs": paragraphs})
    return sorted(docs, key=lambda doc: doc["id"])


class Library:
    def __init__(self, path=SOURCES):
        self.documents = load_documents(path)
        self.index = [(doc, part, terms(part["text"])) for doc in self.documents for part in doc["paragraphs"]]

    def catalog(self):
        return {"documents": self.documents,
                "examples": [{"lang": lang, "question": q} for lang, questions in EXAMPLES.items() for q in questions]}

    def retrieve(self, question, lang):
        query = unicodedata.normalize("NFKC", question).lower()
        clauses = SPLIT.split(query)
        hits = {}
        active_version = "current"
        for clause in clauses:
            versions = {"v" + next(v for v in m.groups() if v) for m in VERSION.finditer(clause)}
            if PREVIOUS.search(clause):
                versions.add("previous")
            if CURRENT.search(clause):
                versions.add("current")
            if len(versions) > 1:
                return []
            if versions:
                active_version = versions.pop()
            wanted = terms(CURRENT.sub("", PREVIOUS.sub("", VERSION.sub("", clause))))
            if not wanted.intersection({"lodging", "meals", "claim", "receipt"}):
                return []
            matches = []
            for doc, part, indexed in self.index:
                if doc["lang"] != lang:
                    continue
                if active_version != doc["version"] and not doc.get(active_version):
                    continue
                if wanted <= indexed:
                    matches.append((doc, part))
            if len(matches) != 1:
                return []  # Reject missing or ambiguous evidence, including a partial match.
            doc, part = matches[0]
            hits[part["id"]] = {**part, "documentId": doc["id"], "title": doc["title"], "version": doc["version"]}
        return list(hits.values())

    def ask(self, question, lang):
        start = perf_counter()
        if lang not in EXAMPLES or not isinstance(question, str) or not question.strip() or len(question) > 240:
            raise ValueError("Use zh-Hant or en and a question of 1–240 characters.")
        citations = self.retrieve(question, lang)
        answer = "\n".join(c["text"] for c in citations)
        if not citations:
            answer = ("The documents do not contain enough evidence." if lang == "en"
                      else "目前文件中找不到足夠依據，請確認關鍵字與版本。")
        return {"answer": answer, "refused": not citations, "citations": citations,
                "latencyMs": round((perf_counter() - start) * 1000, 4)}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass  # Never log query strings or submitted text.

    def send_json(self, status, data):
        content = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path != "/api/portfolio-rag/documents":
            return self.send_json(404, {"error": "Unknown route"})
        self.send_json(200, self.server.library.catalog())

    def do_POST(self):
        if self.path != "/api/portfolio-rag/ask":
            return self.send_json(404, {"error": "Unknown route"})
        if self.headers.get_content_type() != "application/json":
            return self.send_json(415, {"error": "Use JSON"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 1 <= size <= 4096:
                return self.send_json(413, {"error": "Expected up to 4096 bytes"})
            body = json.loads(self.rfile.read(size).decode("utf-8"))
            if not isinstance(body, dict) or not isinstance(body.get("lang"), str):
                raise ValueError()
            result = self.server.library.ask(body.get("question"), body["lang"])
        except (ValueError, RecursionError):
            return self.send_json(400, {"error": "Use zh-Hant or en and a question of 1–240 characters."})
        self.send_json(200, result)


if __name__ == "__main__":
    if sys.argv[1:] != ["serve"]:
        sys.exit("Use portfolio.py serve")
    with ThreadingHTTPServer(("127.0.0.1", 54123), Handler) as server:
        server.library = Library()
        print("Local document QA ready at http://127.0.0.1:54123", flush=True)
        server.serve_forever()
