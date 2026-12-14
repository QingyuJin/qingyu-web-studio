begin;

-- Authenticated clients may not bypass the server's branch/role checks via PostgREST.
create or replace function private.bookcrm_manages_branch(target_organization_id uuid,target_branch_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog as $$
  select exists (select 1 from public.organization_memberships m join public.roles r on r.organization_id=m.organization_id and r.id=m.role_id
    where m.organization_id=target_organization_id and m.user_id=auth.uid() and (r.slug='admin' or (r.slug='manager' and exists (
      select 1 from public.bookcrm_staff_profiles s join public.bookcrm_staff_branches b on b.organization_id=s.organization_id and b.staff_id=s.id
      where s.organization_id=target_organization_id and s.user_id=auth.uid() and s.active and b.branch_id=target_branch_id))));
$$;
revoke all on function private.bookcrm_manages_branch(uuid,uuid) from public,anon,authenticated;
grant execute on function private.bookcrm_manages_branch(uuid,uuid) to authenticated,service_role;
drop policy bookcrm_appointments_scoped_select on public.bookcrm_appointments;
create policy bookcrm_appointments_scoped_select on public.bookcrm_appointments for select to authenticated
using (private.bookcrm_manages_branch(organization_id,branch_id) or private.bookcrm_is_own_staff(organization_id,staff_id) or private.bookcrm_is_customer(organization_id,customer_id));
drop policy bookcrm_memberships_scoped_select on public.bookcrm_memberships;
create policy bookcrm_memberships_scoped_select on public.bookcrm_memberships for select to authenticated
using (private.bookcrm_is_manager(organization_id) or private.bookcrm_staff_serves_customer(organization_id,customer_id) or private.bookcrm_is_customer(organization_id,customer_id));
drop policy bookcrm_customer_packages_scoped_select on public.bookcrm_customer_packages;
create policy bookcrm_customer_packages_scoped_select on public.bookcrm_customer_packages for select to authenticated
using (private.bookcrm_is_manager(organization_id) or private.bookcrm_staff_serves_customer(organization_id,customer_id) or private.bookcrm_is_customer(organization_id,customer_id));
drop policy bookcrm_points_scoped_select on public.bookcrm_points_ledger;
create policy bookcrm_points_scoped_select on public.bookcrm_points_ledger for select to authenticated
using (private.bookcrm_is_manager(organization_id) or private.bookcrm_staff_serves_customer(organization_id,customer_id) or private.bookcrm_is_customer(organization_id,customer_id));
drop policy bookcrm_internal_audit_select on public.bookcrm_appointment_status_history;
create policy bookcrm_internal_audit_select on public.bookcrm_appointment_status_history for select to authenticated
using (exists (select 1 from public.bookcrm_appointments a where a.organization_id=bookcrm_appointment_status_history.organization_id and a.id=bookcrm_appointment_status_history.appointment_id));
drop policy bookcrm_schedules_member_select on public.bookcrm_schedules;
create policy bookcrm_schedules_member_select on public.bookcrm_schedules for select to authenticated
using (private.bookcrm_manages_branch(organization_id,branch_id) or private.bookcrm_is_own_staff(organization_id,staff_id));
drop policy bookcrm_internal_exceptions_select on public.bookcrm_schedule_exceptions;
create policy bookcrm_internal_exceptions_select on public.bookcrm_schedule_exceptions for select to authenticated
using (private.bookcrm_manages_branch(organization_id,branch_id) or private.bookcrm_is_own_staff(organization_id,staff_id));

create or replace function public.bookcrm_quote(target_organization_id uuid,target_customer_id uuid,target_service_id uuid,target_staff_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object('price',round(coalesce(capability.custom_price,service.price)*(100-coalesce(plan.discount_percent,0))/100,2),
    'listPrice',coalesce(capability.custom_price,service.price),'discountPercent',coalesce(plan.discount_percent,0),'membership',plan.name)
  from public.bookcrm_services service
  join public.bookcrm_staff_services capability on capability.organization_id=service.organization_id and capability.service_id=service.id and capability.staff_id=target_staff_id and capability.active
  join public.bookcrm_customers customer on customer.organization_id=service.organization_id and customer.id=target_customer_id
  left join public.bookcrm_memberships membership on membership.organization_id=customer.organization_id and membership.customer_id=customer.id and membership.status='active'
    and membership.starts_on<=current_date and (membership.ends_on is null or membership.ends_on>=current_date)
  left join public.bookcrm_membership_plans plan on plan.organization_id=membership.organization_id and plan.id=membership.plan_id and plan.active
  where service.organization_id=target_organization_id and service.id=target_service_id and service.active;
$$;

-- Fixed, typed operation branches. No client-controlled table/column names or dynamic SQL.
create or replace function public.bookcrm_manage(target_organization_id uuid,target_kind text,target_payload jsonb,target_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
<<bookcrm_manage>>
declare
  record_id uuid := coalesce((target_payload->>'id')::uuid,extensions.gen_random_uuid());
  branch_id uuid := (target_payload->>'branchId')::uuid;
  staff_id uuid := (target_payload->>'staffId')::uuid;
  service_id uuid := (target_payload->>'serviceId')::uuid;
  customer_id uuid := (target_payload->>'customerId')::uuid;
  old_data jsonb; ledger_balance integer; affected integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text||':configuration',0));
  if target_kind='brand' then
    update public.organizations set name=target_payload->>'name' where id=target_organization_id;
    record_id:=target_organization_id;
  elsif target_kind='recommendation' then
    update public.bookcrm_customers set suggested_return_at=(target_payload->>'returnAt')::timestamptz
    where organization_id=target_organization_id and id=bookcrm_manage.customer_id;
    get diagnostics affected=row_count;
    if affected=0 then raise exception using errcode='23503',message='BOOKCRM_CUSTOMER_NOT_FOUND'; end if;
    record_id:=customer_id;
  elsif target_kind='branch' then
    insert into public.bookcrm_branches (id,organization_id,name,code,address,phone,active)
    values (record_id,target_organization_id,target_payload->>'name',target_payload->>'code',target_payload->>'address',target_payload->>'phone',(target_payload->>'active')::boolean)
    on conflict (id) do update set name=excluded.name,code=excluded.code,address=excluded.address,phone=excluded.phone,active=excluded.active
      where bookcrm_branches.organization_id=target_organization_id;
    get diagnostics affected=row_count;
    if affected=0 then raise exception using errcode='23503',message='BOOKCRM_TENANT_MISMATCH'; end if;
    insert into public.bookcrm_booking_policies(organization_id,branch_id) values(target_organization_id,record_id) on conflict do nothing;
  elsif target_kind='staff' then
    if target_payload->>'userId' is not null and not exists(select 1 from public.organization_memberships where organization_id=target_organization_id and user_id=(target_payload->>'userId')::uuid) then
      raise exception using errcode='23503',message='BOOKCRM_MEMBER_NOT_FOUND';
    end if;
    insert into public.bookcrm_staff_profiles(id,organization_id,display_name,title,email,user_id,active)
    values(record_id,target_organization_id,target_payload->>'name',target_payload->>'title',target_payload->>'email',(target_payload->>'userId')::uuid,(target_payload->>'active')::boolean)
    on conflict(id) do update set display_name=excluded.display_name,title=excluded.title,email=excluded.email,user_id=excluded.user_id,active=excluded.active
      where bookcrm_staff_profiles.organization_id=target_organization_id;
    get diagnostics affected=row_count;
    if affected=0 then raise exception using errcode='23503',message='BOOKCRM_TENANT_MISMATCH'; end if;
    insert into public.bookcrm_staff_branches(organization_id,staff_id,branch_id) values(target_organization_id,record_id,branch_id) on conflict do nothing;
  elsif target_kind='service' then
    insert into public.bookcrm_services(id,organization_id,name,description,category,price,duration_minutes,buffer_before_minutes,buffer_after_minutes,online_bookable,deposit_required,deposit_type,deposit_value,recommended_return_days,active)
    values(record_id,target_organization_id,target_payload->>'name',target_payload->>'description',target_payload->>'category',(target_payload->>'price')::numeric,(target_payload->>'durationMinutes')::integer,
      (target_payload->>'bufferBeforeMinutes')::integer,(target_payload->>'bufferAfterMinutes')::integer,(target_payload->>'onlineBookable')::boolean,(target_payload->>'depositRequired')::boolean,
      target_payload->>'depositType',(target_payload->>'depositValue')::numeric,(target_payload->>'returnDays')::integer,(target_payload->>'active')::boolean)
    on conflict(id) do update set name=excluded.name,description=excluded.description,category=excluded.category,price=excluded.price,duration_minutes=excluded.duration_minutes,
      buffer_before_minutes=excluded.buffer_before_minutes,buffer_after_minutes=excluded.buffer_after_minutes,online_bookable=excluded.online_bookable,
      deposit_required=excluded.deposit_required,deposit_type=excluded.deposit_type,deposit_value=excluded.deposit_value,recommended_return_days=excluded.recommended_return_days,active=excluded.active
      where bookcrm_services.organization_id=target_organization_id;
    get diagnostics affected=row_count;
    if affected=0 then raise exception using errcode='23503',message='BOOKCRM_TENANT_MISMATCH'; end if;
  elsif target_kind='capability' then
    insert into public.bookcrm_staff_services(organization_id,staff_id,service_id,active,custom_price)
    values(target_organization_id,staff_id,service_id,(target_payload->>'active')::boolean,(target_payload->>'customPrice')::numeric)
    on conflict on constraint bookcrm_staff_services_pkey do update set active=excluded.active,custom_price=excluded.custom_price;
  elsif target_kind='resource' then
    insert into public.bookcrm_resources(id,organization_id,branch_id,name,resource_type,active)
    values(record_id,target_organization_id,branch_id,target_payload->>'name',target_payload->>'resourceType',(target_payload->>'active')::boolean)
    on conflict(id) do update set name=excluded.name,resource_type=excluded.resource_type,active=excluded.active
      where bookcrm_resources.organization_id=target_organization_id and bookcrm_resources.branch_id=bookcrm_manage.branch_id;
    get diagnostics affected=row_count;
    if affected=0 then raise exception using errcode='23503',message='BOOKCRM_TENANT_MISMATCH'; end if;
  elsif target_kind='resource_requirement' then
    insert into public.bookcrm_service_resources(organization_id,service_id,resource_id,required)
    values(target_organization_id,service_id,(target_payload->>'resourceId')::uuid,(target_payload->>'required')::boolean)
    on conflict on constraint bookcrm_service_resources_pkey do update set required=excluded.required;
  elsif target_kind='schedule' then
    if not exists(select 1 from public.bookcrm_staff_branches b where b.organization_id=target_organization_id and b.staff_id=bookcrm_manage.staff_id and b.branch_id=bookcrm_manage.branch_id) then
      raise exception using errcode='23503',message='BOOKCRM_STAFF_BRANCH_MISMATCH';
    end if;
    insert into public.bookcrm_schedules(id,organization_id,branch_id,staff_id,weekday,starts_at,ends_at,active)
    values(record_id,target_organization_id,branch_id,staff_id,(target_payload->>'weekday')::smallint,(target_payload->>'startsAt')::time,(target_payload->>'endsAt')::time,(target_payload->>'active')::boolean)
    on conflict(id) do update set weekday=excluded.weekday,starts_at=excluded.starts_at,ends_at=excluded.ends_at,active=excluded.active
      where bookcrm_schedules.organization_id=target_organization_id and bookcrm_schedules.branch_id=bookcrm_manage.branch_id and bookcrm_schedules.staff_id=bookcrm_manage.staff_id;
    get diagnostics affected=row_count;
    if affected=0 then raise exception using errcode='23503',message='BOOKCRM_TENANT_MISMATCH'; end if;
  elsif target_kind='hours' then
    delete from public.bookcrm_branch_hours h where h.organization_id=target_organization_id and h.branch_id=bookcrm_manage.branch_id and h.weekday=(target_payload->>'weekday')::smallint;
    if (target_payload->>'open')::boolean then
      insert into public.bookcrm_branch_hours(organization_id,branch_id,weekday,starts_at,ends_at)
      values(target_organization_id,branch_id,(target_payload->>'weekday')::smallint,(target_payload->>'startsAt')::time,(target_payload->>'endsAt')::time);
    end if;
  elsif target_kind='policy' then
    update public.bookcrm_booking_policies p set minimum_notice_minutes=(target_payload->>'noticeMinutes')::integer,
      maximum_advance_days=(target_payload->>'advanceDays')::integer,cancellation_hours=(target_payload->>'cancellationHours')::integer,
      reminder_hours=(target_payload->>'reminderHours')::integer,cancellation_copy=target_payload->>'cancellationCopy'
    where p.organization_id=target_organization_id and p.branch_id=bookcrm_manage.branch_id returning p.id into record_id;
    if not found then raise exception using errcode='23503',message='BOOKCRM_POLICY_NOT_FOUND'; end if;
  elsif target_kind='membership_plan' then
    insert into public.bookcrm_membership_plans(id,organization_id,name,level,discount_percent,points_multiplier,active)
    values(record_id,target_organization_id,target_payload->>'name',(target_payload->>'level')::integer,(target_payload->>'discountPercent')::numeric,(target_payload->>'pointsMultiplier')::numeric,(target_payload->>'active')::boolean)
    on conflict(id) do update set name=excluded.name,level=excluded.level,discount_percent=excluded.discount_percent,points_multiplier=excluded.points_multiplier,active=excluded.active
      where bookcrm_membership_plans.organization_id=target_organization_id;
    get diagnostics affected=row_count;
    if affected=0 then raise exception using errcode='23503',message='BOOKCRM_TENANT_MISMATCH'; end if;
  elsif target_kind='package' then
    insert into public.bookcrm_packages(id,organization_id,name,price,validity_days,active)
    values(record_id,target_organization_id,target_payload->>'name',(target_payload->>'price')::numeric,(target_payload->>'validityDays')::integer,(target_payload->>'active')::boolean);
    insert into public.bookcrm_package_items(organization_id,package_id,service_id,quantity) values(target_organization_id,record_id,service_id,(target_payload->>'quantity')::integer);
  elsif target_kind='customer' then
    select to_jsonb(c) into old_data from public.bookcrm_customers c where c.organization_id=target_organization_id and c.id=bookcrm_manage.customer_id for update;
    if not found then raise exception using errcode='23503',message='BOOKCRM_CUSTOMER_NOT_FOUND'; end if;
    update public.bookcrm_customers c set display_name=target_payload->>'name',phone=target_payload->>'phone',email=nullif(target_payload->>'email',''),
      birthday=(target_payload->>'birthday')::date,tags=array(select jsonb_array_elements_text(target_payload->'tags')),
      suggested_return_at=(target_payload->>'returnAt')::timestamptz
    where c.organization_id=target_organization_id and c.id=bookcrm_manage.customer_id;
    record_id:=customer_id;
  elsif target_kind='package_adjustment' then
    perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text||':'||customer_id::text,0));
    if not exists(select 1 from public.bookcrm_customer_packages cp where cp.organization_id=target_organization_id and cp.id=(target_payload->>'customerPackageId')::uuid and cp.customer_id=bookcrm_manage.customer_id) then
      raise exception using errcode='23503',message='BOOKCRM_CUSTOMER_PACKAGE_NOT_FOUND';
    end if;
    select coalesce(sum(quantity_delta),0)::integer into ledger_balance from public.bookcrm_package_transactions t
    where t.organization_id=target_organization_id and t.customer_package_id=(target_payload->>'customerPackageId')::uuid and t.service_id=bookcrm_manage.service_id;
    if ledger_balance+(target_payload->>'delta')::integer<0 then raise exception using errcode='22023',message='BOOKCRM_PACKAGE_INSUFFICIENT'; end if;
    insert into public.bookcrm_package_transactions(organization_id,customer_package_id,service_id,transaction_type,quantity_delta,reason,operator_user_id)
    values(target_organization_id,(target_payload->>'customerPackageId')::uuid,service_id,'adjustment',(target_payload->>'delta')::integer,target_payload->>'reason',target_actor_id) returning id into record_id;
  else raise exception using errcode='22023',message='BOOKCRM_UNKNOWN_OPERATION';
  end if;
  insert into public.audit_logs(organization_id,actor_user_id,action,target_type,target_id,metadata)
  values(target_organization_id,target_actor_id,'bookcrm.configuration.'||target_kind,target_kind,record_id::text,
    jsonb_build_object('before',old_data,'changedFields',array(select jsonb_object_keys(target_payload))));
  return jsonb_build_object('id',record_id);
