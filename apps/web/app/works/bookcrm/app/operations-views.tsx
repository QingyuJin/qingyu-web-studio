"use client";

import Link from "next/link";
import { Button } from "@qingyu/ui";
import { useState } from "react";
import { BookingPanel } from "./booking-panel";
import { CustomerManagement,MembershipSettings,SaveForm,ServiceEditor,StoreSettings,TeamSettings } from "./management-forms";
import { AppointmentList, CustomerAccount, NewCustomerForm, type WorkspaceProps } from "./bookcrm-client";
import { bookCrmApi, currency, dateTime, taipeiDate, type Customer } from "./types";

type Refresh = (filters?: { search?:string;due?:boolean;page?:number;from?:string;to?:string;appointmentSearch?:string;appointmentPage?:number }) => Promise<void>;

export function OperationsViews(props: WorkspaceProps & { refresh: Refresh }) {
  const { snapshot, role, refresh } = props;
  const [view, setView] = useState("today");
  const [manual, setManual] = useState(false);
  const [newCustomer, setNewCustomer] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [search, setSearch] = useState("");
  const [appointmentSearch,setAppointmentSearch]=useState("");
  const isManager = role === "manager" || role === "admin";
  const today = taipeiDate();
  const todayAppointments = snapshot.appointments.filter((item) => taipeiDate(new Date(item.starts_at)) === today).sort((a,b) => Date.parse(a.starts_at)-Date.parse(b.starts_at));
  const upcoming = snapshot.appointments.filter((item) => Date.parse(item.starts_at) > Date.now() && ["confirmed","pending","checked_in","in_service"].includes(item.status)).sort((a,b) => Date.parse(a.starts_at)-Date.parse(b.starts_at));
  const pendingCount = snapshot.appointments.filter((item) => item.status === "pending").length;
  const navigation = isManager ? [["today","今天"],["appointments","預約"],["customers","顧客"],["team","團隊"],["analytics","營運"],["more","更多"]] : [["today","今天"],["customers","客人"],["services","服務"]];

  return <>
    <section className="bc-hero"><div className="bc-between"><div><p className="bc-eyebrow">{snapshot.staff.find((staff) => staff.id === snapshot.currentStaffId)?.display_name ?? (role === "admin" ? "全店營運" : snapshot.organization.name)}</p><h1 className="bc-title">今天</h1><p className="bc-subtitle">{todayAppointments.length ? `${todayAppointments.length} 組預約${pendingCount ? ` · ${pendingCount} 組待處理` : ""}` : "今天沒有預約，可以安心安排其他工作。"}</p></div>{isManager ? <Button className="bc-button" onClick={() => setManual(!manual)}>新增預約</Button> : null}</div></section>
    {manual && isManager ? <section className="bc-panel"><div className="bc-between"><h2>幫客人安排</h2><button className="bc-link" onClick={() => setManual(false)} type="button">收起</button></div><form className="bc-actions" onSubmit={(event) => { event.preventDefault(); void refresh({ search }); }}><label className="bc-field" style={{ flex:1 }}>搜尋顧客<input onChange={(event) => setSearch(event.target.value)} placeholder="姓名或電話" value={search} /></label><button className="bc-secondary" type="submit">搜尋</button><button className="bc-link" onClick={() => setNewCustomer(!newCustomer)} type="button">建立新客</button></form>
      {newCustomer ? <NewCustomerForm {...props} onCreated={(id) => { setCustomerId(id); setNewCustomer(false); }} /> : null}
      <label className="bc-field" style={{ marginTop:20 }}>顧客<select onChange={(event) => setCustomerId(event.target.value)} value={customerId}><option value="">選擇顧客</option>{snapshot.customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.display_name} · {customer.phone}</option>)}{customerId && !snapshot.customers.some((customer) => customer.id === customerId) ? <option value={customerId}>剛建立的顧客</option> : null}</select></label>
      {customerId ? <BookingPanel {...props} customerId={customerId} onClose={() => { setManual(false); setCustomerId(""); }} /> : null}
    </section> : null}
    <div aria-label="店家功能" className="bc-tabs" role="tablist">{navigation.map(([value,label]) => <button aria-selected={view === value} key={value} onClick={() => setView(value ?? "today")} role="tab" type="button">{label}</button>)}</div>
    {view === "today" ? <>
      <AppointmentList {...props} appointments={todayAppointments} />
      {upcoming.filter((item) => taipeiDate(new Date(item.starts_at)) !== today).length ? <section className="bc-section"><h2>接下來</h2><AppointmentList {...props} appointments={upcoming.filter((item) => taipeiDate(new Date(item.starts_at)) !== today).slice(0,12)} /></section> : null}
    </> : null}
    {view === "appointments" ? <>
      <form className="bc-actions" onSubmit={(event)=>{event.preventDefault();void refresh({appointmentSearch,appointmentPage:0});}}>
        <label className="bc-field" style={{flex:1}}>搜尋全部預約<input value={appointmentSearch} onChange={(event)=>setAppointmentSearch(event.target.value)} placeholder="姓名、電話、人員或服務"/></label><button className="bc-secondary" type="submit">搜尋</button>
      </form>
      <AppointmentList {...props} appointments={[...snapshot.appointments].sort((a,b) => Date.parse(b.created_at)-Date.parse(a.created_at))}/>
      <div className="bc-actions"><button className="bc-secondary" disabled={!snapshot.appointmentPage} onClick={()=>void refresh({appointmentSearch,appointmentPage:snapshot.appointmentPage-1})} type="button">上一頁</button><span className="bc-quiet">第 {snapshot.appointmentPage+1} 頁</span><button className="bc-secondary" disabled={snapshot.appointments.length<100} onClick={()=>void refresh({appointmentSearch,appointmentPage:snapshot.appointmentPage+1})} type="button">下一頁</button></div>
    </> : null}
    {view === "customers" ? <CustomersView {...props} /> : null}
    {view === "team" ? <TeamView {...props} /> : null}
    {view === "analytics" ? <AnalyticsView {...props} /> : null}
    {view === "services" ? <ServicesView {...props} /> : null}
    {view === "more" ? <>
      <div className="bc-pills"><button onClick={() => setView("services")} type="button">服務</button><button onClick={() => setView("memberships")} type="button">會員</button><button onClick={() => setView("settings")} type="button">設定</button></div>
      <p className="bc-muted">把日常需要的留在前面，其他設定放在這裡。</p>
      {snapshot.kind === "demo" ? <Link className="bc-link" href="/works/bookcrm/app/admin">切換老闆視角</Link> : null}
    </> : null}
    {view === "memberships" ? <section className="bc-section"><h2>會員制度</h2><MembershipSettings {...props}/><div className="bc-table-wrap"><table className="bc-table"><thead><tr><th>等級</th><th>折扣</th><th>點數倍率</th></tr></thead><tbody>{snapshot.membershipPlans.map((plan) => <tr key={plan.id}><td>{plan.name}</td><td>{plan.discount_percent}%</td><td>{plan.points_multiplier} 倍</td></tr>)}</tbody></table></div><h2 style={{ marginTop:32 }}>套票</h2>{snapshot.packages.map((item) => <div className="bc-between bc-row" key={item.id}><strong>{item.name}</strong><span>{currency(item.price)}</span></div>)}<p className="bc-muted">顧客的剩餘次數由每筆購入、使用與調整紀錄計算。</p></section> : null}
    {view === "settings" ? <section className="bc-section"><StoreSettings {...props}/><h2>串接</h2><NotificationLog {...props}/>{[["LINE",snapshot.integrations.line],["Email",snapshot.integrations.email],["線上訂金",snapshot.integrations.onlinePayment]].map(([name,connected]) => <div className="bc-between bc-row" key={String(name)}><strong>{name}</strong><span className="bc-muted">{connected ? "已連接" : "尚未連接"}</span></div>)}<p className="bc-muted">{snapshot.kind === "demo" ? "體驗環境不會對外傳訊或扣款。" : "未連接的功能不會顯示傳送或付款成功。"}</p>{role === "admin" ? <section className="bc-section"><h2>操作紀錄</h2>{snapshot.auditLogs.map((log) => <div className="bc-row" key={log.id}><strong>{auditLabel(log.action)}</strong><p className="bc-muted">{dateTime(log.created_at)}</p></div>)}</section> : null}</section> : null}
  </>;
}

