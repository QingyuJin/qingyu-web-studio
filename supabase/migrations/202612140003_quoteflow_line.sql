begin;

-- Only fictional, signed replay messages enter this table. Never store reply tokens or LINE IDs.
create table public.quoteflow_line_cases (
  organization_id uuid not null references public.quoteflow_sandboxes(organization_id),
  event_id text not null check (length(event_id) between 1 and 128),
  message text not null check (length(message) between 1 and 5000),
  received_at timestamptz not null default clock_timestamp(),
  state text not null default 'pending' check (state in ('pending','failed','drafted')),
  review jsonb,
  approved_by uuid,
  approved_at timestamptz,
  attempts integer not null default 0,
  error_code text,
  quote_id uuid unique,
  primary key (organization_id, event_id),
  foreign key (quote_id, organization_id) references public.quoteflow_quotes(id, organization_id),
  foreign key (approved_by, organization_id) references public.quoteflow_accounts(id, organization_id),
  check ((state = 'drafted') = (quote_id is not null)),
  check ((state = 'failed') = (error_code is not null))
);
alter table public.quoteflow_line_cases enable row level security;
revoke all on public.quoteflow_line_cases from public, anon, authenticated;

create function public.quoteflow_line(org uuid, actor uuid, operation text, payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  a public.quoteflow_accounts;
  c public.quoteflow_line_cases;
  item public.quoteflow_catalog;
  cfg public.quoteflow_settings;
  tax uuid;
  customer jsonb;
  draft jsonb;
  rows_added integer;
  changes jsonb;
begin
  a := private.quoteflow_actor(org, actor);
  if a.role <> 'sales' or a.user_id is not null or not exists (
    select 1 from public.quoteflow_sandboxes where organization_id=org and expires_at>now()
  ) then raise exception using errcode='42501',message='QUOTEFLOW_ACCESS_DENIED'; end if;

  if operation='receive' then
    insert into public.quoteflow_line_cases(organization_id,event_id,message)
      select org, value->>'eventId', value->>'message' from jsonb_array_elements(payload->'events')
      on conflict (organization_id,event_id) do nothing;
    get diagnostics rows_added = row_count;
    return jsonb_build_object('inserted',rows_added);
  elsif operation='list' then
    return coalesce((select jsonb_agg(to_jsonb(inbox) order by inbox.received_at) from (
      select l.event_id,l.message,l.received_at,l.state,l.review,l.attempts,l.approved_at,
             owner.name as approved_by,l.error_code,l.quote_id,q.quote_number
      from public.quoteflow_line_cases l
      left join public.quoteflow_quotes q on q.id=l.quote_id and q.organization_id=l.organization_id
      left join public.quoteflow_accounts owner on owner.id=l.approved_by and owner.organization_id=l.organization_id
      where l.organization_id=org
    ) inbox),'[]'::jsonb);
  elsif operation not in ('approve','retry') then
    raise exception using errcode='22023',message='INVALID_LINE_OPERATION';
  end if;

  -- The row lock covers the state check, nested QuoteFlow operations and final link.
  select * into c from public.quoteflow_line_cases
    where organization_id=org and event_id=payload->>'eventId' for update;
  if not found then raise exception using errcode='P0002',message='LINE_CASE_NOT_FOUND'; end if;
  if c.state='drafted' then return jsonb_build_object('state',c.state,'quote_id',c.quote_id); end if;

  if operation='approve' and c.state='pending' then
    changes:=payload->'review';
    if coalesce(length(trim(changes->>'customer')),0) not between 1 and 80
      or coalesce((changes->>'quantity')::integer,0) not between 1 and 100 then
      raise exception using errcode='22023',message='LINE_REVIEW_REQUIRED';
    end if;
    update public.quoteflow_line_cases set review=changes, approved_by=actor, approved_at=clock_timestamp()
      where organization_id=org and event_id=c.event_id;
  elsif operation='retry' and c.state='failed' and c.approved_by=actor then
    changes:=c.review;
  else
    raise exception using errcode='PT409',message='LINE_CASE_NOT_READY';
  end if;

  -- Roll back even the new customer and audit entries on a failed attempt.
  begin
    customer:=public.quoteflow_mutate(org,actor,'customer',null,jsonb_build_object(
      'name',changes->>'customer','contact_name','','phone','','email','','tax_id','','address','','notes','','tags',jsonb_build_array('LINE 回放')));
    if operation='approve' and payload->>'simulateFailure'='true' then
      raise exception using errcode='P0001',message='LINE_DEMO_FAILURE';
    end if;
    select * into strict item from public.quoteflow_catalog where organization_id=org and sku='BATH-002' and active;
    select * into strict cfg from public.quoteflow_settings where organization_id=org;
    select id into strict tax from public.quoteflow_pricing_rules
      where organization_id=org and kind='tax' and value=5 and active order by id limit 1;
    draft:=public.quoteflow_mutate(org,actor,'create',null,jsonb_build_object(
      'customer_id',customer->>'id','title','LINE · 浴室防水工程',
      'tax_rule_id',tax,'valid_until',(now() at time zone 'Asia/Taipei')::date + cfg.default_valid_days,
      'payment_terms',cfg.payment_terms,'discount_percent',0,'notes','',
      'items',jsonb_build_array(jsonb_build_object('catalog_id',item.id,'quantity',(changes->>'quantity')::integer,
        'section',item.category,'discount_percent',0,'rule_ids','[]'::jsonb))));
    update public.quoteflow_line_cases set state='drafted', quote_id=(draft->>'id')::uuid,
      error_code=null, attempts=attempts+1 where organization_id=org and event_id=c.event_id returning * into c;
    perform private.quoteflow_audit(org,actor,'line.drafted',c.quote_id,jsonb_build_object('event_id',c.event_id));
  exception when others then
    update public.quoteflow_line_cases set state='failed', attempts=attempts+1,
      error_code=case when sqlerrm='LINE_DEMO_FAILURE' then 'DEMO_FAILURE' else 'DRAFT_FAILURE' end
      where organization_id=org and event_id=c.event_id returning * into c;
  end;
  return jsonb_build_object('state',c.state,'quote_id',c.quote_id);
end $$;
revoke all on function public.quoteflow_line(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.quoteflow_line(uuid,uuid,text,jsonb) to service_role;

commit;
