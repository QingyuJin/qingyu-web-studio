"use client";

import Link from "next/link";
import { Button } from "@qingyu/ui";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BookingPanel, type RunAction } from "./booking-panel";
import { OperationsViews } from "./operations-views";
import { PaymentRecords } from "./payment-records";
import { bookCrmApi, currency, dateTime, roleLabels, statusLabels, taipeiDate, timeOnly, type Appointment, type BookCrmRole, type Customer, type Snapshot } from "./types";

type Filters = { search?:string;due?:boolean;page?:number;from?:string;to?:string;appointmentSearch?:string;appointmentPage?:number };

export function BookCrmClient({ role, live, requestedOrganizationId }: { role: BookCrmRole; live: boolean; requestedOrganizationId?: string }) {
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionMissing, setSessionMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({});

  const activateRole = useCallback(async (activeRole: BookCrmRole) => {
    if (live || role === activeRole) return;
    await bookCrmApi("bookcrm/demo/perspective", role, false, {
      method: "POST", body: JSON.stringify({ role }),
    });
  }, [live, role]);

  const loadSnapshot = useCallback(async (org: string, query: Filters = {}) => {
    const search = new URLSearchParams();
    if (query.search) search.set("search", query.search);
    if (query.due) search.set("due", "true");
    if (query.page) search.set("page", String(query.page));
    if (query.from) search.set("from", query.from);
    if (query.to) search.set("to", query.to);
    if(query.appointmentSearch) search.set("appointmentSearch",query.appointmentSearch);
    if(query.appointmentPage) search.set("appointmentPage",String(query.appointmentPage));
    const data = await bookCrmApi<Snapshot>(`organizations/${org}/bookcrm/snapshot${search.size ? `?${search}` : ""}`, role, live);
    setSnapshot(data);
  }, [live, role]);

  useEffect(() => {
    let active = true;
    async function start() {
      setLoading(true);
      try {
        const query = requestedOrganizationId ? `?organization=${encodeURIComponent(requestedOrganizationId)}` : "";
        const session = await bookCrmApi<{ organizationId: string; role: BookCrmRole }>(live ? `bookcrm/session${query}` : "bookcrm/demo/session", role, live);
        if (!active) return;
        await activateRole(session.role);
        if (!active) return;
        setOrganizationId(session.organizationId);
        await loadSnapshot(session.organizationId);
      } catch (caught) {
        if (!active) return;
        if (!live && (caught as { status?: number }).status === 401) setSessionMissing(true);
        else setError(caught instanceof Error ? caught.message : "暫時無法開啟工作區。");
      } finally { if (active) setLoading(false); }
    }
    void start();
    return () => { active = false; };
  }, [activateRole, live, loadSnapshot, requestedOrganizationId, role]);

  async function createSandbox() {
    if (pending) return;
    setPending("sandbox"); setError(null);
    try {
      const session = await bookCrmApi<{ organizationId: string }>("bookcrm/demo/sandboxes", role, false, { method: "POST" });
      await activateRole("customer");
      setOrganizationId(session.organizationId);
      await loadSnapshot(session.organizationId);
      setSessionMissing(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "體驗尚未建立。"); }
    finally { setPending(null); }
  }

  const refresh = async (nextFilters = filters) => {
    if (!organizationId) return;
    setFilters(nextFilters);
    try { await loadSnapshot(organizationId, nextFilters); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "無法更新畫面。"); }
  };

  const runAction: RunAction = async (key, action) => {
    if (pending || !organizationId) return false;
    setPending(key); setError(null); setNotice(null);
    try {
      const message = await action();
      setNotice(message);
      try { await loadSnapshot(organizationId, filters); }
      catch { setError("操作已完成，但畫面尚未更新。請按「更新」查看。"); }
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "這次操作尚未完成。");
      return false;
    } finally { setPending(null); }
  };

  const effectiveRole = snapshot?.role ?? role;
  return <main className="bookcrm">
    <header className="bc-header"><div className="bc-header-inner"><Link className="bc-brand" href="/works/bookcrm">{live ? snapshot?.organization.name??"BookCRM" : "MORI"}<small>{live?"BOOKCRM":"SKIN STUDIO / BOOKCRM"}</small></Link>
      {!live ? <nav aria-label="切換體驗視角" className="bc-roles">{(["customer", "staff", "manager"] as const).map((item) => <Link aria-current={effectiveRole === item ? "page" : undefined} href={`/works/bookcrm/app/${item}`} key={item}>{roleLabels[item]}</Link>)}</nav> : <Link className="bc-link" href="/works/bookcrm/logout">登出</Link>}
    </div></header>
    <div className="bc-shell">
      {error ? <p className="bc-alert" data-tone="error" role="alert">{error}</p> : null}
      {notice ? <p className="bc-alert" role="status">{notice}</p> : null}
      {loading ? <section className="bc-customer bc-hero" aria-busy="true"><p className="bc-eyebrow">MORI SKIN STUDIO</p><div className="bc-skeleton" /><div className="bc-skeleton" /><div className="bc-skeleton" /><p className="bc-muted">正在開啟你的工作區…</p></section> : null}
      {!loading && !snapshot ? <section className="bc-customer bc-hero"><p className="bc-eyebrow">BOOKCRM EXPERIENCE</p><h1 className="bc-title">把一次預約，<br />好好接起來。</h1><p className="bc-subtitle">{live ? "使用店家帳號，開啟你的行程。" : "一個只屬於你的沐里工作室。預約、報到與會員資料，都會保留在這次體驗裡。"}</p>
        <div className="bc-actions">{!live && (sessionMissing || error) ? <Button className="bc-button" disabled={Boolean(pending)} onClick={() => void createSandbox()}>{pending ? "正在準備工作室…" : "開始體驗"}</Button> : null}<Link className="bc-link" href={`/works/bookcrm/login?next=${encodeURIComponent("/works/bookcrm/app/manager?mode=live")}`}>店家登入</Link></div><p className="bc-quiet" style={{ marginTop: 20 }}>體驗品牌與歷史資料皆為虛構；不會扣款或對外傳訊。</p>
      </section> : null}
      {snapshot && organizationId ? <>
        <div className="bc-between" style={{ marginTop: 16 }}><span className="bc-quiet">{snapshot.kind === "demo" ? "獨立體驗・角色模擬・不扣款或傳訊" : snapshot.organization.name}</span><button className="bc-link" disabled={Boolean(pending)} onClick={() => void refresh()} type="button">更新</button></div>
        {effectiveRole === "customer" ? <CustomerWorkspace snapshot={snapshot} organizationId={organizationId} role={effectiveRole} live={live} runAction={runAction} pending={Boolean(pending)} /> : <OperationsViews snapshot={snapshot} organizationId={organizationId} role={effectiveRole} live={live} runAction={runAction} pending={Boolean(pending)} refresh={refresh} />}
      </> : null}
    </div>
  </main>;
}

