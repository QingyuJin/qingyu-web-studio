begin;
-- Cost visibility needs both the existing Core role grant and the per-account
-- flag. Sales accounts still default to false; only admins can enable them.
insert into public.role_permissions(organization_id,role_id,permission_id)
select r.organization_id,r.id,p.id from public.roles r
join public.quoteflow_settings s on s.organization_id=r.organization_id
cross join public.permissions p
where r.slug in ('sales','staff') and p.key='quoteflow.cost.read'
on conflict do nothing;

create or replace function public.quoteflow_initialize(org uuid,actor_user uuid)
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
      and (r.slug='admin' or (r.slug='manager' and p.key<>'quoteflow.configure') or (r.slug in ('sales','staff') and p.key in ('quoteflow.access','quoteflow.cost.read'))) on conflict do nothing;
  end if;
  insert into public.quoteflow_accounts(organization_id,user_id,name,role,can_view_cost)
    select org,m.user_id,coalesce(nullif(p.display_name,''),p.email,'公司成員'),case when r.slug='staff' then 'sales' else r.slug end,r.slug in ('manager','admin')
    from public.organization_memberships m join public.roles r on r.id=m.role_id left join public.profiles p on p.id=m.user_id
    where m.organization_id=org and m.user_id=actor_user and r.slug in ('admin','manager','staff','sales')
    on conflict(organization_id,user_id) do update set role=excluded.role;
end $$;

create function public.quoteflow_search(org uuid,actor uuid,term text default '',state text default 'all',page_number integer default 1)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare a public.quoteflow_accounts; result jsonb;
begin
  a:=private.quoteflow_actor(org,actor);
  if length(term)>160 or page_number not between 1 and 10000 then raise exception using errcode='22023',message='QUOTEFLOW_INVALID_SEARCH'; end if;
  with matching as (
    select q.id,q.quote_number,q.title,q.status,q.created_at,q.updated_at,
      jsonb_build_object('name',c.name,'contact_name',c.contact_name) as customer,
      jsonb_build_object('version',v.version,'total',v.total,'valid_until',v.valid_until,'needs_approval',v.needs_approval) as current
    from public.quoteflow_quotes q
    join public.quoteflow_customers c on c.id=q.customer_id and c.organization_id=org
    join public.quoteflow_versions v on v.id=q.current_version_id and v.organization_id=org
    where q.organization_id=org and (a.role<>'sales' or q.owner_id=a.id)
    and (state='all' or q.status=state or (state='waiting' and q.status in ('sent','viewed','awaiting_reply')))
    and (term='' or position(lower(term) in lower(q.quote_number||' '||q.title||' '||c.name||' '||c.contact_name||' '||c.phone))>0)
  ), paged as (select * from matching order by updated_at desc,id limit 30 offset (page_number-1)*30)
  select jsonb_build_object('total',(select count(*) from matching),'quotes',coalesce((select jsonb_agg(to_jsonb(paged)) from paged),'[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.quoteflow_search(uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.quoteflow_search(uuid,uuid,text,text,integer) to service_role;
commit;
