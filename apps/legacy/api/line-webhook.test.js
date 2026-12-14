import crypto from "node:crypto"
import { Readable } from "node:stream"
import { afterEach, expect, it, vi } from "vitest"
import handler from "./line-webhook"

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it("only verifies the original byte stream and never reconstructs parsed JSON", async () => {
  vi.stubEnv("LINE_CHANNEL_SECRET", "offline-fixture")
  vi.stubEnv("OPENAI_API_KEY", "")
  vi.stubEnv("LINE_CHANNEL_ACCESS_TOKEN", "")
  vi.stubGlobal("fetch", vi.fn())
  const raw = Buffer.from('{ "events": [] }\n')
  const signature = crypto.createHmac("sha256", "offline-fixture").update(raw).digest("base64")
  const request = async (req) => {
    req.method = "POST"
    req.headers = { "x-line-signature": signature }
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
    await handler(req, res)
    return res.status.mock.calls[0][0]
  }
  expect(await request(Readable.from([raw]))).toBe(200)
  expect(await request({ body: JSON.parse(raw) })).toBe(401)
  expect(await request({ body: Buffer.from(raw.toString().trim()) })).toBe(401)
  expect(fetch).not.toHaveBeenCalled()
})
