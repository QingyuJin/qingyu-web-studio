import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync,writeFileSync } from "node:fs";

// Creates only isolated, fictional demo tenants. No real accounts, money or
// outbound messages. Cookies are held in memory and are never printed/saved.
const origin=process.argv[2]??"https://www.qingyuweb.com";
const base=new URL("/api/bookcrm/",origin);
let passed=0;
function check(condition,label){assert.ok(condition,label);console.log(`PASS ${++passed} ${label}`);}
function session(){
  let cookie="";
  return {async request(path,{method="GET",body,role="customer",expected=200,headers={}}={}){
    const response=await fetch(new URL(path,base),{method,headers:{origin,"x-bookcrm-role":role,...(cookie?{cookie}:{}),...(body?{"content-type":"application/json"}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000),redirect:"manual"});
    const text=await response.text();
    assert.equal(response.status,expected,`${method} ${path} status ${response.status}: ${text.slice(0,300)}`);
    const setCookie=response.headers.getSetCookie().find((item)=>/^bookcrm_demo_token=[^;]/.test(item));
    if(setCookie){cookie=setCookie.split(";")[0];check(/HttpOnly/i.test(setCookie)&&/SameSite=Lax/i.test(setCookie)&&(!origin.startsWith("https:")||/Secure/i.test(setCookie)),"secure HttpOnly sandbox cookie");}
    return text?JSON.parse(text):null;
  }};
}
const first=session(), second=session(), anonymous=session();
await anonymous.request("bookcrm/demo/session",{expected:401});check(true,"missing session denied");
await anonymous.request("bookcrm/demo/sandboxes",{method:"POST",expected:403,headers:{origin:"https://untrusted.example","sec-fetch-site":"cross-site"}});check(true,"cross-site creation denied");
const a=await first.request("bookcrm/demo/sandboxes",{method:"POST",expected:201});
const b=await second.request("bookcrm/demo/sandboxes",{method:"POST",expected:201});
check(a.organizationId!==b.organizationId,"sessions have independent tenants");
check(!a.token&&!b.token,"demo bearer token absent from JSON");
const route=`organizations/${a.organizationId}/bookcrm/`;
let customer=await first.request(`${route}snapshot`);
const manager=await first.request(`${route}snapshot`,{role:"manager"});
check(manager.customerCount===150&&manager.branches.length===2&&manager.staff.length===8&&manager.services.length===20,"persistent MORI seed counts");
check(customer.customers.length===1&&customer.customerNotes.length===0&&customer.analytics===null,"customer response is privacy-scoped");
await second.request(`${route}snapshot`,{expected:403});check(true,"cross-tenant IDOR denied");
await anonymous.request(`${route}snapshot`,{role:"admin",expected:401});check(true,"role header without authentication denied");
const staff=await first.request(`${route}snapshot`,{role:"staff"});
check(staff.analytics===null&&staff.auditLogs.length===0&&staff.appointments.every((item)=>item.staff_id===staff.currentStaffId),"staff sees own appointments without full revenue");
const service=customer.services.find((item)=>item.name==="深層淨膚管理");
const amy=customer.staff.find((item)=>item.display_name==="Amy");
const branch=customer.branches.find((item)=>item.code==="TAINAN");
let day=new Date(`${new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())}T12:00:00+08:00`);
do{day=new Date(day.getTime()+86400000);}while(day.getUTCDay()!==5);
let date=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(day);
const availability=()=>first.request(`${route}availability?${new URLSearchParams({branchId:branch.id,staffId:amy.id,serviceId:service.id,date})}`);
let slots=await availability();
let slot=slots.find((item)=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit"}).format(new Date(item.starts_at))==="15:00");
if(!slot){day=new Date(day.getTime()+7*86400000);date=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(day);slots=await availability();slot=slots.find((item)=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit"}).format(new Date(item.starts_at))==="15:00");}
check(Boolean(slot),"backend offers Friday 15:00 Amy");
const input={branchId:branch.id,staffId:amy.id,serviceId:service.id,startsAt:slot.starts_at,source:"web",idempotencyKey:randomUUID()};
const booked=await first.request(`${route}appointments`,{method:"POST",body:input,expected:201});
const retry=await first.request(`${route}appointments`,{method:"POST",body:input,expected:201});
check(booked.appointmentId===retry.appointmentId&&retry.idempotent,"idempotent booking retry");
await first.request(`${route}appointments`,{method:"POST",body:{...input,idempotencyKey:randomUUID()},expected:409});check(true,"overlapping request rejected");
await first.request(`${route}appointments/${booked.appointmentId}/status`,{method:"POST",body:{status:"completed"},expected:403});check(true,"customer cannot complete service");
const before=await first.request(`${route}snapshot`);
const beforeManager=await first.request(`${route}snapshot`,{role:"manager"});
check(beforeManager.appointments.some((item)=>item.id===booked.appointmentId),"new booking appears in manager workspace");
const basePoints=Number(before.customerStats[0].points);
const balance=(snapshot)=>snapshot.packageTransactions.reduce((sum,item)=>sum+Number(item.quantity_delta),0);
const packageBefore=balance(before);
for(const status of ["checked_in","in_service","completed"]){await first.request(`${route}appointments/${booked.appointmentId}/status`,{method:"POST",role:"staff",body:{status},expected:201});check(true,`lifecycle ${status}`);}
customer=await first.request(`${route}snapshot`);
const afterManager=await first.request(`${route}snapshot`,{role:"manager"});
check(customer.appointments.find((item)=>item.id===booked.appointmentId)?.status==="completed","completion persisted after fresh read");
check(balance(customer)===packageBefore-1,"package ledger deducts exactly one");
check(Number(customer.customerStats[0].points)===basePoints+188,"points ledger increases by 188");
check(Boolean(customer.customers[0].last_visit_at)&&Boolean(customer.customers[0].suggested_return_at),"CRM visit and next recommendation updated");
check(Number(afterManager.analytics.completed)===Number(beforeManager.analytics.completed)+1&&Number(afterManager.analytics.completedValue)===Number(beforeManager.analytics.completedValue)+1880,"database analytics changes with service completion");
await first.request(`${route}appointments/${booked.appointmentId}/status`,{method:"POST",role:"staff",body:{status:"completed"},expected:400});check(true,"duplicate completion denied");
const refreshed=await first.request(`${route}snapshot`);
check(balance(refreshed)===balance(customer)&&Number(refreshed.customerStats[0].points)===Number(customer.customerStats[0].points),"refresh preserves ledgers without double deduction");
const owner=await first.request(`${route}snapshot`,{role:"admin"});
check(owner.auditLogs.some((log)=>log.action.includes("complet")),"completion audit exists");
check(owner.notificationJobs.every((job)=>job.status!=="sent"),"sandbox never claims external notification success");
// Two independent HTTP requests enter the database concurrently for one slot.
const remainingSlots=await availability();
const raceSlot=remainingSlots.find((item)=>item.staff_id===amy.id);
check(Boolean(raceSlot),"another slot is available for concurrent requests");
const raceInput={...input,startsAt:raceSlot.starts_at};
const outcomes=await Promise.allSettled([0,1].map(()=>first.request(`${route}appointments`,{method:"POST",body:{...raceInput,idempotencyKey:randomUUID()},expected:201})));
const winners=outcomes.filter((outcome)=>outcome.status==="fulfilled");
const losers=outcomes.filter((outcome)=>outcome.status==="rejected");
check(winners.length===1&&losers.length===1&&String(losers[0].reason).includes("status 409"),"concurrent booking has exactly one winner and one conflict");
await first.request(`${route}appointments/${winners[0].value.appointmentId}/cancel`,{method:"POST",body:{reason:"併發驗收完成，釋出體驗時段"},expected:201});
const report={testedAt:new Date().toISOString(),origin,passed,organizationId:a.organizationId,otherOrganizationId:b.organizationId,appointmentId:booked.appointmentId,startsAt:slot.starts_at,pointsBefore:basePoints,pointsAfter:Number(customer.customerStats[0].points),packageBefore,packageAfter:balance(customer)};
mkdirSync("outputs/bookcrm",{recursive:true});writeFileSync("outputs/bookcrm/http-acceptance.json",JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