function CustomersView(props: WorkspaceProps & { refresh: Refresh }) {
  const { snapshot, refresh, role } = props;
  const [search, setSearch] = useState("");
  const [due, setDue] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const customer = snapshot.customers.find((item) => item.id === selectedId);
  return <section className="bc-section"><div className="bc-between"><h2>{due ? "該聯絡的客戶" : "顧客"}</h2><span className="bc-muted">{snapshot.customerCount} 位</span></div>
    <div className="bc-pills"><button aria-pressed={!due} onClick={()=>{setDue(false);setSelectedId(null);void refresh({search,page:0});}} type="button">全部顧客</button><button aria-pressed={due} onClick={()=>{setDue(true);setSelectedId(null);void refresh({search,due:true,page:0});}} type="button">該聯絡的客戶</button></div>
    <form className="bc-actions" onSubmit={(event) => { event.preventDefault(); setSelectedId(null); void refresh({ search, due, page:0 }); }}><label className="bc-field" style={{ flex:1 }}>姓名或電話<input maxLength={100} onChange={(event) => setSearch(event.target.value)} placeholder="搜尋全部顧客" value={search} /></label><button className="bc-secondary" type="submit">搜尋</button></form>
    {customer ? <CustomerDetail {...props} customer={customer} onClose={() => setSelectedId(null)} /> : <>
      <div className="bc-list">{snapshot.customers.map((item) => {
        const membership = snapshot.memberships.find((entry) => entry.customer_id === item.id && entry.status === "active");
        const plan = snapshot.membershipPlans.find((entry) => entry.id === membership?.plan_id);
        const days = item.last_visit_at ? Math.floor((Date.now()-Date.parse(item.last_visit_at))/86400000) : null;
        return <div className="bc-between bc-row" key={item.id}><div><strong>{item.display_name}</strong><p className="bc-muted">{plan?.name ?? "新客"}{days !== null ? ` · ${days} 天前到店` : ""}</p></div><button className="bc-secondary" onClick={() => setSelectedId(item.id)} type="button">查看</button></div>;
      })}</div>{!snapshot.customers.length ? <div className="bc-empty"><strong>還沒找到這位顧客</strong>{role === "staff" ? "這裡只顯示你服務過或即將服務的客人。" : "試試其他姓名或電話。"}</div> : null}
      <div className="bc-actions"><button className="bc-secondary" disabled={snapshot.customerPage === 0} onClick={() => void refresh({ search, due, page:snapshot.customerPage-1 })} type="button">上一頁</button><span className="bc-quiet">第 {snapshot.customerPage+1} 頁</span><button className="bc-secondary" disabled={(snapshot.customerPage+1)*30 >= snapshot.customerCount} onClick={() => void refresh({ search, due, page:snapshot.customerPage+1 })} type="button">下一頁</button></div>
    </>}
  </section>;
}

