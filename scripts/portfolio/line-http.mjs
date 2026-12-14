import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { request } from "playwright"

const origin = "http://127.0.0.1:5173"
const api = await request.newContext({ baseURL: origin, extraHTTPHeaders: { origin }, timeout: 60000 })
const checks = []
async function call(path, data, status = data === undefined ? 200 : 201, headers = {}) {
  const response = await api.fetch("/api/quoteflow/" + path, {
    method: data === undefined ? "GET" : "POST", data, maxRedirects: 0,
    headers: { "content-type": "application/json", ...headers },
  })
  const body = await response.json()
  assert.equal(response.status(), status, [path, response.status(), body.error?.message].join(" "))
  return body
}
function check(condition, label) {
  assert.ok(condition, label)
  checks.push(label)
  console.log("PASS", label)
}

try {
  const session = await call("quoteflow/demo/sandboxes", {})
  const base = `organizations/${session.organization_id}/quoteflow/`
  const path = base + "line/"
  const list = () => call(path + "cases")
  const sample = sample => call(path + "sample", { sample })
  const send = ({raw, signature}, status = 200) => call(path + "webhook", raw, status, { "x-line-signature": signature })

  const a = await sample("A")
  await send({ ...a, raw: JSON.stringify(JSON.parse(a.raw)) }, 401)
  await send({ ...a, signature: "invalid" }, 401)
  await call(path + "webhook", a.raw, 401)
  check((await list()).length === 0, "Bad, absent and reserialized signatures leave an empty queue")
  const denied = await call(path + "cases", undefined, 403, { "x-quoteflow-role": "admin" })
  const foreign = await call("organizations/00000000-0000-4000-8000-000000000000/quoteflow/line/cases", undefined, 403)
  check(denied.error && foreign.error, "Wrong role and wrong workspace rejected")
  const race = await Promise.all([send(a), send(await sample("redelivery"))])
  check(race[0].inserted + race[1].inserted === 1, "Concurrent delivery and redelivery insert once")
  await send(await sample("B"))
  const [first, second, ...rest] = await list()
  check(rest.length === 0 && first.event_id !== second.event_id && first.message === second.message,
    "Identical text with distinct event IDs produces two inquiries")
  const eventId = first.event_id
  const review = { customer: "Maple Demo", quantity: 6 }
  await call(path + "retry", { eventId }, 409)
  await call(path + "approve", { eventId, review: { ...review, customer: " " } }, 400)
  check(first.state === "pending" && !first.quote_id && (await list()).every(row => !row.quote_id),
    "Incomplete review and premature retry create no drafts")

  const failed = await call(path + "approve", { eventId, review, simulateFailure: true })
  const [stored] = await list()
  check(failed.state === "failed" && stored.state === "failed" && stored.review.customer === review.customer
    && !stored.quote_id && stored.error_code === "DEMO_FAILURE", "Failure retained with approved data")
  const retries = await Promise.all([call(path + "retry", {eventId}), call(path + "retry", {eventId})])
  check(retries[0].quote_id && retries[0].quote_id === retries[1].quote_id, "Concurrent retries return one draft")
  const approval = { eventId: second.event_id, review }
  const approvals = await Promise.all([call(path + "approve", approval), call(path + "approve", approval)])
  check(approvals[0].quote_id && approvals[0].quote_id === approvals[1].quote_id
    && approvals[0].quote_id !== retries[0].quote_id, "Two concurrent approvals create one distinct draft for B")
  const duplicate = await send(a)
  const after = await list()
  check(!duplicate.inserted && after.length === 2 && after[0].attempts === 2 && after[1].attempts === 1,
    "Redelivery after approval preserves attempts and both links")
  for (const row of after) {
    const { quote, versions, shares, deliveries } = await call(base + "quotes/" + row.quote_id)
    const snapshot = versions[0].snapshot
    check(quote.status === "draft" && versions.length === 1 && !shares.length && !deliveries.length
      && snapshot.customer.name === review.customer && snapshot.items[0].quantity === review.quantity,
      "QuoteFlow draft " + row.event_id.slice(-1) + " has reviewed data, one version and no sends")
  }
  const snapshot = await call(base + "snapshot?search=LINE&status=draft")
  check(snapshot.total === 2, "Exactly two LINE draft quotes in this workspace")
  const fresh = await call("quoteflow/demo/sandboxes", {})
  const newBase = `organizations/${fresh.organization_id}/quoteflow/`
  const next = newBase + "line/"
  check(fresh.organization_id !== session.organization_id && !(await call(next + "cases")).length,
    "Starting a new workspace leaves the inbox empty")
  await call(next + "webhook", a.raw, 401, { "x-line-signature": a.signature })
  check(!(await call(next + "cases")).length, "The old workspace signature is rejected before intake")
  const signed = await call(next + "sample", { sample: "A" })
  const saved = await call(next + "webhook", signed.raw, 200, { "x-line-signature": signed.signature })
  const [newRow] = await call(next + "cases")
  const newDraft = await call(next + "approve", {
    eventId: newRow.event_id, review: { customer: "Cedar Demo", quantity: 3 },
  })
  check(signed.raw === a.raw && saved.inserted === 1 && newRow.state === "pending" &&
    newDraft.quote_id && after.every(row => row.quote_id !== newDraft.quote_id) &&
    (await call(newBase + "snapshot?search=LINE&status=draft")).total === 1,
    "The same event ID signed in the new workspace creates its own draft after approval")
  await writeFile("docs/line-http.json", JSON.stringify({origin, checks}, null, 2) + "\n")
} finally {
  await api.dispose()
}
