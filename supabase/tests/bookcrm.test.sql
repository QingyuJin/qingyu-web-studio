begin;

create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();

insert into public.organizations(id,name,slug) values
  ('b0000000-0000-4000-8000-000000000001','沐里整合驗證工作區','bookcrm-integration-check'),
  ('b0000000-0000-4000-8000-000000000002','另一間預約工作室','bookcrm-isolation-check');
select private.seed_bookcrm_tenant('b0000000-0000-4000-8000-000000000001');
select private.seed_bookcrm_tenant('b0000000-0000-4000-8000-000000000002');

select has_table('public','bookcrm_appointments','appointments are persisted');
select has_table('public','bookcrm_package_transactions','package ledger is persisted');
select has_table('public','bookcrm_notification_jobs','notification queue is persisted');
select is((select count(*) from public.bookcrm_branches where organization_id='b0000000-0000-4000-8000-000000000001'),2::bigint,'two branches');
select is((select count(*) from public.bookcrm_staff_profiles where organization_id='b0000000-0000-4000-8000-000000000001'),8::bigint,'eight staff');
select is((select count(*) from public.bookcrm_services where organization_id='b0000000-0000-4000-8000-000000000001'),20::bigint,'twenty services');
select is((select count(*) from public.bookcrm_customers where organization_id='b0000000-0000-4000-8000-000000000001'),150::bigint,'150 customers');
select is((select count(*) from public.bookcrm_appointments where organization_id='b0000000-0000-4000-8000-000000000001'),360::bigint,'360 historical appointments');

create temporary table bookcrm_test_ids as select
  'b0000000-0000-4000-8000-000000000001'::uuid as org,
  (select id from public.bookcrm_branches where organization_id='b0000000-0000-4000-8000-000000000001' and code='TAINAN') as branch,
  (select id from public.bookcrm_services where organization_id='b0000000-0000-4000-8000-000000000001' and name='深層淨膚管理') as service,
  (select id from public.bookcrm_staff_profiles where organization_id='b0000000-0000-4000-8000-000000000001' and display_name='Amy') as staff,
  (select id from public.bookcrm_staff_profiles where organization_id='b0000000-0000-4000-8000-000000000001' and display_name='Iris') as other_staff,
  (select id from public.bookcrm_customers where organization_id='b0000000-0000-4000-8000-000000000001' order by phone limit 1) as customer,
  (select id from public.bookcrm_customers where organization_id='b0000000-0000-4000-8000-000000000001' order by phone offset 1 limit 1) as other_customer,
  (select id from public.bookcrm_customers where organization_id='b0000000-0000-4000-8000-000000000002' order by phone limit 1) as foreign_customer,
  (select current_date + day from generate_series(15,21) day where extract(dow from current_date+day)=5 limit 1) as day;

select ok((select count(*) from public.bookcrm_available_slots(
  (select org from bookcrm_test_ids),(select branch from bookcrm_test_ids),(select service from bookcrm_test_ids),
  (select day from bookcrm_test_ids),(select staff from bookcrm_test_ids))) > 0,'backend computes available slots');
select ok(exists(select 1 from public.bookcrm_available_slots(
  (select org from bookcrm_test_ids),(select branch from bookcrm_test_ids),(select service from bookcrm_test_ids),
  (select day from bookcrm_test_ids),(select staff from bookcrm_test_ids))
  where (starts_at at time zone 'Asia/Taipei')::time='15:00'),'Taipei Friday 15:00 is represented exactly');

