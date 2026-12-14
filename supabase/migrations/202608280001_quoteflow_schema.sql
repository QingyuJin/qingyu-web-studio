begin;

-- QuoteFlow extends Qingyu Core; identity, tenancy, audit, files and delivery
-- history remain in the existing platform tables. No browser gets table access.
create table public.quoteflow_settings (
  organization_id uuid primary key references public.organizations(id),
  company_name text not null,
  tax_id text not null default '',
  phone text not null default '',
  address text not null default '',
  logo_text text not null default '禾築',
  default_valid_days integer not null default 14 check (default_valid_days between 1 and 365),
  minimum_margin numeric(5,2) not null default 20 check (minimum_margin between 0 and 100),
  sales_discount_limit numeric(5,2) not null default 5 check (sales_discount_limit between 0 and 100),
  payment_terms text not null default '確認後支付 30% 訂金，完工驗收後支付尾款。',
  next_quote_number integer not null default 1,
  created_at timestamptz not null default now()
);

create table public.quoteflow_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  user_id uuid references auth.users(id),
  name text not null,
  role text not null check (role in ('sales','manager','admin')),
  can_view_cost boolean not null default false,
  active boolean not null default true,
  unique (id, organization_id), unique (organization_id,user_id)
);
create table public.quoteflow_customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  owner_id uuid not null,
  name text not null check (length(name) between 1 and 160),
  contact_name text not null default '', phone text not null default '',
  email text not null default '', tax_id text not null default '',
  address text not null default '', notes text not null default '',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (id,organization_id),
  foreign key (owner_id,organization_id) references public.quoteflow_accounts(id,organization_id)
);
create table public.quoteflow_catalog (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  sku text not null,
  name text not null check (length(name) between 1 and 160),
  description text not null default '',
  category text not null, kind text not null default 'service' check(kind in ('product','service')),
  unit text not null,
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  active boolean not null default true,
  unique(id,organization_id), unique(organization_id,sku)
);
create table public.quoteflow_pricing_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  catalog_id uuid,
  name text not null,
  kind text not null check (kind in ('tiers','percentage','addon','discount','minimum','tax')),
  value numeric(14,4) not null default 0 check (value >= 0),
  tiers jsonb not null default '[]',
  active boolean not null default true,
  unique(id,organization_id),
  foreign key(catalog_id,organization_id) references public.quoteflow_catalog(id,organization_id)
);
create table public.quoteflow_quotes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  customer_id uuid not null, owner_id uuid not null,
  quote_number text not null, title text not null,
  status text not null default 'draft' check(status in ('draft','pending_approval','sent','viewed','awaiting_reply','accepted','revision_requested','lost','expired')),
  current_version_id uuid, accepted_version_id uuid,
  lost_reason text check(lost_reason in ('price','postponed','competitor','cancelled','unreachable','other')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique(id,organization_id), unique(organization_id,quote_number),
  foreign key(customer_id,organization_id) references public.quoteflow_customers(id,organization_id),
  foreign key(owner_id,organization_id) references public.quoteflow_accounts(id,organization_id)
);
create table public.quoteflow_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  quote_id uuid not null, version integer not null check(version > 0),
  created_by uuid not null,
  input jsonb not null, snapshot jsonb not null,
  total numeric(14,2) not null, total_cost numeric(14,2) not null,
  margin_percent numeric(8,2) not null,
  needs_approval boolean not null default false,
  valid_until date not null,
  created_at timestamptz not null default now(),
  unique(id,organization_id), unique(id,quote_id,organization_id), unique(quote_id,version),
  foreign key(quote_id,organization_id) references public.quoteflow_quotes(id,organization_id),
  foreign key(created_by,organization_id) references public.quoteflow_accounts(id,organization_id)
);
alter table public.quoteflow_quotes add foreign key(current_version_id,id,organization_id) references public.quoteflow_versions(id,quote_id,organization_id);
alter table public.quoteflow_quotes add foreign key(accepted_version_id,id,organization_id) references public.quoteflow_versions(id,quote_id,organization_id);

