begin;

create unique index bookcrm_one_live_reminder on public.bookcrm_notification_jobs(organization_id,appointment_id,channel,template)
where template='appointment_reminder' and status<>'cancelled';

create or replace function private.bookcrm_is_manager(target_organization_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists (select 1 from public.organization_memberships membership
    join public.roles role on role.organization_id = membership.organization_id and role.id = membership.role_id
    where membership.organization_id = target_organization_id and membership.user_id = auth.uid() and role.slug in ('admin','manager'));
$$;

create or replace function private.bookcrm_is_own_staff(target_organization_id uuid, target_staff_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists (select 1 from public.bookcrm_staff_profiles
    where organization_id = target_organization_id and id = target_staff_id and user_id = auth.uid() and active);
$$;

create or replace function private.bookcrm_staff_serves_customer(target_organization_id uuid, target_customer_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists (select 1 from public.bookcrm_appointments appointment
    join public.bookcrm_staff_profiles staff on staff.organization_id = appointment.organization_id and staff.id = appointment.staff_id
    where appointment.organization_id = target_organization_id and appointment.customer_id = target_customer_id and staff.user_id = auth.uid() and staff.active);
$$;

revoke all on function private.bookcrm_is_manager(uuid) from public,anon,authenticated;
revoke all on function private.bookcrm_is_own_staff(uuid,uuid) from public,anon,authenticated;
revoke all on function private.bookcrm_staff_serves_customer(uuid,uuid) from public,anon,authenticated;
grant execute on function private.bookcrm_is_manager(uuid), private.bookcrm_is_own_staff(uuid,uuid), private.bookcrm_staff_serves_customer(uuid,uuid) to authenticated,service_role;

drop policy bookcrm_customers_scoped_select on public.bookcrm_customers;
create policy bookcrm_customers_scoped_select on public.bookcrm_customers for select to authenticated
using (private.bookcrm_is_manager(organization_id) or private.bookcrm_staff_serves_customer(organization_id,id) or user_id = auth.uid());
drop policy bookcrm_appointments_scoped_select on public.bookcrm_appointments;
create policy bookcrm_appointments_scoped_select on public.bookcrm_appointments for select to authenticated
using (private.bookcrm_is_manager(organization_id) or private.bookcrm_is_own_staff(organization_id,staff_id) or private.bookcrm_is_customer(organization_id,customer_id));
drop policy bookcrm_internal_notes_select on public.bookcrm_customer_notes;
create policy bookcrm_internal_notes_select on public.bookcrm_customer_notes for select to authenticated
using (private.bookcrm_is_manager(organization_id) or (not sensitive and private.bookcrm_staff_serves_customer(organization_id,customer_id)));
revoke select on public.bookcrm_staff_profiles from authenticated;
grant select(id,organization_id,display_name,title,active) on public.bookcrm_staff_profiles to authenticated;

create or replace function public.bookcrm_assign_membership(
  target_organization_id uuid, target_customer_id uuid, target_plan_id uuid, target_actor_id uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare membership_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text || ':' || target_customer_id::text,0));
  perform 1 from public.bookcrm_membership_plans where organization_id = target_organization_id and id = target_plan_id and active;
  if not found then raise exception using errcode = '23503', message = 'BOOKCRM_MEMBERSHIP_PLAN_NOT_FOUND'; end if;
  update public.bookcrm_memberships set status = 'cancelled', ends_on = current_date
  where organization_id = target_organization_id and customer_id = target_customer_id and status = 'active';
  insert into public.bookcrm_memberships (organization_id,customer_id,plan_id)
  values (target_organization_id,target_customer_id,target_plan_id) returning id into membership_id;
  insert into public.audit_logs (organization_id,actor_user_id,action,target_type,target_id,metadata)
  values (target_organization_id,target_actor_id,'bookcrm.membership.changed','customer',target_customer_id::text,jsonb_build_object('plan_id',target_plan_id));
  return jsonb_build_object('membershipId',membership_id);
end;
$$;

create or replace function public.bookcrm_sell_package(
  target_organization_id uuid, target_customer_id uuid, target_package_id uuid, target_actor_id uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare package_row public.bookcrm_packages%rowtype; customer_package_id uuid;
begin
  select * into strict package_row from public.bookcrm_packages where organization_id = target_organization_id and id = target_package_id and active;
  insert into public.bookcrm_customer_packages (organization_id,customer_id,package_id,expires_at)
  values (target_organization_id,target_customer_id,target_package_id,
    case when package_row.validity_days is not null then now() + make_interval(days => package_row.validity_days) end)
  returning id into customer_package_id;
  insert into public.bookcrm_package_transactions (organization_id,customer_package_id,service_id,transaction_type,quantity_delta,reason,operator_user_id)
  select target_organization_id,customer_package_id,service_id,'purchase',quantity,'購入套票',target_actor_id
  from public.bookcrm_package_items where organization_id = target_organization_id and package_id = target_package_id;
  insert into public.audit_logs (organization_id,actor_user_id,action,target_type,target_id,metadata)
  values (target_organization_id,target_actor_id,'bookcrm.package.purchased','customer_package',customer_package_id::text,
    jsonb_build_object('customer_id',target_customer_id,'package_id',target_package_id,'amount',package_row.price));
  return jsonb_build_object('customerPackageId',customer_package_id);
end;
$$;

create or replace function public.bookcrm_adjust_points(
  target_organization_id uuid, target_customer_id uuid, target_delta integer, target_reason text, target_actor_id uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare balance integer; ledger_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text || ':' || target_customer_id::text,0));
  select coalesce(sum(points_delta),0)::integer into balance from public.bookcrm_points_ledger
  where organization_id = target_organization_id and customer_id = target_customer_id;
  if target_delta = 0 or balance + target_delta < 0 then raise exception using errcode = '22023', message = 'BOOKCRM_POINTS_INSUFFICIENT'; end if;
  insert into public.bookcrm_points_ledger (organization_id,customer_id,transaction_type,points_delta,reason,operator_user_id)
  values (target_organization_id,target_customer_id,'adjustment',target_delta,target_reason,target_actor_id) returning id into ledger_id;
  insert into public.audit_logs (organization_id,actor_user_id,action,target_type,target_id,metadata)
  values (target_organization_id,target_actor_id,'bookcrm.points.adjusted','points_ledger',ledger_id::text,jsonb_build_object('delta',target_delta,'reason',target_reason));
  return jsonb_build_object('ledgerId',ledger_id,'balance',balance+target_delta);
end;
$$;

create or replace function private.bookcrm_queue_appointment_change()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare template_name text;
begin
  if new.status in ('cancelled','completed','no_show') then
    update public.bookcrm_notification_jobs set status = 'cancelled', last_error = 'APPOINTMENT_CLOSED'
    where organization_id = new.organization_id and appointment_id = new.id
      and template = 'appointment_reminder' and status in ('pending','failed');
  end if;
  if new.starts_at is distinct from old.starts_at then
    update public.bookcrm_notification_jobs set status = 'cancelled', last_error = 'APPOINTMENT_RESCHEDULED'
    where organization_id = new.organization_id and appointment_id = new.id
      and template = 'appointment_reminder' and status in ('pending','failed');
    template_name := 'appointment_rescheduled';
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    template_name := 'appointment_cancelled';
  end if;
  if template_name is not null then
    insert into public.bookcrm_notification_jobs (organization_id,appointment_id,customer_id,channel,template,recipient,payload)
    select new.organization_id,new.id,new.customer_id,
      case when customer.line_user_id is not null then 'line' else 'email' end,
      template_name,coalesce(customer.line_user_id,customer.email),jsonb_build_object('startsAt',new.starts_at)
    from public.bookcrm_customers customer where customer.organization_id = new.organization_id and customer.id = new.customer_id
      and coalesce(customer.line_user_id,customer.email) is not null;
  end if;
  return new;
end;
$$;
create trigger bookcrm_queue_appointment_change after update of status,starts_at on public.bookcrm_appointments
for each row execute function private.bookcrm_queue_appointment_change();

create or replace function public.bookcrm_cleanup_expired_sandboxes()
returns integer language plpgsql security definer set search_path = pg_catalog as $$
declare sandbox record; removed integer := 0;
begin
  for sandbox in select organization_id from public.bookcrm_demo_sandboxes where expires_at < now() for update skip locked loop
    -- Only organizations carrying an expired BookCRM sandbox record are eligible.
    delete from public.bookcrm_refunds where organization_id = sandbox.organization_id;
    delete from public.bookcrm_payments where organization_id = sandbox.organization_id;
    delete from public.bookcrm_package_transactions where organization_id = sandbox.organization_id;
    delete from public.bookcrm_points_ledger where organization_id = sandbox.organization_id;
    delete from public.bookcrm_appointments where organization_id = sandbox.organization_id;
    delete from public.bookcrm_customer_packages where organization_id = sandbox.organization_id;
    delete from public.bookcrm_memberships where organization_id = sandbox.organization_id;
    delete from public.bookcrm_customers where organization_id = sandbox.organization_id;
    delete from public.bookcrm_package_items where organization_id = sandbox.organization_id;
    delete from public.bookcrm_service_resources where organization_id = sandbox.organization_id;
    delete from public.bookcrm_staff_services where organization_id = sandbox.organization_id;
    delete from public.audit_logs where organization_id = sandbox.organization_id;
    delete from public.organizations where id = sandbox.organization_id;
    removed := removed + 1;
  end loop;
  return removed;
end;
$$;

revoke all on function public.bookcrm_assign_membership(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.bookcrm_sell_package(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.bookcrm_adjust_points(uuid,uuid,integer,text,uuid) from public,anon,authenticated;
revoke all on function public.bookcrm_cleanup_expired_sandboxes() from public,anon,authenticated;
grant execute on function public.bookcrm_assign_membership(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.bookcrm_sell_package(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.bookcrm_adjust_points(uuid,uuid,integer,text,uuid) to service_role;
grant execute on function public.bookcrm_cleanup_expired_sandboxes() to service_role;

commit;
