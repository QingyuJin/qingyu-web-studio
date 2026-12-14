begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(47);
create temporary table qf_fixture(org uuid,actor uuid,manager uuid,other_actor uuid,quote uuid,v1 uuid,v2 uuid,input jsonb);
do $$ declare s jsonb; org uuid; a uuid; m uuid; result jsonb; input jsonb;
begin
  s:=public.quoteflow_create_sandbox(repeat('b',64)); org:=(s->>'organization_id')::uuid;
  select id into a from public.quoteflow_accounts where organization_id=org and name='陳怡安 Amy';
  select id into m from public.quoteflow_accounts where organization_id=org and role='manager' order by name limit 1;
  input:=jsonb_build_object('customer_id',(select id from public.quoteflow_customers where organization_id=org and name='明盛室內設計'),
    'title','驗收浴室翻修','valid_until',current_date+14,'tax_rule_id',(select id from public.quoteflow_pricing_rules where organization_id=org and kind='tax' and value=5),
    'discount_percent',8,'payment_terms','分期付款','notes','完整驗收',
    'items',(select jsonb_agg(jsonb_build_object('catalog_id',id,'quantity',case sku when 'BATH-004' then 18 when 'BATH-001' then 6 when 'BATH-002' then 6 when 'BATH-003' then 6 else 1 end,'section',category,'discount_percent',0,'rule_ids','[]'::jsonb) order by sku) from public.quoteflow_catalog where organization_id=org and sku like 'BATH-%'));
  result:=public.quoteflow_mutate(org,a,'create',null,input);
  insert into qf_fixture values(org,a,m,(select id from public.quoteflow_accounts where organization_id=org and role='sales' and id<>a limit 1),(result->>'id')::uuid,(result->>'version_id')::uuid,null,input);