select lives_ok($$
  select public.bookcrm_create_appointment(org,branch,customer,staff,service,(day+time '15:00') at time zone 'Asia/Taipei','web','customer',null,'bookcrm-test-booking-001') from bookcrm_test_ids;
$$,'create booking');
create temporary table bookcrm_test_appointment as select id from public.bookcrm_appointments
where organization_id='b0000000-0000-4000-8000-000000000001' and idempotency_key='bookcrm-test-booking-001';
select is((select extract(epoch from occupied_ends_at-occupied_starts_at)::integer/60 from public.bookcrm_appointments where id=(select id from bookcrm_test_appointment)),110,'90 minute service occupies 110 minutes including buffers');
select lives_ok($$
  select public.bookcrm_create_appointment(org,branch,customer,staff,service,(day+time '15:00') at time zone 'Asia/Taipei','web','customer',null,'bookcrm-test-booking-001') from bookcrm_test_ids;
$$,'booking retry is idempotent');
select is((select count(*) from public.bookcrm_appointments where organization_id='b0000000-0000-4000-8000-000000000001' and idempotency_key='bookcrm-test-booking-001'),1::bigint,'retry does not duplicate appointment');
select throws_ok($$
  select public.bookcrm_create_appointment(org,branch,other_customer,staff,service,(day+time '15:00') at time zone 'Asia/Taipei','web','customer',null,'bookcrm-test-overlap-001') from bookcrm_test_ids;
$$,'23P01','BOOKCRM_SLOT_JUST_BOOKED','staff overlap is database-protected');
select throws_ok($$
  select public.bookcrm_create_appointment(org,branch,other_customer,other_staff,service,(day+time '15:00') at time zone 'Asia/Taipei','web','customer',null,'bookcrm-test-resource-001') from bookcrm_test_ids;
$$,'23P01','BOOKCRM_SLOT_JUST_BOOKED','resource collision blocks a different staff member');
select throws_ok($$
  select public.bookcrm_create_appointment(org,branch,foreign_customer,staff,service,(day+time '17:00') at time zone 'Asia/Taipei','web','customer',null,'bookcrm-test-tenant-001') from bookcrm_test_ids;
$$,'23503','BOOKCRM_CUSTOMER_NOT_FOUND','foreign tenant customer cannot be booked');

insert into public.bookcrm_schedule_exceptions(organization_id,branch_id,staff_id,exception_type,starts_at,ends_at,reason)
select org,branch,staff,'leave',(day+time '10:00') at time zone 'Asia/Taipei',(day+time '13:00') at time zone 'Asia/Taipei','測試休假' from bookcrm_test_ids;
select is((select count(*) from public.bookcrm_available_slots(
  (select org from bookcrm_test_ids),(select branch from bookcrm_test_ids),(select service from bookcrm_test_ids),
  (select day from bookcrm_test_ids),(select staff from bookcrm_test_ids)) where (starts_at at time zone 'Asia/Taipei')::time<'13:00'),0::bigint,'leave removes available slots');

update public.bookcrm_services set active=false where id=(select service from bookcrm_test_ids);
select throws_ok($$
  select public.bookcrm_create_appointment(org,branch,customer,staff,service,(day+time '17:00') at time zone 'Asia/Taipei','web','customer',null,'bookcrm-test-inactive-001') from bookcrm_test_ids;
$$,'P0002','query returned no rows','inactive service is rejected');
update public.bookcrm_services set active=true where id=(select service from bookcrm_test_ids);

select lives_ok($$
  select public.bookcrm_reschedule_appointment(org,(select id from bookcrm_test_appointment),(day+time '17:00') at time zone 'Asia/Taipei',staff,'customer',null,'調整行程') from bookcrm_test_ids;
$$,'reschedule keeps the appointment identity');
select ok(exists(select 1 from public.bookcrm_appointment_status_history where appointment_id=(select id from bookcrm_test_appointment) and action='rescheduled' and metadata ? 'from_starts_at'),'reschedule history retains old and new times');

create temporary table bookcrm_points_before as select coalesce(sum(points_delta),0)::integer as points from public.bookcrm_points_ledger where customer_id=(select customer from bookcrm_test_ids);
select lives_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from bookcrm_test_appointment),'checked_in','staff',null,null)$$,'check in records actual arrival');
select lives_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from bookcrm_test_appointment),'in_service','staff',null,null)$$,'start records actual service time');
select lives_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from bookcrm_test_appointment),'completed','staff',null,'溫和護理')$$,'complete appointment atomically');
select is((select status::text from public.bookcrm_appointments where id=(select id from bookcrm_test_appointment)),'completed','completed status persists');
select is((select coalesce(sum(points_delta),0)::integer from public.bookcrm_points_ledger where customer_id=(select customer from bookcrm_test_ids))-(select points from bookcrm_points_before),188,'completion earns real ledger points');
select is((select sum(ledger.quantity_delta) from public.bookcrm_package_transactions ledger join public.bookcrm_customer_packages owned on owned.id=ledger.customer_package_id where owned.customer_id=(select customer from bookcrm_test_ids)),4::bigint,'package deducts exactly one use');
select ok((select last_visit_at is not null and suggested_return_at > last_visit_at from public.bookcrm_customers where id=(select customer from bookcrm_test_ids)),'CRM and return recommendation update');
select throws_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from bookcrm_test_appointment),'completed','staff',null,null)$$,'22023','BOOKCRM_INVALID_STATUS_TRANSITION','completion cannot double-deduct');
select ok(exists(select 1 from public.bookcrm_notification_jobs where appointment_id=(select id from bookcrm_test_appointment) and template='revisit_reminder' and status='pending'),'follow-up is queued, not falsely sent');

