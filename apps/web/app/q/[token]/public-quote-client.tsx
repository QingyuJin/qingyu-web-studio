"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@qingyu/ui";
import { QuoteContent } from "../../works/quoteflow/app/quote-content";
import { money, request, statuses, type FileRecord, type Snapshot } from "../../works/quoteflow/app/types";
interface PublicQuote { latest_version?: number; latest_version_id?: string; accepted_at?: string; id: string; quote_number: string; version: number; version_id: string; status: string; snapshot: Snapshot; files: FileRecord[] }
export default function PublicQuoteClient({ token, demo }: { token: string; demo: boolean }) {
  const [quote, setQuote] = useState<PublicQuote | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"accepted" | "revision_requested" | null>(null); const [name, setName] = useState(""); const [message, setMessage] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  const route = `quoteflow/public/${token}`;
  useEffect(() => { request<PublicQuote>(`${route}/view`, "sales", {}).then((q) => { setQuote(q); setName(q.snapshot.customer.contact_name); }).catch((e) => setError((e as Error).message)); }, [route]);
  useEffect(() => { if (dialog) modal.current?.showModal(); else modal.current?.close(); }, [dialog]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      request<PublicQuote>(route).then(q => {
        setQuote(q);
        if (q.status === "superseded" || q.status === "accepted") setDialog(null);
      }).catch(e => setError((e as Error).message));
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [route]);
  async function latest() {
    if (busy || !quote?.latest_version_id) return;
    setBusy(true); setError("");
    try {
      const next = await request<{ url: string }>(`${route}/latest`, "sales", { version_id: quote.latest_version_id });
      window.location.assign(next.url);
    } catch (e) {
      setError((e as Error).message);
      setQuote(await request<PublicQuote>(route).catch(() => quote));
    } finally { setBusy(false); }
  }
  async function respond() { if (!quote || !dialog || busy) return; setBusy(true); setError(""); try { await request(`${route}/respond`, "sales", { version_id: quote.version_id, kind: dialog, customer_name: name, message }); setQuote(await request<PublicQuote>(route)); setDialog(null); } catch (e) {
    const fresh = await request<PublicQuote>(route).catch(() => null);
    if (fresh && ["superseded", "accepted"].includes(fresh.status)) {
      setDialog(null); setQuote(fresh);
    } else setError((e as Error).message);
  } finally { setBusy(false); } }
  if (!quote) return <main className="qf-public qf-empty"><h1>{error ? "暫時無法開啟報價" : "正在開啟您的報價…"}</h1>{error && <p role="alert">{error}</p>}<p>若連結已失效，請聯絡您的業務取得最新版本。</p>{demo && <a href="/works/quoteflow/app/sales">回到業務工作區</a>}</main>;
  const history = quote.status === "superseded";
  const closed = ["accepted", "revision_requested", "expired", "lost"].includes(quote.status);
  return <main className="qf-public">{demo && <div className="qf-public-demo"><span>客戶視角 · 真實保存回覆</span><a href={`/works/quoteflow/app/sales?quote=${quote.id}`}>← 回到業務</a></div>}<header className="qf-public-brand"><span className="qf-public-logo">{quote.snapshot.company.logo_text}</span><div><strong>{quote.snapshot.company.name}</strong><small>{quote.snapshot.company.phone}</small></div><span>正式報價</span></header><article className="qf-public-document"><p className="qf-eyebrow">{quote.quote_number} · V{quote.version}</p><h1>{quote.snapshot.title}</h1><p className="qf-muted">致 {quote.snapshot.customer.name} · {quote.snapshot.customer.contact_name}</p><div className="qf-public-total"><strong>{money(quote.snapshot.total)}</strong><span>含稅 · 有效至 {quote.snapshot.valid_until}</span></div>{history && <section className="qf-history" aria-label="歷史報價">
      <strong>V{quote.version} 是歷史版本，僅供查閱</strong>
      <p>{quote.latest_version ? "請先查看新版的品項與總金額，再決定是否接受。" : "請聯絡業務取得新版報價。"}</p>
      {quote.latest_version && <button type="button" className="qf-primary" disabled={busy} onClick={latest}>
        {busy ? "正在開啟…" : `查看最新版 V${quote.latest_version} →`}
      </button>}
    </section>}{closed && <div className={`qf-public-result ${quote.status}`}><strong>{statuses[quote.status]} · V{quote.version}</strong>{quote.accepted_at && <p>{new Date(quote.accepted_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })} 台北</p>}<p>{quote.status === "accepted" ? "謝謝您的確認。我們已保留這個版本與接受紀錄，業務將與您聯繫下一步。" : quote.status === "revision_requested" ? "您的修改需求已送達，業務會準備新版本供您確認。" : "請聯絡業務，取得新的報價或延長有效期限。"}</p></div>}<QuoteContent snapshot={quote.snapshot} />{quote.files.length > 0 && <section><h3>附件</h3>{quote.files.map((f) => <p key={f.id}><a href={`/api/quoteflow/${route}/files/${f.id}`}>↓ {f.file.original_filename}</a></p>)}</section>}<a className="qf-text-button" href={`/api/quoteflow/${route}/pdf`}>↓ 下載報價單 PDF</a>{error && <p role="alert" className="qf-alert">{error}</p>}{!closed && !history && <div className="qf-public-actions"><Button className="qf-primary" onClick={() => setDialog("accepted")}>接受報價 →</Button><button className="qf-secondary" onClick={() => setDialog("revision_requested")}>需要修改</button><small>接受前會請您再次確認報價版本與金額。</small></div>}</article><footer className="qf-public-footer"><p>{quote.snapshot.company.name} · {quote.snapshot.company.address}</p><span>Powered by QuoteFlow</span></footer><dialog ref={modal} className="qf-dialog" onCancel={() => setDialog(null)}><form onSubmit={(e) => { e.preventDefault(); respond(); }}><h2>{dialog === "accepted" ? "確認接受這份報價？" : "告訴我們需要調整的地方"}</h2><p>{quote.quote_number} V{quote.version}</p><strong className="qf-amount">{money(quote.snapshot.total)}</strong><label className="qf-field">您的姓名<input required maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label>{dialog === "revision_requested" && <label className="qf-field">修改內容<textarea required maxLength={2000} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="例如：馬桶先拿掉，磁磚換另一款。" /></label>}{error && <p role="alert" className="qf-alert">{error}</p>}<div className="qf-dialog-actions"><button type="button" className="qf-secondary" onClick={() => setDialog(null)}>再看看</button><Button className="qf-primary" disabled={busy} type="submit">{busy ? "儲存確認中…" : dialog === "accepted" ? "確認接受" : "送出修改需求"}</Button></div></form></dialog></main>;
}
