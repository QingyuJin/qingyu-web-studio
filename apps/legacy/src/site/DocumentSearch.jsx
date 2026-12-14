import { useEffect, useState } from "react"
import styles from "./DocumentSearch.module.css"

const api = "/api/portfolio-rag/"

export default function DocumentSearch({ en }) {
  const lang = en ? "en" : "zh-Hant"
  const [index, setIndex] = useState(null)
  const [retry, setRetry] = useState(0)
  const [query, setQuery] = useState("")
  const [result, setResult] = useState(null)
  const [target, setTarget] = useState("")
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetch(api + "documents", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) })
      .then(response => {
        if (!response.ok) throw Error()
        return response.json()
      })
      .then(data => setIndex(data))
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [retry])

  async function ask(value) {
    if (!value.trim() || waiting) return
    setQuery(value)
    setTarget("")
    setResult(null)
    setWaiting(true)
    setError(false)
    try {
      const response = await fetch(api + "ask", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: value.trim(), lang }),
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) throw Error()
      setResult(await response.json())
    } catch {
      setError(true)
    } finally {
      setWaiting(false)
    }
  }

  const docs = index?.documents.filter(d => d.lang === lang) ?? []
  return <main className={styles.page} data-skip-experience-polish data-preserve-text>
    <div className={styles.heading}>
      <div>
        <small>{en ? "LOCAL DEMO   /   EXTRACTIVE SEARCH" : "本機示範 ／ 原文檢索"}</small>
        <h1>{en ? "Travel policy desk" : "差旅規定查詢"}</h1>
        <p>{en ? "Answers quote the sample documents. Open a citation to check the version and wording." : "回答直接摘錄自製文件。點選引用可核對版本與原文。"}</p>
      </div>
      <a href={`/demo/rag-consultant?sample=1&lang=${lang}`}>{en ? "Preset walkthrough" : "固定問答導覽"} ↗</a>
    </div>
    <div className={styles.grid}>
      <div>
        <section className={styles.panel}>
          <form onSubmit={e => { e.preventDefault(); ask(query) }}>
            <label htmlFor="policy-question">{en ? "Ask about a policy" : "想查哪一條規定？"}</label>
            <div className={styles.row}>
              <input id="policy-question" autoComplete="off" maxLength={240} value={query}
                placeholder={en ? "Try a question below" : "輸入問題，或點下方範例"}
                disabled={waiting} onChange={e => { setQuery(e.target.value); setResult(null); setTarget("") }} />
              <button disabled={!index || waiting || !query.trim()}>{en ? "Search" : "查詢"}</button>
            </div>
          </form>
          <div className={styles.examples}>
            {index?.examples.filter(q => q.lang === lang).map(q =>
              <button key={q.question} data-example disabled={waiting} onClick={() => ask(q.question)}>{q.question}</button>)}
          </div>
          <div aria-live="polite">
            {error && <div role="alert">
              <p>{en ? "Search is unavailable. Check the local Python service." : "暫時無法查詢，請確認本機 Python 服務已啟動。"}</p>
              <button className={styles.retry} onClick={() => { setError(false); if (index) ask(query); else setRetry(retry + 1) }}>{en ? "Retry" : "重試"}</button>
            </div>}
            {!index && !error && <p role="status">{en ? "Loading the document index…" : "正在載入文件索引…"}</p>}
            {waiting && <p role="status">{en ? "Checking passages…" : "正在比對段落…"}</p>}
            {result && <section className={styles.result} data-refused={result.refused}>
              <small>{result.refused ? (en ? "No supporting passage" : "沒有符合的依據") : (en ? "Answer" : "回答")} · {result.latencyMs} ms</small>
              <p>{result.answer}</p>
              {result.citations.map((c,i) => <a key={c.id} href={"#"+c.id} onClick={() => {
                setTarget(c.id)
                document.getElementById(c.id)?.focus({preventScroll:true})
              }}>[{i+1}] {c.title} · {c.version} ↗</a>)}
            </section>}
          </div>
        </section>
        <p className={styles.foot}>{en ? "Synthetic documents only. No generative model or external API. Try v1 to compare an older rule." : "只用自製文件，未呼叫生成模型或外部 API。指定 v1 可對照舊規定。"}</p>
      </div>
      <aside className={styles.library}>
        <h2>{en ? "Indexed documents" : "已匯入的文件"} · {docs.length}</h2>
        {docs.map(d => <article className={styles.panel} key={d.id}>
          <header><h3>{d.title}</h3><small>{d.version} · {d.current ? (en ? "Current" : "現行") : (en ? "Archived" : "舊版")}</small></header>
          {d.paragraphs.map((p,i) => <p key={p.id} id={p.id} tabIndex={-1} data-selected={target===p.id}>
            <span>§ {i+1}</span>{p.text}
          </p>)}
        </article>)}
      </aside>
    </div>
  </main>
}
