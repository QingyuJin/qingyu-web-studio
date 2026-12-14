import { timingSafeEqual } from "node:crypto";
import { Controller, Get, Headers, Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import type { ApiEnvironment } from "@qingyu/config/api";
import { API_ENVIRONMENT } from "../environment.js";
import { BookCrmRepository } from "./bookcrm.repository.js";
import { bookCrmDatabaseError } from "./bookcrm.errors.js";

interface NotificationJob {
  id: string;
  organization_id: string;
  appointment_id: string | null;
  channel: "email" | "line";
  template: string;
  recipient: string | null;
}

export interface DeliveryAdapter {
  readonly name: string;
  send(recipient: string, text: string, idempotencyKey: string): Promise<string>;
}

export class ResendDeliveryAdapter implements DeliveryAdapter {
  readonly name = "resend";
  constructor(private readonly apiKey: string, private readonly from: string) {}
  async send(recipient: string, text: string, idempotencyKey: string): Promise<string> {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json", "idempotency-key": idempotencyKey },
      body: JSON.stringify({ from: this.from, to: [recipient], subject: "預約通知", text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`EMAIL_PROVIDER_${response.status}`);
    const payload = await response.json() as { id?: string };
    if (!payload.id) throw new Error("EMAIL_PROVIDER_INVALID_RESPONSE");
    return payload.id;
  }
}

export class LineDeliveryAdapter implements DeliveryAdapter {
  readonly name = "line";
  constructor(private readonly token: string) {}
  async send(recipient: string, text: string, idempotencyKey: string): Promise<string> {
    const response = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json", "x-line-retry-key": idempotencyKey },
      body: JSON.stringify({ to: recipient, messages: [{ type: "text", text }] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 409 && response.headers.get("x-line-accepted-request-id")) return response.headers.get("x-line-accepted-request-id") as string;
    if (!response.ok) throw new Error(`LINE_PROVIDER_${response.status}`);
    const requestId = response.headers.get("x-line-request-id");
    if (!requestId) throw new Error("LINE_PROVIDER_INVALID_RESPONSE");
    return requestId;
  }
}

@Injectable()
export class BookCrmNotifications {
  constructor(private readonly repository: BookCrmRepository, @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment) {}

  authorize(header: string | undefined): void {
    const secret = this.environment.BOOKCRM_CRON_SECRET ?? this.environment.CRON_SECRET;
    if (!secret) throw new ServiceUnavailableException({ code: "BOOKCRM_SCHEDULER_NOT_CONNECTED", message: "排程尚未連接。" });
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(header ?? "");
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new UnauthorizedException();
  }

  async run() {
    const database = this.repository.database;
    const scheduled = await database.rpc("bookcrm_schedule_reminders");
    if (scheduled.error) throw bookCrmDatabaseError(scheduled.error);
    const claimed = await database.rpc("bookcrm_claim_notification_jobs", { batch_size: 6 });
    if (claimed.error) throw bookCrmDatabaseError(claimed.error);
    const jobs = (claimed.data ?? []) as NotificationJob[];
    let sent = 0;
    let failed = 0;
    const deliver=async(job:NotificationJob)=>{
      let adapter: DeliveryAdapter | null = null;
      try {
        const sandbox = await database.from("bookcrm_demo_sandboxes").select("id").eq("organization_id", job.organization_id).maybeSingle();
        if (sandbox.error) throw bookCrmDatabaseError(sandbox.error);
        if (sandbox.data) {
          const finished = await database.rpc("bookcrm_finish_notification_job", {
            target_job_id: job.id, target_status: "cancelled", target_provider: null,
            target_provider_message_id: null, target_error: "SANDBOX_EXTERNAL_DELIVERY_DISABLED",
          });
          if (finished.error) throw bookCrmDatabaseError(finished.error);
          return;
        }
        if (!job.recipient) throw new Error("RECIPIENT_MISSING");
        if (job.channel === "email" && this.environment.RESEND_API_KEY && this.environment.EMAIL_FROM) {
          adapter = new ResendDeliveryAdapter(this.environment.RESEND_API_KEY, this.environment.EMAIL_FROM);
        }
        if (job.channel === "line" && this.environment.LINE_CHANNEL_ACCESS_TOKEN) {
          adapter = new LineDeliveryAdapter(this.environment.LINE_CHANNEL_ACCESS_TOKEN);
        }
        if (!adapter) throw new Error("PROVIDER_NOT_CONNECTED");
        const appointment = job.appointment_id
          ? await database.from("bookcrm_appointments").select("starts_at,status").eq("organization_id", job.organization_id).eq("id", job.appointment_id).maybeSingle()
          : { data: null, error: null };
        if (appointment.error) throw bookCrmDatabaseError(appointment.error);
        if(job.template==="appointment_reminder" && (!appointment.data || !["pending","confirmed"].includes(String(appointment.data.status)))) {
          const cancelled=await database.rpc("bookcrm_finish_notification_job",{target_job_id:job.id,target_status:"cancelled",target_provider:null,target_provider_message_id:null,target_error:"APPOINTMENT_CLOSED"});
          if(cancelled.error) throw bookCrmDatabaseError(cancelled.error);
          return;
        }
        const time = appointment.data ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Taipei" }).format(new Date(String(appointment.data.starts_at))) : "";
        const title = job.template === "revisit_reminder" ? "是時候安排下一次照顧了。" : job.template === "appointment_reminder" ? "提醒你即將到來的預約。" : "你的預約已更新。";
        const providerId = await adapter.send(job.recipient, `${title}${time ? `\n時間：${time}` : ""}\n如需調整，請聯絡店家。`, job.id);
        const finished = await database.rpc("bookcrm_finish_notification_job", {
          target_job_id: job.id, target_status: "sent", target_provider: adapter.name,
          target_provider_message_id: providerId, target_error: null,
        });
        if (finished.error) throw bookCrmDatabaseError(finished.error);
        sent++;
      } catch (error) {
        failed++;
        const finished = await database.rpc("bookcrm_finish_notification_job", {
          target_job_id: job.id, target_status: "failed", target_provider: adapter?.name ?? null,
          target_provider_message_id: null,
          target_error: error instanceof Error ? error.message.slice(0,120) : "DELIVERY_FAILED",
        });
        if (finished.error) throw bookCrmDatabaseError(finished.error);
      }
    }
    for(let offset=0;offset<jobs.length;offset+=2) await Promise.all(jobs.slice(offset,offset+2).map(deliver));
    return { scheduled: Number(scheduled.data), processed: jobs.length, sent, failed };
  }
}

@Controller("bookcrm/jobs")
export class BookCrmJobsController {
  constructor(private readonly notifications: BookCrmNotifications) {}
  @Get("reminders")
  run(@Headers("authorization") authorization: string | undefined) {
    this.notifications.authorize(authorization);
    return this.notifications.run();
  }
}
