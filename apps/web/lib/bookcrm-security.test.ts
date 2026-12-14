import { describe,expect,it } from "vitest";
import { bookCrmRedirect,isBookCrmOriginAllowed,isBookCrmRouteAllowed } from "./bookcrm-security";

describe("BookCRM browser proxy security",()=>{
  it("keeps login redirects inside the live BookCRM application",()=>{
    expect(bookCrmRedirect("/works/bookcrm/app/customer?mode=demo")).toBe("/works/bookcrm/app/customer?mode=live");
    for(const value of ["//attacker.example","/\\attacker.example","https://attacker.example/works/bookcrm/app/admin","/works/bookcrm/app/../login",null]) {
      expect(bookCrmRedirect(value)).toBe("/works/bookcrm/app/manager?mode=live");
    }
  });
  it("rejects cross-site state changes",()=>{
    expect(isBookCrmOriginAllowed("https://attacker.example","https://www.qingyuweb.com","cross-site")).toBe(false);
    expect(isBookCrmOriginAllowed(null,"https://www.qingyuweb.com","cross-site")).toBe(false);
  });
  it("accepts both production domain spellings and the same local origin",()=>{
    expect(isBookCrmOriginAllowed("https://qingyuweb.com","https://qingyu-floworder-web.vercel.app","same-site")).toBe(true);
    expect(isBookCrmOriginAllowed("http://localhost:3000","http://localhost:3000","same-origin")).toBe(true);
  });
  it("does not let the proxy become a general API gateway",()=>{
    expect(isBookCrmRouteAllowed("bookcrm/demo/sandboxes")).toBe(true);
    expect(isBookCrmRouteAllowed("organizations/b0000000-0000-4000-8000-000000000001/bookcrm/appointments")).toBe(true);
    for(const path of ["bookcrm/jobs/reminders","../health","health","https://attacker.example","organizations/b0000000-0000-4000-8000-000000000001/floworder","bookcrm/demo/%2e%2e/session"]) expect(isBookCrmRouteAllowed(path)).toBe(false);
  });
});
