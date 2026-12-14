begin;

create function private.quoteflow_actor(org uuid, actor uuid, quote uuid default null)
returns public.quoteflow_accounts language plpgsql security definer set search_path=pg_catalog as $$
declare a public.quoteflow_accounts; q public.quoteflow_quotes;
begin
  select * into a from public.quoteflow_accounts where id=actor and organization_id=org and active;
  if a.id is null then raise exception using errcode='42501',message='QUOTEFLOW_ACCESS_DENIED'; end if;
  if quote is not null then
    select * into q from public.quoteflow_quotes where id=quote and organization_id=org;
    if q.id is null or (a.role='sales' and q.owner_id<>a.id) then
      raise exception using errcode='42501',message='QUOTEFLOW_ACCESS_DENIED';
    end if;
  end if;
  return a;
end $$;

create function private.quoteflow_audit(org uuid, actor uuid, action_name text, target uuid, details jsonb default '{}')
returns void language sql security definer set search_path=pg_catalog as $$
  insert into public.audit_logs(organization_id,actor_user_id,action,target_type,target_id,metadata)
  values(org,(select user_id from public.quoteflow_accounts where id=actor and organization_id=org),
    'quoteflow.'||action_name,'quote',target::text,
    details||jsonb_build_object('actor_name',coalesce((select name from public.quoteflow_accounts where id=actor and organization_id=org),'客戶')));
$$;

