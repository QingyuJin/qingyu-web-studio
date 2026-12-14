"use client";

import { useEffect, useState, type FormEvent } from "react";
import { request, type Session } from "../types";
import styles from "./replay.module.css";

type Inquiry = {
  event_id: string;
  message: string;
  state: "pending" | "failed" | "drafted";
  review: { customer: string; quantity: number } | null;
  error_code: string | null;
  approved_by: string | null;
  attempts: number;
  quote_id: string | null;
  quote_number: string | null;
};

const sessionPath = "quoteflow/demo/session";
const inbox = (session: Session) => `organizations/${session.organization_id}/quoteflow/line`;

async function openInbox(session: Session) {
  return { session, rows: await request<Inquiry[]>(inbox(session) + "/cases") };
}

export default function Replay({ english }: { english: boolean }) {
  const t = (zh: string, en: string) => english ? en : zh;
  const [data, setData] = useState<Awaited<ReturnType<typeof openInbox>> | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    async function resume() {
      const response = await fetch("/api/quoteflow/" + sessionPath, { cache: "no-store" });
      if (response.status === 401) return;
      if (!response.ok) throw new Error();
      const next = await openInbox(await response.json());
      if (active) setData(next);
    }
    resume().catch(() => {
      if (active) setError(english ? "Could not open the inbox. Refresh to retry." : "案件佇列暫時無法開啟，請重新整理。");
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [english]);

  async function run(action: () => Promise<void>) {
    setError(""); setNotice(""); setBusy(true);
    try { await action(); }
    catch (e) { setError((e as Error).message || t("請稍後重試。", "Try again shortly.")); }
    finally { setBusy(false); }
  }

  function start() {
    void run(async () => {
      const session = await request<Session>("quoteflow/demo/sandboxes", "sales", {});
      setData(null);
      setData(await openInbox(session));
    });
  }

  async function replay(sample: "A" | "redelivery" | "B", invalidate = false) {
    if (!data) return;
    const path = inbox(data.session);
    const { raw, signature } = await request<{ raw: string; signature: string }>(path + "/sample", "sales", { sample });
    const response = await fetch("/api/quoteflow/" + path + "/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-line-signature": signature },
      body: invalidate ? raw + "\n" : raw,
    });
    const result = await response.json();
    if (invalidate && response.status === 401) {
      setError(t("簽章無效，拒收這份改過的內容。", "Signature mismatch. The altered payload was rejected."));
    } else if (!response.ok) throw new Error(result.error?.message);
    else setNotice(result.inserted
      ? t("驗簽通過，新增一筆待審詢價。", "Signature verified. One inquiry added.")
      : t("相同事件 ID，未重複建檔。", "Duplicate event ID. The inbox is unchanged."));
    setData(await openInbox(data.session));
  }

  async function review(eventId: string, form?: FormData) {
    if (!data) return;
    const payload = form ? {
      eventId,
      review: { customer: String(form.get("customer")).trim(), quantity: Number(form.get("quantity")) },
      simulateFailure: form.has("simulate"),
    } : { eventId };
    const path = inbox(data.session) + (form ? "/approve" : "/retry");
    const result = await request<{ state: Inquiry["state"] }>(path, "sales", payload);
    setData(await openInbox(data.session));
    if (result.state === "drafted") setNotice(t("草稿已建立，未寄出報價。", "Draft saved. Nothing was sent."));
  }

  function submit(event: FormEvent<HTMLFormElement>, row: Inquiry) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() => review(row.event_id, form));
  }

  return <main className={styles.page}>
    <nav>
      <a href={"/works/line-bot?lang=" + (english ? "en" : "zh-Hant")}>← {t("返回案例", "Case study")}</a>
      <a href={english ? "?lang=zh-Hant" : "?lang=en"}>{t("English", "繁體中文")}</a>
    </nav>
    <header>
      <div className={styles.kicker}>LINE × QuoteFlow</div>
      <h1>{t("從詢價到報價草稿", "From inquiry to draft quote")}</h1>
      <p><strong>{t("事件回放，尚未實機串接", "Event replay. No live LINE connection.")}</strong></p>
      <p>{t("僅使用虛構資料。業務核准後才會建立草稿，不寄信、不推播。", "Use fictional data only. A sales review is required. No emails or push messages.")}</p>
    </header>
    <div aria-live="polite" className={styles.feedback}>
      {busy ? t("正在同步工作區…", "Syncing workspace…") : error ? <span role="alert">{error}</span> : notice}
    </div>
    {!data ? !busy && (error
      ? <button onClick={() => window.location.reload()}>{t("重新整理", "Refresh")}</button>
      : <button className={styles.primary} onClick={start}>{t("開始體驗", "Start demo")}</button>)
    : <div className={styles.grid} aria-busy={busy}>
      <aside>
        <h2>{t("回放簽章事件", "Replay signed events")}</h2>
        <p>{t("A 和 B 的文字相同，事件 ID 不同。重送 A 只會沿用原案件。", "A and B have identical text and distinct IDs. Redelivering A keeps the original case.")}</p>
        <blockquote>浴室想重新做防水，可以先估價嗎？</blockquote>
        {english && <small>Can I get a quote for waterproofing a bathroom?</small>}
        <button disabled={busy} className={styles.primary} onClick={() => run(() => replay("A"))}>{t("回放事件 A", "Replay event A")}</button>
        <button disabled={busy || !data.rows.some(row => row.event_id.endsWith("A"))} onClick={() => run(() => replay("redelivery"))}>{t("重送 A", "Redeliver A")}</button>
        <button disabled={busy} onClick={() => run(() => replay("B"))}>{t("回放同文事件 B", "Replay B with the same text")}</button>
        <button disabled={busy} onClick={() => run(() => replay("A", true))}>{t("測試錯誤簽章", "Test an invalid signature")}</button>
        <details>
          <summary>{t("重設體驗", "Reset demo")}</summary>
          <p>{t("這會一併切換 QuoteFlow 工作區，無法從此處回到先前的資料。", "This also switches the QuoteFlow workspace. Previous records will no longer be accessible here.")}</p>
          <button disabled={busy} onClick={start}>{t("建立新工作區", "Create new workspace")}</button>
        </details>
      </aside>
      <section>
        <h2>{t("案件佇列", "Review inbox")} · {data.rows.length}</h2>
        {!data.rows.length && <p>{t("尚無案件。請先回放事件 A。", "No inquiries yet. Start with event A.")}</p>}
        {data.rows.map(row => <article key={row.event_id} data-state={row.state}>
          <div className={styles.row}>
            <h3>{t("事件", "Event")} {row.event_id.slice(-1)}</h3>
            <strong>{row.state === "pending" ? t("待審", "Pending") : row.state === "failed"
              ? t("建立失敗", "Failed") : t("已建草稿", "Drafted")}</strong>
          </div>
          <small>{row.event_id}</small>
          <p>{row.message}</p>
          {row.state === "pending" ? <form onSubmit={event => submit(event, row)}>
            <label>{t("客戶名稱", "Customer name")}
              <input name="customer" maxLength={80} pattern=".*\S.*" autoComplete="off" placeholder={t("例如 禾木設計（虛構）", "e.g. Maple Studio (fictional)")} required />
            </label>
            <label>{t("防水坪數", "Waterproofing area (ping)")}
              <input name="quantity" type="number" min={1} max={100} defaultValue={6} required />
            </label>
            <label className={styles.check}><input type="checkbox" name="simulate" />{t("模擬建立失敗", "Simulate a draft failure")}</label>
            <button disabled={busy} className={styles.primary}>{t("核准並建立草稿", "Approve and create draft")}</button>
          </form> : <>
            <p>{row.review?.customer} · {row.review?.quantity} {t("坪", "ping")}</p>
            <small>{t("核准人", "Approved by")} {row.approved_by} · {t("建立嘗試", "Attempts")} {row.attempts}</small>
            {row.state === "failed" ? <>
              <p role="alert">{row.error_code === "DEMO_FAILURE"
                ? t("模擬失敗。客戶與草稿都未新增，核准資料已保留。", "Simulated failure. Review saved, no customer or draft created.")
                : t("無法建立草稿，請檢查品項與稅率後再試。", "Check the item and tax settings before retrying.")}</p>
              <button disabled={busy} onClick={() => run(() => review(row.event_id))}>{t("重試建立草稿", "Retry draft")}</button>
            </> : <a className={styles.primary} href={`/works/quoteflow/app/sales?quote=${row.quote_id}`}>{t("開啟 QuoteFlow 草稿", "Open QuoteFlow draft")} · {row.quote_number} ↗</a>}
          </>}
        </article>)}
      </section>
    </div>}
  </main>;
}
