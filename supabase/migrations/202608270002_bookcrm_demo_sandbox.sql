begin;

create or replace function private.seed_bookcrm_tenant(target_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  branch_ids uuid[] := array[extensions.gen_random_uuid(), extensions.gen_random_uuid()];
  staff_ids uuid[] := '{}';
  service_ids uuid[] := '{}';
  customer_ids uuid[] := '{}';
  plan_ids uuid[] := array[extensions.gen_random_uuid(), extensions.gen_random_uuid(), extensions.gen_random_uuid()];
  resource_ids uuid[] := array[extensions.gen_random_uuid(), extensions.gen_random_uuid()];
  package_id uuid := extensions.gen_random_uuid();
  customer_package_id uuid;
  appointment_id uuid;
  generated_id uuid;
  staff_index integer;
  service_index integer;
  customer_index integer;
  branch_index integer;
  historical_start timestamptz;
  historical_status public.bookcrm_appointment_status;
  service_duration integer;
  service_price numeric;
  staff_names text[] := array['Amy','Iris','Nina','Mika','June','Lynn','Kira','Yuri'];
  surnames text[] := array['王','林','陳','張','李','黃','吳','劉','蔡','楊','許','鄭','謝','郭','周'];
  given_names text[] := array['映涵','沛寧','子晴','庭安','允希','予恩','宥庭','品蓉','祐甄','宜璇'];
  service_names text[] := array[
    '深層淨膚管理','保濕修護管理','基礎肌膚管理','舒敏安定護理','亮采煥膚管理',
    '緊緻輪廓管理','毛孔調理管理','背部淨膚護理','頭皮舒壓護理','肩頸舒緩護理',
    '眼周修護管理','唇部修護護理','季節肌膚諮詢','水潤光采護理','高階煥膚管理',
    '手部滋養護理','腿部舒緩護理','芳香身體護理','男士淨膚管理','首次肌膚評估'
  ];
  durations integer[] := array[90,75,60,75,90,90,75,60,45,45,45,30,30,90,120,30,45,120,75,30];
  prices integer[] := array[1880,1680,1280,1780,2280,2680,1980,1380,980,980,1180,680,600,2080,3280,580,980,2880,1780,0];
begin
  if exists (select 1 from public.bookcrm_branches where organization_id = target_organization_id) then
    raise exception using errcode = '22023', message = 'BOOKCRM_TENANT_ALREADY_SEEDED';
  end if;

  insert into public.bookcrm_branches (id, organization_id, name, code, phone, address)
  values
    (branch_ids[1], target_organization_id, '沐里・台南中西店', 'TAINAN', '06-222-0188', '台南市中西區南門路 88 號'),
    (branch_ids[2], target_organization_id, '沐里・高雄美術館店', 'KAOHSIUNG', '07-552-0188', '高雄市鼓山區美術東二路 120 號');
  insert into public.bookcrm_booking_policies (organization_id, branch_id, minimum_notice_minutes, cancellation_copy)
  values
    (target_organization_id, branch_ids[1], 30, '24 小時前可免費取消。24 小時內取消，訂金依店家政策處理。'),
    (target_organization_id, branch_ids[2], 30, '24 小時前可免費取消。24 小時內取消，訂金依店家政策處理。');
  insert into public.bookcrm_branch_hours(organization_id,branch_id,weekday,starts_at,ends_at)
  select target_organization_id,branch_ids[branch],day,'10:00','20:00'
  from generate_series(1,2) branch cross join generate_series(1,6) day;

  for i in 1..8 loop
    generated_id := extensions.gen_random_uuid();
    staff_ids := array_append(staff_ids, generated_id);
    branch_index := case when i <= 4 then 1 else 2 end;
    insert into public.bookcrm_staff_profiles (id, organization_id, display_name, title, email)
    values (generated_id, target_organization_id, staff_names[i],
      case when i in (1,5) then '資深肌膚管理師' else '肌膚管理師' end,
      lower(staff_names[i]) || '@mori.example');
    insert into public.bookcrm_staff_branches (organization_id, staff_id, branch_id, is_primary)
    values (target_organization_id, generated_id, branch_ids[branch_index], true);
    for weekday in 1..6 loop
      if not (i = 1 and weekday = 2) then
        insert into public.bookcrm_schedules (organization_id, branch_id, staff_id, weekday, starts_at, ends_at)
        values
          (target_organization_id, branch_ids[branch_index], generated_id, weekday, '10:00', '13:00'),
          (target_organization_id, branch_ids[branch_index], generated_id, weekday, '14:00', '20:00');
      end if;
    end loop;
  end loop;
  insert into public.bookcrm_staff_branches (organization_id, staff_id, branch_id)
  values (target_organization_id, staff_ids[1], branch_ids[2]);

  insert into public.bookcrm_resources (id, organization_id, branch_id, name, resource_type)
  values
    (resource_ids[1], target_organization_id, branch_ids[1], '水飛梭儀器 A', 'equipment'),
    (resource_ids[2], target_organization_id, branch_ids[2], '水飛梭儀器 B', 'equipment');
  insert into public.bookcrm_resources (organization_id, branch_id, name, resource_type)
  select target_organization_id, branch_ids[branch], '獨立護理室 ' || room, 'room'
  from generate_series(1,2) branch cross join generate_series(1,4) room;

  for i in 1..20 loop
    generated_id := extensions.gen_random_uuid();
    service_ids := array_append(service_ids, generated_id);
    insert into public.bookcrm_services (
      id, organization_id, name, description, category, price, duration_minutes,
      buffer_before_minutes, buffer_after_minutes, deposit_required, deposit_value, recommended_return_days
    ) values (
      generated_id, target_organization_id, service_names[i],
      case when i = 1 then '溫和清潔、毛孔調理與舒緩修護。' when i = 20 then '了解膚況與日常習慣，安排適合的護理。' else '依當日狀態調整，保留舒適的照顧節奏。' end,
      case when i in (8,9,10,16,17,18) then '身體照護' when i in (13,20) then '諮詢' else '肌膚管理' end,
      prices[i], durations[i], case when i in (13,20) then 0 else 10 end,
      case when i in (13,20) then 0 else 10 end,
      i in (15,18), case when i in (15,18) then 500 else 0 end,
      case when i in (13,20) then null else 28 end
    );
    for staff in 1..8 loop
      if i <> 15 or staff in (2,5) then
        insert into public.bookcrm_staff_services (organization_id, staff_id, service_id)
        values (target_organization_id, staff_ids[staff], generated_id);
      end if;
    end loop;
    if i in (1,7,14) then
      insert into public.bookcrm_service_resources (organization_id, service_id, resource_id)
      values (target_organization_id, generated_id, resource_ids[1]),
        (target_organization_id, generated_id, resource_ids[2]);
    end if;
  end loop;

  insert into public.bookcrm_membership_plans (id, organization_id, name, level, discount_percent, points_multiplier, benefits)
  values
    (plan_ids[1], target_organization_id, '一般會員', 0, 0, 1, '{"birthdayGift":"生日月護理小禮"}'),
    (plan_ids[2], target_organization_id, '銀卡會員', 1, 5, 1.2, '{"birthdayGift":"生日月舒緩護理"}'),
    (plan_ids[3], target_organization_id, '金卡會員', 2, 10, 1.5, '{"birthdayGift":"生日月專屬護理","priorityBooking":true}');

  for i in 1..150 loop
    generated_id := extensions.gen_random_uuid();
    customer_ids := array_append(customer_ids, generated_id);
    insert into public.bookcrm_customers (
      id, organization_id, display_name, phone, email, birthday, preferred_staff_id, tags, created_at
    ) values (
      generated_id, target_organization_id,
      surnames[((i-1) % 15)+1] || given_names[((i-1) / 15)+1],
      '0900' || lpad(i::text, 6, '0'), 'member' || lpad(i::text,3,'0') || '@mori.example',
      date '1990-01-01' + ((i * 37) % 9000), staff_ids[((i-1) % 8)+1],
      case when i = 1 or i % 10 = 0 then array['套票客'] when i % 7 = 0 then array['VIP'] else '{}'::text[] end,
      now() - make_interval(days => 30 + i)
    );
    insert into public.bookcrm_memberships (organization_id, customer_id, plan_id, starts_on)
    values (target_organization_id, generated_id,
      plan_ids[case when i = 1 then 1 when i % 10 = 0 then 3 when i % 5 = 0 then 2 else 1 end], current_date - 90);
  end loop;

  insert into public.bookcrm_packages (id, organization_id, name, price, validity_days)
  values (package_id, target_organization_id, '深層淨膚 5 次', 8500, 365);
  insert into public.bookcrm_package_items (organization_id, package_id, service_id, quantity)
  values (target_organization_id, package_id, service_ids[1], 5);
  for i in 1..30 loop
    customer_index := case when i = 1 then 1 else i * 5 end;
    customer_package_id := extensions.gen_random_uuid();
    insert into public.bookcrm_customer_packages (id, organization_id, customer_id, package_id, purchased_at, expires_at)
    values (customer_package_id, target_organization_id, customer_ids[customer_index], package_id,
      now() - make_interval(days => i * 2), now() + interval '300 days');
    insert into public.bookcrm_package_transactions (
      organization_id, customer_package_id, service_id, transaction_type, quantity_delta, reason, created_at
    ) values (target_organization_id, customer_package_id, service_ids[1], 'purchase', 5, '體驗歷史：購入套票', now() - make_interval(days => i * 2));
    if i > 1 then
      insert into public.bookcrm_package_transactions (
        organization_id, customer_package_id, service_id, transaction_type, quantity_delta, reason
      ) values (target_organization_id, customer_package_id, service_ids[1], 'use', -(i % 3 + 1), '體驗歷史：已使用療程');
    end if;
  end loop;

  for i in 1..360 loop
    staff_index := ((i-1) % 8)+1;
    service_index := ((i-1) % 20)+1;
    if service_index = 15 and staff_index not in (2,5) then service_index := 2; end if;
    customer_index := ((i-1) % 150)+1;
    branch_index := case when staff_index <= 4 then 1 else 2 end;
    historical_start := (current_date - (((i-1) / 8)+1) + time '10:10') at time zone 'Asia/Taipei';
    historical_status := case when i % 19 = 0 then 'cancelled' when i % 29 = 0 then 'no_show' else 'completed' end;
    service_duration := durations[service_index];
    service_price := prices[service_index];
    appointment_id := extensions.gen_random_uuid();

    insert into public.bookcrm_appointments (
      id, organization_id, branch_id, customer_id, staff_id, primary_service_id, status, source,
      starts_at, ends_at, occupied_starts_at, occupied_ends_at, price, notes,
      checked_in_at, actual_started_at, completed_at, cancelled_at, cancellation_reason, created_by, created_at
    ) values (
      appointment_id, target_organization_id, branch_ids[branch_index], customer_ids[customer_index],
      staff_ids[staff_index], service_ids[service_index], historical_status,
      (array['web','line','phone','staff']::public.bookcrm_appointment_source[])[((i-1)%4)+1],
      historical_start, historical_start + make_interval(mins => service_duration),
      historical_start - interval '10 minutes', historical_start + make_interval(mins => service_duration+10),
      service_price, '虛構品牌體驗歷史',
      case when historical_status = 'completed' then historical_start - interval '5 minutes' end,
      case when historical_status = 'completed' then historical_start end,
      case when historical_status = 'completed' then historical_start + make_interval(mins => service_duration) end,
      case when historical_status = 'cancelled' then historical_start - interval '2 days' end,
      case when historical_status = 'cancelled' then '行程調整' end,
      'sandbox_seed', historical_start - interval '7 days'
    );
    insert into public.bookcrm_appointment_items (
      organization_id, appointment_id, service_id, service_name, duration_minutes, unit_price, line_total
    ) values (target_organization_id, appointment_id, service_ids[service_index], service_names[service_index],
      service_duration, service_price, service_price);
    insert into public.bookcrm_appointment_status_history (
      organization_id, appointment_id, from_status, to_status, action, actor_type, metadata, created_at
    ) values (target_organization_id, appointment_id, 'confirmed', historical_status, 'historical_import', 'sandbox_seed',
      '{"fictional":true}', historical_start + make_interval(mins => service_duration));

    if historical_status = 'completed' and service_price > 0 then
      insert into public.bookcrm_payments (
        organization_id, appointment_id, provider, provider_mode, amount, status, transaction_id, paid_at, created_at
      ) values (target_organization_id, appointment_id, 'onsite', 'test', service_price, 'paid',
        'HISTORY-' || i, historical_start + make_interval(mins => service_duration), historical_start);
      insert into public.bookcrm_points_ledger (
        organization_id, customer_id, appointment_id, transaction_type, points_delta, reason, created_at
      ) values (target_organization_id, customer_ids[customer_index], appointment_id, 'earn',
        floor(service_price / 10)::integer, '體驗歷史：完成服務', historical_start);
      update public.bookcrm_customers set
        last_visit_at = greatest(coalesce(last_visit_at, historical_start), historical_start),
        suggested_return_at = greatest(coalesce(last_visit_at, historical_start), historical_start) + interval '28 days'
      where organization_id = target_organization_id and id = customer_ids[customer_index];
    end if;
  end loop;

  insert into public.bookcrm_schedule_exceptions (organization_id, branch_id, staff_id, exception_type, starts_at, ends_at, reason)
  values
    (target_organization_id, branch_ids[1], staff_ids[1], 'leave',
      (current_date + 7)::timestamp at time zone 'Asia/Taipei', (current_date + 8)::timestamp at time zone 'Asia/Taipei', '特休'),
    (target_organization_id, branch_ids[1], staff_ids[2], 'break',
      (current_date + 2 + time '15:00') at time zone 'Asia/Taipei', (current_date + 2 + time '16:00') at time zone 'Asia/Taipei', '教育訓練'),
    (target_organization_id, branch_ids[2], null, 'closure',
      (current_date + 14)::timestamp at time zone 'Asia/Taipei', (current_date + 15)::timestamp at time zone 'Asia/Taipei', '設備保養');
  insert into public.bookcrm_customer_notes (organization_id, customer_id, body, author_name)
  values (target_organization_id, customer_ids[1], '偏好 Amy；希望晚上聯絡。', '店長');
  insert into public.audit_logs (organization_id, action, target_type, target_id, metadata)
  values (target_organization_id, 'bookcrm.sandbox.seeded', 'organization', target_organization_id::text,
    jsonb_build_object('fictional', true, 'branches', 2, 'staff', 8, 'services', 20, 'customers', 150, 'appointments', 360));
end;
$$;

create or replace function public.bookcrm_create_demo_sandbox(requested_token_hash text, ttl_minutes integer default 1440)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  sandbox_id uuid := extensions.gen_random_uuid();
  organization_id uuid := extensions.gen_random_uuid();
  expiry timestamptz;
begin
  if requested_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_SANDBOX_TOKEN';
  end if;
  expiry := now() + make_interval(mins => greatest(15, least(coalesce(ttl_minutes,1440),1440)));
  insert into public.organizations (id, name, slug)
  values (organization_id, '沐里肌膚管理 MORI Skin Studio', 'bookcrm-demo-' || left(replace(organization_id::text,'-',''),16));
  perform private.seed_bookcrm_tenant(organization_id);
  insert into public.bookcrm_demo_sandboxes (id, organization_id, token_hash, expires_at)
  values (sandbox_id, organization_id, requested_token_hash, expiry);
  return jsonb_build_object('sandboxId', sandbox_id, 'organizationId', organization_id,
    'organizationName', '沐里肌膚管理 MORI Skin Studio', 'expiresAt', expiry);
end;
$$;

revoke all on function private.seed_bookcrm_tenant(uuid) from public, anon, authenticated;
revoke all on function public.bookcrm_create_demo_sandbox(text, integer) from public, anon, authenticated;
grant execute on function private.seed_bookcrm_tenant(uuid) to service_role;
grant execute on function public.bookcrm_create_demo_sandbox(text, integer) to service_role;

commit;
