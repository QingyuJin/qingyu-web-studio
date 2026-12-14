"""Independent labels for the offline benchmark. Execute from any directory."""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path
from time import perf_counter

from portfolio import Library, SOURCES

# Expectations pair each source ID with one necessary fact in that source.
CURRENT_CASES = [
    ("zh-Hant", "出差住宿費上限是多少？", {"travel-v2-p1": "3,000"}),
    ("zh-Hant", "v1 的住宿上限是多少？", {"travel-v1-p1": "2,400"}),
    ("zh-Hant", "住宿上限和報銷期限是什麼？", {"travel-v2-p1": "3,000", "expenses-v1-p1": "10 個日曆日"}),
    ("zh-Hant", "有育嬰補助嗎？", {}),
    ("zh-Hant", "請問上一版餐費是多少？", {"travel-v1-p2": "450"}),
    ("zh-Hant", "第２版餐費上限", {"travel-v2-p2": "600"}),
    ("zh-Hant", "v1 住宿上限和 v2 住宿上限", {"travel-v1-p1": "2,400", "travel-v2-p1": "3,000"}),
    ("zh-Hant", "報帳需要哪些文件？", {"expenses-v1-p2": "收據照片和出差日期"}),
    ("zh-Hant", "v3 的住宿上限是多少？", {}),
    ("zh-Hant", "海外住宿上限是多少？", {}),
    ("zh-Hant", "餐費上限和育嬰補助是多少？", {}),
    ("zh-Hant", "報銷", {}),
    ("en", "What is the lodging cap?", {"travel-v2-p1": "3,000"}),
    ("en", "What was the v1 lodging cap?", {"travel-v1-p1": "2,400"}),
    ("en", "What are the lodging cap and expense claim deadline?",
     {"travel-v2-p1": "3,000", "expenses-v1-p1": "10 calendar days"}),
    ("en", "Do we offer childcare benefits?", {}),
    ("en", "What was the previous meal limit?", {"travel-v1-p2": "450"}),
    ("en", "How many days do I have to file an expense claim?", {"expenses-v1-p1": "10 calendar days"}),
    ("en", "What documents do I need for an expense claim?", {"expenses-v1-p2": "a photo of the receipt and the travel dates"}),
    ("en", "What is the nightly hotel limit?", {"travel-v2-p1": "3,000"}),
    ("en", "What are the meal cap and lodging limit?", {"travel-v2-p2": "600", "travel-v2-p1": "3,000"}),
    ("en", "What is the overseas hotel limit?", {}),
    ("en", "What is the hotel cap under version 7?", {}),
    ("en", "What are the lodging cap and train fare?", {}),
]
# Keep the original 26 questions and their labels intact for before/after comparisons.
PARAPHRASES = [
    ("zh-Hant", "出差到外地過夜，住一宿可以拿回多少錢？", {"travel-v2-p1": "3,000"}),
    ("en", "What proof must I submit to get my travel spending back?", {"expenses-v1-p2": "photo of the receipt"}),
]

