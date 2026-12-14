begin;

create or replace function public.bookcrm_customer_summaries(target_organization_id uuid, target_customer_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(summary), '[]'::jsonb)
  from (
    select customer.id as customer_id,
      (select count(*) from public.bookcrm_appointments a where a.organization_id = target_organization_id and a.customer_id = customer.id) as bookings,
      (select count(*) from public.bookcrm_appointments a where a.organization_id = target_organization_id and a.customer_id = customer.id and a.status = 'completed') as completed,
      (select count(*) from public.bookcrm_appointments a where a.organization_id = target_organization_id and a.customer_id = customer.id and a.status = 'cancelled') as cancelled,
      (select count(*) from public.bookcrm_appointments a where a.organization_id = target_organization_id and a.customer_id = customer.id and a.status = 'no_show') as no_show,
      (select coalesce(sum(points_delta),0) from public.bookcrm_points_ledger p where p.organization_id = target_organization_id and p.customer_id = customer.id) as points,
      (select min(starts_at) from public.bookcrm_appointments a where a.organization_id = target_organization_id and a.customer_id = customer.id and a.status in ('pending','confirmed','checked_in','in_service') and a.starts_at > now()) as next_appointment_at
    from public.bookcrm_customers customer
    where customer.organization_id = target_organization_id and customer.id = any(target_customer_ids)
  ) summary;
$$;