select ok((select package_redeemed from public.bookcrm_appointments where id=(select id from bookcrm_test_appointment)),'package settlement persists on the appointment');
select throws_ok($$select public.bookcrm_record_onsite_payment((select org from bookcrm_test_ids),(select id from bookcrm_test_appointment),1880,null)$$,'22023','BOOKCRM_PAYMENT_EXCEEDS_BALANCE','package redemption cannot be collected again as cash');
select lives_ok($$select public.bookcrm_create_appointment(org,branch,customer,staff,service,(day+7+time '15:00') at time zone 'Asia/Taipei','phone','manager',null,'bookcrm-test-cash-001') from bookcrm_test_ids$$,'create a separate cash-settled appointment');
create temporary table bookcrm_cash_appointment as select id from public.bookcrm_appointments where idempotency_key='bookcrm-test-cash-001';
select lives_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from bookcrm_cash_appointment),'checked_in','staff',null,null)$$,'cash appointment check in');
select lives_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from bookcrm_cash_appointment),'in_service','staff',null,null)$$,'cash appointment start');
select lives_ok($$select public.bookcrm_record_onsite_payment((select org from bookcrm_test_ids),(select id from bookcrm_cash_appointment),500,null)$$,'partial onsite payment is recorded before completion');
select lives_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from bookcrm_cash_appointment),'completed','staff',null,null)$$,'a cash-settled appointment completes');
select is((select count(*) from public.bookcrm_package_transactions where appointment_id=(select id from bookcrm_cash_appointment)),0::bigint,'existing cash payment prevents automatic package deduction');
select ok(not (select package_redeemed from public.bookcrm_appointments where id=(select id from bookcrm_cash_appointment)),'cash settlement does not claim a package redemption');
select lives_ok($$select public.bookcrm_record_onsite_payment((select org from bookcrm_test_ids),(select id from bookcrm_cash_appointment),1380,null)$$,'onsite payment collects only the remaining balance');
create temporary table bookcrm_test_payment as select id from public.bookcrm_payments where appointment_id=(select id from bookcrm_cash_appointment) and amount=1380 order by created_at desc limit 1;
select lives_ok($$select public.bookcrm_refund_onsite_payment((select org from bookcrm_test_ids),(select id from bookcrm_test_payment),500,'部分退款',null)$$,'refund is a separate transaction');
select is((select status::text from public.bookcrm_payments where id=(select id from bookcrm_test_payment)),'partially_refunded','payment retains refund state');
select throws_ok($$select public.bookcrm_refund_onsite_payment((select org from bookcrm_test_ids),(select id from bookcrm_test_payment),2000,'超額退款',null)$$,'22023','BOOKCRM_INVALID_REFUND_AMOUNT','over-refund is blocked');