end;
$$;

create or replace function public.bookcrm_request_revisit(target_organization_id uuid,target_customer_id uuid,target_actor_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare c public.bookcrm_customers%rowtype; job_id uuid;
begin
  select * into strict c from public.bookcrm_customers where organization_id=target_organization_id and id=target_customer_id for update;
  if coalesce(c.line_user_id,c.email) is null then raise exception using errcode='22023',message='BOOKCRM_CONTACT_MISSING'; end if;
  select id into job_id from public.bookcrm_notification_jobs where organization_id=target_organization_id and customer_id=target_customer_id
    and template='revisit_reminder' and status in ('pending','processing','failed') order by created_at desc limit 1;
  if job_id is null then
    insert into public.bookcrm_notification_jobs(organization_id,customer_id,channel,template,recipient)
    values(target_organization_id,target_customer_id,case when c.line_user_id is not null then 'line' else 'email' end,'revisit_reminder',coalesce(c.line_user_id,c.email)) returning id into job_id;
  else update public.bookcrm_notification_jobs set scheduled_for=now() where id=job_id and status<>'processing'; end if;
  insert into public.audit_logs(organization_id,actor_user_id,action,target_type,target_id,metadata)
  values(target_organization_id,target_actor_id,'bookcrm.revisit.queued','customer',target_customer_id::text,jsonb_build_object('jobId',job_id));
  return jsonb_build_object('jobId',job_id,'status','pending');
end;
$$;

revoke all on function public.bookcrm_quote(uuid,uuid,uuid,uuid),public.bookcrm_manage(uuid,text,jsonb,uuid),public.bookcrm_request_revisit(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.bookcrm_quote(uuid,uuid,uuid,uuid),public.bookcrm_manage(uuid,text,jsonb,uuid),public.bookcrm_request_revisit(uuid,uuid,uuid) to service_role;

create or replace function public.bookcrm_find_appointments(target_organization_id uuid,target_search text)
returns table(id uuid) language sql stable security definer set search_path=pg_catalog as $$
  select appointment.id from public.bookcrm_appointments appointment
  join public.bookcrm_customers customer on customer.organization_id=appointment.organization_id and customer.id=appointment.customer_id
  join public.bookcrm_staff_profiles staff on staff.organization_id=appointment.organization_id and staff.id=appointment.staff_id
  join public.bookcrm_services service on service.organization_id=appointment.organization_id and service.id=appointment.primary_service_id
  where appointment.organization_id=target_organization_id and (
    customer.display_name ilike '%'||replace(replace(target_search,'%','\%'),'_','\_')||'%'
    or customer.phone ilike '%'||replace(replace(target_search,'%','\%'),'_','\_')||'%'
    or staff.display_name ilike '%'||replace(replace(target_search,'%','\%'),'_','\_')||'%'
    or service.name ilike '%'||replace(replace(target_search,'%','\%'),'_','\_')||'%')
  order by appointment.created_at desc limit 5000;
$$;
revoke all on function public.bookcrm_find_appointments(uuid,text) from public,anon,authenticated;
grant execute on function public.bookcrm_find_appointments(uuid,text) to service_role;

commit;