end $$;
select is((select count(*)::integer from quoteflow_customers where organization_id=f.org),80,'80 realistic customers persist') from qf_fixture f;
select is((select count(*)::integer from quoteflow_catalog where organization_id=f.org),120,'120 catalog items persist') from qf_fixture f;
select is((select count(*)::integer from quoteflow_quotes where organization_id=f.org),301,'300 historical quotes plus newly created quote') from qf_fixture f;
select is((public.quoteflow_calculate(org,actor,jsonb_set(input,'{discount_percent}','0'))->>'total')::numeric,135135::numeric,'server price calculation including tax') from qf_fixture;
select is((public.quoteflow_calculate(org,actor,jsonb_set(input,'{discount_percent}','0'))->>'total_cost')::numeric,84600::numeric,'cost calculation') from qf_fixture;
select is((public.quoteflow_calculate(org,actor,jsonb_set(input,'{discount_percent}','0'))->>'margin_percent')::numeric,34.27::numeric,'margin uses net sales excluding tax') from qf_fixture;
select ok((select needs_approval from quoteflow_versions where id=v1),'8 percent discount requires approval') from qf_fixture;
select throws_ok(format('select public.quoteflow_mutate(%L,%L,''share'',%L,%L)',org,actor,quote,jsonb_build_object('version_id',v1,'token_hash',repeat('c',64))), '42501','QUOTEFLOW_APPROVAL_REQUIRED','cannot publish unapproved discount') from qf_fixture;
select throws_ok(format('select public.quoteflow_mutate(%L,%L,''approve'',%L,%L)',org,actor,quote,jsonb_build_object('version_id',v1)), '42501','QUOTEFLOW_MANAGER_REQUIRED','sales cannot approve') from qf_fixture;
select throws_ok(format('select public.quoteflow_mutate(%L,%L,''submit'',%L,%L)',org,other_actor,quote,jsonb_build_object('version_id',v1)), '42501','QUOTEFLOW_ACCESS_DENIED','IDOR: sales cannot mutate another sales quote') from qf_fixture;
select public.quoteflow_mutate(org,actor,'submit',quote,jsonb_build_object('version_id',v1)) from qf_fixture;
select public.quoteflow_mutate(org,manager,'approve',quote,jsonb_build_object('version_id',v1)) from qf_fixture;
select ok((select approved_at is not null and approved_by=f.manager from quoteflow_approvals where version_id=f.v1),'approval and approver persist') from qf_fixture f;
select public.quoteflow_mutate(org,actor,'share',quote,jsonb_build_object('version_id',v1,'token_hash',repeat('c',64))) from qf_fixture;
select ok(not ((public.quoteflow_public_action(repeat('c',64),'view')->'snapshot') ? 'total_cost'),'public quote excludes total cost');
select ok(not ((public.quoteflow_public_action(repeat('c',64),'read')->'snapshot'->'items'->0) ? 'unit_cost'),'public line excludes unit cost');
select is((select status from quoteflow_quotes where id=quote),'viewed','view state persists') from qf_fixture;
select is((select view_count from quoteflow_shares where token_hash=repeat('c',64)),1,'only explicit view increments count');
select public.quoteflow_public_action(repeat('c',64),'revision_requested',jsonb_build_object('version_id',v1,'customer_name','王先生','message','馬桶先拿掉。')) from qf_fixture;
select is((select message from quoteflow_responses where quote_id=quote and kind='revision_requested'),'馬桶先拿掉。','customer message persists') from qf_fixture;
update qf_fixture set input=jsonb_set(input||jsonb_build_object('base_version_id',v1),'{items}',(select jsonb_agg(value) from jsonb_array_elements(input->'items') where value->>'catalog_id'<>(select id::text from quoteflow_catalog where organization_id=org and sku='BATH-006')));
update qf_fixture set v2=(public.quoteflow_mutate(org,actor,'version',quote,input)->>'version_id')::uuid;
select is((select version from quoteflow_versions where id=v2),2,'new revision is V2') from qf_fixture;
select throws_ok(format('select public.quoteflow_mutate(%L,%L,''version'',%L,%L)',org,actor,quote,input),'PT409','QUOTEFLOW_VERSION_CONFLICT','stale version returns non-retryable conflict') from qf_fixture;
select is((select total from quoteflow_versions where id=v1),124324.2::numeric,'V1 price is retained') from qf_fixture;
select throws_ok(format('update public.quoteflow_versions set total=1 where id=%L',v1),'23514','QUOTEFLOW_VERSION_IMMUTABLE','database prevents overwriting old quote') from qf_fixture;
select is(public.quoteflow_public_action(repeat('c',64),'read')->>'status','superseded','V1 is read only');
select ok(public.quoteflow_public_action(repeat('c',64),'view')->>'latest_version_id' is null,'draft V2 is private');
select throws_ok(format('select public.quoteflow_public_action(repeat(''c'',64),''accepted'',%L)',jsonb_build_object('version_id',v1,'customer_name','Client')),'PT409','QUOTEFLOW_LINK_REPLACED','stale V1 rejected') from qf_fixture;
select public.quoteflow_mutate(org,actor,'submit',quote,jsonb_build_object('version_id',v2)) from qf_fixture;
select public.quoteflow_mutate(org,manager,'approve',quote,jsonb_build_object('version_id',v2)) from qf_fixture;
select public.quoteflow_mutate(org,actor,'share',quote,jsonb_build_object('version_id',v2,'token_hash',repeat('d',64))) from qf_fixture;
select is(public.quoteflow_public_action(repeat('c',64),'view')->>'latest_version_id',v2::text,'published V2 is discoverable') from qf_fixture;
select public.quoteflow_public_action(repeat('c',64),'latest',jsonb_build_object('version_id',v2,'token_hash',repeat('9',64))) from qf_fixture;
select is(public.quoteflow_public_action(repeat('9',64),'read')->>'version_id',v2::text,'review link is scoped to V2') from qf_fixture;
select is((select count(*) from quoteflow_responses where quote_id=quote and kind='accepted'),0::bigint,'opening latest does not accept') from qf_fixture;
select public.quoteflow_public_action(repeat('d',64),'accepted',jsonb_build_object('version_id',v2,'customer_name','王先生')) from qf_fixture;
select is((select accepted_version_id from quoteflow_quotes where id=quote),v2,'acceptance bound to exact V2') from qf_fixture;
select throws_ok(format('select public.quoteflow_public_action(repeat(''d'',64),''accepted'',%L)',jsonb_build_object('version_id',v1,'customer_name','Client')),'PT409','QUOTEFLOW_VERSION_CONFLICT','idempotency never accepts the wrong version') from qf_fixture;
select public.quoteflow_public_action(repeat('d',64),'accepted',jsonb_build_object('version_id',v2,'customer_name','王先生')) from qf_fixture;
select is((select count(*)::integer from quoteflow_responses where quote_id=quote and kind='accepted'),1,'repeated acceptance is idempotent') from qf_fixture;
select public.quoteflow_mutate(org,actor,'project',quote,jsonb_build_object('version_id',v2)) from qf_fixture;
select public.quoteflow_mutate(org,actor,'project',quote,jsonb_build_object('version_id',v2)) from qf_fixture;
select is((select count(*)::integer from quoteflow_projects where quote_id=quote),1,'formal project persists once') from qf_fixture;
select ok((select count(*)>8 from audit_logs where target_id=quote::text),'audit spans full workflow') from qf_fixture;
select ok(not has_table_privilege('authenticated','public.quoteflow_versions','SELECT'),'RLS defense: browser cannot read cost table');
select ok(not has_function_privilege('anon','public.quoteflow_mutate(uuid,uuid,text,uuid,jsonb)','EXECUTE'),'anon cannot call privileged mutations');
select throws_ok(format('select public.quoteflow_calculate(%L,%L,%L)',gen_random_uuid(),actor,input),'42501','QUOTEFLOW_ACCESS_DENIED','tenant isolation enforced inside SQL') from qf_fixture;
select throws_ok(format('select public.quoteflow_mutate(%L,%L,''version'',%L,%L)',org,actor,quote,input),'23514','QUOTEFLOW_CLOSED','accepted quote cannot be revised') from qf_fixture;
select ok((select not public from storage.buckets where id='quoteflow'),'file storage is private');
insert into quoteflow_shares(organization_id,quote_id,version_id,token_hash,published_at) select q.organization_id,q.id,q.current_version_id,repeat('e',64),now() from quoteflow_quotes q join qf_fixture f on f.org=q.organization_id where q.status='expired' limit 1;
select is(public.quoteflow_public_action(repeat('e',64),'view')->>'status','expired','expired quotes remain readable but closed');
select lives_ok(format('select public.quoteflow_expire(%L)',org),'expiry sweep can run before loading workspace') from qf_fixture;
create function pg_temp.qf_price(item_sku text,quantity numeric,rule_name text default null) returns jsonb language sql as $$
  select public.quoteflow_calculate(f.org,f.actor,f.input||jsonb_build_object('discount_percent',0,'items',jsonb_build_array(jsonb_build_object('catalog_id',c.id,'quantity',quantity,'rule_ids',case when rule_name is null then '[]'::jsonb else jsonb_build_array((select id from quoteflow_pricing_rules where organization_id=f.org and name=rule_name)) end))))
  from qf_fixture f join quoteflow_catalog c on c.organization_id=f.org and c.sku=item_sku;
