begin;
revoke all on function private.quoteflow_actor(uuid,uuid,uuid),private.quoteflow_audit(uuid,uuid,text,uuid,jsonb),private.quoteflow_immutable() from public,anon,authenticated;

-- Existing Supabase identities/memberships remain authoritative. An admin can
-- open QuoteFlow on an existing organization; no second login or user store.
create function public.quoteflow_initialize(org uuid,actor_user uuid)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare role_slug text;
begin
  select r.slug into role_slug from public.organization_memberships m join public.roles r on r.id=m.role_id where m.organization_id=org and m.user_id=actor_user;
  if role_slug is null or role_slug='customer' then raise exception using errcode='42501',message='QUOTEFLOW_ACCESS_DENIED'; end if;
  if not exists(select 1 from public.quoteflow_settings where organization_id=org) then
    if role_slug<>'admin' then raise exception using errcode='42501',message='QUOTEFLOW_ADMIN_REQUIRED'; end if;
    insert into public.quoteflow_settings(organization_id,company_name,logo_text) select id,name,left(name,2) from public.organizations where id=org on conflict do nothing;
    insert into public.quoteflow_pricing_rules(organization_id,name,kind,value) values(org,'營業稅 5%','tax',5);
    insert into public.role_permissions(organization_id,role_id,permission_id)
      select org,r.id,p.id from public.roles r cross join public.permissions p where r.organization_id=org and p.key like 'quoteflow.%'
      and (r.slug='admin' or (r.slug='manager' and p.key<>'quoteflow.configure') or (r.slug in ('sales','staff') and p.key='quoteflow.access')) on conflict do nothing;
  end if;
  insert into public.quoteflow_accounts(organization_id,user_id,name,role,can_view_cost)
    select org,m.user_id,coalesce(nullif(p.display_name,''),p.email,'公司成員'),case when r.slug='staff' then 'sales' else r.slug end,r.slug in ('manager','admin')
    from public.organization_memberships m join public.roles r on r.id=m.role_id left join public.profiles p on p.id=m.user_id
    where m.organization_id=org and m.user_id=actor_user and r.slug in ('admin','manager','staff','sales')
    on conflict(organization_id,user_id) do update set role=excluded.role;
end $$;
revoke all on function public.quoteflow_initialize(uuid,uuid) from public,anon,authenticated;
grant execute on function public.quoteflow_initialize(uuid,uuid) to service_role;
commit;
