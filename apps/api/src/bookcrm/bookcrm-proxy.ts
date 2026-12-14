import { createHmac,timingSafeEqual } from "node:crypto";
import { UnauthorizedException,ServiceUnavailableException } from "@nestjs/common";

export function verifiedBookCrmClient(clientKey:string|undefined,signature:string|undefined,secret:string|undefined):string {
  if(!secret) throw new ServiceUnavailableException("體驗入口尚未連接");
  if(!clientKey || !signature || !/^[a-f0-9]{64}$/.test(clientKey) || !/^[a-f0-9]{64}$/.test(signature)) throw new UnauthorizedException("請從 BookCRM 入口開始體驗");
  const expected=createHmac("sha256",secret).update(clientKey).digest();
  if(!timingSafeEqual(expected,Buffer.from(signature,"hex"))) throw new UnauthorizedException("請從 BookCRM 入口開始體驗");
  return clientKey;
}
