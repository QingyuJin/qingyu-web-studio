begin;
create function public.quoteflow_create_sandbox(token_digest text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  org uuid; sales_ids uuid[]; manager_id uuid; admin_id uuid; cust uuid; tax_rule uuid;
  i integer; j integer; p uuid; q uuid; vid uuid; older uuid; actor uuid;
  payload jsonb; snap jsonb; items jsonb; result jsonb; status_name text;
  day_created timestamptz; until_date date;
begin
  insert into public.organizations(name,slug) values('禾築工程','quoteflow-'||replace(gen_random_uuid()::text,'-','')) returning id into org;
  insert into public.quoteflow_settings(organization_id,company_name,tax_id,phone,address)
    values(org,'禾築工程','90728416','08-732-1680','屏東縣屏東市仁愛路 128 號');
  insert into public.quoteflow_accounts(organization_id,name,role,can_view_cost) values
    (org,'陳怡安 Amy','sales',true),(org,'林柏宇','sales',false),(org,'黃詩涵','sales',false),
    (org,'吳建宏','manager',true),(org,'蔡雅婷','manager',true),(org,'許承翰','admin',true);
  select array_agg(id order by name) into sales_ids from public.quoteflow_accounts where organization_id=org and role='sales';
  -- Amy is always the visitor's first sales account.
  select array_agg(id order by case when name='陳怡安 Amy' then 0 else 1 end,name) into sales_ids from public.quoteflow_accounts where organization_id=org and role='sales';
  select id into manager_id from public.quoteflow_accounts where organization_id=org and role='manager' order by name limit 1;
  select id into admin_id from public.quoteflow_accounts where organization_id=org and role='admin';
  for i in 1..80 loop
    insert into public.quoteflow_customers(organization_id,owner_id,name,contact_name,phone,email,tax_id,address,notes,tags)
    values(org,sales_ids[((i-1)%3)+1],
      case when i=1 then '明盛室內設計' else
        (array['沐光','禾境','山嶼','南方','森川','璞居','日和','映築','澄舍','青木'])[((i-1)%10)+1]||
        (array['空間設計','建築工作室','工程行','生活設計','室內裝修','建設有限公司','住宅設計','創意工作室'])[((i-1)/10)+1] end,
      (array['王先生','林小姐','陳經理','黃先生','蔡小姐','許主任','吳小姐','鄭先生'])[((i-1)%8)+1],
      '09'||lpad((81000000+i)::text,8,'0'),'contact'||i||'@hezhu.example',lpad((91000000+i)::text,8,'0'),
      (array['屏東縣屏東市','高雄市鳳山區','屏東縣潮州鎮','高雄市左營區'])[((i-1)%4)+1]||'民生路 '||(i+10)||' 號',
      case when i%3=0 then '施工前請先聯絡管理員。' else '平日白天方便聯絡。' end,
      case when i%5=0 then array['長期合作','VIP'] else array['住宅翻修'] end);
  end loop;
  insert into public.quoteflow_catalog(organization_id,sku,name,description,category,kind,unit,unit_cost,unit_price) values
    (org,'BATH-001','拆除','舊浴室地壁磚與設備拆除，含現場防護。','拆除工程','service','坪',1500,2200),
    (org,'BATH-002','防水','彈性水泥防水施作與 48 小時試水。','泥作工程','service','坪',1150,1800),
    (org,'BATH-003','地磚','防滑地磚鋪設，含黏著劑與填縫。','泥作工程','product','坪',2100,3200),
    (org,'BATH-004','壁磚','壁磚鋪設，含基底整平。','泥作工程','product','坪',1900,2900),
    (org,'BATH-005','清運','拆除廢棄物分類與合法清運。','拆除工程','service','式',7800,12000),
    (org,'BATH-006','馬桶','省水單體馬桶，含安裝。','衛浴設備','product','組',8500,12500),
    (org,'BATH-007','洗手台','陶瓷洗手台，含龍頭與安裝。','衛浴設備','product','組',5600,8800),
    (org,'METAL-001','304 不鏽鋼板','2mm・120 × 240cm','金屬加工','product','片',3700,5200),
    (org,'METAL-002','雷射裁切','依核准圖面裁切。','金屬加工','service','片',280,450),
    (org,'METAL-003','折彎加工','2mm 板材折彎。','金屬加工','service','片',180,300),
    (org,'METAL-004','表面髮絲處理','細緻髮絲紋表面。','金屬加工','service','片',220,380),
    (org,'METAL-005','貨車運費','南高屏區域配送。','金屬加工','service','趟',1700,2600),
    (org,'PRINT-001','雙面彩色名片','特殊紙・雙面彩印・霧膜另選。','印刷客製','product','張',2.1,4.8),
    (org,'PRINT-002','霧膜加工','雙面霧膜。','印刷客製','service','張',0.6,1.2),
    (org,'PRINT-003','設計完稿','版面設計與印前完稿。','印刷客製','service','式',2200,3500),
    (org,'GENERAL-001','工程管理費','依前列工程費計算 8%。','管理服務','service','式',0,0);
  for i in 1..104 loop
    insert into public.quoteflow_catalog(organization_id,sku,name,description,category,kind,unit,unit_cost,unit_price)
      values(org,'CAT-'||lpad(i::text,3,'0'),
        (array['水電配管','木作收邊','室內油漆','天花板','鋁窗安裝','排水工程','隔間施作','泥作整平','門片安裝','照明配線','石材檯面','浴室暖風','地板鋪設'])[((i-1)%13)+1]||'・'||(array['標準型','耐候型','住宅型','商用型','精緻型','加強型','訂製型','維修型'])[((i-1)/13)+1],
        '依現場丈量與確認規格施工。',(array['水電工程','木作工程','裝修工程','泥作工程'])[((i-1)%4)+1],'service',
        (array['式','坪','米','組'])[((i-1)%4)+1],round((800+i*75)*0.68,2),800+i*75);
  end loop;
  insert into public.quoteflow_pricing_rules(organization_id,name,kind,value) values
    (org,'營業稅 5%','tax',5),(org,'免稅','tax',0),(org,'急件 +15%','addon',15),(org,'VIP 優惠 5%','discount',5);
  select id into tax_rule from public.quoteflow_pricing_rules where organization_id=org and kind='tax' and value=5;
  insert into public.quoteflow_pricing_rules(organization_id,catalog_id,name,kind,tiers)
    select org,id,'不鏽鋼板數量級距','tiers','[{"min":1,"price":5200},{"min":11,"price":4900},{"min":51,"price":4600}]' from public.quoteflow_catalog where organization_id=org and sku='METAL-001';
  insert into public.quoteflow_pricing_rules(organization_id,catalog_id,name,kind,tiers)
    select org,id,'名片數量級距','tiers','[{"min":1,"price":8},{"min":500,"price":4.8},{"min":1000,"price":3.8}]' from public.quoteflow_catalog where organization_id=org and sku='PRINT-001';
  insert into public.quoteflow_pricing_rules(organization_id,catalog_id,name,kind,value)
    select org,id,'設計最低收費','minimum',5000 from public.quoteflow_catalog where organization_id=org and sku='PRINT-003';
  insert into public.quoteflow_pricing_rules(organization_id,catalog_id,name,kind,value)
    select org,id,'工程管理 8%','percentage',8 from public.quoteflow_catalog where organization_id=org and sku='GENERAL-001';

  for i in 1..300 loop
    select id,owner_id into cust,actor from public.quoteflow_customers where organization_id=org order by created_at,name offset ((i-1)%80) limit 1;
    day_created:=now()-make_interval(days=>((i-1)%90),hours=>i%8);
    status_name:=(array['draft','pending_approval','sent','viewed','awaiting_reply','accepted','revision_requested','lost','expired','accepted'])[((i-1)%10)+1];
    until_date:=case when status_name='expired' then current_date-1 else current_date+14 end;
    select jsonb_agg(jsonb_build_object('catalog_id',id,'quantity',case sku when 'BATH-004' then 18 when 'BATH-001' then 6 when 'BATH-002' then 6 when 'BATH-003' then 6 else 1 end,'section',category,'discount_percent',0,'rule_ids','[]'::jsonb) order by sku) into items from public.quoteflow_catalog where organization_id=org and sku like 'BATH-%';
    payload:=jsonb_build_object('customer_id',cust,'title',(array['浴室翻修工程','老屋衛浴更新','住宅防水與貼磚','套房衛浴整修'])[((i-1)%4)+1],
      'items',items,'discount_percent',case when status_name='pending_approval' then 8 else (i%4) end,
      'tax_rule_id',tax_rule,'valid_until',until_date,'notes','施工範圍依雙方確認圖面為準。','payment_terms','確認後支付 30% 訂金，驗收後支付尾款。');
    snap:=public.quoteflow_calculate(org,actor,payload);
    insert into public.quoteflow_quotes(organization_id,customer_id,owner_id,quote_number,title,status,created_at,updated_at,accepted_at,lost_reason)
      values(org,cust,actor,'Q-'||to_char(now(),'YYYY')||'-'||lpad(i::text,4,'0'),payload->>'title',status_name,day_created,day_created+interval '2 hours',case when status_name='accepted' then day_created+interval '2 hours' end,case when status_name='lost' then (array['price','postponed','competitor','cancelled','unreachable','other'])[((i/10)%6)+1] end) returning id into q;
    insert into public.quoteflow_versions(organization_id,quote_id,version,created_by,input,snapshot,total,total_cost,margin_percent,needs_approval,valid_until,created_at)
      values(org,q,1,actor,payload,snap,(snap->>'total')::numeric,(snap->>'total_cost')::numeric,(snap->>'margin_percent')::numeric,(snap->>'needs_approval')::boolean,until_date,day_created) returning id into vid;
    if i%4=0 then
      older:=vid;
      payload:=jsonb_set(payload,'{items}',(select jsonb_agg(value) from jsonb_array_elements(items) where value->>'catalog_id'<>(select id::text from public.quoteflow_catalog where organization_id=org and sku='BATH-006')));
      snap:=public.quoteflow_calculate(org,actor,payload);
      insert into public.quoteflow_versions(organization_id,quote_id,version,created_by,input,snapshot,total,total_cost,margin_percent,needs_approval,valid_until,created_at)
        values(org,q,2,actor,payload,snap,(snap->>'total')::numeric,(snap->>'total_cost')::numeric,(snap->>'margin_percent')::numeric,(snap->>'needs_approval')::boolean,until_date,day_created+interval '1 hour') returning id into vid;
      insert into public.quoteflow_responses(organization_id,quote_id,version_id,kind,customer_name,message,created_at) values(org,q,older,'revision_requested','王先生','馬桶由我們自行準備，請移除。',day_created+interval '30 minutes');
    end if;
    update public.quoteflow_quotes set current_version_id=vid,accepted_version_id=case when status_name='accepted' then vid end where id=q;
    if status_name='pending_approval' then
      insert into public.quoteflow_approvals(organization_id,version_id,requested_by,original_amount,discount_amount) values(org,vid,actor,(snap->>'original_amount')::numeric,(snap->>'discount_amount')::numeric);
    elsif status_name='accepted' then
      insert into public.quoteflow_responses(organization_id,quote_id,version_id,kind,customer_name,created_at) values(org,q,vid,'accepted','王先生',day_created+interval '2 hours');
    elsif status_name='revision_requested' then
      insert into public.quoteflow_responses(organization_id,quote_id,version_id,kind,customer_name,message,created_at) values(org,q,vid,'revision_requested','王先生','馬桶先拿掉，地磚請換成灰色。',day_created+interval '2 hours');
    end if;
    insert into public.audit_logs(organization_id,action,target_type,target_id,metadata,created_at)
      values(org,'quoteflow.version.created','quote',q::text,jsonb_build_object('actor_name',(select name from public.quoteflow_accounts where id=actor),'version',1,'seed',true),day_created);
  end loop;
  update public.quoteflow_settings set next_quote_number=301 where organization_id=org;
  insert into public.quoteflow_sandboxes(organization_id,token_hash,expires_at) values(org,token_digest,now()+interval '24 hours');
  return jsonb_build_object('organization_id',org,'organization_name','禾築工程','expires_at',now()+interval '24 hours');
end $$;

create function public.quoteflow_analytics(org uuid,actor uuid,start_date timestamptz,end_date timestamptz)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare a public.quoteflow_accounts; result jsonb;
begin
  a:=private.quoteflow_actor(org,actor);
  if end_date<=start_date or end_date-start_date>interval '367 days' then raise exception using errcode='22023',message='QUOTEFLOW_INVALID_RANGE'; end if;
  with scoped as (
    select q.*,v.total,v.margin_percent from public.quoteflow_quotes q join public.quoteflow_versions v on v.id=q.current_version_id
    where q.organization_id=org and (a.role<>'sales' or q.owner_id=actor) and q.created_at>=start_date and q.created_at<end_date
  ) select jsonb_build_object(
    'quote_count',count(*),'quote_amount',coalesce(sum(total),0),
    'accepted_count',count(*) filter(where status='accepted'),'accepted_amount',coalesce(sum(total) filter(where status='accepted'),0),
    'win_rate',coalesce(round(count(*) filter(where status='accepted')*100.0/nullif(count(*) filter(where status in ('accepted','lost')),0),1),0),
    'average_quote',coalesce(round(avg(total),2),0),
    'average_margin',case when a.can_view_cost or a.role<>'sales' then coalesce(round(avg(margin_percent),2),0) else null end,
    'average_closing_days',coalesce(round(avg(extract(epoch from accepted_at-created_at)/86400) filter(where status='accepted'),1),0),
    'lost_reasons',coalesce((select jsonb_agg(x) from (select lost_reason as reason,count(*) as count from scoped where status='lost' group by lost_reason) x),'[]'),
    'sales',coalesce((select jsonb_agg(x) from (select ac.name,count(*) as quote_count,coalesce(sum(sc.total) filter(where sc.status='accepted'),0) as accepted_amount from scoped sc join public.quoteflow_accounts ac on ac.id=sc.owner_id group by ac.id,ac.name order by accepted_amount desc) x),'[]')
  ) into result from scoped;
  return result;
end $$;

create function public.quoteflow_expire(org uuid) returns integer language plpgsql security definer set search_path=pg_catalog as $$
declare q record; n integer=0;
begin
  for q in update public.quoteflow_quotes q set status='expired',updated_at=now() from public.quoteflow_versions v
    where q.current_version_id=v.id and q.organization_id=org and v.valid_until<(now() at time zone 'Asia/Taipei')::date
      and q.status not in ('accepted','lost','expired') returning q.id loop
    perform private.quoteflow_audit(org,null,'expired',q.id); n:=n+1;
  end loop;
  return n;
end $$;
revoke all on function public.quoteflow_create_sandbox(text),public.quoteflow_analytics(uuid,uuid,timestamptz,timestamptz),public.quoteflow_expire(uuid) from public,anon,authenticated;
grant execute on function public.quoteflow_create_sandbox(text),public.quoteflow_analytics(uuid,uuid,timestamptz,timestamptz),public.quoteflow_expire(uuid) to service_role;
commit;