create function public.quoteflow_calculate(org uuid, actor uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  a public.quoteflow_accounts; c public.quoteflow_customers; cfg public.quoteflow_settings;
  p public.quoteflow_catalog; r public.quoteflow_pricing_rules;
  item jsonb; tier jsonb; rid text; lines jsonb='[]'; applied jsonb;
  qty numeric; price numeric; gross numeric; amount numeric; tax_rate numeric;
  item_discount numeric; global_discount numeric; line_tax numeric; line_cost numeric;
  original numeric=0; net numeric=0; costs numeric=0; taxes numeric=0; margin numeric;
  needs boolean=false;
begin
  a:=private.quoteflow_actor(org,actor);
  select * into cfg from public.quoteflow_settings where organization_id=org;
  if cfg.organization_id is null then raise exception using errcode='22023',message='QUOTEFLOW_NOT_CONFIGURED'; end if;
  select * into c from public.quoteflow_customers where id=(payload->>'customer_id')::uuid and organization_id=org;
  if c.id is null or (a.role='sales' and c.owner_id<>a.id) then raise exception using errcode='42501',message='QUOTEFLOW_CUSTOMER_DENIED'; end if;
  if jsonb_typeof(payload->'items')<>'array' or jsonb_array_length(payload->'items') not between 1 and 100 then
    raise exception using errcode='22023',message='QUOTEFLOW_ITEMS_REQUIRED';
  end if;
  global_discount:=coalesce((payload->>'discount_percent')::numeric,0);
  if global_discount not between 0 and 100 then raise exception using errcode='22023',message='QUOTEFLOW_INVALID_DISCOUNT'; end if;
  for item in select value from jsonb_array_elements(payload->'items') loop
    select * into p from public.quoteflow_catalog where id=(item->>'catalog_id')::uuid and organization_id=org and active;
    if p.id is null then raise exception using errcode='22023',message='QUOTEFLOW_ITEM_UNAVAILABLE'; end if;
    qty:=(item->>'quantity')::numeric;
    item_discount:=coalesce((item->>'discount_percent')::numeric,0);
    if qty is null or qty not between 0.001 and 1000000 or item_discount not between 0 and 100 then
      raise exception using errcode='22023',message='QUOTEFLOW_INVALID_QUANTITY';
    end if;
    price:=p.unit_price; applied:='[]';
    for r in select * from public.quoteflow_pricing_rules where organization_id=org and catalog_id=p.id and active and kind='tiers' order by id loop
      for tier in select value from jsonb_array_elements(r.tiers) order by (value->>'min')::numeric loop
        if qty >= (tier->>'min')::numeric then price:=(tier->>'price')::numeric; end if;
      end loop;
      applied:=applied||jsonb_build_array(jsonb_build_object('name',r.name,'kind',r.kind));
    end loop;
    if item ? 'unit_price' and item->>'unit_price' is not null then
      if a.role='sales' then raise exception using errcode='42501',message='QUOTEFLOW_PRICE_PERMISSION'; end if;
      price:=(item->>'unit_price')::numeric;
    end if;
    if price not between 0 and 100000000 then raise exception using errcode='22023',message='QUOTEFLOW_INVALID_PRICE'; end if;
    gross:=round(qty*price,2);
    for r in select * from public.quoteflow_pricing_rules where organization_id=org and catalog_id=p.id and active and kind='percentage' order by id loop
      gross:=round(net*r.value/100,2); price:=round(gross/qty,4);
      applied:=applied||jsonb_build_array(jsonb_build_object('name',r.name,'kind',r.kind,'value',r.value));
    end loop;
    amount:=gross;
    for rid in select value from jsonb_array_elements_text(coalesce(item->'rule_ids','[]')) loop
      select * into r from public.quoteflow_pricing_rules where id=rid::uuid and organization_id=org and active and (catalog_id is null or catalog_id=p.id);
      if r.id is null or r.kind not in ('addon','discount') then raise exception using errcode='22023',message='QUOTEFLOW_INVALID_RULE'; end if;
      if r.kind='addon' then amount:=round(amount*(1+r.value/100),2); gross:=round(gross*(1+r.value/100),2);
      else amount:=round(amount*(1-r.value/100),2); end if;
      applied:=applied||jsonb_build_array(jsonb_build_object('name',r.name,'kind',r.kind,'value',r.value));
    end loop;
    amount:=round(amount*(1-item_discount/100)*(1-global_discount/100),2);
    for r in select * from public.quoteflow_pricing_rules where organization_id=org and catalog_id=p.id and active and kind='minimum' order by id loop
      amount:=greatest(amount,r.value); gross:=greatest(gross,r.value);
      applied:=applied||jsonb_build_array(jsonb_build_object('name',r.name,'kind',r.kind,'value',r.value));
    end loop;
    select value into tax_rate from public.quoteflow_pricing_rules
      where id=(payload->>'tax_rule_id')::uuid and organization_id=org and kind='tax' and active;
    if tax_rate is null then raise exception using errcode='22023',message='QUOTEFLOW_TAX_REQUIRED'; end if;
    line_tax:=round(amount*tax_rate/100,2); line_cost:=round(qty*p.unit_cost,2);
    if gross>0 and (gross-amount)/gross*100>cfg.sales_discount_limit then needs:=true; end if;
    original:=original+gross; net:=net+amount; costs:=costs+line_cost; taxes:=taxes+line_tax;
    lines:=lines||jsonb_build_array(jsonb_build_object(
      'catalog_id',p.id,'name',p.name,'description',coalesce(item->>'description',p.description),
      'section',coalesce(nullif(item->>'section',''),p.category),'quantity',qty,'unit',p.unit,
      'unit_price',price,'unit_cost',p.unit_cost,'cost',line_cost,'original',gross,
      'discount',gross-amount,'subtotal',amount,'tax',line_tax,'tax_rate',tax_rate,'rules',applied));
  end loop;
  margin:=case when net=0 then 0 else round((net-costs)/net*100,2) end;
  needs:=needs or margin<cfg.minimum_margin;
  return jsonb_build_object('items',lines,'original_amount',original,'discount_amount',original-net,
    'subtotal',net,'tax',taxes,'total',net+taxes,'total_cost',costs,'margin',net-costs,
    'margin_percent',margin,'needs_approval',needs,'low_margin',margin<cfg.minimum_margin,
    'customer',jsonb_build_object('name',c.name,'contact_name',c.contact_name,'phone',c.phone,'email',c.email,'tax_id',c.tax_id,'address',c.address),
    'company',jsonb_build_object('name',cfg.company_name,'tax_id',cfg.tax_id,'phone',cfg.phone,'address',cfg.address,'logo_text',cfg.logo_text),
    'title',payload->>'title','notes',coalesce(payload->>'notes',''),
    'payment_terms',coalesce(payload->>'payment_terms',cfg.payment_terms),
    'valid_until',payload->>'valid_until');
end $$;

create function public.quoteflow_mutate(org uuid, actor uuid, operation text, target uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  a public.quoteflow_accounts; q public.quoteflow_quotes; v public.quoteflow_versions;
  snap jsonb; new_id uuid; seq integer; ver integer; file_id uuid; result jsonb;
begin
  a:=private.quoteflow_actor(org,actor,case when operation in ('create','customer','catalog','rule','settings','account') then null else target end);
  if operation='customer' then
    if payload ? 'id' then
      update public.quoteflow_customers set name=payload->>'name',contact_name=payload->>'contact_name',phone=payload->>'phone',email=payload->>'email',tax_id=payload->>'tax_id',address=payload->>'address',notes=payload->>'notes',tags=array(select jsonb_array_elements_text(payload->'tags'))
        where id=(payload->>'id')::uuid and organization_id=org and (a.role<>'sales' or owner_id=a.id) returning id into new_id;
      if new_id is null then raise exception using errcode='42501',message='QUOTEFLOW_ACCESS_DENIED'; end if;
    else
      insert into public.quoteflow_customers(organization_id,owner_id,name,contact_name,phone,email,tax_id,address,notes,tags)
        values(org,actor,payload->>'name',payload->>'contact_name',payload->>'phone',payload->>'email',payload->>'tax_id',payload->>'address',payload->>'notes',array(select jsonb_array_elements_text(payload->'tags'))) returning id into new_id;
    end if;
    perform private.quoteflow_audit(org,actor,'customer.saved',new_id);
    return jsonb_build_object('id',new_id);
  elsif operation in ('catalog','rule','settings','account') then
    if a.role<>'admin' then raise exception using errcode='42501',message='QUOTEFLOW_ADMIN_REQUIRED'; end if;
    new_id:=coalesce((payload->>'id')::uuid,gen_random_uuid());
    if operation='catalog' then
      insert into public.quoteflow_catalog(id,organization_id,sku,name,description,category,kind,unit,unit_cost,unit_price,active)
      values(new_id,org,payload->>'sku',payload->>'name',payload->>'description',payload->>'category',payload->>'kind',payload->>'unit',(payload->>'unit_cost')::numeric,(payload->>'unit_price')::numeric,(payload->>'active')::boolean)
      on conflict(id) do update set name=excluded.name,description=excluded.description,category=excluded.category,kind=excluded.kind,unit=excluded.unit,unit_cost=excluded.unit_cost,unit_price=excluded.unit_price,active=excluded.active where quoteflow_catalog.organization_id=org;
    elsif operation='rule' then
      insert into public.quoteflow_pricing_rules(id,organization_id,catalog_id,name,kind,value,tiers,active)
      values(new_id,org,(payload->>'catalog_id')::uuid,payload->>'name',payload->>'kind',(payload->>'value')::numeric,payload->'tiers',(payload->>'active')::boolean)
      on conflict(id) do update set catalog_id=excluded.catalog_id,name=excluded.name,kind=excluded.kind,value=excluded.value,tiers=excluded.tiers,active=excluded.active where quoteflow_pricing_rules.organization_id=org;
    elsif operation='settings' then
      update public.quoteflow_settings set company_name=payload->>'company_name',tax_id=payload->>'tax_id',phone=payload->>'phone',address=payload->>'address',logo_text=payload->>'logo_text',default_valid_days=(payload->>'default_valid_days')::integer,minimum_margin=(payload->>'minimum_margin')::numeric,sales_discount_limit=(payload->>'sales_discount_limit')::numeric,payment_terms=payload->>'payment_terms' where organization_id=org;
    else
      update public.quoteflow_accounts set can_view_cost=(payload->>'can_view_cost')::boolean where id=(payload->>'id')::uuid and organization_id=org;
    end if;
    perform private.quoteflow_audit(org,actor,operation||'.saved',new_id);
    return jsonb_build_object('id',new_id);
  elsif operation in ('create','version') then
    snap:=public.quoteflow_calculate(org,actor,payload);
    if (payload->>'valid_until')::date < (now() at time zone 'Asia/Taipei')::date or (payload->>'valid_until')::date > current_date+365 then raise exception using errcode='22023',message='QUOTEFLOW_INVALID_EXPIRY'; end if;
    if operation='create' then
      update public.quoteflow_settings set next_quote_number=next_quote_number+1 where organization_id=org returning next_quote_number-1 into seq;
      insert into public.quoteflow_quotes(organization_id,customer_id,owner_id,quote_number,title)
      values(org,(payload->>'customer_id')::uuid,actor,'Q-'||to_char(now(),'YYYY')||'-'||lpad(seq::text,4,'0'),payload->>'title') returning * into q;
      ver:=1;
    else
      select * into q from public.quoteflow_quotes where id=target and organization_id=org for update;
      if q.status in ('accepted','lost') then raise exception using errcode='23514',message='QUOTEFLOW_CLOSED'; end if;
      if q.current_version_id is distinct from (payload->>'base_version_id')::uuid then raise exception using errcode='40001',message='QUOTEFLOW_VERSION_CONFLICT'; end if;
      select coalesce(max(version),0)+1 into ver from public.quoteflow_versions where quote_id=q.id;
      update public.quoteflow_shares set revoked_at=now() where quote_id=q.id and revoked_at is null;
    end if;
    insert into public.quoteflow_versions(organization_id,quote_id,version,created_by,input,snapshot,total,total_cost,margin_percent,needs_approval,valid_until)
      values(org,q.id,ver,actor,payload,snap,(snap->>'total')::numeric,(snap->>'total_cost')::numeric,(snap->>'margin_percent')::numeric,(snap->>'needs_approval')::boolean,(payload->>'valid_until')::date) returning id into new_id;
    update public.quoteflow_quotes set current_version_id=new_id,title=payload->>'title',customer_id=(payload->>'customer_id')::uuid,status='draft',updated_at=now() where id=q.id;
    perform private.quoteflow_audit(org,actor,'version.created',q.id,jsonb_build_object('version',ver,'version_id',new_id));
    return jsonb_build_object('id',q.id,'version_id',new_id,'version',ver);
  end if;

  select * into q from public.quoteflow_quotes where id=target and organization_id=org for update;
  select * into v from public.quoteflow_versions where id=q.current_version_id and organization_id=org;
  if operation not in ('file','delivery_finish') and payload ? 'version_id' and v.id is distinct from (payload->>'version_id')::uuid then
    raise exception using errcode='40001',message='QUOTEFLOW_VERSION_CONFLICT';
  end if;
  if operation in ('submit','approve','share','delivery_start') and (q.status in ('accepted','lost','revision_requested') or v.valid_until < (now() at time zone 'Asia/Taipei')::date) then
    raise exception using errcode='23514',message='QUOTEFLOW_NOT_SENDABLE';
  end if;
  if operation='submit' then
    insert into public.quoteflow_approvals(organization_id,version_id,requested_by,original_amount,discount_amount)
      values(org,v.id,actor,(v.snapshot->>'original_amount')::numeric,(v.snapshot->>'discount_amount')::numeric) on conflict(version_id) do nothing;
    update public.quoteflow_quotes set status='pending_approval',updated_at=now() where id=q.id;
  elsif operation='approve' then
    if a.role not in ('manager','admin') then raise exception using errcode='42501',message='QUOTEFLOW_MANAGER_REQUIRED'; end if;
    update public.quoteflow_approvals set approved_by=actor,approved_at=now() where version_id=v.id and approved_at is null;
    if not found then raise exception using errcode='23514',message='QUOTEFLOW_APPROVAL_NOT_REQUESTED'; end if;
    update public.quoteflow_quotes set status='draft',updated_at=now() where id=q.id;
  elsif operation in ('share','delivery_start') then
    if v.needs_approval and not exists(select 1 from public.quoteflow_approvals where version_id=v.id and approved_at is not null) then
      raise exception using errcode='42501',message='QUOTEFLOW_APPROVAL_REQUIRED';
    end if;
    insert into public.quoteflow_shares(organization_id,quote_id,version_id,token_hash,published_at)
    values(org,q.id,v.id,payload->>'token_hash',case when operation='share' then now() else null end) returning id into new_id;
    if operation='share' then
      update public.quoteflow_quotes set status=case when status in ('sent','viewed') then status else 'awaiting_reply' end,updated_at=now() where id=q.id;
    else
      insert into public.notification_deliveries(organization_id,channel,recipient,template,metadata)
        values(org,payload->>'channel',payload->>'recipient','quoteflow.quote',jsonb_build_object('quote_id',q.id,'version_id',v.id,'share_id',new_id)) returning id into file_id;
    end if;
    result:=jsonb_build_object('share_id',new_id,'delivery_id',file_id);
  elsif operation='delivery_finish' then
    update public.notification_deliveries set status=payload->>'status',provider_message_id=payload->>'provider_message_id',error_code=payload->>'error_code',updated_at=now()
      where id=(payload->>'delivery_id')::uuid and organization_id=org and status='queued' and metadata->>'quote_id'=q.id::text returning metadata into result;
    if not found then raise exception using errcode='23514',message='QUOTEFLOW_DELIVERY_CONFLICT'; end if;
    if payload->>'status'='sent' then
      update public.quoteflow_shares set published_at=now() where id=(result->>'share_id')::uuid and revoked_at is null;
      update public.quoteflow_quotes set status='sent',updated_at=now() where id=q.id and current_version_id=(result->>'version_id')::uuid and status in ('draft','awaiting_reply');
    end if;
  elsif operation='lost' then
    if q.status='accepted' then raise exception using errcode='23514',message='QUOTEFLOW_CLOSED'; end if;
    update public.quoteflow_quotes set status='lost',lost_reason=payload->>'reason',updated_at=now() where id=q.id;
    update public.quoteflow_shares set revoked_at=now() where quote_id=q.id;
  elsif operation='project' then
    if q.status<>'accepted' then raise exception using errcode='23514',message='QUOTEFLOW_ACCEPTANCE_REQUIRED'; end if;
    insert into public.quoteflow_projects(organization_id,quote_id,accepted_version_id,customer_id,title,amount)
      values(org,q.id,q.accepted_version_id,q.customer_id,q.title,v.total) on conflict(quote_id) do nothing;
    select jsonb_build_object('id',id) into result from public.quoteflow_projects where quote_id=q.id;
  elsif operation='file' then
    if not exists(select 1 from public.quoteflow_versions where id=(payload->>'version_id')::uuid and quote_id=q.id and organization_id=org) then raise exception using errcode='42501',message='QUOTEFLOW_ACCESS_DENIED'; end if;
    insert into public.stored_files(organization_id,owner_user_id,bucket,object_path,original_filename,content_type,size_bytes,checksum_sha256)
      values(org,a.user_id,'quoteflow',payload->>'object_path',payload->>'filename',payload->>'content_type',(payload->>'size')::bigint,payload->>'checksum') returning id into file_id;
    insert into public.quoteflow_attachments(organization_id,quote_id,version_id,stored_file_id,public_to_customer,kind)
      values(org,q.id,(payload->>'version_id')::uuid,file_id,coalesce((payload->>'public_to_customer')::boolean,false),payload->>'kind') returning id into new_id;
    result:=jsonb_build_object('id',new_id);
  else raise exception using errcode='22023',message='QUOTEFLOW_UNKNOWN_OPERATION';
  end if;
  perform private.quoteflow_audit(org,actor,operation,q.id,jsonb_build_object('version',v.version,'version_id',v.id)||coalesce(result,'{}'));
  return coalesce(result,jsonb_build_object('id',q.id));
end $$;

-- Cost-safe projection is shared by public JSON and PDF. No client supplied
-- column list or recursive object spread can accidentally include internal data.
create function public.quoteflow_public_snapshot(snap jsonb) returns jsonb language sql immutable set search_path=pg_catalog as $$
select (snap-'total_cost'-'margin'-'margin_percent'-'low_margin'-'needs_approval') ||
 jsonb_build_object('items',coalesce((select jsonb_agg(value-'unit_cost'-'cost') from jsonb_array_elements(snap->'items')),'[]'));
$$;

create function public.quoteflow_public_action(token_digest text, operation text, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s public.quoteflow_shares; q public.quoteflow_quotes; v public.quoteflow_versions; out_status text;
begin
  select * into s from public.quoteflow_shares where token_hash=token_digest and revoked_at is null and published_at is not null;
  if s.id is null then raise exception using errcode='P0002',message='QUOTEFLOW_LINK_UNAVAILABLE'; end if;
  -- The quote lock is shared with revision and conversion, preventing acceptance
  -- of an outdated version during a concurrent new-version transaction.
  select * into q from public.quoteflow_quotes where id=s.quote_id for update;
  select * into s from public.quoteflow_shares where id=s.id;
  if s.revoked_at is not null or q.current_version_id<>s.version_id then raise exception using errcode='P0002',message='QUOTEFLOW_LINK_REPLACED'; end if;
  if exists(select 1 from public.quoteflow_sandboxes where organization_id=q.organization_id and expires_at<=now()) then raise exception using errcode='P0002',message='QUOTEFLOW_SANDBOX_EXPIRED'; end if;
  select * into v from public.quoteflow_versions where id=s.version_id;
  out_status:=q.status;
  if v.valid_until < (now() at time zone 'Asia/Taipei')::date and q.status not in ('accepted','lost') then
    out_status:='expired';
    update public.quoteflow_quotes set status='expired',updated_at=now() where id=q.id and status<>'expired';
    if found then perform private.quoteflow_audit(q.organization_id,null,'expired',q.id); end if;
  end if;
  if operation in ('accepted','revision_requested') then
    if q.status='accepted' and operation='accepted' then return jsonb_build_object('status','accepted','version_id',v.id); end if;
    if out_status not in ('sent','viewed','awaiting_reply') then raise exception using errcode='23514',message='QUOTEFLOW_RESPONSE_CLOSED'; end if;
    if (payload->>'version_id')::uuid is distinct from v.id or length(trim(payload->>'customer_name')) not between 1 and 120 then raise exception using errcode='22023',message='QUOTEFLOW_CONFIRMATION_REQUIRED'; end if;
    if operation='revision_requested' and length(trim(payload->>'message')) not between 1 and 2000 then raise exception using errcode='22023',message='QUOTEFLOW_MESSAGE_REQUIRED'; end if;
    insert into public.quoteflow_responses(organization_id,quote_id,version_id,kind,customer_name,message,request_metadata)
      values(q.organization_id,q.id,v.id,operation,payload->>'customer_name',coalesce(payload->>'message',''),coalesce(payload->'request_metadata','{}'));
    update public.quoteflow_quotes set status=operation,accepted_version_id=case when operation='accepted' then v.id end,accepted_at=case when operation='accepted' then now() end,updated_at=now() where id=q.id;
    perform private.quoteflow_audit(q.organization_id,null,'customer.'||operation,q.id,jsonb_build_object('version',v.version,'customer_name',payload->>'customer_name'));
    return jsonb_build_object('status',operation,'version_id',v.id);
  elsif operation='view' then
    update public.quoteflow_shares set first_viewed_at=coalesce(first_viewed_at,now()),last_viewed_at=now(),view_count=view_count+1 where id=s.id;
    if out_status in ('sent','awaiting_reply') then
      out_status:='viewed'; update public.quoteflow_quotes set status='viewed',updated_at=now() where id=q.id;
    end if;
    perform private.quoteflow_audit(q.organization_id,null,'customer.viewed',q.id,jsonb_build_object('version',v.version));
  elsif operation<>'read' then raise exception using errcode='22023',message='QUOTEFLOW_UNKNOWN_OPERATION'; end if;
  return jsonb_build_object('id',q.id,'quote_number',q.quote_number,'version_id',v.id,'version',v.version,'created_at',v.created_at,'status',out_status,'snapshot',public.quoteflow_public_snapshot(v.snapshot));
end $$;

-- Only the server may invoke these functions. Authorization is independently
-- repeated by actor/organization and ownership inside every transaction.
revoke all on function public.quoteflow_calculate(uuid,uuid,jsonb),public.quoteflow_mutate(uuid,uuid,text,uuid,jsonb),public.quoteflow_public_snapshot(jsonb),public.quoteflow_public_action(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.quoteflow_calculate(uuid,uuid,jsonb),public.quoteflow_mutate(uuid,uuid,text,uuid,jsonb),public.quoteflow_public_snapshot(jsonb),public.quoteflow_public_action(text,text,jsonb) to service_role;
commit;