function CustomerWorkspace(props: WorkspaceProps) {
  const { snapshot, organizationId, role, live, runAction, pending } = props;
  const [booking, setBooking] = useState(false);
  const [tab, setTab] = useState("appointments");
  const customer = snapshot.customers.find((item) => item.id === snapshot.currentCustomerId);
  const upcoming = snapshot.appointments.filter((item) => ["pending", "confirmed", "checked_in", "in_service"].includes(item.status)).sort((a,b) => Date.parse(a.starts_at)-Date.parse(b.starts_at));
  const next = upcoming[0];
  return <div className="bc-customer"><section className="bc-hero"><p className="bc-eyebrow">{customer?.display_name ?? "MORI"}，您好</p><h1 className="bc-title">今天想預約什麼？</h1><div className="bc-actions"><Button className="bc-button" onClick={() => setBooking(true)}>開始預約</Button></div></section>
    {booking ? <BookingPanel snapshot={snapshot} organizationId={organizationId} role={role} live={live} runAction={runAction} pending={pending} onClose={() => setBooking(false)} /> : null}
    {next ? <section className="bc-panel"><p className="bc-eyebrow">下一次</p><h2>{dateTime(next.starts_at)}</h2><p className="bc-subtitle">{snapshot.services.find((item) => item.id === next.primary_service_id)?.name} · {snapshot.staff.find((item) => item.id === next.staff_id)?.display_name}</p><button className="bc-link" onClick={() => setTab("appointments")} type="button">查看預約</button></section> : <div className="bc-empty"><strong>留一點時間給自己</strong>選一項服務，安排下一次照顧。</div>}
    <div aria-label="我的資料" className="bc-tabs" role="tablist">{[["appointments","預約"],["member","會員"],["packages","套票"],["history","紀錄"]].map(([value,label]) => <button aria-selected={tab === value} key={value} onClick={() => setTab(value ?? "appointments")} role="tab" type="button">{label}</button>)}</div>
    {tab === "appointments" ? <AppointmentList {...props} appointments={upcoming} /> : null}
    {tab === "history" ? <AppointmentList {...props} appointments={snapshot.appointments.filter((item) => ["completed","cancelled","no_show"].includes(item.status)).sort((a,b) => Date.parse(b.starts_at)-Date.parse(a.starts_at))} /> : null}
    {customer && (tab === "member" || tab === "packages") ? <CustomerAccount customer={customer} snapshot={snapshot} showPackages={tab === "packages"} /> : null}
  </div>;
}