create table public.quoteflow_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  version_id uuid not null,
  requested_by uuid not null, approved_by uuid,
  original_amount numeric(14,2) not null, discount_amount numeric(14,2) not null,
  requested_at timestamptz not null default now(), approved_at timestamptz,
  unique(version_id),
  foreign key(version_id,organization_id) references public.quoteflow_versions(id,organization_id),
  foreign key(requested_by,organization_id) references public.quoteflow_accounts(id,organization_id),
  foreign key(approved_by,organization_id) references public.quoteflow_accounts(id,organization_id)
);
create table public.quoteflow_shares (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  quote_id uuid not null, version_id uuid not null,
  token_hash text not null unique check(token_hash ~ '^[a-f0-9]{64}$'),
  revoked_at timestamptz, published_at timestamptz,
  first_viewed_at timestamptz, last_viewed_at timestamptz,
  view_count integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key(quote_id,organization_id) references public.quoteflow_quotes(id,organization_id),
  foreign key(version_id,quote_id,organization_id) references public.quoteflow_versions(id,quote_id,organization_id)
);
create table public.quoteflow_responses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  quote_id uuid not null, version_id uuid not null,
  kind text not null check(kind in ('accepted','revision_requested')),
  customer_name text not null, message text not null default '',
  request_metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key(version_id,quote_id,organization_id) references public.quoteflow_versions(id,quote_id,organization_id)
);
create unique index quoteflow_one_acceptance on public.quoteflow_responses(quote_id) where kind='accepted';
create table public.quoteflow_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  quote_id uuid not null unique, accepted_version_id uuid not null,
  customer_id uuid not null, title text not null, amount numeric(14,2) not null,
  status text not null default 'open' check(status in ('open','in_progress','completed')),
  created_at timestamptz not null default now(),
  foreign key(accepted_version_id,quote_id,organization_id) references public.quoteflow_versions(id,quote_id,organization_id),
  foreign key(customer_id,organization_id) references public.quoteflow_customers(id,organization_id)
);
create table public.quoteflow_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  quote_id uuid not null, version_id uuid not null,
  stored_file_id uuid not null references public.stored_files(id),
  public_to_customer boolean not null default false,
  kind text not null default 'attachment' check(kind in ('attachment','pdf')),
  created_at timestamptz not null default now(),
  foreign key(version_id,quote_id,organization_id) references public.quoteflow_versions(id,quote_id,organization_id)
);
create unique index quoteflow_version_pdf on public.quoteflow_attachments(version_id) where kind='pdf';
create table public.quoteflow_sandboxes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations(id),
  token_hash text not null unique check(token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null, created_at timestamptz not null default now()
);

create index quoteflow_customer_search on public.quoteflow_customers(organization_id,owner_id);
create index quoteflow_quote_dashboard on public.quoteflow_quotes(organization_id,owner_id,status,created_at desc);
create index quoteflow_version_quote on public.quoteflow_versions(organization_id,quote_id,version desc);
create index quoteflow_response_quote on public.quoteflow_responses(organization_id,quote_id,created_at desc);

-- Deliberately no authenticated SELECT policy on cost-bearing tables. All reads
-- go through the authenticated API and its explicit role-scoped projection.
do $$ declare t text; begin
  foreach t in array array['settings','accounts','customers','catalog','pricing_rules','quotes','versions','approvals','shares','responses','projects','attachments','sandboxes'] loop
    execute format('alter table public.%I enable row level security','quoteflow_'||t);
    execute format('alter table public.%I force row level security','quoteflow_'||t);
    execute format('revoke all on public.%I from public, anon, authenticated','quoteflow_'||t);
    execute format('grant select,insert,update,delete on public.%I to service_role','quoteflow_'||t);
  end loop;
end $$;

create function private.quoteflow_immutable() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception using errcode='23514',message='QUOTEFLOW_VERSION_IMMUTABLE'; end $$;
create trigger quoteflow_immutable_version before update or delete on public.quoteflow_versions for each row execute function private.quoteflow_immutable();
create trigger quoteflow_immutable_response before update or delete on public.quoteflow_responses for each row execute function private.quoteflow_immutable();

insert into public.permissions(key,description) values
('quoteflow.access','Use QuoteFlow'),('quoteflow.cost.read','View quote costs and margins'),
('quoteflow.approve','Approve QuoteFlow pricing'),('quoteflow.configure','Configure QuoteFlow') on conflict(key) do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('quoteflow','quoteflow',false,2097152,array['application/pdf','image/png','image/jpeg','image/webp'])
on conflict(id) do nothing;
-- Private bucket: signed storage operations are issued only by the API after
-- quote access checks. Existing permissive platform file policies are not used.
commit;