function CustomerDetail(props: WorkspaceProps & { customer: Customer; onClose: () => void }) {
  const { customer, snapshot, organizationId, role, live, runAction, pending, onClose } = props;
  const [note, setNote] = useState("");
  const stats = snapshot.customerStats.find((item) => item.customer_id === customer.id);
  return <section className="bc-panel"><div className="bc-between"><h2>{customer.display_name}</h2><button className="bc-link" onClick={onClose} type="button">返回顧客</button></div><CustomerAccount customer={customer} snapshot={snapshot} />
<div>{(role==="manager"||role==="admin")?<CustomerManagement {...props}/>:null}</div>
    <SaveForm {...props} title="建議回訪" initial={{kind:"recommendation",customerId:customer.id,returnAt:customer.suggested_return_at?taipeiDate(new Date(customer.suggested_return_at)):taipeiDate(new Date(Date.now()+28*86400000))}} fields={[{key:"returnAt",label:"建議日期",type:"date"}]} transform={(values)=>({...values,returnAt:`${values.returnAt}T12:00:00+08:00`})}/>
    {(role==="manager"||role==="admin")?<div className="bc-actions"><button className="bc-secondary" disabled={pending||(!snapshot.integrations.line&&!snapshot.integrations.email)} type="button" onClick={()=>void runAction("revisit",async()=>{await bookCrmApi(`organizations/${organizationId}/bookcrm/customers/${customer.id}/revisit`,role,live,{method:"POST"});return "提醒已排入佇列，傳送狀態請見通知紀錄。";})}>傳送提醒</button>{!snapshot.integrations.line&&!snapshot.integrations.email?<span className="bc-quiet">通知尚未連接</span>:null}</div>:null}
    <details className="bc-detail"><summary>聯絡與偏好</summary><p className="bc-muted">電話：{customer.phone ?? "—"}<br />Email：{customer.email ?? "—"}<br />生日：{customer.birthday ?? "—"}<br />標籤：{customer.tags.join("、") || "—"}</p></details>
    <details className="bc-detail"><summary>預約紀錄</summary><p className="bc-muted">歷史 {stats?.bookings ?? 0} · 完成 {stats?.completed ?? 0} · 取消 {stats?.cancelled ?? 0} · 未到 {stats?.no_show ?? 0}</p><AppointmentList {...props} appointments={snapshot.appointments.filter((item) => item.customer_id === customer.id)} /></details>
    <details className="bc-detail"><summary>服務備註</summary>{snapshot.customerNotes.filter((item) => item.customer_id === customer.id).map((item) => <div className="bc-row" key={item.id}><p>{item.body}</p><p className="bc-quiet">{item.author_name} · {dateTime(item.created_at)}</p><NoteDetails {...props} noteId={item.id}/></div>)}<form onSubmit={(event) => { event.preventDefault(); void runAction("save-note", async () => { await bookCrmApi(`organizations/${organizationId}/bookcrm/customers/${customer.id}/notes`, role, live, { method:"POST", body:JSON.stringify({ body:note, sensitive:false }) }); setNote(""); return "備註已保存。"; }); }}><label className="bc-field" style={{ marginTop:18 }}>新增備註<textarea maxLength={4000} onChange={(event) => setNote(event.target.value)} placeholder="服務紀錄或下次照顧建議" required value={note} /></label><div className="bc-actions"><Button className="bc-button" disabled={pending} type="submit">保存</Button></div></form></details>
  </section>;
}