create or replace function public.bookcrm_analytics(
  target_organization_id uuid,
  target_from timestamptz,
  target_to timestamptz,
  include_staff boolean default false,
  target_branch_ids uuid[] default null
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog
as $$
  with scoped as (
    select * from public.bookcrm_appointments appointment
    where organization_id = target_organization_id
      and (case when status = 'completed' then completed_at else starts_at end) between target_from and target_to
      and (target_branch_ids is null or branch_id = any(target_branch_ids))
  ), totals as (
    select count(*) as bookings,
      count(*) filter (where status = 'completed') as completed,
      count(*) filter (where status = 'cancelled') as cancelled,
      count(*) filter (where status = 'no_show') as no_show,
      coalesce(sum(price) filter (where status = 'completed'),0) as completed_value,
      coalesce(avg(price) filter (where status = 'completed'),0) as average_order_value,
      count(distinct customer_id) as customers
    from scoped
  ), cash as (
    select coalesce(sum(payment.amount),0) as collected
    from public.bookcrm_payments payment
    join public.bookcrm_appointments appointment on appointment.organization_id = payment.organization_id and appointment.id = payment.appointment_id
    where payment.organization_id = target_organization_id
      and payment.status in ('paid','partially_refunded','refunded')
      and payment.paid_at between target_from and target_to
      and (target_branch_ids is null or appointment.branch_id = any(target_branch_ids))
  ), refund_totals as (
    select coalesce(sum(refund.amount),0) as refunded
    from public.bookcrm_refunds refund
    join public.bookcrm_payments payment on payment.organization_id = refund.organization_id and payment.id = refund.payment_id
    join public.bookcrm_appointments appointment on appointment.organization_id = payment.organization_id and appointment.id = payment.appointment_id
    where refund.organization_id = target_organization_id and refund.status = 'succeeded'
      and refund.refunded_at between target_from and target_to
      and (target_branch_ids is null or appointment.branch_id = any(target_branch_ids))
  ), staff_summary as (
    select staff.display_name, count(*) filter (where scoped.status = 'completed') as completed,
      coalesce(sum(scoped.price) filter (where scoped.status = 'completed'),0) as service_value
    from scoped join public.bookcrm_staff_profiles staff on staff.organization_id = scoped.organization_id and staff.id = scoped.staff_id
    group by staff.id, staff.display_name order by staff.display_name
  ), service_summary as (
    select service.name, count(*) as bookings,
      count(*) filter (where scoped.status = 'completed') as completed
    from scoped join public.bookcrm_services service on service.organization_id = scoped.organization_id and service.id = scoped.primary_service_id
    group by service.id, service.name order by count(*) desc, service.name
  ), returning_customers as (
    select count(distinct customer_id) as count from scoped current_visit
    where exists (
      select 1 from public.bookcrm_appointments previous_visit
      where previous_visit.organization_id = target_organization_id and previous_visit.customer_id = current_visit.customer_id
        and previous_visit.status = 'completed' and previous_visit.starts_at < target_from
    )
  )
  select jsonb_build_object(
    'from', target_from, 'to', target_to,
    'revenue', cash.collected - refund_totals.refunded,
    'collected', cash.collected, 'refunded', refund_totals.refunded,
    'bookings', totals.bookings, 'completed', totals.completed,
    'cancelled', totals.cancelled, 'noShow', totals.no_show,
    'completionRate', case when totals.bookings = 0 then 0 else round(totals.completed::numeric / totals.bookings * 100,1) end,
    'cancellationRate', case when totals.bookings = 0 then 0 else round(totals.cancelled::numeric / totals.bookings * 100,1) end,
    'noShowRate', case when totals.bookings = 0 then 0 else round(totals.no_show::numeric / totals.bookings * 100,1) end,
    'completedValue', totals.completed_value,
    'averageOrderValue', round(totals.average_order_value,0),
    'newCustomers', greatest(totals.customers - returning_customers.count,0),
    'returningCustomers', returning_customers.count,
    'repeatVisitRate', case when totals.customers = 0 then 0 else round(returning_customers.count::numeric / totals.customers * 100,1) end,
    'staffPerformance', case when include_staff then (select coalesce(jsonb_agg(staff_summary),'[]'::jsonb) from staff_summary) else '[]'::jsonb end,
    'servicePopularity', (select coalesce(jsonb_agg(service_summary),'[]'::jsonb) from service_summary),
    'packageSales', (
      select coalesce(sum(package.price),0) from public.bookcrm_customer_packages customer_package
      join public.bookcrm_packages package on package.organization_id = customer_package.organization_id and package.id = customer_package.package_id
      where customer_package.organization_id = target_organization_id and customer_package.purchased_at between target_from and target_to
    )
  ) from totals cross join cash cross join refund_totals cross join returning_customers;
$$;

create or replace function public.bookcrm_save_note(
  target_organization_id uuid, target_customer_id uuid, target_note_id uuid,
  target_body text, target_sensitive boolean, target_actor_id uuid, target_actor_name text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare note_row public.bookcrm_customer_notes%rowtype; note_id uuid;
begin
  if target_note_id is null then
    insert into public.bookcrm_customer_notes (organization_id, customer_id, body, sensitive, author_user_id, author_name)
    values (target_organization_id, target_customer_id, target_body, target_sensitive, target_actor_id, target_actor_name)
    returning id into note_id;
  else
    select * into strict note_row from public.bookcrm_customer_notes
    where organization_id = target_organization_id and customer_id = target_customer_id and id = target_note_id for update;
    insert into public.bookcrm_customer_note_revisions (organization_id, note_id, body, edited_by, edited_by_name)
    values (target_organization_id, target_note_id, note_row.body, target_actor_id, target_actor_name);
    update public.bookcrm_customer_notes set body = target_body, sensitive = target_sensitive
    where organization_id = target_organization_id and id = target_note_id;
    note_id := target_note_id;
  end if;
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (target_organization_id, target_actor_id, 'bookcrm.customer.note_saved', 'customer_note', note_id::text,
    jsonb_build_object('customer_id', target_customer_id, 'edited', target_note_id is not null));
  return jsonb_build_object('noteId', note_id);
end;
$$;

create or replace function public.bookcrm_create_customer(
  target_organization_id uuid, target_name text, target_phone text,
  target_email text, target_tags text[], target_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare customer_id uuid; plan_id uuid;
begin
  insert into public.bookcrm_customers (organization_id, display_name, phone, email, tags)
  values (target_organization_id, target_name, target_phone, target_email, target_tags)
  returning id into customer_id;
  select id into plan_id from public.bookcrm_membership_plans
  where organization_id = target_organization_id and active order by level limit 1;
  if plan_id is not null then
    insert into public.bookcrm_memberships (organization_id, customer_id, plan_id)
    values (target_organization_id, customer_id, plan_id);
  end if;
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id)
  values (target_organization_id, target_actor_id, 'bookcrm.customer.created', 'customer', customer_id::text);
  return jsonb_build_object('customerId', customer_id);
end;
$$;

create or replace function public.bookcrm_create_exception(
  target_organization_id uuid, target_branch_id uuid, target_staff_id uuid,
  target_starts_at timestamptz, target_ends_at timestamptz, target_type text,
  target_reason text, target_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare exception_id uuid; conflicts jsonb;
begin
  insert into public.bookcrm_schedule_exceptions (
    organization_id, branch_id, staff_id, exception_type, starts_at, ends_at, available, reason
  ) values (target_organization_id, target_branch_id, target_staff_id, target_type, target_starts_at, target_ends_at,
    target_type in ('overtime','special_shift'), target_reason)
  returning id into exception_id;
  select coalesce(jsonb_agg(id),'[]'::jsonb) into conflicts
  from public.bookcrm_appointments
  where organization_id = target_organization_id and branch_id = target_branch_id
    and (target_staff_id is null or staff_id = target_staff_id)
    and status in ('pending','confirmed','checked_in','in_service')
    and tstzrange(occupied_starts_at,occupied_ends_at,'[)') && tstzrange(target_starts_at,target_ends_at,'[)');
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (target_organization_id, target_actor_id, 'bookcrm.schedule.exception_created', 'schedule_exception', exception_id::text,
    jsonb_build_object('conflicting_appointments', conflicts));
  return jsonb_build_object('exceptionId', exception_id, 'conflictingAppointments', conflicts);
end;
$$;

create or replace function public.bookcrm_update_service(
  target_organization_id uuid, target_service_id uuid, target_payload jsonb, target_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare before_row jsonb;
begin
  select to_jsonb(service) into strict before_row from public.bookcrm_services service
  where organization_id = target_organization_id and id = target_service_id for update;
  update public.bookcrm_services set
    name = target_payload->>'name', description = target_payload->>'description',
    price = (target_payload->>'price')::numeric, duration_minutes = (target_payload->>'durationMinutes')::integer,
    buffer_before_minutes = (target_payload->>'bufferBeforeMinutes')::integer,
    buffer_after_minutes = (target_payload->>'bufferAfterMinutes')::integer,
    online_bookable = (target_payload->>'onlineBookable')::boolean,
    active = (target_payload->>'active')::boolean
  where organization_id = target_organization_id and id = target_service_id;
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (target_organization_id, target_actor_id, 'bookcrm.service.updated', 'service', target_service_id::text,
    jsonb_build_object('before', before_row, 'after', target_payload));
  return jsonb_build_object('serviceId', target_service_id);
end;
$$;

create or replace function public.bookcrm_claim_notification_jobs(batch_size integer default 20)
returns setof public.bookcrm_notification_jobs
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  return query
  with claimable as (
    select id from public.bookcrm_notification_jobs
    where ((status in ('pending','failed') and scheduled_for <= now()) or (status = 'processing' and locked_at < now() - interval '10 minutes'))
      and attempts < max_attempts
    order by scheduled_for limit greatest(1, least(batch_size,100)) for update skip locked
  )
  update public.bookcrm_notification_jobs job set
    status = 'processing', locked_at = now(), attempts = attempts + 1
  from claimable where job.id = claimable.id returning job.*;
end;
$$;

create or replace function public.bookcrm_finish_notification_job(
  target_job_id uuid, target_status public.bookcrm_notification_status,
  target_provider text, target_provider_message_id text, target_error text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare job_row public.bookcrm_notification_jobs%rowtype;
begin
  select * into strict job_row from public.bookcrm_notification_jobs where id = target_job_id for update;
  if target_status not in ('sent','failed','cancelled') then
    raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_NOTIFICATION_STATUS';
  end if;
  if target_status='sent' and (nullif(target_provider,'') is null or nullif(target_provider_message_id,'') is null) then
    raise exception using errcode='22023',message='BOOKCRM_PROVIDER_RECEIPT_REQUIRED';
  end if;
  if job_row.status in ('sent','cancelled') then return; end if;
  update public.bookcrm_notification_jobs set status = target_status, locked_at = null,
    last_error = target_error, sent_at = case when target_status = 'sent' then now() else sent_at end,
    scheduled_for = case when target_status = 'failed' then now() + make_interval(mins => power(2, least(attempts,8))::integer) else scheduled_for end
  where id = target_job_id;
  insert into public.bookcrm_notification_logs (organization_id, job_id, provider, status, provider_message_id, error_code)
  values (job_row.organization_id, target_job_id, target_provider, target_status, target_provider_message_id, target_error);
end;
$$;

revoke all on function public.bookcrm_customer_summaries(uuid,uuid[]) from public,anon,authenticated;
revoke all on function public.bookcrm_analytics(uuid,timestamptz,timestamptz,boolean,uuid[]) from public,anon,authenticated;
revoke all on function public.bookcrm_save_note(uuid,uuid,uuid,text,boolean,uuid,text) from public,anon,authenticated;
revoke all on function public.bookcrm_create_customer(uuid,text,text,text,text[],uuid) from public,anon,authenticated;
revoke all on function public.bookcrm_create_exception(uuid,uuid,uuid,timestamptz,timestamptz,text,text,uuid) from public,anon,authenticated;
revoke all on function public.bookcrm_update_service(uuid,uuid,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.bookcrm_claim_notification_jobs(integer) from public,anon,authenticated;
revoke all on function public.bookcrm_finish_notification_job(uuid,public.bookcrm_notification_status,text,text,text) from public,anon,authenticated;
grant execute on function public.bookcrm_customer_summaries(uuid,uuid[]) to service_role;
grant execute on function public.bookcrm_analytics(uuid,timestamptz,timestamptz,boolean,uuid[]) to service_role;
grant execute on function public.bookcrm_save_note(uuid,uuid,uuid,text,boolean,uuid,text) to service_role;
grant execute on function public.bookcrm_create_customer(uuid,text,text,text,text[],uuid) to service_role;
grant execute on function public.bookcrm_create_exception(uuid,uuid,uuid,timestamptz,timestamptz,text,text,uuid) to service_role;
grant execute on function public.bookcrm_update_service(uuid,uuid,jsonb,uuid) to service_role;
grant execute on function public.bookcrm_claim_notification_jobs(integer) to service_role;
grant execute on function public.bookcrm_finish_notification_job(uuid,public.bookcrm_notification_status,text,text,text) to service_role;

commit;
