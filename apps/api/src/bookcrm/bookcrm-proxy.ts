import { createHmac,timingSafeEqual } from "node:crypto";
import { UnauthorizedException,ServiceUnavailableException } from "@nestjs/common";
import { bookCrmRoleSchema, type BookCrmRole } from "./bookcrm.types.js";

// The launcher is a separate capability. A visitor holding a role cookie
// cannot alter the seat, assume another role or mint a new cookie.
export function signDemoActor(hash: string, role: BookCrmRole, seat: "A" | "B", secret?: string) {
  if (!secret) throw new ServiceUnavailableException("體驗入口尚未連接");
  const payload = [hash, role, seat].join(".");
  const signature = createHmac("sha256", secret).update("bookcrm:actor:" + payload).digest("hex");
  return payload + "." + signature;
}

export function parseDemoActor(token: string, secret?: string) {
  const [hash, claimedRole, seat, mac, ...rest] = token.split(".");
  const role = bookCrmRoleSchema.safeParse(claimedRole);
  if (rest.length || !hash || !/^[a-f0-9]{64}$/.test(hash) || !role.success ||
      (seat !== "A" && seat !== "B") || !mac || !/^[a-f0-9]{64}$/.test(mac)) return null;
  const expected = signDemoActor(hash, role.data, seat, secret);
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(token))) return null;
  return { hash, role: role.data, seat };
}

export function verifiedBookCrmClient(clientKey:string|undefined,signature:string|undefined,secret:string|undefined):string {
  if(!secret) throw new ServiceUnavailableException("體驗入口尚未連接");
  if(!clientKey || !signature || !/^[a-f0-9]{64}$/.test(clientKey) || !/^[a-f0-9]{64}$/.test(signature)) throw new UnauthorizedException("請從 BookCRM 入口開始體驗");
  const expected=createHmac("sha256",secret).update(clientKey).digest();
  if(!timingSafeEqual(expected,Buffer.from(signature,"hex"))) throw new UnauthorizedException("請從 BookCRM 入口開始體驗");
  return clientKey;
}