function TeamView(props: WorkspaceProps) {
  const { snapshot, organizationId, role, live, runAction, pending } = props;
  const [staffId, setStaffId] = useState(snapshot.staff[0]?.id ?? "");
  const [branchId, setBranchId] = useState(snapshot.branches.find((branch) => branch.code === "TAINAN")?.id ?? snapshot.branches[0]?.id ?? "");
  const [date, setDate] = useState(taipeiDate());
  const [reason, setReason] = useState("");
  const weekdays = ["日","一","二","三","四","五","六"];
  return <section className="bc-section"><h2>團隊</h2><TeamSettings {...props}/>{snapshot.staff.map((staff) => <details className="bc-row" key={staff.id}><summary className="bc-between" style={{ cursor:"pointer" }}><strong>{staff.display_name}</strong><span className="bc-muted">{staff.title}</span></summary><div className="bc-table-wrap"><table className="bc-table"><thead><tr><th>星期</th><th>時段</th><th>分店</th></tr></thead><tbody>{snapshot.schedules.filter((schedule) => schedule.staff_id === staff.id).sort((a,b) => a.weekday-b.weekday || a.starts_at.localeCompare(b.starts_at)).map((schedule) => <tr key={schedule.id}><td>{weekdays[schedule.weekday]}</td><td>{schedule.starts_at.slice(0,5)}–{schedule.ends_at.slice(0,5)}</td><td>{snapshot.branches.find((branch) => branch.id === schedule.branch_id)?.name}</td></tr>)}</tbody></table></div><p className="bc-muted">可服務：{snapshot.staffServices.filter((capability) => capability.staff_id === staff.id).map((capability) => snapshot.services.find((service) => service.id === capability.service_id)?.name).join("、")}</p></details>)}
    <details className="bc-panel"><summary style={{ cursor:"pointer", fontWeight:600 }}>請假・店休</summary><form style={{ marginTop:20 }} onSubmit={(event) => { event.preventDefault(); void runAction("schedule-exception", async () => {
      const nextDate = new Date(`${date}T00:00:00+08:00`); nextDate.setUTCDate(nextDate.getUTCDate()+1);
      const result = await bookCrmApi<{ conflictingAppointments:string[] }>(`organizations/${organizationId}/bookcrm/exceptions`, role, live, { method:"POST", body:JSON.stringify({ branchId, staffId:staffId || null, startsAt:`${date}T00:00:00+08:00`, endsAt:nextDate.toISOString(), type:staffId ? "leave" : "closure", reason }) });
      setReason(""); return `已保存。${result.conflictingAppointments.length ? `有 ${result.conflictingAppointments.length} 組預約需改期。` : "該時段已停止接受預約。"}`;
    }); }}><div className="bc-grid bc-stack"><label className="bc-field">分店<select value={branchId} onChange={(event) => setBranchId(event.target.value)}>{snapshot.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label><label className="bc-field">人員<select value={staffId} onChange={(event) => setStaffId(event.target.value)}><option value="">全店店休</option>{snapshot.staff.map((staff) => <option key={staff.id} value={staff.id}>{staff.display_name}</option>)}</select></label><label className="bc-field">日期<input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label><label className="bc-field">原因<input maxLength={300} required value={reason} onChange={(event) => setReason(event.target.value)} /></label></div><div className="bc-actions"><Button className="bc-button" disabled={pending} type="submit">保存</Button></div></form></details>
    <section className="bc-section"><h2>特殊安排</h2>{snapshot.exceptions.map((exception) => <div className="bc-row" key={exception.id}><strong>{exception.staff_id ? snapshot.staff.find((staff) => staff.id === exception.staff_id)?.display_name : "店休"} · {exception.reason}</strong><p className="bc-muted">{dateTime(exception.starts_at)}—{dateTime(exception.ends_at)}</p></div>)}</section>
  </section>;
}

function AnalyticsView({ snapshot, refresh }: WorkspaceProps & { refresh: Refresh }) {
  const [from, setFrom] = useState(taipeiDate(new Date(Date.now()-30*86400000)));
  const [to, setTo] = useState(taipeiDate());
  const analytics = snapshot.analytics;
  if (!analytics) return null;
  return <section className="bc-section"><h2>營運</h2><div className="bc-pills">{[[7,"7 天"],[30,"30 天"],[0,"本月"]].map(([days,label]) => <button key={String(label)} onClick={() => { const begin = Number(days) ? taipeiDate(new Date(Date.now()-Number(days)*86400000)) : `${taipeiDate().slice(0,8)}01`; setFrom(begin); setTo(taipeiDate()); void refresh({ from:begin, to:taipeiDate() }); }} type="button">{label}</button>)}</div><form className="bc-actions" onSubmit={(event) => { event.preventDefault(); void refresh({ from,to }); }}><label className="bc-field">開始<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label><label className="bc-field">結束<input type="date" min={from} value={to} onChange={(event) => setTo(event.target.value)} /></label><button className="bc-secondary" type="submit">查看</button></form>
    <dl className="bc-metrics"><div><dt>實收營收</dt><dd>{currency(analytics.revenue)}</dd></div><div><dt>預約</dt><dd>{analytics.bookings}</dd></div><div><dt>已完成</dt><dd data-testid="analytics-completed">{analytics.completed}</dd></div><div><dt>回訪率</dt><dd>{analytics.repeatVisitRate}%</dd></div></dl>
    <details className="bc-panel"><summary style={{ cursor:"pointer", fontWeight:600 }}>完整報表</summary><div className="bc-table-wrap"><table className="bc-table"><tbody>{[["完成率",`${analytics.completionRate}%`],["取消率",`${analytics.cancellationRate}%`],["未到率",`${analytics.noShowRate}%`],["新客",analytics.newCustomers],["回訪顧客",analytics.returningCustomers],["平均服務金額",currency(analytics.averageOrderValue)],["完成服務產值",currency(analytics.completedValue)],["套票銷售",currency(analytics.packageSales)],["退款",currency(analytics.refunded)]].map(([label,value]) => <tr key={String(label)}><th>{label}</th><td>{value}</td></tr>)}</tbody></table></div></details>
    <section className="bc-section"><h2>服務偏好</h2><div className="bc-table-wrap"><table className="bc-table"><thead><tr><th>服務</th><th>預約</th><th>完成</th></tr></thead><tbody>{analytics.servicePopularity.map((item) => <tr key={item.name}><td>{item.name}</td><td>{item.bookings}</td><td>{item.completed}</td></tr>)}</tbody></table></div></section>
    {analytics.staffPerformance.length ? <section className="bc-section"><h2>團隊服務</h2><p className="bc-muted">按姓名排列，不做排名。套票以實際記錄的銷售人員歸屬，不代表已收款。</p><div className="bc-table-wrap"><table className="bc-table"><thead><tr><th>人員</th><th>完成</th><th>服務產值</th><th>套票銷售</th><th>回訪率</th></tr></thead><tbody>{analytics.staffPerformance.map((item) => <tr key={item.display_name}><td>{item.display_name}</td><td>{item.completed}</td><td>{currency(item.service_value)}</td><td>{currency(item.package_sales)}</td><td>{item.repeat_visit_rate}%</td></tr>)}</tbody></table></div></section> : null}
  </section>;
}

function ServicesView(props: WorkspaceProps) {
  return <section className="bc-section"><h2>服務</h2>{props.role!=="staff"?<ServiceEditor {...props}/>:null}{props.snapshot.services.map((service) => <details className="bc-row" key={service.id}><summary className="bc-between" style={{ cursor:"pointer" }}><strong>{service.name}</strong><span className="bc-muted">{service.duration_minutes} 分鐘 · {currency(service.price)}</span></summary>{props.role === "staff" ? <p className="bc-muted">{service.description}<br />前置 {service.buffer_before_minutes} 分鐘・後置 {service.buffer_after_minutes} 分鐘</p> : <ServiceEditor {...props} service={service} />}</details>)}</section>;
}

 
function NoteDetails(props:WorkspaceProps & {noteId:string}) {
  const note=props.snapshot.customerNotes.find((item)=>item.id===props.noteId);
  if(!note) return null;
  return <>
    <SaveForm {...props} title="編輯備註" path={`customers/${note.customer_id}/notes`} initial={{noteId:note.id,body:note.body,sensitive:note.sensitive}} fields={[{key:"body",label:"內容",type:"textarea"}]}/>
    <details className="bc-detail"><summary>編輯歷程</summary>{props.snapshot.noteRevisions.filter((item)=>item.note_id===note.id).map((item)=><div className="bc-row" key={item.id}><p>{item.body}</p><p className="bc-quiet">{dateTime(item.created_at)} · {item.edited_by_name}</p></div>)}</details>
  </>;
}

function NotificationLog({snapshot}:WorkspaceProps) {
  const labels:Record<string,string>={pending:"等待處理",processing:"處理中",sent:"服務商已接受",failed:"傳送失敗",cancelled:"不傳送"};
  return <details className="bc-detail"><summary>通知紀錄</summary>{snapshot.notificationJobs.length?snapshot.notificationJobs.map((job)=><div className="bc-row bc-between" key={job.id}><div><strong>{job.channel==="line"?"LINE":"Email"}</strong><p className="bc-quiet">{dateTime(job.scheduled_for)}</p></div><span className="bc-muted">{labels[job.status]??job.status}{job.last_error==="PROVIDER_NOT_CONNECTED"?"・尚未連接":""}</span></div>):<p className="bc-muted">目前沒有通知工作。</p>}</details>;
}

function auditLabel(action: string) {
  const labels: Record<string,string> = { "bookcrm.appointment.created":"建立預約", "bookcrm.appointment.checked_in":"顧客報到", "bookcrm.appointment.in_service":"開始服務", "bookcrm.appointment.completed":"完成服務・同步會員", "bookcrm.appointment.cancelled":"取消預約", "bookcrm.appointment.rescheduled":"預約改期", "bookcrm.appointment.no_show":"記錄未到", "bookcrm.customer.note_saved":"保存服務備註", "bookcrm.customer.created":"建立顧客", "bookcrm.payment.onsite_recorded":"記錄現場收款", "bookcrm.payment.refunded":"記錄退款", "bookcrm.service.updated":"更新服務", "bookcrm.schedule.exception_created":"新增班表異動", "bookcrm.sandbox.seeded":"準備隔離體驗資料" };
  return labels[action] ?? "更新紀錄";
}