select lives_ok($$
  select public.bookcrm_create_appointment(org,branch,customer,staff,service,(day+time '15:00') at time zone 'Asia/Taipei','phone','manager',null,'bookcrm-test-cancel-001') from bookcrm_test_ids;
$$,'completed slot no longer reserves resources');
select lives_ok($$select public.bookcrm_cancel_appointment((select org from bookcrm_test_ids),(select id from public.bookcrm_appointments where idempotency_key='bookcrm-test-cancel-001'),'customer',null,'行程調整')$$,'cancel appointment');
select is((select count(*) from public.bookcrm_appointment_resource_allocations where appointment_id=(select id from public.bookcrm_appointments where idempotency_key='bookcrm-test-cancel-001') and active),0::bigint,'cancellation releases resources');
select lives_ok($$
  select public.bookcrm_create_appointment(org,branch,customer,staff,service,(day+time '15:00') at time zone 'Asia/Taipei','phone','manager',null,'bookcrm-test-noshow-001') from bookcrm_test_ids;
$$,'cancelled staff slot can be booked again');
select lives_ok($$select public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from public.bookcrm_appointments where idempotency_key='bookcrm-test-noshow-001'),'no_show','staff',null,null)$$,'no-show is persisted');
select ok(exists(select 1 from public.audit_logs where organization_id=(select org from bookcrm_test_ids) and action='bookcrm.appointment.completed'),'audit log is written in the same workflow');
select ok((public.bookcrm_analytics((select org from bookcrm_test_ids),now()-interval '1 day',now()+interval '1 minute',false)->>'completed')::integer>=1,'analytics changes from database aggregates');
select ok(not has_function_privilege('anon','public.bookcrm_create_appointment(uuid,uuid,uuid,uuid,uuid,timestamptz,public.bookcrm_appointment_source,text,text,text)','EXECUTE'),'anonymous cannot call privileged booking functions');

-- Administrative workflows run through the same transactional commands as the UI.
select lives_ok($$select public.bookcrm_manage(org,'brand',jsonb_build_object('name','沐里肌膚管理'),null) from bookcrm_test_ids$$,'tenant brand is configurable');
select lives_ok($$select public.bookcrm_manage(org,'recommendation',jsonb_build_object('customerId',customer,'returnAt',now()+interval '28 days'),null) from bookcrm_test_ids$$,'staff revisit recommendation persists');
select lives_ok($$select public.bookcrm_assign_membership(org,customer,(select id from public.bookcrm_membership_plans where organization_id=org and level=2),null) from bookcrm_test_ids$$,'membership assignment is persistent');
select is((select (public.bookcrm_quote(org,customer,service,staff)->>'price')::numeric from bookcrm_test_ids),1692::numeric,'server quote applies the active membership discount');
select lives_ok($$select public.bookcrm_adjust_points(org,customer,100,'客服補點',null) from bookcrm_test_ids$$,'manual points adjustment is ledger-backed');
select throws_ok($$select public.bookcrm_adjust_points(org,customer,-1000000,'不可透支',null) from bookcrm_test_ids$$,'22023','BOOKCRM_POINTS_INSUFFICIENT','points cannot go negative');
select throws_ok($$select public.bookcrm_record_onsite_payment((select org from bookcrm_test_ids),(select id from bookcrm_cash_appointment),2000,null)$$,'22023','BOOKCRM_PAYMENT_EXCEEDS_BALANCE','over-collection is rejected');
select lives_ok($$select public.bookcrm_manage(org,'customer',jsonb_build_object('customerId',customer,'name','陳宜蓁','phone','0900111222','email','member@mori.example','birthday',null,'tags',jsonb_build_array('VIP'),'returnAt',now()+interval '28 days'),null) from bookcrm_test_ids$$,'CRM tags and suggested revisit are editable');
select is((select tags[1] from public.bookcrm_customers where id=(select customer from bookcrm_test_ids)),'VIP','manual tags survive the write');
select lives_ok($$select public.bookcrm_manage(org,'branch',jsonb_build_object('name','台中工作室','code','TAICHUNG','active',true,'address','虛構測試地址'),null) from bookcrm_test_ids$$,'create a real branch');
select lives_ok($$select public.bookcrm_manage(org,'staff',jsonb_build_object('name','Evelyn','title','護理顧問','branchId',branch,'active',true),null) from bookcrm_test_ids$$,'create staff with branch membership');
select lives_ok($$select public.bookcrm_manage(org,'service',jsonb_build_object('name','舒緩諮詢','description','諮詢服務','category','顧問','price',800,'durationMinutes',30,'bufferBeforeMinutes',0,'bufferAfterMinutes',0,'onlineBookable',true,'depositRequired',false,'depositType','fixed','depositValue',0,'returnDays',28,'active',true),null) from bookcrm_test_ids$$,'create a configurable service');
select lives_ok($$select public.bookcrm_manage(org,'capability',jsonb_build_object('staffId',staff,'serviceId',service,'active',true,'customPrice',null),null) from bookcrm_test_ids$$,'edit a staff capability');
select lives_ok($$select public.bookcrm_manage(org,'resource',jsonb_build_object('branchId',branch,'name','諮詢室','resourceType','room','active',true),null) from bookcrm_test_ids$$,'create a booking resource');
select lives_ok($$select public.bookcrm_manage(org,'schedule',jsonb_build_object('branchId',branch,'staffId',staff,'weekday',0,'startsAt','10:00','endsAt','18:00','active',true),null) from bookcrm_test_ids$$,'weekly schedules can be added');
select lives_ok($$select public.bookcrm_manage(org,'hours',jsonb_build_object('branchId',branch,'weekday',0,'startsAt','10:00','endsAt','19:00','open',true),null) from bookcrm_test_ids$$,'business hours can be configured');
select lives_ok($$select public.bookcrm_manage(org,'policy',jsonb_build_object('branchId',branch,'noticeMinutes',30,'advanceDays',90,'cancellationHours',24,'reminderHours',24,'cancellationCopy','24 小時前取消可退款'),null) from bookcrm_test_ids$$,'booking and cancellation policies can be saved');
select lives_ok($$select public.bookcrm_manage(org,'membership_plan',jsonb_build_object('name','白金會員','level',3,'discountPercent',15,'pointsMultiplier',2,'active',true),null) from bookcrm_test_ids$$,'membership rules are editable, not hardcoded');
select lives_ok($$select public.bookcrm_manage(org,'package',jsonb_build_object('name','專屬淨膚三次','price',4800,'serviceId',service,'quantity',3,'validityDays',180,'active',true),null) from bookcrm_test_ids$$,'create a package definition with service quantities');
select lives_ok($$select public.bookcrm_sell_package(org,other_customer,(select id from public.bookcrm_packages where organization_id=org and name='專屬淨膚三次'),null) from bookcrm_test_ids$$,'selling a package creates its purchase ledger');
select lives_ok($$select public.bookcrm_manage(org,'package_adjustment',jsonb_build_object('customerId',customer,'customerPackageId',(select id from public.bookcrm_customer_packages where customer_id=customer limit 1),'serviceId',service,'delta',1,'reason','服務補回'),null) from bookcrm_test_ids$$,'package returns remain ledger entries');
select lives_ok($$select public.bookcrm_request_revisit(org,customer,null) from bookcrm_test_ids$$,'manual revisit is queued');
select ok((select count(*) from public.bookcrm_find_appointments((select org from bookcrm_test_ids),'Amy'))>0,'appointment search is executed in the database');

