begin;
-- Distinct PL/pgSQL variable and SQL aliases are essential: a record named q
-- shadows the UPDATE alias before its first assignment.
create or replace function public.quoteflow_expire(org uuid) returns integer language plpgsql security definer set search_path=pg_catalog as $$
declare expired_quote record; n integer=0;
begin
  for expired_quote in update public.quoteflow_quotes target_quote set status='expired',updated_at=now() from public.quoteflow_versions version_row
    where target_quote.current_version_id=version_row.id and target_quote.organization_id=org and version_row.valid_until<(now() at time zone 'Asia/Taipei')::date
      and target_quote.status not in ('accepted','lost','expired') returning target_quote.id loop
    perform private.quoteflow_audit(org,null,'expired',expired_quote.id); n:=n+1;
  end loop;
  return n;
end $$;
revoke all on function public.quoteflow_expire(uuid) from public,anon,authenticated;
grant execute on function public.quoteflow_expire(uuid) to service_role;
commit;
