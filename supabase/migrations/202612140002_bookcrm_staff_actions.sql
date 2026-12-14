begin;

-- Staff may move or complete only their own appointment. The ownership
-- check holds the same row lock as the original scheduling/ledger functions,
-- even if a manager reassigns the appointment during a request.
create function public.bookcrm_staff_action(
  target_organization_id uuid, target_appointment_id uuid, target_staff_id uuid,
  target_actor_id text, target_starts_at timestamptz,
  target_status public.bookcrm_appointment_status, target_note text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform 1 from public.bookcrm_appointments
  where organization_id = target_organization_id
    and id = target_appointment_id and staff_id = target_staff_id
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'BOOKCRM_ACCESS_DENIED';
  end if;
  if target_starts_at is not null and target_status is null then
    return public.bookcrm_reschedule_appointment(
      target_organization_id, target_appointment_id, target_starts_at, target_staff_id,
      'staff', target_actor_id, target_note
    );
  elsif target_starts_at is null and target_status in ('checked_in', 'in_service', 'completed', 'no_show', 'confirmed') then
    return public.bookcrm_transition_appointment(
      target_organization_id, target_appointment_id, target_status, 'staff', target_actor_id, target_note
    );
  end if;
  raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_STATUS_TRANSITION';
end;
$$;

revoke all on function public.bookcrm_staff_action(uuid,uuid,uuid,text,timestamptz,public.bookcrm_appointment_status,text)
  from public, anon, authenticated;
grant execute on function public.bookcrm_staff_action(uuid,uuid,uuid,text,timestamptz,public.bookcrm_appointment_status,text)
  to service_role;
commit;