VARIANTS = [
    ("zh-Hant", "外地出差住一晚能領回多少錢？", {"travel-v2-p1": "3,000"}),
    ("zh-Hant", "舊版住一宿最多可以報幾元？", {"travel-v1-p1": "2,400"}),
    ("zh-Hant", "出差過一夜的限額？", {"travel-v2-p1": "3,000"}),
    ("zh-Hant", "報帳要附哪些憑證？", {"expenses-v1-p2": "收據照片和出差日期"}),
    ("zh-Hant", "住一夜上限與餐費每天最多能領回多少？",
     {"travel-v2-p1": "3,000", "travel-v2-p2": "600"}),
    ("en", "What evidence should we provide to get our expenses back?",
     {"expenses-v1-p2": "a photo of the receipt and the travel dates"}),
    ("en", "Which supporting documents must I submit for reimbursement?",
     {"expenses-v1-p2": "a photo of the receipt and the travel dates"}),
    ("en", "What paperwork do I need to get reimbursed?",
     {"expenses-v1-p2": "a photo of the receipt and the travel dates"}),
    ("en", "What was the previous limit for an overnight stay?", {"travel-v1-p1": "2,400"}),
    ("en", "What is the cap for staying overnight and when is the expense claim due?",
     {"travel-v2-p1": "3,000", "expenses-v1-p1": "10 calendar days"}),
    ("zh-Hant", "海外出差過夜上限？", {}),
    ("zh-Hant", "住兩晚能拿回多少錢？", {}),
    ("zh-Hant", "第 8 版住一宿能報多少錢？", {}),
    ("zh-Hant", "過夜上限和高鐵票的報銷憑證？", {}),
    ("zh-Hant", "報銷要附銀行付款證明嗎？", {}),
    ("en", "What proof must I submit to get my dental spending back?", {}),
    ("en", "What evidence do I need to get my overseas travel expenses back?", {}),
    ("en", "What is the limit for an overnight train?", {}),
    ("en", "What proof must I submit for reimbursement under version 2?", {}),
    ("en", "What proof do I need to get reimbursed and what is the mileage cap?", {}),
]


def evaluate(*, original=False):
    started = perf_counter()
    library = Library()
    import_ms = round((perf_counter() - started) * 1000, 3)
    source = {part["id"]: part["text"] for doc in library.documents for part in doc["paragraphs"]}
    rows = []
    groups = [("regression", CURRENT_CASES), ("paraphrase", PARAPHRASES)]
    if not original:
        groups.append(("variants", VARIANTS))
    for group, examples in groups:
        for lang, question, labels in examples:
            expected = {f"{lang}-{key}": fact for key, fact in labels.items()}
            result = library.ask(question, lang)
            actual = [c["id"] for c in result["citations"]]
            extracts = [source.get(key) for key in actual]
            if result["refused"]:
                outcome = "correct-refusal" if not expected and not actual else "false-refusal"
            elif actual != list(expected) or not actual:
                outcome = "wrong-source"
            elif (extracts != [c["text"] for c in result["citations"]]
                  or result["answer"].splitlines() != extracts
                  or any(fact not in source[key] for key, fact in expected.items())):
                outcome = "unsupported-answer"
            else:
                outcome = "correct-answer"
            rows.append({"group": group, "lang": lang, "question": question,
                         "expectedSources": list(expected), "expectedFacts": list(expected.values()),
                         "actualCitations": actual, "answer": result["answer"], "refused": result["refused"],
                         "outcome": outcome, "passed": outcome.startswith("correct-"),
                         "latencyMs": result["latencyMs"]})
    return {
        "engine": "Local lexical retrieval and verbatim extraction",
        "sourceSHA256": hashlib.sha256(SOURCES.read_text(encoding="utf-8").encode("utf-8")).hexdigest(),
        "documents": len(library.documents), "paragraphs": len(source), "importMs": import_ms,
        "timing": "One in-process retrieval and extraction per question, excluding import, HTTP and browser.",
        "passed": sum(row["passed"] for row in rows), "total": len(rows),
        "failedQuestions": [row["question"] for row in rows if not row["passed"]], "results": rows,
    }


if __name__ == "__main__":
    original = "--original" in sys.argv
    report = evaluate(original=original)
    name = "rag-evaluation-original.json" if original else "rag-evaluation.json"
    output = Path(__file__).resolve().parents[4] / "docs" / name
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for group in dict.fromkeys(row["group"] for row in report["results"]):
        rows = [r for r in report["results"] if r["group"] == group]
        print(group, sum(r["passed"] for r in rows), "/", len(rows))
    print(f'Total {report["passed"]}/{report["total"]} including paraphrases')
    print(f"Report written to docs/{name}")
    if any(not r["passed"] and (r["group"] != "paraphrase" or "--strict" in sys.argv) for r in report["results"]):
        sys.exit(1)