select lives_ok($$select public.bookcrm_create_exception(org,branch,staff,(day+1+time '16:00') at time zone 'Asia/Taipei',(day+1+time '20:00') at time zone 'Asia/Taipei','special_shift','午後特殊班',null) from bookcrm_test_ids$$,'special shift replaces the weekly shift for that date');
select is((select count(*) from public.bookcrm_available_slots((select org from bookcrm_test_ids),(select branch from bookcrm_test_ids),(select service from bookcrm_test_ids),(select day+1 from bookcrm_test_ids),(select staff from bookcrm_test_ids)) where (starts_at at time zone 'Asia/Taipei')::time<'16:00'),0::bigint,'special shift does not leak the old morning availability');

update public.bookcrm_appointments set status='confirmed',starts_at=now()+interval '6 hours',ends_at=now()+interval '7 hours',occupied_starts_at=now()+interval '6 hours',occupied_ends_at=now()+interval '7 hours'
where idempotency_key='bookcrm-test-cancel-001';
select public.bookcrm_schedule_reminders();
select public.bookcrm_schedule_reminders();
select is((select count(*) from public.bookcrm_notification_jobs where appointment_id=(select id from public.bookcrm_appointments where idempotency_key='bookcrm-test-cancel-001') and template='appointment_reminder' and status<>'cancelled'),1::bigint,'scheduler retries do not duplicate reminders');

insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('b1000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','member@bookcrm.example',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());
update public.bookcrm_customers set user_id='b1000000-0000-4000-8000-000000000001' where id=(select customer from bookcrm_test_ids);
insert into public.organization_memberships(organization_id,user_id,role_id)
select org,'b1000000-0000-4000-8000-000000000001',(select id from public.roles where organization_id=org and slug='customer') from bookcrm_test_ids;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*) from public.bookcrm_customers),1::bigint,'customer RLS exposes only their own CRM profile');
select is((select count(*) from public.bookcrm_appointments where organization_id='b0000000-0000-4000-8000-000000000002'),0::bigint,'cross-tenant appointments remain invisible');
select is((select count(*) from public.bookcrm_customer_notes),0::bigint,'internal notes never reach the customer');
reset role;

insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('b1000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','staff@bookcrm.example',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());
update public.bookcrm_staff_profiles set user_id='b1000000-0000-4000-8000-000000000002' where id=(select staff from bookcrm_test_ids);
insert into public.organization_memberships(organization_id,user_id,role_id)
select org,'b1000000-0000-4000-8000-000000000002',(select id from public.roles where organization_id=org and slug='staff') from bookcrm_test_ids;
set local role authenticated;
select set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"b1000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is((select count(*) from public.bookcrm_appointments where staff_id not in(select id from public.bookcrm_staff_profiles where display_name='Amy')),0::bigint,'staff RLS cannot read another employee schedule');
select is((select count(*) from public.bookcrm_points_ledger where customer_id not in(select id from public.bookcrm_customers)),0::bigint,'staff cannot read unrelated customer points through PostgREST');
reset role;

-- Cleanup is tested after RLS so the foreign tenant still exists during isolation checks.
insert into public.bookcrm_demo_sandboxes(organization_id,token_hash,expires_at) values('b0000000-0000-4000-8000-000000000002',repeat('b',64),now()-interval '1 minute');
select lives_ok($$select public.bookcrm_cleanup_expired_sandboxes()$$,'expired sandbox cleanup respects all foreign keys');
select ok(exists(select 1 from public.organizations where id='b0000000-0000-4000-8000-000000000001'),'cleanup leaves formal, unmarked tenants intact');

select is((public.bookcrm_search_customers((select org from bookcrm_test_ids))->>'count')::integer,150,'customer search counts full database before pagination');
select is(jsonb_array_length(public.bookcrm_search_customers((select org from bookcrm_test_ids))->'customers'),30,'customer search is paginated');
select is((public.bookcrm_search_customers((select org from bookcrm_test_ids),(select staff from bookcrm_test_ids))->>'count')::bigint,
  (select count(distinct customer_id) from public.bookcrm_appointments where organization_id=(select org from bookcrm_test_ids) and staff_id=(select staff from bookcrm_test_ids)),
  'staff search includes all their historical customers');
select is((public.bookcrm_search_customers((select org from bookcrm_test_ids),null,(select foreign_customer from bookcrm_test_ids))->>'count')::integer,0,'customer search rejects foreign tenant profile');
update public.bookcrm_customers set suggested_return_at=now()-interval '1 day' where id=(select other_customer from bookcrm_test_ids);
select ok((public.bookcrm_search_customers((select org from bookcrm_test_ids),null,null,'',true)->>'count')::integer>0,'due customers can be found server side');
select ok(not exists(select 1 from jsonb_array_elements(public.bookcrm_search_customers((select org from bookcrm_test_ids),null,null,'',true)->'customers') c
  where (c->>'suggested_return_at')::timestamptz>now()),'follow-up page contains no future-due customers');
select is((public.bookcrm_search_customers((select org from bookcrm_test_ids),null,null,'%')->>'count')::integer,0,'search wildcard is treated literally');
select throws_ok($$select public.bookcrm_link_profile((select org from bookcrm_test_ids),'customer',(select customer from bookcrm_test_ids),'b1000000-0000-4000-8000-000000000001',null)$$,
  '42501','BOOKCRM_OWNER_REQUIRED','profile linking requires real owner membership');
