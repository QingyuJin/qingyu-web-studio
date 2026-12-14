"use client";

import { Button } from "@qingyu/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { bookCrmApi, currency, dateTime, taipeiDate, timeOnly, type Appointment, type BookCrmRole, type Slot, type Snapshot } from "./types";

export type RunAction = (key: string, action: () => Promise<string>) => Promise<boolean>;

export function BookingPanel({ snapshot, organizationId, role, live, customerId, appointment, runAction, pending, onClose }: {
  snapshot: Snapshot; organizationId: string; role: BookCrmRole; live: boolean;
  customerId?: string; appointment?: Appointment; runAction: RunAction; pending: boolean; onClose: () => void;
}) {
  const [step, setStep] = useState(appointment ? 2 : 1);
  const [serviceId, setServiceId] = useState(appointment?.primary_service_id ?? "");
  const [branchId, setBranchId] = useState(appointment?.branch_id ?? snapshot.branches.find((branch) => branch.code === "TAINAN")?.id ?? snapshot.branches[0]?.id ?? "");
  const [staffId, setStaffId] = useState(appointment?.staff_id ?? "");
  const [date, setDate] = useState("");
  const [foundDate, setFoundDate] = useState(taipeiDate());
  const [slots, setSlots] = useState<Slot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotError, setSlotError] = useState<string | null>(null);
  const [slotRevision, setSlotRevision] = useState(0);
  const [visibleSlots, setVisibleSlots] = useState(24);
  const [source, setSource] = useState("phone");
  const [reason, setReason] = useState("");
  const [quote,setQuote]=useState<{price:number;discountPercent:number}|null>(null);
  const [quoteError,setQuoteError]=useState<string|null>(null);
  const bookingAttempt=useRef<{signature:string;key:string}|null>(null);
  const service = snapshot.services.find((item) => item.id === serviceId);
  const services = snapshot.services.filter((item) => item.active && (role !== "customer" || item.online_bookable));
  const capableStaff = useMemo(() => snapshot.staff.filter((staff) => snapshot.staffServices.some((capability) => capability.staff_id === staff.id && capability.service_id === serviceId) && snapshot.staffBranches.some((entry)=>entry.staff_id===staff.id && entry.branch_id===branchId)), [serviceId,branchId,snapshot.staff,snapshot.staffServices,snapshot.staffBranches]);

  useEffect(()=>{
    if(step!==3 || !selectedSlot || appointment) return;
    const controller=new AbortController();
    setQuote(null);setQuoteError(null);
    const query=new URLSearchParams({serviceId,staffId:selectedSlot.staff_id});
    if(customerId) query.set("customerId",customerId);
    void bookCrmApi<{price:number;discountPercent:number}>(`organizations/${organizationId}/bookcrm/quote?${query}`,role,live,{signal:controller.signal})
      .then((result)=>{if(!controller.signal.aborted) setQuote(result);})
      .catch((error:unknown)=>{if(!controller.signal.aborted) setQuoteError(error instanceof Error?error.message:"無法確認金額");});
    return()=>controller.abort();
  },[step,selectedSlot,appointment,serviceId,customerId,organizationId,role,live]);

  useEffect(() => {
    if (!serviceId || !branchId) return;
    const controller = new AbortController();
    let active = true;
    setLoadingSlots(true);
    setSlotError(null);
    setSlots([]);
    setSelectedSlot(null);
    setVisibleSlots(24);
    async function load() {
      try {
        const days = date ? 1 : 14;
        for (let offset = 0; offset < days; offset++) {
          if (!active) return;
          const candidateDate = date || taipeiDate(new Date(Date.now() + offset * 86_400_000));
          const query = new URLSearchParams({ branchId, serviceId, date: candidateDate });
          if (staffId) query.set("staffId", staffId);
          if(role!=="customer" && source==="walk_in") query.set("walkIn","true");
          const result = await bookCrmApi<Slot[]>(`organizations/${organizationId}/bookcrm/availability?${query}`, role, live, { signal: controller.signal });
          if (!active) return;
          if (result.length > 0 || offset === days - 1) {
            setSlots(result);
            setFoundDate(candidateDate);
            break;
          }
        }
      } catch (error) {
        if (active) setSlotError(error instanceof Error ? error.message : "無法取得時段。");
      } finally {
        if (active) setLoadingSlots(false);
      }
    }
    void load();
    return () => { active = false; controller.abort(); };
  }, [branchId, date, live, organizationId, role, serviceId, staffId, source, slotRevision]);

  async function confirm() {
    if (!selectedSlot || !service || (!appointment && !quote)) return;
    const signature=JSON.stringify([branchId,serviceId,selectedSlot.staff_id,selectedSlot.starts_at,customerId,source]);
    if(bookingAttempt.current?.signature!==signature) bookingAttempt.current={signature,key:crypto.randomUUID()};
    async function submit() {
      if (!selectedSlot) throw new Error("請選擇時段。");
      if (appointment) {
        await bookCrmApi(`organizations/${organizationId}/bookcrm/appointments/${appointment.id}`, role, live, {
          method: "PATCH", body: JSON.stringify({ startsAt: selectedSlot.starts_at, staffId: selectedSlot.staff_id, reason: reason.trim() || "調整行程" }),
        });
        return "已改期，原時間與操作紀錄已保留。";
      }
      await bookCrmApi(`organizations/${organizationId}/bookcrm/appointments`, role, live, {
        method: "POST",
        body: JSON.stringify({ branchId, serviceId, staffId: selectedSlot.staff_id, startsAt: selectedSlot.starts_at,
          ...(customerId ? { customerId } : {}), source: role === "customer" ? "web" : source,
          idempotencyKey: bookingAttempt.current?.key,
        }),
      });
      return "預約成功。店家行程已同步。";
    }
    const success = await runAction("booking", async () => {
      try {
        return await submit();
      } catch (error) {
        if ((error as { status?: number }).status === 409) {
          setSelectedSlot(null);
          setStep(2);
          setDate(foundDate);
          setSlotRevision((revision) => revision + 1);
        }
        throw error;
      }
    });
    if (success) onClose();
  }

  return <section className="bc-panel" aria-labelledby="booking-title">
    <div className="bc-between"><div><p className="bc-eyebrow">{appointment ? "調整預約" : `0${step} / 03`}</p><h2 id="booking-title">{step === 1 ? "想做什麼？" : step === 2 ? "選時間" : "確認"}</h2></div><button className="bc-link" onClick={onClose} type="button">先收起</button></div>
    {step === 1 ? <>
      <div className="bc-services">{services.map((item) => {
        const unavailable = role === "customer" && item.deposit_required && !snapshot.integrations.onlinePayment;
        const preset = !live && role === "customer" && item.name === "深層淨膚管理"
          ? snapshot.staff.find((staff) => staff.display_name === "Amy")?.id : null;
        return <button className="bc-service" disabled={unavailable} key={item.id} onClick={() => { setServiceId(item.id); setStaffId(preset ?? ""); setDate(""); setStep(2); }} type="button">
          <strong>{item.name}</strong><span>{item.duration_minutes} 分鐘 · {currency(item.price)}</span><span>{unavailable ? "需訂金・線上付款尚未連接" : item.description}</span>
        </button>;
      })}</div>
    </> : null}
    {step === 2 ? <>
      <p className="bc-subtitle">{service?.name} · {service?.duration_minutes} 分鐘 · 台北時間</p>
      <div className="bc-pills"><button aria-pressed={!date} onClick={() => setDate("")} type="button">最快有空</button><button aria-pressed={date===taipeiDate(new Date(Date.now()+86400000))} onClick={()=>setDate(taipeiDate(new Date(Date.now()+86400000)))} type="button">明天</button></div>
      <div className="bc-grid bc-stack">
        <label className="bc-field">日期<input min={taipeiDate()} onInput={(event)=>setDate(event.currentTarget.value)} onChange={(event) => setDate(event.target.value)} type="date" value={date || foundDate} /></label>
        <label className="bc-field">人員<select disabled={role === "staff"} onChange={(event) => setStaffId(event.target.value)} value={staffId}><option value="">不指定</option>{capableStaff.map((staff) => <option key={staff.id} value={staff.id}>{staff.display_name}</option>)}</select></label>
        <label className="bc-field">分店<select disabled={Boolean(appointment)} onChange={(event) => { setBranchId(event.target.value); setStaffId(""); }} value={branchId}>{snapshot.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
        {role !== "customer" && !appointment ? <label className="bc-field">來源<select onChange={(event) => setSource(event.target.value)} value={source}><option value="phone">電話預約</option><option value="staff">店員安排</option><option value="walk_in">現場加入</option></select></label> : null}
      </div>
      {loadingSlots ? <div aria-live="polite" aria-busy="true"><div className="bc-skeleton" /><div className="bc-skeleton" /><p className="bc-quiet">正在查看班表與設備…</p></div> : <>
        {slotError ? <p className="bc-alert" data-tone="error" role="alert">{slotError} <button type="button" className="bc-link" onClick={() => setSlotRevision((revision) => revision + 1)}>重試</button></p> : null}
        {!slotError && slotRevision > 0 ? <p className="bc-quiet" role="status">已更新可預約時段，請重新選擇。</p> : null}
        <p className="bc-quiet" style={{ marginTop: 20 }}>{!date ? "最快有空 · " : ""}{foundDate}</p>
        <div className="bc-slots">{slots.slice(0, visibleSlots).map((slot) => <button aria-pressed={selectedSlot?.staff_id === slot.staff_id && selectedSlot?.starts_at === slot.starts_at} className="bc-slot" key={`${slot.staff_id}-${slot.starts_at}`} onClick={() => setSelectedSlot(slot)} type="button"><strong>{timeOnly(slot.starts_at)}</strong><span>{slot.staff_name}</span></button>)}</div>
        {slots.length > visibleSlots ? <button className="bc-link" onClick={() => setVisibleSlots((count) => count + 24)} type="button">更多時間</button> : null}
        {!slots.length && !slotError ? <div className="bc-empty"><strong>這天已滿</strong>試試其他日期或人員。</div> : null}
      </>}
      <div className="bc-actions"><Button className="bc-button" disabled={!selectedSlot || loadingSlots} onClick={() => setStep(3)}>下一步</Button>{!appointment ? <button className="bc-link" onClick={() => setStep(1)} type="button">重選服務</button> : null}</div>
    </> : null}
    {step === 3 && selectedSlot && service ? <>
      {quoteError ? <p className="bc-alert" role="alert">{quoteError}</p> : null}
      {quote && quote.discountPercent>0 ? <p className="bc-quiet">已套用會員優惠</p> : null}
      <div className="bc-summary"><h3>{service.name}</h3><p>{dateTime(selectedSlot.starts_at)}</p><p>{selectedSlot.staff_name} · {service.duration_minutes} 分鐘</p><p>{snapshot.branches.find((branch) => branch.id === branchId)?.name}</p><p><strong>{appointment ? currency(appointment.price) : quote ? currency(quote.price) : "正在確認金額…"}</strong></p></div>
      {appointment ? <label className="bc-field">改期原因<input maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="調整行程" value={reason} /></label> : null}
      <div className="bc-actions"><Button className="bc-button" disabled={pending || (!appointment && !quote)} onClick={() => void confirm()}>{pending ? "處理中…" : appointment ? "確認改期" : "確認預約"}</Button><button className="bc-link" disabled={pending} onClick={() => setStep(2)} type="button">重新選擇</button></div>
      <details className="bc-rule"><summary>取消規則</summary><p>{snapshot.policies.find((policy) => policy.branch_id === branchId)?.cancellation_copy ?? "取消前請與店家確認。"}</p></details>
    </> : null}
  </section>;
}
