import type { Appointment, Snapshot } from "./types";

export function paymentBalance(
  appointment: Pick<Appointment, "id" | "price" | "package_redeemed">,
  payments: Snapshot["payments"],
  refunds: Snapshot["refunds"],
) {
  if (appointment.package_redeemed) return 0;
  const collected = payments.filter((payment) => payment.appointment_id === appointment.id && ["paid", "refunded", "partially_refunded"].includes(payment.status));
  const refunded = refunds.filter((refund) => refund.status === "succeeded" && collected.some((payment) => payment.id === refund.payment_id));
  return Math.max(0, Number(appointment.price) - collected.reduce((sum, payment) => sum + Number(payment.amount), 0) + refunded.reduce((sum, refund) => sum + Number(refund.amount), 0));
}
