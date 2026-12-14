"use client";

import { useState } from "react";
import { Button } from "@qingyu/ui";
import type { WorkspaceProps } from "./bookcrm-client";
import { bookCrmApi,currency,dateTime,type Appointment,type Snapshot } from "./types";
import { paymentBalance } from "./payment-balance";

export function PaymentRecords(props:WorkspaceProps & {appointment:Appointment}) {
  const {snapshot,appointment,role}=props;
  const payments=snapshot.payments.filter((item)=>item.appointment_id===appointment.id);
  const refunds=snapshot.refunds.filter((item)=>payments.some((payment)=>payment.id===item.payment_id));
  const balance=paymentBalance(appointment,payments,refunds);
  const canManage=role==="manager"||role==="admin";
  return <details className="bc-detail"><summary>收退款紀錄</summary>
    {appointment.package_redeemed?<p className="bc-muted">已使用套票，這次服務無需再收款。</p>:null}
    {payments.length?payments.map((payment)=><div className="bc-row" key={payment.id}>
      <div className="bc-between"><strong>{currency(payment.amount)}</strong><span className="bc-muted">{payment.provider==="onsite"?"現場收款":payment.provider}{payment.provider_mode==="test"?"・體驗記帳":""}</span></div>
      <p className="bc-quiet">{dateTime(payment.paid_at)} · {payment.status==="paid"?"已記錄收款":payment.status==="refunded"?"已全額退款":payment.status==="partially_refunded"?"部分退款":"等待付款"}</p>
      {refunds.filter((item)=>item.payment_id===payment.id).map((refund)=><p className="bc-muted" key={refund.id}>退款 {currency(refund.amount)} · {refund.reason} · {refund.status==="succeeded"?"已記錄":"處理中"}</p>)}
      {canManage && payment.provider==="onsite" && payment.status!=="refunded"?<RefundForm {...props} payment={payment}/>:null}
    </div>):<p className="bc-muted">尚無收款紀錄。</p>}
    {canManage && balance>0 && appointment.status!=="cancelled"?<OnsiteForm {...props} balance={balance}/>:null}
  </details>;
}

function OnsiteForm({appointment,balance,snapshot,organizationId,role,live,runAction,pending}:WorkspaceProps & {appointment:Appointment;balance:number}) {
  const [amount,setAmount]=useState(balance);
  const [confirmed,setConfirmed]=useState(false);
  return <form onSubmit={(event)=>{event.preventDefault();void runAction(`payment-${appointment.id}`,async()=>{
    await bookCrmApi(`organizations/${organizationId}/bookcrm/appointments/${appointment.id}/payments`,role,live,{method:"POST",body:JSON.stringify({amount})});
    setConfirmed(false);return "收款紀錄已保存。";
  });}}>
    <p className="bc-muted">待收 {currency(balance)}。{snapshot.kind==="demo"?"體驗記帳，不會扣款。":"請在實際收到款項後記錄。"}</p>
    <label className="bc-field">收款金額<input type="number" min="1" max={balance} value={amount} onChange={(event)=>setAmount(Number(event.target.value))} required/></label>
    <label className="bc-check"><input type="checkbox" checked={confirmed} onChange={(event)=>setConfirmed(event.target.checked)} required/>確認已收到現場款項</label>
    <Button className="bc-button" disabled={pending||!confirmed} type="submit">記錄收款</Button>
  </form>;
}

function RefundForm({payment,snapshot,organizationId,role,live,runAction,pending}:WorkspaceProps & {payment:Snapshot["payments"][number]}) {
  const remaining=Number(payment.amount)-snapshot.refunds.filter((item)=>item.payment_id===payment.id&&item.status==="succeeded").reduce((sum,item)=>sum+Number(item.amount),0);
  const [amount,setAmount]=useState(remaining);
  const [reason,setReason]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  return <details className="bc-detail"><summary>記錄退款</summary><form onSubmit={(event)=>{event.preventDefault();void runAction(`refund-${payment.id}`,async()=>{
    await bookCrmApi(`organizations/${organizationId}/bookcrm/payments/${payment.id}/refunds`,role,live,{method:"POST",body:JSON.stringify({amount,reason})});
    setConfirmed(false);return "退款紀錄已保存，原收款仍保留。";
  });}}>
    <label className="bc-field">退款金額<input type="number" min="1" max={remaining} required value={amount} onChange={(event)=>setAmount(Number(event.target.value))}/></label>
    <label className="bc-field">原因<input maxLength={500} value={reason} onChange={(event)=>setReason(event.target.value)} required/></label>
    <label className="bc-check"><input type="checkbox" checked={confirmed} onChange={(event)=>setConfirmed(event.target.checked)} required/>確認已退還現場款項</label>
    <Button className="bc-button" disabled={pending||!confirmed} type="submit">保存退款</Button>
  </form></details>;
}
