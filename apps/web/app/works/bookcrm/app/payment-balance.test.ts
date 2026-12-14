import { describe, expect, it } from "vitest";
import { paymentBalance } from "./payment-balance";
import type { Snapshot } from "./types";

const payment = (id: string, amount: number, status = "paid", appointment_id = "appointment"): Snapshot["payments"][number] => ({ id, amount, status, appointment_id, provider: "onsite", provider_mode: "test", transaction_id: id, paid_at: "2026-08-27T05:00:00Z" });
const refund = (payment_id: string, amount: number, status = "succeeded"): Snapshot["refunds"][number] => ({ id: "refund", payment_id, amount, status, reason: "更正", refunded_at: "2026-08-27T05:01:00Z" });
const appointment = { id: "appointment", price: 1880, package_redeemed: false };

describe("BookCRM settlement balance", () => {
  it("does not request cash after package redemption", () => {
    expect(paymentBalance({ ...appointment, package_redeemed: true }, [], [])).toBe(0);
  });
  it("keeps a partial cash payment as a cash balance", () => {
    expect(paymentBalance(appointment, [payment("cash", 500)], [])).toBe(1380);
  });
  it("adds only successful refunds back to the amount due", () => {
    expect(paymentBalance(appointment, [payment("cash", 1880, "partially_refunded")], [refund("cash", 500), refund("cash", 100, "failed")])).toBe(500);
  });
  it("ignores unrelated appointments and pending payments", () => {
    expect(paymentBalance(appointment, [payment("foreign", 1880, "paid", "other"), payment("pending", 1880, "pending")], [refund("foreign", 500)])).toBe(1880);
  });
  it("never presents a negative outstanding balance", () => {
    expect(paymentBalance(appointment, [payment("cash", 2000)], [])).toBe(0);
  });
});