export interface WorkspaceProps { snapshot: Snapshot; organizationId: string; role: BookCrmRole; live: boolean; runAction: RunAction; pending: boolean }

export function AppointmentList(props: WorkspaceProps & { appointments: Appointment[] }) {
  const { appointments, snapshot, role, organizationId, live, runAction, pending } = props;
  const [editingId, setEditingId] = useState<string | null>(null);
  if (!appointments.length) return <div className="bc-empty"><strong>這裡還沒有預約</strong>安排好之後，就會出現在這裡。</div>;
  return <div className="bc-list">{appointments.map((appointment) => {
    const service = snapshot.services.find((item) => item.id === appointment.primary_service_id);
    const customer = [...snapshot.customers, ...(snapshot.appointmentCustomers ?? [])].find((item) => item.id === appointment.customer_id);
    const staff = snapshot.staff.find((item) => item.id === appointment.staff_id);
    const nextStatus = appointment.status === "confirmed" ? "checked_in" : appointment.status === "checked_in" ? "in_service" : appointment.status === "in_service" ? "completed" : null;
    const nextLabel = nextStatus === "checked_in" ? "報到" : nextStatus === "in_service" ? "開始" : "完成";
    const editable = ["pending","confirmed"].includes(appointment.status);
    return <article className="bc-row" data-appointment-id={appointment.id} key={appointment.id}>
      <div className="bc-row-head"><div><time dateTime={appointment.starts_at}>{timeOnly(appointment.starts_at)}</time><p>{taipeiDate(new Date(appointment.starts_at)).slice(5).replace("-","/")}</p></div><div><strong>{role === "customer" ? service?.name : customer?.display_name ?? "顧客"}</strong><p>{role === "customer" ? staff?.display_name : `${service?.name ?? "服務"} · ${staff?.display_name ?? ""}`}</p></div><span className="bc-status" data-status={appointment.status}>{statusLabels[appointment.status]}</span></div>
      {role !== "customer" && nextStatus ? <div className="bc-actions"><Button className="bc-button" disabled={pending} onClick={() => void runAction(`status-${appointment.id}`, async () => {
        const result = await bookCrmApi<{ pointsEarned: number; packageUsed: boolean }>(`organizations/${organizationId}/bookcrm/appointments/${appointment.id}/status`, role, live, { method:"POST", body:JSON.stringify({ status:nextStatus }) });
        return nextStatus === "completed" ? `服務已完成。${result.packageUsed ? "套票已扣 1 次；" : ""}點數 +${result.pointsEarned}。` : `${statusLabels[nextStatus]}，時間已記錄。`;
      })}>{pending ? "處理中…" : nextLabel}</Button></div> : null}
      <details className="bc-detail"><summary>查看</summary><p className="bc-muted">{dateTime(appointment.starts_at)} · {currency(appointment.price)}<br />{snapshot.branches.find((branch) => branch.id === appointment.branch_id)?.name}</p>{appointment.notes ? <p className="bc-muted">{appointment.notes}</p> : null}
        {editable ? <div className="bc-actions"><button className="bc-secondary" onClick={() => setEditingId(editingId === appointment.id ? null : appointment.id)} type="button">改期</button>{role !== "staff" ? <CancelForm appointment={appointment} {...props} /> : null}</div> : null}
        {role !== "customer" && ["confirmed","checked_in"].includes(appointment.status) ? <button className="bc-link" disabled={pending} onClick={() => void runAction(`no-show-${appointment.id}`, async () => { await bookCrmApi(`organizations/${organizationId}/bookcrm/appointments/${appointment.id}/status`, role, live, { method:"POST", body:JSON.stringify({ status:"no_show" }) }); return "已記錄未到。"; })} type="button">標記未到</button> : null}
        {role !== "staff" ? <PaymentRecords appointment={appointment} {...props}/> : null}
        {appointment.package_redeemed ? <p className="bc-muted">套票已核銷 1 次</p> : null}
        <details className="bc-detail"><summary>變更紀錄</summary>{snapshot.appointmentHistory.filter((item)=>item.appointment_id===appointment.id).map((item)=><div className="bc-row" key={item.id}><strong>{item.action==="rescheduled"?"改期":item.action==="created"?"建立預約":statusLabels[item.to_status]??"更新"}</strong><p className="bc-muted">{dateTime(item.created_at)} · {roleLabels[item.actor_type as BookCrmRole]??"店家"}{item.reason?` · ${item.reason}`:""}</p>{item.metadata.from_starts_at?<p className="bc-quiet">{dateTime(item.metadata.from_starts_at)} → {dateTime(item.metadata.to_starts_at??appointment.starts_at)}</p>:null}</div>)}</details>
      </details>
      {editingId === appointment.id ? <BookingPanel snapshot={snapshot} organizationId={organizationId} role={role} live={live} appointment={appointment} runAction={runAction} pending={pending} onClose={() => setEditingId(null)} /> : null}
    </article>;
  })}</div>;
}

