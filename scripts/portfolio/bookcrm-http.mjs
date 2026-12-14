import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { writeFile } from "node:fs/promises"

// This script deliberately cannot target a deployed workspace.
const origin = "http://127.0.0.1:5173"
const base = origin + "/api/bookcrm/"
const checks = []
function check(condition, label) {
  assert.ok(condition, label)
  checks.push(label)
  console.log("PASS", label)
}
async function request(path, { cookie, role = "customer", method = "GET", body, expected = [200] } = {}) {
  const response = await fetch(base + path, {
    method, redirect: "manual", signal: AbortSignal.timeout(60000),
    headers: { origin, "x-bookcrm-role": role, ...(cookie ? {cookie} : {}), ...(body ? {"content-type":"application/json"} : {}) },
    ...(body ? {body:JSON.stringify(body)} : {}),
  })
  const payload = await response.json()
  assert.ok(expected.includes(response.status), method+" "+path+" returned "+response.status+" "+(payload.error?.code ?? ""))
  const cookies = response.headers.getSetCookie()
  const readCookie = key => cookies.find(v => v.startsWith(key+"=") && /HttpOnly/i.test(v))?.split(";")[0]
  return { payload, status: response.status, token: readCookie("bookcrm_demo_token"), control: readCookie("bookcrm_demo_control") }
}

const sandbox = await request("bookcrm/demo/sandboxes", {method:"POST", expected:[201]})
check(sandbox.control && sandbox.token && !sandbox.payload.control && !sandbox.payload.token,
  "Role credentials and the separate launcher are HttpOnly")
const prefix = "organizations/"+sandbox.payload.organizationId+"/bookcrm/"
async function issue(role, seat = "A") {
  const result = await request("bookcrm/demo/perspective", {
    cookie:sandbox.control, method:"POST", body:{role,seat}, expected:[201],
  })
  assert.ok(result.token && !result.control && !result.payload.token)
  return actor(role, result.token)
}
function actor(role, cookie) {
  return async (route, body, expected = body ? [201] : [200], method = body ? "POST" : "GET") => {
    return request(prefix + route, {role,cookie,body,expected,method})
  }
}
const a = actor("customer", sandbox.token)
const b = await issue("customer","B")
const staff = await issue("staff")
const manager = await issue("manager")
await request("bookcrm/demo/perspective", {cookie:sandbox.token, method:"POST",body:{role:"staff"},expected:[403]})
await request(prefix+"snapshot", {cookie:sandbox.token,role:"manager",expected:[403]})
await request("organizations/"+randomUUID()+"/bookcrm/snapshot", {cookie:sandbox.token,expected:[403]})
check(true, "A customer cookie cannot launch roles, forge a manager header or access another workspace")

const initial = (await a("snapshot")).payload
const second = (await b("snapshot")).payload
check(initial.currentCustomerId !== second.currentCustomerId && second.customers.length === 1 &&
  initial.customers.length === 1 && !initial.customerNotes.length && !initial.analytics,
  "Two distinct customers share a store and have separate CRM records")
const booking = {
  branchId:initial.branches.find(row=>row.code==="TAINAN").id,
  staffId:initial.staff.find(row=>row.display_name==="Amy").id,
  serviceId:initial.services.find(row=>row.name==="深層淨膚管理").id,
}
const day = new Date(Date.now() + 15 * 86400000)
while(day.getUTCDay() !== 5) day.setUTCDate(day.getUTCDate()+1)
const slots = async () => (await a("availability?"+new URLSearchParams({...booking,date:day.toISOString().slice(0,10)}))).payload
const time = (await slots())[0].starts_at
const input = () => ({...booking, startsAt:time, idempotencyKey:randomUUID()})
const attempts = [input(), input()]
const race = await Promise.all([a,b].map((person,i)=>person("appointments",attempts[i],[201,409])))
const win = race.findIndex(x=>x.status===201)
check(win >= 0 && race[1-win].status===409 && race[1-win].payload.error?.code==="BOOKCRM_SLOT_UNAVAILABLE",
  "Two customers request one slot concurrently and receive 201 / 409")
const winner = [a,b][win]
const loser = [a,b][1-win]
const id = race[win].payload.appointmentId
const route = "appointments/"+id
const replay = (await winner("appointments", attempts[win])).payload
check(replay.appointmentId === id && replay.idempotent, "A booking retry returns the original appointment")
const otherView = (await loser("snapshot")).payload
await loser(route+"/cancel",{reason:"not the owner"},[403])
await winner(route+"/status",{status:"completed"},[403])
check(!otherView.appointments.some(row=>row.id===id) && !otherView.appointmentHistory.some(row=>row.appointment_id===id),
  "Another customer cannot read or cancel the appointment and the owner cannot redeem it")
const moved = (await slots()).at(-1).starts_at
await staff(route,{staffId:booking.staffId,startsAt:moved,reason:"顧客要求改期"},[200],"PATCH")
check((await slots()).some(row=>row.starts_at===time),"Staff rescheduling releases the original time")
await winner(route+"/cancel",{reason:"測試釋出"})
check((await slots()).some(row=>row.starts_at===moved),"Cancellation releases the new time")

const booked = (await a("appointments", input())).payload.appointmentId
const path = "appointments/"+booked+"/status"
for(const status of ["checked_in","in_service"]) await staff(path,{status})
const retries = await Promise.all([0,1].map(()=>staff(path,{status:"completed"},[201,400])))
check(retries.filter(x=>x.status===201 && x.payload.packageUsed).length===1 &&
  retries.some(x=>x.payload.error?.code==="BOOKCRM_INVALID_STATUS_TRANSITION"),
  "Concurrent completion retries produce one settlement and one rejected transition")
const end = (await a("snapshot")).payload
const balance = view => view.packageTransactions.reduce((n,t)=>n+Number(t.quantity_delta),0)
check(balance(end) === balance(initial)-1 && end.packageTransactions.filter(row=>row.appointment_id===booked).length===1,
  "A fresh read confirms one package debit")
const log = (await manager("snapshot")).payload
const actions = log.appointmentHistory.filter(row=>row.appointment_id===booked)
check(log.appointments.some(row=>row.id===booked && row.package_redeemed && row.status==="completed") &&
  actions.filter(row=>row.to_status==="completed" && row.actor_type==="staff").length===1 &&
  log.appointmentHistory.some(row=>row.appointment_id===id && row.action==="rescheduled"),
  "Manager sees both the rescheduling audit and the staff completion on matching appointment IDs")
await writeFile("docs/bookcrm-http.json",JSON.stringify({
  capturedAt:new Date().toISOString(),origin,checks,
  race:race.map(row=>row.status),completion:retries.map(row=>row.status),
  packageBefore:balance(initial),packageAfter:balance(end),history:actions.map(row=>[row.actor_type,row.to_status]),
},null,2)+"\n")
