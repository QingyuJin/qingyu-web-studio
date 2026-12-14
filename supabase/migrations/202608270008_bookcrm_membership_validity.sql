begin;

-- Booking, quote and reward must reject inactive or future memberships.
create or replace function public.bookcrm_create_appointment(
  target_organization_id uuid,
  target_branch_id uuid,
  target_customer_id uuid,
  target_staff_id uuid,
  target_service_id uuid,
  target_starts_at timestamptz,
  target_source public.bookcrm_appointment_source,
  target_created_by text,
  target_notes text,
  target_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  service_row public.bookcrm_services%rowtype;
  policy_row public.bookcrm_booking_policies%rowtype;
  appointment_id uuid;
  target_ends_at timestamptz;
  occupied_start timestamptz;
  occupied_end timestamptz;
  local_date date;
  local_start timestamp;
  deposit numeric(12,2);
  effective_price numeric(12,2);
  membership_discount numeric(5,2) := 0;
  resource_row record;
begin
  if target_idempotency_key is null or char_length(target_idempotency_key) < 8 then
    raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_IDEMPOTENCY_KEY';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text || ':' || target_idempotency_key, 0));

  select id into appointment_id from public.bookcrm_appointments
  where organization_id = target_organization_id and idempotency_key = target_idempotency_key;
  if appointment_id is not null then
    if not exists(select 1 from public.bookcrm_appointments a where a.id=appointment_id and a.customer_id=target_customer_id
      and a.branch_id=target_branch_id and a.staff_id=target_staff_id and a.primary_service_id=target_service_id and a.starts_at=target_starts_at) then
      raise exception using errcode='22023',message='BOOKCRM_IDEMPOTENCY_MISMATCH';
    end if;
    return jsonb_build_object('appointmentId', appointment_id, 'idempotent', true);
  end if;

  select * into strict service_row from public.bookcrm_services
  where organization_id = target_organization_id and id = target_service_id and active;
  select * into strict policy_row from public.bookcrm_booking_policies
  where organization_id = target_organization_id and branch_id = target_branch_id;

  if target_source in ('web', 'line') and not service_row.online_bookable then
    raise exception using errcode = '22023', message = 'BOOKCRM_SERVICE_NOT_ONLINE_BOOKABLE';
  end if;
  if not exists (
    select 1 from public.bookcrm_customers where organization_id = target_organization_id and id = target_customer_id
  ) then raise exception using errcode = '23503', message = 'BOOKCRM_CUSTOMER_NOT_FOUND'; end if;
  if not exists (
    select 1 from public.bookcrm_staff_services capability
    join public.bookcrm_staff_profiles staff on staff.organization_id = capability.organization_id and staff.id = capability.staff_id
    join public.bookcrm_staff_branches branch on branch.organization_id = capability.organization_id and branch.staff_id = capability.staff_id
    where capability.organization_id = target_organization_id and capability.staff_id = target_staff_id
      and capability.service_id = target_service_id and capability.active and staff.active and branch.branch_id = target_branch_id
  ) then raise exception using errcode = '22023', message = 'BOOKCRM_STAFF_CANNOT_PROVIDE_SERVICE'; end if;

  target_ends_at := target_starts_at + make_interval(mins => service_row.duration_minutes);
  occupied_start := target_starts_at - make_interval(mins => service_row.buffer_before_minutes);
  occupied_end := target_ends_at + make_interval(mins => service_row.buffer_after_minutes);
  local_start := target_starts_at at time zone policy_row.timezone;
  local_date := local_start::date;

  if target_starts_at < now() + make_interval(mins => case when target_source = 'walk_in' then 0 else policy_row.minimum_notice_minutes end)
     or local_date > (now() at time zone policy_row.timezone)::date + policy_row.maximum_advance_days then
    raise exception using errcode = '22023', message = 'BOOKCRM_BOOKING_POLICY_DENIED';
  end if;
  if not exists (select 1 from public.bookcrm_branches where organization_id = target_organization_id and id = target_branch_id and active) then
    raise exception using errcode = '22023', message = 'BOOKCRM_BRANCH_UNAVAILABLE';
  end if;
  if exists (
    select 1 from public.bookcrm_service_resources requirement
    join public.bookcrm_resources resource on resource.organization_id = requirement.organization_id and resource.id = requirement.resource_id
    where requirement.organization_id = target_organization_id and requirement.service_id = target_service_id
      and requirement.required and resource.branch_id = target_branch_id and not resource.active
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_RESOURCE_UNAVAILABLE'; end if;
  if not exists (
    select 1 from private.bookcrm_working_windows(target_organization_id,target_branch_id,target_staff_id,local_date) working
    where occupied_start >= working.window_start and occupied_end <= working.window_end
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_STAFF_NOT_WORKING'; end if;
  if exists (
    select 1 from public.bookcrm_schedule_exceptions exception
    where exception.organization_id = target_organization_id and exception.branch_id = target_branch_id
      and (exception.staff_id is null or exception.staff_id = target_staff_id) and not exception.available
      and tstzrange(exception.starts_at, exception.ends_at, '[)') && tstzrange(occupied_start, occupied_end, '[)')
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_SCHEDULE_EXCEPTION'; end if;

  select coalesce(custom_price,service_row.price) into effective_price from public.bookcrm_staff_services
  where organization_id=target_organization_id and staff_id=target_staff_id and service_id=target_service_id;
  select coalesce(plan.discount_percent,0) into membership_discount
  from public.bookcrm_memberships membership
  join public.bookcrm_membership_plans plan on plan.organization_id=membership.organization_id and plan.id=membership.plan_id
  where membership.organization_id=target_organization_id and membership.customer_id=target_customer_id
    and plan.active and membership.starts_on<=current_date and membership.status='active' and (membership.ends_on is null or membership.ends_on>=current_date);
  effective_price := round(coalesce(effective_price,service_row.price)*(1-coalesce(membership_discount,0)/100),2);
  deposit := case
    when not service_row.deposit_required then 0
    when service_row.deposit_type = 'percent' then round(effective_price * service_row.deposit_value / 100, 2)
    else service_row.deposit_value
  end;

  begin
    insert into public.bookcrm_appointments (
      organization_id, branch_id, customer_id, staff_id, primary_service_id,
      status, source, starts_at, ends_at, occupied_starts_at, occupied_ends_at,
      price, deposit_amount, notes, idempotency_key, created_by
    ) values (
      target_organization_id, target_branch_id, target_customer_id, target_staff_id, target_service_id,
      'confirmed', target_source, target_starts_at, target_ends_at, occupied_start, occupied_end,
      effective_price, least(deposit,effective_price), nullif(btrim(target_notes), ''), target_idempotency_key, target_created_by
    ) returning id into appointment_id;

    insert into public.bookcrm_appointment_items (
      organization_id, appointment_id, service_id, service_name, duration_minutes, unit_price, line_total
    ) values (
      target_organization_id, appointment_id, service_row.id, service_row.name,
      service_row.duration_minutes, effective_price, effective_price
    );

    for resource_row in
      select requirement.resource_id
      from public.bookcrm_service_resources requirement
      join public.bookcrm_resources resource on resource.organization_id = requirement.organization_id and resource.id = requirement.resource_id
      where requirement.organization_id = target_organization_id and requirement.service_id = target_service_id
        and requirement.required and resource.branch_id = target_branch_id and resource.active
      order by requirement.resource_id
    loop
      perform 1 from public.bookcrm_resources resource
      where resource.organization_id = target_organization_id and resource.id = resource_row.resource_id
      for update;
      insert into public.bookcrm_appointment_resource_allocations (
        organization_id, appointment_id, resource_id, starts_at, ends_at
      ) values (target_organization_id, appointment_id, resource_row.resource_id, occupied_start, occupied_end);
    end loop;
  exception when exclusion_violation then
    raise exception using errcode = '23P01', message = 'BOOKCRM_SLOT_JUST_BOOKED';
  end;

  insert into public.bookcrm_appointment_status_history (
    organization_id, appointment_id, from_status, to_status, action, actor_type, actor_id
  ) values (target_organization_id, appointment_id, null, 'confirmed', 'created', target_created_by, target_created_by);

  insert into public.audit_logs (organization_id, action, target_type, target_id, metadata)
  values (target_organization_id, 'bookcrm.appointment.created', 'appointment', appointment_id::text,
    jsonb_build_object('source', target_source, 'staff_id', target_staff_id, 'starts_at', target_starts_at));

  insert into public.bookcrm_notification_jobs (
    organization_id, appointment_id, customer_id, channel, template, recipient, payload, scheduled_for
  )
  select target_organization_id, appointment_id, customer.id,
    case when customer.line_user_id is not null then 'line' else 'email' end,
    'appointment_confirmed', coalesce(customer.line_user_id, customer.email),
    jsonb_build_object('appointmentId', appointment_id), now()
  from public.bookcrm_customers customer
  where customer.organization_id = target_organization_id and customer.id = target_customer_id
    and coalesce(customer.line_user_id, customer.email) is not null;

  return jsonb_build_object('appointmentId', appointment_id, 'status', 'confirmed', 'idempotent', false);
end;
$$;

create or replace function public.bookcrm_transition_appointment(
  target_organization_id uuid,
  target_appointment_id uuid,
  target_status public.bookcrm_appointment_status,
  target_actor_type text,
  target_actor_id text,
  target_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  appointment_row public.bookcrm_appointments%rowtype;
  package_row record;
  point_multiplier numeric(6,2) := 1;
  points_earned integer := 0;
  package_used boolean := false;
  return_days integer;
begin
  select * into strict appointment_row from public.bookcrm_appointments
  where organization_id = target_organization_id and id = target_appointment_id for update;
  if not (
    (appointment_row.status = 'confirmed' and target_status in ('checked_in', 'cancelled', 'no_show')) or
    (appointment_row.status = 'pending' and target_status in ('confirmed', 'cancelled')) or
    (appointment_row.status = 'checked_in' and target_status in ('in_service', 'cancelled', 'no_show')) or
    (appointment_row.status = 'in_service' and target_status = 'completed')
  ) then raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_STATUS_TRANSITION'; end if;

  update public.bookcrm_appointments set
    status = target_status,
    checked_in_at = case when target_status = 'checked_in' then now() else checked_in_at end,
    actual_started_at = case when target_status = 'in_service' then now() else actual_started_at end,
    completed_at = case when target_status = 'completed' then now() else completed_at end
  where organization_id = target_organization_id and id = target_appointment_id;
  if target_status in ('completed', 'cancelled', 'no_show') then
    update public.bookcrm_appointment_resource_allocations set active = false
    where organization_id = target_organization_id and appointment_id = target_appointment_id;
  end if;

  if target_status = 'completed' then
    perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text || ':' || appointment_row.customer_id::text, 0));
    select customer_package.id
    into package_row
    from public.bookcrm_customer_packages customer_package
    join public.bookcrm_package_items item
      on item.organization_id = customer_package.organization_id and item.package_id = customer_package.package_id
     and item.service_id = appointment_row.primary_service_id
    where customer_package.organization_id = target_organization_id
      and customer_package.customer_id = appointment_row.customer_id
      and customer_package.status = 'active'
      and (customer_package.expires_at is null or customer_package.expires_at > now())
      and (
        select coalesce(sum(ledger.quantity_delta), 0) from public.bookcrm_package_transactions ledger
        where ledger.organization_id = customer_package.organization_id and ledger.customer_package_id = customer_package.id
          and (ledger.service_id = appointment_row.primary_service_id or ledger.service_id is null)
      ) > 0
    order by customer_package.expires_at nulls last, customer_package.purchased_at
    limit 1
    for update of customer_package;
    if package_row.id is not null then
      insert into public.bookcrm_package_transactions (
        organization_id, customer_package_id, service_id, appointment_id, transaction_type, quantity_delta, reason
      ) values (target_organization_id, package_row.id, appointment_row.primary_service_id, target_appointment_id, 'use', -1, '完成服務自動扣除');
      package_used := true;
    end if;

    select coalesce(plan.points_multiplier, 1) into point_multiplier
    from public.bookcrm_memberships membership
    join public.bookcrm_membership_plans plan on plan.organization_id = membership.organization_id and plan.id = membership.plan_id
    where membership.organization_id = target_organization_id and membership.customer_id = appointment_row.customer_id
      and plan.active and membership.starts_on <= current_date and membership.status = 'active' and (membership.ends_on is null or membership.ends_on >= current_date)
    order by plan.level desc limit 1;
    points_earned := floor(appointment_row.price / 10 * coalesce(point_multiplier, 1));
    if points_earned > 0 then
      insert into public.bookcrm_points_ledger (
        organization_id, customer_id, appointment_id, transaction_type, points_delta, reason, expires_at
      ) values (target_organization_id, appointment_row.customer_id, target_appointment_id, 'earn', points_earned, '完成服務', now() + interval '1 year');
    end if;
    select recommended_return_days into return_days from public.bookcrm_services
    where organization_id = target_organization_id and id = appointment_row.primary_service_id;
    update public.bookcrm_customers set last_visit_at = now(),
      suggested_return_at = case when return_days is null then suggested_return_at else now() + make_interval(days => return_days) end
    where organization_id = target_organization_id and id = appointment_row.customer_id;
    if return_days is not null then
      insert into public.bookcrm_notification_jobs (
        organization_id, appointment_id, customer_id, channel, template, recipient, payload, scheduled_for
      )
      select target_organization_id, target_appointment_id, customer.id,
        case when customer.line_user_id is not null then 'line' else 'email' end,
        'revisit_reminder', coalesce(customer.line_user_id, customer.email),
        jsonb_build_object('appointmentId', target_appointment_id, 'days', return_days),
        now() + make_interval(days => return_days)
      from public.bookcrm_customers customer
      where customer.organization_id = target_organization_id and customer.id = appointment_row.customer_id
        and coalesce(customer.line_user_id, customer.email) is not null;
    end if;
  end if;

  insert into public.bookcrm_appointment_status_history (
    organization_id, appointment_id, from_status, to_status, action, actor_type, actor_id, reason
  ) values (target_organization_id, target_appointment_id, appointment_row.status, target_status,
    'status_changed', target_actor_type, target_actor_id, target_note);
  insert into public.audit_logs (organization_id, action, target_type, target_id, metadata)
  values (target_organization_id, 'bookcrm.appointment.' || target_status::text, 'appointment', target_appointment_id::text,
    jsonb_build_object('from', appointment_row.status, 'to', target_status, 'actor', target_actor_type,
      'package_used', package_used, 'points_earned', points_earned));
  return jsonb_build_object('appointmentId', target_appointment_id, 'status', target_status,
    'packageUsed', package_used, 'pointsEarned', points_earned);
end;
$$;


commit;