function CancelForm({ appointment, organizationId, role, live, runAction, pending }: WorkspaceProps & { appointment: Appointment }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open) return <button className="bc-secondary" onClick={() => setOpen(true)} type="button">取消</button>;
  return <form onSubmit={(event) => { event.preventDefault(); void runAction(`cancel-${appointment.id}`, async () => {
    await bookCrmApi(`organizations/${organizationId}/bookcrm/appointments/${appointment.id}/cancel`, role, live, { method:"POST", body:JSON.stringify({ reason }) }); return "已取消，時段已釋出。";
  }).then((success) => { if (success) setOpen(false); }); }} style={{ width:"100%" }}><label className="bc-field">取消這次預約？<input maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="取消原因" required value={reason} /></label><div className="bc-actions"><Button className="bc-button" disabled={pending} type="submit">確認取消</Button><button className="bc-link" onClick={() => setOpen(false)} type="button">返回</button></div></form>;
}

 
export function CustomerAccount({ customer, snapshot, showPackages = true }: { customer: Customer; snapshot: Snapshot; showPackages?: boolean }) {
  const summary = snapshot.customerStats.find((item) => item.customer_id === customer.id);
  const membership = snapshot.memberships.find((item) => item.customer_id === customer.id && item.status === "active");
  const plan = snapshot.membershipPlans.find((item) => item.id === membership?.plan_id);
  const packages = snapshot.customerPackages.filter((item) => item.customer_id === customer.id);
  return <div><dl className="bc-metrics"><div><dt>會員</dt><dd style={{ fontSize:22 }}>{plan?.name ?? "尚未加入"}</dd></div><div><dt>點數</dt><dd data-testid="customer-points">{summary?.points ?? 0}</dd></div><div><dt>已完成</dt><dd>{summary?.completed ?? 0}</dd></div><div><dt>最後到店</dt><dd style={{ fontSize:22 }}>{customer.last_visit_at ? taipeiDate(new Date(customer.last_visit_at)).slice(5).replace("-","/") : "—"}</dd></div></dl>
    {showPackages ? <section className="bc-section"><h2>套票</h2>{packages.length ? packages.map((owned) => {
      const definition = snapshot.packages.find((item) => item.id === owned.package_id);
      const ledger = snapshot.packageTransactions.filter((item) => item.customer_package_id === owned.id);
      const remaining = ledger.reduce((sum,item) => sum + Number(item.quantity_delta),0);
      return <details className="bc-panel" key={owned.id}><summary className="bc-between" style={{ cursor:"pointer" }}><strong>{definition?.name}</strong><span data-testid="package-remaining">剩餘 {remaining} 次</span></summary><div className="bc-list">{ledger.map((entry) => <div className="bc-between bc-row" key={entry.id}><span className="bc-muted">{entry.reason}<br />{dateTime(entry.created_at)}</span><strong>{entry.quantity_delta > 0 ? "+" : ""}{entry.quantity_delta}</strong></div>)}</div></details>;
    }) : <div className="bc-empty">下一次到店，可以和店家聊聊適合的套票。</div>}</section> : null}
    <details className="bc-detail"><summary>點數紀錄</summary>{snapshot.pointsLedger.filter((item) => item.customer_id === customer.id).map((entry) => <div className="bc-between bc-row" key={entry.id}><span className="bc-muted">{entry.reason}<br />{dateTime(entry.created_at)}</span><strong>{entry.points_delta > 0 ? "+" : ""}{entry.points_delta}</strong></div>)}</details>
  </div>;
}

export function NewCustomerForm({ organizationId, role, live, runAction, pending, onCreated }: Omit<WorkspaceProps,"snapshot"> & { onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runAction("customer-create", async () => {
      const result = await bookCrmApi<{ customerId: string }>(`organizations/${organizationId}/bookcrm/customers`, role, live, { method:"POST", body:JSON.stringify({ displayName:name, phone, tags:[] }) });
      onCreated(result.customerId); setName(""); setPhone(""); return "顧客已建立。";
    });
  }
  return <form className="bc-panel" onSubmit={submit}><div className="bc-grid bc-stack"><label className="bc-field">姓名<input maxLength={100} onChange={(event) => setName(event.target.value)} required value={name} /></label><label className="bc-field">電話<input maxLength={20} onChange={(event) => setPhone(event.target.value)} required type="tel" value={phone} /></label></div><div className="bc-actions"><Button className="bc-button" disabled={pending} type="submit">建立顧客</Button></div></form>;
}
