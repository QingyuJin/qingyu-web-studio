begin;

-- A service is settled by a package OR money, never automatically by both.
-- Both commands lock the same appointment before reading or changing settlement.
alter table public.bookcrm_appointments add column package_redeemed boolean not null default false;
update public.bookcrm_appointments appointment set package_redeemed=true
where exists (select 1 from public.bookcrm_package_transactions ledger
  where ledger.organization_id=appointment.organization_id and ledger.appointment_id=appointment.id
  group by ledger.appointment_id having sum(ledger.quantity_delta)<0);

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
  net_collected numeric := 0;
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
    select coalesce(sum(payment.amount),0) into net_collected from public.bookcrm_payments payment
    where payment.organization_id=target_organization_id and payment.appointment_id=target_appointment_id
      and payment.status in ('paid','partially_refunded','refunded');
    net_collected := net_collected - (select coalesce(sum(refund.amount),0) from public.bookcrm_refunds refund
      join public.bookcrm_payments payment on payment.organization_id=refund.organization_id and payment.id=refund.payment_id
      where refund.organization_id=target_organization_id and payment.appointment_id=target_appointment_id and refund.status='succeeded');
    select customer_package.id
    into package_row
    from public.bookcrm_customer_packages customer_package
    join public.bookcrm_package_items item
      on item.organization_id = customer_package.organization_id and item.package_id = customer_package.package_id
     and item.service_id = appointment_row.primary_service_id
    where net_collected = 0 and appointment_row.price > 0
      and customer_package.organization_id = target_organization_id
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

    update public.bookcrm_appointments set package_redeemed=package_used
    where organization_id=target_organization_id and id=target_appointment_id;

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

create or replace function public.bookcrm_record_onsite_payment(
  target_organization_id uuid,
  target_appointment_id uuid,
  target_amount numeric,
  target_operator_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare payment_id uuid; transaction_id text; appointment_price numeric; collected numeric; used_package boolean;
begin
  if target_amount <= 0 then raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_PAYMENT_AMOUNT'; end if;
  select price, package_redeemed into appointment_price, used_package from public.bookcrm_appointments where organization_id = target_organization_id and id = target_appointment_id for update;
  if not found then raise exception using errcode = '23503', message = 'BOOKCRM_APPOINTMENT_NOT_FOUND'; end if;
  if used_package then raise exception using errcode='22023',message='BOOKCRM_PAYMENT_EXCEEDS_BALANCE'; end if;
  select coalesce(sum(amount),0) into collected from public.bookcrm_payments
  where organization_id=target_organization_id and appointment_id=target_appointment_id and status in ('paid','partially_refunded','refunded');
  collected := collected - (select coalesce(sum(refund.amount),0) from public.bookcrm_refunds refund
    join public.bookcrm_payments payment on payment.organization_id=refund.organization_id and payment.id=refund.payment_id
    where refund.organization_id=target_organization_id and payment.appointment_id=target_appointment_id and refund.status='succeeded');
  if collected + target_amount > appointment_price then raise exception using errcode='22023',message='BOOKCRM_PAYMENT_EXCEEDS_BALANCE'; end if;
  transaction_id := 'ONSITE-' || replace(extensions.gen_random_uuid()::text, '-', '');
  insert into public.bookcrm_payments (
    organization_id, appointment_id, provider, provider_mode, amount, status, transaction_id, paid_at
  ) values (target_organization_id, target_appointment_id, 'onsite',
    case when exists (select 1 from public.bookcrm_demo_sandboxes where organization_id = target_organization_id) then 'test' else 'live' end,
    target_amount, 'paid', transaction_id, now())
  returning id into payment_id;
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (target_organization_id, target_operator_id, 'bookcrm.payment.onsite_recorded', 'payment', payment_id::text,
    jsonb_build_object('appointment_id', target_appointment_id, 'amount', target_amount));
  return jsonb_build_object('paymentId', payment_id, 'status', 'paid', 'transactionId', transaction_id);
end;
$$;

commit;