select lives_ok($$select public.bookcrm_sell_package(org,customer,(select id from public.bookcrm_packages where organization_id=org limit 1),'b1000000-0000-4000-8000-000000000002') from bookcrm_test_ids$$,'sale records staff and immutable price');
create temporary table bookcrm_sale_check as select id,purchase_price,package_id from public.bookcrm_customer_packages where sold_by_staff_id=(select staff from bookcrm_test_ids) order by purchased_at desc limit 1;
select ok((select purchase_price from bookcrm_sale_check)>0,'purchase price is snapshotted');
update public.bookcrm_packages set price=price+100 where id=(select package_id from bookcrm_sale_check);
select is((select purchase_price from public.bookcrm_customer_packages where id=(select id from bookcrm_sale_check)),(select purchase_price from bookcrm_sale_check),'catalog price edit cannot rewrite historical package sales');
select ok((public.bookcrm_analytics((select org from bookcrm_test_ids),now()-interval '30 days',now()+interval '1 day',true)->'staffPerformance'->0)?'repeat_visit_rate','owner report includes staff repeat visit rate');
select ok((public.bookcrm_analytics((select org from bookcrm_test_ids),now()-interval '30 days',now()+interval '1 day',true)->'staffPerformance'->0)?'package_sales','owner report includes staff package sales');
select is(jsonb_array_length(public.bookcrm_analytics((select org from bookcrm_test_ids),now()-interval '30 days',now()+interval '1 day',false)->'staffPerformance'),0,'manager report still hides individual staff performance');

update public.bookcrm_membership_plans set discount_percent=50,points_multiplier=5 where id=(select plan_id from public.bookcrm_memberships where customer_id=(select customer from bookcrm_test_ids) and status='active');
update public.bookcrm_memberships set starts_on=current_date+10,ends_on=null where customer_id=(select customer from bookcrm_test_ids) and status='active';
select is((public.bookcrm_quote((select org from bookcrm_test_ids),(select customer from bookcrm_test_ids),(select service from bookcrm_test_ids),(select staff from bookcrm_test_ids))->>'price')::numeric,1880::numeric,'future membership is excluded from quote');
create temporary table bookcrm_validity_slot as select slot.* from bookcrm_test_ids i cross join lateral public.bookcrm_available_slots(i.org,i.branch,i.service,i.day+21,i.staff) slot limit 1;
select lives_ok($$select public.bookcrm_create_appointment(org,branch,customer,staff,service,(select starts_at from bookcrm_validity_slot),'web','customer',null,'bookcrm-future-membership') from bookcrm_test_ids$$,'booking with future membership succeeds at regular price');
select is((select price from public.bookcrm_appointments where idempotency_key='bookcrm-future-membership'),1880::numeric,'stored booking price matches future-membership quote');
select public.bookcrm_transition_appointment(org,(select id from public.bookcrm_appointments where idempotency_key='bookcrm-future-membership'),'checked_in','staff',null,null) from bookcrm_test_ids;
select public.bookcrm_transition_appointment(org,(select id from public.bookcrm_appointments where idempotency_key='bookcrm-future-membership'),'in_service','staff',null,null) from bookcrm_test_ids;
select is((public.bookcrm_transition_appointment((select org from bookcrm_test_ids),(select id from public.bookcrm_appointments where idempotency_key='bookcrm-future-membership'),'completed','staff',null,null)->>'pointsEarned')::integer,188,'future membership cannot multiply rewards');
update public.bookcrm_memberships set starts_on=current_date-1 where customer_id=(select customer from bookcrm_test_ids) and status='active';
update public.bookcrm_membership_plans set active=false where id=(select plan_id from public.bookcrm_memberships where customer_id=(select customer from bookcrm_test_ids) and status='active');
select is((public.bookcrm_quote((select org from bookcrm_test_ids),(select customer from bookcrm_test_ids),(select service from bookcrm_test_ids),(select staff from bookcrm_test_ids))->>'price')::numeric,1880::numeric,'inactive plan is excluded from quote');
select lives_ok($$select public.bookcrm_create_appointment(org,branch,customer,staff,service,(select starts_at from bookcrm_validity_slot),'web','customer',null,'bookcrm-inactive-membership') from bookcrm_test_ids$$,'completed slot can be reused with inactive membership');
select is((select price from public.bookcrm_appointments where idempotency_key='bookcrm-inactive-membership'),1880::numeric,'inactive plan cannot discount stored booking');

select * from finish();
rollback;
