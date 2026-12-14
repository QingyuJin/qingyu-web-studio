export function isBookCrmRouteAllowed(route:string):boolean {
  return /^(?:bookcrm\/(?:demo\/(?:sandboxes|session|perspective)|session)|organizations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/bookcrm(?:\/[a-z0-9-]+)*)$/.test(route);
}

export function isBookCrmOriginAllowed(origin:string|null,requestOrigin:string,fetchSite:string|null):boolean {
  if(!origin) return fetchSite!=="cross-site";
  return new Set(["https://www.qingyuweb.com","https://qingyuweb.com",requestOrigin]).has(origin);
}

export function bookCrmRedirect(value:string|null):string {
  const fallback="/works/bookcrm/app/manager?mode=live";
  if(!value || value.includes("\\") || [...value].some((character)=>character.charCodeAt(0)<=32)) return fallback;
  try {
    const url=new URL(value,"https://www.qingyuweb.com");
    return url.origin==="https://www.qingyuweb.com" && /^\/works\/bookcrm\/app\/(customer|staff|manager|admin)$/.test(url.pathname)
      ? `${url.pathname}?mode=live` : fallback;
  } catch { return fallback; }
}
