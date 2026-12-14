begin;

create index bookcrm_customer_due_search on public.bookcrm_customers(organization_id,suggested_return_at);
create index bookcrm_staff_customer_search on public.bookcrm_appointments(organization_id,staff_id,customer_id);

-- Search and follow-up filtering happen before pagination, across all history.
create function public.bookcrm_search_customers(
  target_organization_id uuid,target_staff_id uuid default null,target_customer_id uuid default null,
  target_search text default '',target_due boolean default false,target_page integer default 0
) returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  with matched as (
    select c.* from public.bookcrm_customers c
    where c.organization_id=target_organization_id
      and (target_customer_id is null or c.id=target_customer_id)
      and (target_staff_id is null or exists(select 1 from public.bookcrm_appointments a
        where a.organization_id=c.organization_id and a.customer_id=c.id and a.staff_id=target_staff_id))
      and (not target_due or (c.suggested_return_at<=now() and not exists(select 1 from public.bookcrm_appointments a
        where a.organization_id=c.organization_id and a.customer_id=c.id and a.starts_at>now()
          and a.status in ('pending','confirmed','checked_in','in_service'))))
      and (coalesce(target_search,'')='' or c.display_name ilike '%'||replace(replace(replace(target_search,'\','\\'),'%','\%'),'_','\_')||'%'
        or c.phone ilike '%'||replace(replace(replace(target_search,'\','\\'),'%','\%'),'_','\_')||'%')
  ), page as (select * from matched order by display_name,id limit 30 offset greatest(0,least(target_page,10000))*30)
  select jsonb_build_object('customers',coalesce((select jsonb_agg(page) from page),'[]'::jsonb),'count',(select count(*) from matched));
$$;
revoke all on function public.bookcrm_search_customers(uuid,uuid,uuid,text,boolean,integer) from public,anon,authenticated;
grant execute on function public.bookcrm_search_customers(uuid,uuid,uuid,text,boolean,integer) to service_role;

-- Account assignment never creates an identity or grants a role. The owner
-- first invites the account through Qingyu Core, then explicitly links it.
create function public.bookcrm_link_profile(target_organization_id uuid,target_kind text,target_profile_id uuid,target_user_id uuid,target_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare role_slug text; affected integer;
begin
  if not exists(select 1 from public.organization_memberships m join public.roles r on r.organization_id=m.organization_id and r.id=m.role_id
    where m.organization_id=target_organization_id and m.user_id=target_actor_id and r.slug='admin') then
    raise exception using errcode='42501',message='BOOKCRM_OWNER_REQUIRED';
  end if;
  select r.slug into role_slug from public.organization_memberships m join public.roles r on r.organization_id=m.organization_id and r.id=m.role_id
    where m.organization_id=target_organization_id and m.user_id=target_user_id;
  if target_kind='customer' and role_slug='customer' then
    update public.bookcrm_customers set user_id=target_user_id where organization_id=target_organization_id and id=target_profile_id;
  elsif target_kind='staff' and role_slug in ('staff','manager','admin') then
    update public.bookcrm_staff_profiles set user_id=target_user_id where organization_id=target_organization_id and id=target_profile_id;
  else raise exception using errcode='42501',message='BOOKCRM_MEMBER_ROLE_MISMATCH'; end if;
  get diagnostics affected=row_count;
  if affected<>1 then raise exception using errcode='23503',message='BOOKCRM_PROFILE_NOT_FOUND'; end if;
  insert into public.audit_logs(organization_id,actor_user_id,action,target_type,target_id,metadata)
  values(target_organization_id,target_actor_id,'bookcrm.account.linked',target_kind,target_profile_id::text,jsonb_build_object('userId',target_user_id));
  return jsonb_build_object('id',target_profile_id);
end;
$$;
revoke all on function public.bookcrm_link_profile(uuid,text,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.bookcrm_link_profile(uuid,text,uuid,uuid,uuid) to service_role;

alter table public.bookcrm_customer_packages
  add column purchase_price numeric(12,2) check(purchase_price>=0),
  add column sold_by_staff_id uuid,
  add column sale_branch_id uuid,
  add foreign key(organization_id,sold_by_staff_id) references public.bookcrm_staff_profiles(organization_id,id),
  add foreign key(organization_id,sale_branch_id) references public.bookcrm_branches(organization_id,id);

create function private.bookcrm_package_price_snapshot() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  select p.price into new.purchase_price from public.bookcrm_packages p where p.organization_id=new.organization_id and p.id=new.package_id;
  return new;
end;
$$;
revoke all on function private.bookcrm_package_price_snapshot() from public,anon,authenticated;
create trigger bookcrm_package_price_snapshot before insert on public.bookcrm_customer_packages for each row execute function private.bookcrm_package_price_snapshot();
-- Only fictional sandbox history can be backfilled from its known seed catalog.
update public.bookcrm_customer_packages c set purchase_price=p.price from public.bookcrm_packages p
where c.organization_id=p.organization_id and c.package_id=p.id
  and exists(select 1 from public.bookcrm_demo_sandboxes d where d.organization_id=c.organization_id);

create or replace function public.bookcrm_sell_package(target_organization_id uuid,target_customer_id uuid,target_package_id uuid,target_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare package_row public.bookcrm_packages%rowtype; customer_package_id uuid; seller_id uuid; branch_id uuid;
begin
  select * into strict package_row from public.bookcrm_packages where organization_id=target_organization_id and id=target_package_id and active;
  select id into seller_id from public.bookcrm_staff_profiles where organization_id=target_organization_id and user_id=target_actor_id and active;
  select (array_agg(b.branch_id))[1] into branch_id from public.bookcrm_staff_branches b where b.organization_id=target_organization_id and b.staff_id=seller_id having count(*)=1;
  insert into public.bookcrm_customer_packages(organization_id,customer_id,package_id,expires_at,sold_by_staff_id,sale_branch_id)
  values(target_organization_id,target_customer_id,target_package_id,
    case when package_row.validity_days is not null then now()+make_interval(days=>package_row.validity_days) end,seller_id,branch_id)
  returning id into customer_package_id;
  insert into public.bookcrm_package_transactions(organization_id,customer_package_id,service_id,transaction_type,quantity_delta,reason,operator_user_id)
  select target_organization_id,customer_package_id,service_id,'purchase',quantity,'購入套票',target_actor_id
  from public.bookcrm_package_items where organization_id=target_organization_id and package_id=target_package_id;
  insert into public.audit_logs(organization_id,actor_user_id,action,target_type,target_id,metadata)
  values(target_organization_id,target_actor_id,'bookcrm.package.purchased','customer_package',customer_package_id::text,
    jsonb_build_object('customer_id',target_customer_id,'package_id',target_package_id,'amount',package_row.price));
  return jsonb_build_object('customerPackageId',customer_package_id);
end;
$$;

-- Preserve the existing cash/booking aggregates; extend with immutable sales
-- values and per-staff repeat visits. No rankings or cross-branch totals.
alter function public.bookcrm_analytics(uuid,timestamptz,timestamptz,boolean,uuid[]) set schema private;
revoke all on function private.bookcrm_analytics(uuid,timestamptz,timestamptz,boolean,uuid[]) from public,anon,authenticated,service_role;
create function public.bookcrm_analytics(target_organization_id uuid,target_from timestamptz,target_to timestamptz,include_staff boolean default false,target_branch_ids uuid[] default null)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  with visits as (
    select a.* from public.bookcrm_appointments a where a.organization_id=target_organization_id and a.status='completed'
      and a.completed_at between target_from and target_to and (target_branch_ids is null or a.branch_id=any(target_branch_ids))
  ), performance as (
    select s.id,s.display_name,count(v.id) as completed,coalesce(sum(v.price),0) as service_value,
      case when count(distinct v.customer_id)=0 then 0 else round(100.0*count(distinct v.customer_id) filter(where exists(
        select 1 from public.bookcrm_appointments old where old.organization_id=target_organization_id and old.staff_id=s.id
          and old.customer_id=v.customer_id and old.status='completed' and old.completed_at<v.completed_at
      ))/count(distinct v.customer_id),1) end as repeat_visit_rate,
      (select coalesce(sum(cp.purchase_price),0) from public.bookcrm_customer_packages cp where cp.organization_id=target_organization_id and cp.sold_by_staff_id=s.id
        and cp.purchased_at between target_from and target_to and (target_branch_ids is null or cp.sale_branch_id=any(target_branch_ids))) as package_sales
    from public.bookcrm_staff_profiles s left join visits v on v.staff_id=s.id
    where s.organization_id=target_organization_id and s.active
      and (target_branch_ids is null or exists(select 1 from public.bookcrm_staff_branches b where b.organization_id=s.organization_id and b.staff_id=s.id and b.branch_id=any(target_branch_ids)))
    group by s.id,s.display_name order by s.display_name
  )
  select private.bookcrm_analytics(target_organization_id,target_from,target_to,false,target_branch_ids)||jsonb_build_object(
    'staffPerformance',case when include_staff then (select coalesce(jsonb_agg(performance),'[]'::jsonb) from performance) else '[]'::jsonb end,
    'packageSales',(select coalesce(sum(cp.purchase_price),0) from public.bookcrm_customer_packages cp where cp.organization_id=target_organization_id
      and cp.purchased_at between target_from and target_to and (target_branch_ids is null or cp.sale_branch_id=any(target_branch_ids)))
  );
$$;
revoke all on function public.bookcrm_analytics(uuid,timestamptz,timestamptz,boolean,uuid[]) from public,anon,authenticated;
grant execute on function public.bookcrm_analytics(uuid,timestamptz,timestamptz,boolean,uuid[]) to service_role;

notify pgrst,'reload schema';
commit;
