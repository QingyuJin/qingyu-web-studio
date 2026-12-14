begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(17);

create temp table line_fixture as
select (public.quoteflow_create_sandbox(repeat('e',64))->>'organization_id')::uuid org;
create temp view line_sales as
select f.org,a.id actor from line_fixture f join quoteflow_accounts a
  on a.organization_id=f.org and a.name='陳怡安 Amy';
create function pg_temp.replay(op text, data jsonb) returns jsonb language sql as $$
  select public.quoteflow_line(org,actor,op,data) from line_sales;
$$;

select ok(not has_function_privilege('anon','public.quoteflow_line(uuid,uuid,text,jsonb)','execute'),
  'Anonymous clients cannot call privileged RPC');
select ok(not has_table_privilege('authenticated','public.quoteflow_line_cases','select'),
  'Authenticated clients cannot read the queue directly');
select is(pg_temp.replay('receive','{"events": [{"eventId":"A","message":"Waterproofing"},{"eventId":"A","message":"redelivery"},{"eventId":"B","message":"Waterproofing"}]}'),
  '{"inserted":2}'::jsonb,'Batch deduplication uses event ID');
select is(pg_temp.replay('receive','{"events":[{"eventId":"A","message":"retry"}]}'),
  '{"inserted":0}'::jsonb,'Redelivery does not change the first message');
select is((select message from quoteflow_line_cases,line_sales where organization_id=org and event_id='A'),
  'Waterproofing','Original question is preserved');
select throws_ok($$select pg_temp.replay('retry','{"eventId":"A"}')$$,
  'PT409','LINE_CASE_NOT_READY','Retry cannot bypass approval');
select is((select count(*)::integer from quoteflow_quotes,line_sales where organization_id=org),300,'No draft before approval');
select is(pg_temp.replay('approve','{"eventId":"A","review":{"customer":"Demo","quantity":4},"simulateFailure":true}')->>'state',
  'failed','Error after customer creation is persisted');
select is((select count(*)::integer from quoteflow_customers,line_sales where organization_id=org),80,'Customer insert rolled back');
select is((select count(*)::integer from quoteflow_quotes,line_sales where organization_id=org),300,'Failed attempt did not create a draft');
select is(pg_temp.replay('retry','{"eventId":"A"}')->>'state','drafted','Retry reuses approved data');
select is(pg_temp.replay('approve','{"eventId":"A","review":{"customer":"Other","quantity":9}}')->>'quote_id',
  pg_temp.replay('retry','{"eventId":"A"}')->>'quote_id','Repeated approvals return the same quote');
select is((select count(*)::integer from quoteflow_quotes,line_sales where organization_id=org),301,'Exactly one draft');
select is((select count(*)::integer from quoteflow_customers,line_sales where organization_id=org),81,'Exactly one customer');
select is((select v.snapshot->'customer'->>'name' from quoteflow_versions v join quoteflow_line_cases c
  on c.quote_id=v.quote_id join line_sales f on c.organization_id=f.org where c.event_id='A' and v.version=1),
  'Demo','Approved customer retained in QuoteFlow snapshot');
select is((select attempts from quoteflow_line_cases,line_sales where organization_id=org and event_id='A'),
  2,'No extra attempts on successful redeliveries');
update quoteflow_sandboxes set expires_at=now()-interval '1 minute' from line_sales where organization_id=org;
select throws_ok($$select pg_temp.replay('list','{}')$$,
  '42501','QUOTEFLOW_ACCESS_DENIED','Expired sandboxes are denied');
select * from finish(true);
rollback;
