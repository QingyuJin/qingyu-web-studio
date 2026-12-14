begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

create temporary table sandbox as
  select (public.bookcrm_create_demo_sandbox(repeat('b',64))->>'organizationId')::uuid as org;
create temporary table actors as select org,
  (select id from public.bookcrm_branches where organization_id=org and code='TAINAN') as branch,
  (select id from public.bookcrm_services where organization_id=org and name='深層淨膚管理') as service,
  (select id from public.bookcrm_staff_profiles where organization_id=org and display_name='Amy') as amy,
  (select id from public.bookcrm_staff_profiles where organization_id=org and display_name='Iris') as iris,
  (select id from public.bookcrm_customers where organization_id=org and email='member001@mori.example') as customer,
  (select current_date + d from generate_series(15,21) d where extract(dow from current_date+d)=5) as day
  from sandbox;
create temporary table reservation as select a.*,
  (public.bookcrm_create_appointment(org,branch,customer,amy,service,(day+time '15:00') at time zone 'Asia/Taipei',
    'web','customer',null,'bookcrm-staff-appointment')->>'appointmentId')::uuid as booking
  from actors a;

select throws_ok($$select bookcrm_staff_action(org,booking,iris,null,null,'checked_in',null) from reservation$$,
  '42501','BOOKCRM_ACCESS_DENIED','a different employee cannot check in the guest');
select throws_ok($$select bookcrm_staff_action(org,booking,iris,null,(day+time '17:00') at time zone 'Asia/Taipei',null,null) from reservation$$,
  '42501','BOOKCRM_ACCESS_DENIED','a different employee cannot reschedule the appointment');
select lives_ok($$select bookcrm_staff_action(org,booking,amy,null,(day+time '17:00') at time zone 'Asia/Taipei',null,'調整') from reservation$$,
  'the assigned employee can reschedule');
select ok(exists(select 1 from reservation r cross join lateral bookcrm_available_slots(org,branch,service,day,amy) s
  where s.starts_at = (day+time '15:00') at time zone 'Asia/Taipei'), 'moving the appointment releases the original slot');
select lives_ok($$select bookcrm_staff_action(org,booking,amy,null,null,'checked_in',null) from reservation$$,'assigned employee checks in');
select lives_ok($$select bookcrm_staff_action(org,booking,amy,null,null,'in_service',null) from reservation$$,'assigned employee starts treatment');
select lives_ok($$select bookcrm_staff_action(org,booking,amy,null,null,'completed',null) from reservation$$,'assigned employee completes treatment');
select throws_ok($$select bookcrm_staff_action(org,booking,amy,null,null,'completed',null) from reservation$$,
  '22023','BOOKCRM_INVALID_STATUS_TRANSITION','duplicate completion is rejected');
select is((select count(*) from bookcrm_package_transactions where appointment_id=(select booking from reservation) and quantity_delta=-1),
  1::bigint,'only one package debit persists');
select is((select count(*) from bookcrm_appointment_status_history where appointment_id=(select booking from reservation) and actor_type='staff'),
  4::bigint,'manager history records one reschedule and three transitions');
select ok(not has_function_privilege('authenticated','public.bookcrm_staff_action(uuid,uuid,uuid,text,timestamptz,public.bookcrm_appointment_status,text)','execute'),
  'untrusted database users cannot call the privileged RPC directly');
select * from finish();
rollback;
