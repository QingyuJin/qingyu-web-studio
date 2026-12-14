/** Provider callbacks must be verified by the selected adapter before marking money as paid. */
export interface PaymentAdapter {
  readonly provider: "stripe" | "ecpay" | "newebpay";
  readonly mode: "test" | "live";
  createDeposit(input: { organizationId: string; appointmentId: string; amount: number; currency: "TWD" }): Promise<{
    transactionId: string;
    checkoutUrl: string;
  }>;
  verifyCallback(rawBody: Uint8Array, headers: Readonly<Record<string, string>>): Promise<{
    transactionId: string;
    amount: number;
    currency: "TWD";
    status: "paid" | "failed";
  }>;
  refund(input: { transactionId: string; amount: number; reason: string }): Promise<{
    refundId: string;
    status: "pending" | "succeeded" | "failed";
  }>;
}

// No unverified callback endpoint is exposed. Until a provider adapter is configured,
// deposit-required online bookings are explicitly unavailable; onsite collection is recorded separately.
export const onlinePaymentConfigured = false;