$$;
select is((pg_temp.qf_price('METAL-001',10)->'items'->0->>'unit_price')::numeric,5200::numeric,'metal tier 1 through 10');
select is((pg_temp.qf_price('METAL-001',11)->'items'->0->>'unit_price')::numeric,4900::numeric,'metal tier 11 through 50');
select is((pg_temp.qf_price('METAL-001',51)->'items'->0->>'unit_price')::numeric,4600::numeric,'metal tier 51 onward');
select is((pg_temp.qf_price('PRINT-001',500,'急件 +15%')->>'subtotal')::numeric,2760::numeric,'printing quantity tier plus rush addon');
select is((pg_temp.qf_price('PRINT-001',500,'VIP 優惠 5%')->>'subtotal')::numeric,2280::numeric,'VIP percent discount');
select is((pg_temp.qf_price('PRINT-003',1)->>'subtotal')::numeric,5000::numeric,'minimum charge rule');
select is((public.quoteflow_calculate(f.org,f.actor,f.input||jsonb_build_object('discount_percent',0,'items',jsonb_build_array(
jsonb_build_object('catalog_id',(select id from quoteflow_catalog where organization_id=f.org and sku='BATH-001'),'quantity',6),
jsonb_build_object('catalog_id',(select id from quoteflow_catalog where organization_id=f.org and sku='GENERAL-001'),'quantity',1))))->>'subtotal')::numeric,14256::numeric,'management percentage of preceding engineering amount') from qf_fixture f;
select is((public.quoteflow_search(org,actor,'Q-2026-0301')->>'total')::integer,1,'database search finds quote outside initial history page') from qf_fixture;
select public.floworder_consume_rate_limit('quoteflow.test',repeat('f',64),1,60);
select is((public.floworder_consume_rate_limit('quoteflow.test',repeat('f',64),1,60)->>'allowed')::boolean,false,'rate limit enforced by database');
select * from finish(true);
select jsonb_build_object('tests',41,'failed',num_failed(),'suite','quoteflow') as result;
rollback;
