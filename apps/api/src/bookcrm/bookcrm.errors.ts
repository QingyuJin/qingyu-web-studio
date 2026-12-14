import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";

export function bookCrmDatabaseError(error: unknown): Error {
  const row = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = String(row.code ?? "UNKNOWN");
  const detail = String(row.message ?? "DATABASE_ERROR");
  if (code === "42501") return new ForbiddenException({ code: "BOOKCRM_ACCESS_DENIED", message: "你無法操作這筆預約。" });
  if (code === "23P01") {
    return new ConflictException({ code: "BOOKCRM_SLOT_UNAVAILABLE", message: "這個時段剛被預約了，或人員正在休息。請選其他時間。" });
  }
  if (code === "23505") return new ConflictException({ code: "BOOKCRM_RECORD_EXISTS", message: "這筆資料已存在，請重新整理後查看。" });
  if (code === "P0002" || code === "23503") return new NotFoundException({ code: "BOOKCRM_RECORD_NOT_FOUND", message: "找不到這筆資料，請重新整理。" });
  if (code === "22023") {
    const messages: Record<string, string> = {
      BOOKCRM_INVALID_STATUS_TRANSITION: "這筆預約的狀態已改變，請重新整理。",
      BOOKCRM_STAFF_CANNOT_PROVIDE_SERVICE: "這位人員無法提供所選服務。",
      BOOKCRM_BOOKING_POLICY_DENIED: "這個時間不在可預約範圍內。",
      BOOKCRM_SERVICE_NOT_ONLINE_BOOKABLE: "這項服務請由店家協助預約。",
      BOOKCRM_APPOINTMENT_NOT_RESCHEDULABLE: "這筆預約目前無法改期。",
      BOOKCRM_APPOINTMENT_NOT_CANCELLABLE: "這筆預約目前無法取消。",
      BOOKCRM_INVALID_REFUND_AMOUNT: "退款金額超過可退餘額。",
      BOOKCRM_PAYMENT_NOT_REFUNDABLE: "這筆款項目前無法退款。",
      BOOKCRM_INVALID_PAYMENT_AMOUNT: "請輸入正確的收款金額。",
      BOOKCRM_PAYMENT_EXCEEDS_BALANCE:"收款金額超過待收餘額。",
      BOOKCRM_POINTS_INSUFFICIENT:"剩餘點數不足。",
      BOOKCRM_PACKAGE_INSUFFICIENT:"剩餘套票次數不足。",
      BOOKCRM_CONTACT_MISSING:"請先設定顧客的聯絡方式。",
    };
    return new BadRequestException({ code: detail.startsWith("BOOKCRM_") ? detail : "BOOKCRM_INVALID_INPUT", message: messages[detail] ?? "資料需要再確認，請檢查後重試。" });
  }
  return new ServiceUnavailableException({ code: "BOOKCRM_DATABASE_UNAVAILABLE", message: "資料服務暫時無法使用，這次操作尚未完成。" });
}
