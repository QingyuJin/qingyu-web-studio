begin;

create extension if not exists btree_gist with schema extensions;

create type public.bookcrm_appointment_status as enum (
  'pending', 'confirmed', 'checked_in', 'in_service', 'completed', 'cancelled', 'no_show'
);
create type public.bookcrm_appointment_source as enum ('web', 'line', 'staff', 'phone', 'walk_in');
create type public.bookcrm_payment_status as enum ('pending', 'authorized', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded');
create type public.bookcrm_notification_status as enum ('pending', 'processing', 'sent', 'failed', 'cancelled');

create table public.bookcrm_branches (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  code text not null check (code ~ '^[A-Z0-9_-]{2,30}$'),
  timezone text not null default 'Asia/Taipei',
  phone text,
  address text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, code)
);

create table public.bookcrm_staff_profiles (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  display_name text not null check (char_length(display_name) between 1 and 80),
  title text not null default '美容師',
  email text,
  phone text,
  avatar_path text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, user_id)
);

create table public.bookcrm_staff_branches (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  staff_id uuid not null,
  branch_id uuid not null,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (organization_id, staff_id, branch_id),
  foreign key (organization_id, staff_id) references public.bookcrm_staff_profiles(organization_id, id) on delete cascade,
  foreign key (organization_id, branch_id) references public.bookcrm_branches(organization_id, id) on delete cascade
);

create table public.bookcrm_customers (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  display_name text not null check (char_length(display_name) between 1 and 100),
  phone text,
  email text,
  line_user_id text,
  birthday date,
  preferred_staff_id uuid,
  tags text[] not null default '{}',
  preferences jsonb not null default '{}'::jsonb,
  last_visit_at timestamptz,
  suggested_return_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, user_id),
  foreign key (organization_id, preferred_staff_id) references public.bookcrm_staff_profiles(organization_id, id) on delete set null
);
create unique index bookcrm_customers_phone_unique on public.bookcrm_customers (organization_id, phone) where phone is not null;
create unique index bookcrm_customers_email_unique on public.bookcrm_customers (organization_id, lower(email)) where email is not null;

create table public.bookcrm_membership_plans (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  level integer not null default 0,
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  points_multiplier numeric(6,2) not null default 1 check (points_multiplier >= 0),
  benefits jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.bookcrm_memberships (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  plan_id uuid not null,
  status text not null default 'active' check (status in ('active', 'paused', 'expired', 'cancelled')),
  starts_on date not null default current_date,
  ends_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.bookcrm_customers(organization_id, id) on delete cascade,
  foreign key (organization_id, plan_id) references public.bookcrm_membership_plans(organization_id, id) on delete restrict
);
create unique index bookcrm_one_active_membership on public.bookcrm_memberships (organization_id, customer_id) where status = 'active';

create table public.bookcrm_services (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '',
  category text not null default '肌膚管理',
  price numeric(12,2) not null check (price >= 0),
  duration_minutes integer not null check (duration_minutes between 5 and 1440),
  buffer_before_minutes integer not null default 0 check (buffer_before_minutes between 0 and 240),
  buffer_after_minutes integer not null default 0 check (buffer_after_minutes between 0 and 240),
  online_bookable boolean not null default true,
  deposit_required boolean not null default false,
  deposit_type text not null default 'fixed' check (deposit_type in ('fixed', 'percent')),
  deposit_value numeric(12,2) not null default 0 check (deposit_value >= 0),
  recommended_return_days integer check (recommended_return_days between 1 and 730),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.bookcrm_staff_services (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  staff_id uuid not null,
  service_id uuid not null,
  custom_price numeric(12,2) check (custom_price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (organization_id, staff_id, service_id),
  foreign key (organization_id, staff_id) references public.bookcrm_staff_profiles(organization_id, id) on delete cascade,
  foreign key (organization_id, service_id) references public.bookcrm_services(organization_id, id) on delete cascade
);

create table public.bookcrm_resources (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  name text not null,
  resource_type text not null check (resource_type in ('room', 'bed', 'equipment', 'studio', 'classroom', 'other')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, branch_id, name),
  foreign key (organization_id, branch_id) references public.bookcrm_branches(organization_id, id) on delete cascade
);

create table public.bookcrm_service_resources (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  service_id uuid not null,
  resource_id uuid not null,
  required boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (organization_id, service_id, resource_id),
  foreign key (organization_id, service_id) references public.bookcrm_services(organization_id, id) on delete cascade,
  foreign key (organization_id, resource_id) references public.bookcrm_resources(organization_id, id) on delete cascade
);

create table public.bookcrm_branch_hours (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time not null,
  check (starts_at < ends_at),
  unique (organization_id, branch_id, weekday, starts_at),
  foreign key (organization_id, branch_id) references public.bookcrm_branches(organization_id,id) on delete cascade
);

create table public.bookcrm_schedules (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  staff_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6),
  starts_at time not null,
  ends_at time not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_at < ends_at),
  unique (organization_id, id),
  unique (organization_id, branch_id, staff_id, weekday, starts_at),
  foreign key (organization_id, branch_id) references public.bookcrm_branches(organization_id, id) on delete cascade,
  foreign key (organization_id, staff_id) references public.bookcrm_staff_profiles(organization_id, id) on delete cascade
);

create table public.bookcrm_schedule_exceptions (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  staff_id uuid,
  exception_type text not null check (exception_type in ('leave', 'break', 'closure', 'overtime', 'special_shift')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  available boolean not null default false,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_at < ends_at),
  unique (organization_id, id),
  foreign key (organization_id, branch_id) references public.bookcrm_branches(organization_id, id) on delete cascade,
  foreign key (organization_id, staff_id) references public.bookcrm_staff_profiles(organization_id, id) on delete cascade
);

create table public.bookcrm_booking_policies (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  timezone text not null default 'Asia/Taipei',
  slot_interval_minutes integer not null default 15 check (slot_interval_minutes between 5 and 120),
  minimum_notice_minutes integer not null default 60 check (minimum_notice_minutes between 0 and 43200),
  maximum_advance_days integer not null default 90 check (maximum_advance_days between 1 and 730),
  cancellation_hours integer not null default 24 check (cancellation_hours between 0 and 720),
  reminder_hours integer not null default 24 check (reminder_hours between 1 and 720),
  cancellation_copy text not null default '24 小時前可免費取消。',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, branch_id),
  foreign key (organization_id, branch_id) references public.bookcrm_branches(organization_id, id) on delete cascade
);

create table public.bookcrm_appointments (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  customer_id uuid not null,
  staff_id uuid not null,
  primary_service_id uuid not null,
  status public.bookcrm_appointment_status not null default 'confirmed',
  source public.bookcrm_appointment_source not null default 'web',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  occupied_starts_at timestamptz not null,
  occupied_ends_at timestamptz not null,
  price numeric(12,2) not null check (price >= 0),
  deposit_amount numeric(12,2) not null default 0 check (deposit_amount >= 0),
  notes text,
  checked_in_at timestamptz,
  actual_started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  cancelled_by text,
  idempotency_key text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_at < ends_at),
  check (occupied_starts_at <= starts_at and occupied_ends_at >= ends_at),
  unique (organization_id, id),
  unique (organization_id, idempotency_key),
  foreign key (organization_id, branch_id) references public.bookcrm_branches(organization_id, id) on delete restrict,
  foreign key (organization_id, customer_id) references public.bookcrm_customers(organization_id, id) on delete restrict,
  foreign key (organization_id, staff_id) references public.bookcrm_staff_profiles(organization_id, id) on delete restrict,
  foreign key (organization_id, primary_service_id) references public.bookcrm_services(organization_id, id) on delete restrict,
  exclude using gist (
    organization_id with =,
    staff_id with =,
    tstzrange(occupied_starts_at, occupied_ends_at, '[)') with &&
  ) where (status in ('pending', 'confirmed', 'checked_in', 'in_service'))
);

create table public.bookcrm_appointment_items (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  appointment_id uuid not null,
  service_id uuid not null,
  service_name text not null,
  duration_minutes integer not null,
  unit_price numeric(12,2) not null,
  quantity integer not null default 1 check (quantity > 0),
  line_total numeric(12,2) not null,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, appointment_id) references public.bookcrm_appointments(organization_id, id) on delete cascade,
  foreign key (organization_id, service_id) references public.bookcrm_services(organization_id, id) on delete restrict
);

create table public.bookcrm_appointment_resource_allocations (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  appointment_id uuid not null,
  resource_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (starts_at < ends_at),
  unique (organization_id, id),
  unique (organization_id, appointment_id, resource_id),
  foreign key (organization_id, appointment_id) references public.bookcrm_appointments(organization_id, id) on delete cascade,
  foreign key (organization_id, resource_id) references public.bookcrm_resources(organization_id, id) on delete restrict,
  exclude using gist (
    organization_id with =,
    resource_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (active)
);

create table public.bookcrm_appointment_status_history (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  appointment_id uuid not null,
  from_status public.bookcrm_appointment_status,
  to_status public.bookcrm_appointment_status not null,
  action text not null,
  actor_type text not null,
  actor_id text,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, appointment_id) references public.bookcrm_appointments(organization_id, id) on delete cascade
);

create table public.bookcrm_customer_notes (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  body text not null check (char_length(body) between 1 and 4000),
  sensitive boolean not null default false,
  author_user_id uuid references auth.users(id) on delete set null,
  author_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.bookcrm_customers(organization_id, id) on delete cascade
);

create table public.bookcrm_customer_note_revisions (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  note_id uuid not null,
  body text not null,
  edited_by uuid references auth.users(id) on delete set null,
  edited_by_name text not null,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, note_id) references public.bookcrm_customer_notes(organization_id, id) on delete cascade
);

create table public.bookcrm_packages (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  price numeric(12,2) not null check (price >= 0),
  validity_days integer check (validity_days between 1 and 3650),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);

create table public.bookcrm_package_items (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  package_id uuid not null,
  service_id uuid not null,
  quantity integer not null check (quantity > 0),
  primary key (organization_id, package_id, service_id),
  foreign key (organization_id, package_id) references public.bookcrm_packages(organization_id, id) on delete cascade,
  foreign key (organization_id, service_id) references public.bookcrm_services(organization_id, id) on delete restrict
);

create table public.bookcrm_customer_packages (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  package_id uuid not null,
  purchased_at timestamptz not null default now(),
  expires_at timestamptz,
  status text not null default 'active' check (status in ('active', 'used', 'expired', 'cancelled')),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, customer_id) references public.bookcrm_customers(organization_id, id) on delete cascade,
  foreign key (organization_id, package_id) references public.bookcrm_packages(organization_id, id) on delete restrict
);

create table public.bookcrm_package_transactions (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_package_id uuid not null,
  service_id uuid,
  appointment_id uuid,
  transaction_type text not null check (transaction_type in ('purchase', 'use', 'return', 'adjustment', 'expiry')),
  quantity_delta integer not null check (quantity_delta <> 0),
  reason text not null,
  operator_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, appointment_id, customer_package_id, transaction_type),
  foreign key (organization_id, customer_package_id) references public.bookcrm_customer_packages(organization_id, id) on delete cascade,
  foreign key (organization_id, service_id) references public.bookcrm_services(organization_id, id) on delete restrict,
  foreign key (organization_id, appointment_id) references public.bookcrm_appointments(organization_id, id) on delete set null
);

create table public.bookcrm_points_ledger (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null,
  appointment_id uuid,
  transaction_type text not null check (transaction_type in ('earn', 'redeem', 'expire', 'adjustment', 'reversal')),
  points_delta integer not null check (points_delta <> 0),
  reason text not null,
  expires_at timestamptz,
  operator_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, appointment_id, transaction_type),
  foreign key (organization_id, customer_id) references public.bookcrm_customers(organization_id, id) on delete cascade,
  foreign key (organization_id, appointment_id) references public.bookcrm_appointments(organization_id, id) on delete set null
);

create table public.bookcrm_payments (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  appointment_id uuid not null,
  provider text not null check (provider in ('onsite', 'stripe', 'ecpay', 'newebpay', 'sandbox')),
  provider_mode text not null default 'live' check (provider_mode in ('live', 'test')),
  amount numeric(12,2) not null check (amount > 0),
  currency char(3) not null default 'TWD',
  status public.bookcrm_payment_status not null default 'pending',
  transaction_id text,
  provider_response jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, provider, transaction_id),
  foreign key (organization_id, appointment_id) references public.bookcrm_appointments(organization_id, id) on delete restrict
);

create table public.bookcrm_refunds (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  payment_id uuid not null,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null,
  status text not null check (status in ('pending', 'succeeded', 'failed')),
  provider_refund_id text,
  provider_response jsonb,
  operator_user_id uuid references auth.users(id) on delete set null,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, provider_refund_id),
  foreign key (organization_id, payment_id) references public.bookcrm_payments(organization_id, id) on delete restrict
);

create table public.bookcrm_notification_jobs (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  appointment_id uuid,
  customer_id uuid,
  channel text not null check (channel in ('line', 'email')),
  template text not null,
  recipient text,
  payload jsonb not null default '{}'::jsonb,
  status public.bookcrm_notification_status not null default 'pending',
  scheduled_for timestamptz not null default now(),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  last_error text,
  locked_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, appointment_id, channel, template, scheduled_for),
  foreign key (organization_id, appointment_id) references public.bookcrm_appointments(organization_id, id) on delete cascade,
  foreign key (organization_id, customer_id) references public.bookcrm_customers(organization_id, id) on delete cascade
);

create table public.bookcrm_notification_logs (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  job_id uuid not null,
  provider text,
  status public.bookcrm_notification_status not null,
  provider_message_id text,
  response jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, job_id) references public.bookcrm_notification_jobs(organization_id, id) on delete cascade
);

create table public.bookcrm_demo_sandboxes (
  id uuid primary key default extensions.gen_random_uuid(),
  organization_id uuid not null unique references public.organizations(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index bookcrm_branches_org_idx on public.bookcrm_branches (organization_id, active);
create index bookcrm_staff_org_idx on public.bookcrm_staff_profiles (organization_id, active);
create index bookcrm_customers_search_idx on public.bookcrm_customers (organization_id, display_name);
create index bookcrm_services_org_idx on public.bookcrm_services (organization_id, active, online_bookable);
create index bookcrm_schedules_lookup_idx on public.bookcrm_schedules (organization_id, branch_id, staff_id, weekday);
create index bookcrm_exceptions_lookup_idx on public.bookcrm_schedule_exceptions (organization_id, branch_id, staff_id, starts_at, ends_at);
create index bookcrm_appointments_timeline_idx on public.bookcrm_appointments (organization_id, branch_id, starts_at, status);
create index bookcrm_appointments_customer_idx on public.bookcrm_appointments (organization_id, customer_id, starts_at desc);
create index bookcrm_appointments_staff_idx on public.bookcrm_appointments (organization_id, staff_id, starts_at);
create index bookcrm_history_appointment_idx on public.bookcrm_appointment_status_history (organization_id, appointment_id, created_at);
create index bookcrm_package_ledger_idx on public.bookcrm_package_transactions (organization_id, customer_package_id, created_at);
create index bookcrm_points_customer_idx on public.bookcrm_points_ledger (organization_id, customer_id, created_at);
create index bookcrm_payments_appointment_idx on public.bookcrm_payments (organization_id, appointment_id, created_at);
create index bookcrm_jobs_due_idx on public.bookcrm_notification_jobs (status, scheduled_for) where status in ('pending', 'failed');
create index bookcrm_demo_token_idx on public.bookcrm_demo_sandboxes (token_hash, expires_at);

create trigger bookcrm_branches_set_updated_at before update on public.bookcrm_branches for each row execute function private.set_updated_at();
create trigger bookcrm_staff_set_updated_at before update on public.bookcrm_staff_profiles for each row execute function private.set_updated_at();
create trigger bookcrm_customers_set_updated_at before update on public.bookcrm_customers for each row execute function private.set_updated_at();
create trigger bookcrm_memberships_set_updated_at before update on public.bookcrm_memberships for each row execute function private.set_updated_at();
create trigger bookcrm_services_set_updated_at before update on public.bookcrm_services for each row execute function private.set_updated_at();
create trigger bookcrm_resources_set_updated_at before update on public.bookcrm_resources for each row execute function private.set_updated_at();
create trigger bookcrm_schedules_set_updated_at before update on public.bookcrm_schedules for each row execute function private.set_updated_at();
create trigger bookcrm_exceptions_set_updated_at before update on public.bookcrm_schedule_exceptions for each row execute function private.set_updated_at();
create trigger bookcrm_policies_set_updated_at before update on public.bookcrm_booking_policies for each row execute function private.set_updated_at();
create trigger bookcrm_appointments_set_updated_at before update on public.bookcrm_appointments for each row execute function private.set_updated_at();
create trigger bookcrm_notes_set_updated_at before update on public.bookcrm_customer_notes for each row execute function private.set_updated_at();
create trigger bookcrm_packages_set_updated_at before update on public.bookcrm_packages for each row execute function private.set_updated_at();
create trigger bookcrm_payments_set_updated_at before update on public.bookcrm_payments for each row execute function private.set_updated_at();
create trigger bookcrm_jobs_set_updated_at before update on public.bookcrm_notification_jobs for each row execute function private.set_updated_at();

create or replace function private.bookcrm_is_team_member(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1
    from public.organization_memberships membership
    join public.roles role on role.id = membership.role_id and role.organization_id = membership.organization_id
    where membership.organization_id = target_organization_id
      and membership.user_id = auth.uid()
      and role.slug in ('admin', 'manager', 'staff')
  );
$$;

create or replace function private.bookcrm_is_customer(target_organization_id uuid, target_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1 from public.bookcrm_customers customer
    where customer.organization_id = target_organization_id
      and customer.id = target_customer_id
      and customer.user_id = auth.uid()
  );
$$;

revoke all on function private.bookcrm_is_team_member(uuid) from public, anon, authenticated;
revoke all on function private.bookcrm_is_customer(uuid, uuid) from public, anon, authenticated;
grant execute on function private.bookcrm_is_team_member(uuid) to authenticated, service_role;
grant execute on function private.bookcrm_is_customer(uuid, uuid) to authenticated, service_role;

create or replace function private.bookcrm_working_windows(
  target_organization_id uuid, target_branch_id uuid, target_staff_id uuid, target_date date
)
returns table (window_start timestamptz, window_end timestamptz)
language sql stable security definer set search_path = pg_catalog as $$
  with business as (
    select (target_date + hours.starts_at) at time zone branch.timezone as opens,
      (target_date + hours.ends_at) at time zone branch.timezone as closes,
      branch.timezone
    from public.bookcrm_branch_hours hours
    join public.bookcrm_branches branch on branch.organization_id=hours.organization_id and branch.id=hours.branch_id
    where hours.organization_id=target_organization_id and hours.branch_id=target_branch_id
      and hours.weekday=extract(dow from target_date)::smallint and branch.active
  ), staff_windows as (
    select (target_date + schedule.starts_at) at time zone business.timezone as begins,
      (target_date + schedule.ends_at) at time zone business.timezone as ends,
      business.opens,business.closes
    from public.bookcrm_schedules schedule cross join business
    where schedule.organization_id=target_organization_id and schedule.branch_id=target_branch_id
      and schedule.staff_id=target_staff_id and schedule.weekday=extract(dow from target_date)::smallint and schedule.active
      and not exists (
        select 1 from public.bookcrm_schedule_exceptions special
        where special.organization_id=target_organization_id and special.branch_id=target_branch_id
          and special.staff_id=target_staff_id and special.available and special.exception_type='special_shift'
          and (special.starts_at at time zone business.timezone)::date=target_date
      )
    union all
    select special.starts_at,special.ends_at,business.opens,business.closes
    from public.bookcrm_schedule_exceptions special cross join business
    where special.organization_id=target_organization_id and special.branch_id=target_branch_id
      and special.staff_id=target_staff_id and special.available
      and tstzrange(special.starts_at,special.ends_at,'[)') && tstzrange(business.opens,business.closes,'[)')
  )
  select greatest(begins,opens),least(ends,closes) from staff_windows where greatest(begins,opens)<least(ends,closes);
$$;
revoke all on function private.bookcrm_working_windows(uuid,uuid,uuid,date) from public,anon,authenticated;
grant execute on function private.bookcrm_working_windows(uuid,uuid,uuid,date) to service_role;

create or replace function public.bookcrm_available_slots(
  target_organization_id uuid,
  target_branch_id uuid,
  target_service_id uuid,
  target_date date,
  target_staff_id uuid default null,
  target_public_only boolean default true,
  target_walk_in boolean default false
)
returns table (staff_id uuid, staff_name text, starts_at timestamptz, ends_at timestamptz)
language sql
stable
security definer
set search_path = pg_catalog
as $$
  with policy as (
    select * from public.bookcrm_booking_policies
    where organization_id = target_organization_id and branch_id = target_branch_id
  ), service as (
    select * from public.bookcrm_services
    where organization_id = target_organization_id and id = target_service_id and active and (not target_public_only or online_bookable)
  ), eligible as (
    select staff.id, staff.display_name
    from public.bookcrm_staff_profiles staff
    join public.bookcrm_staff_branches branch
      on branch.organization_id = staff.organization_id and branch.staff_id = staff.id and branch.branch_id = target_branch_id
    join public.bookcrm_staff_services capability
      on capability.organization_id = staff.organization_id and capability.staff_id = staff.id
     and capability.service_id = target_service_id and capability.active
    where staff.organization_id = target_organization_id and staff.active
      and (target_staff_id is null or staff.id = target_staff_id)
  ), candidate as (
    select
      eligible.id as staff_id,
      eligible.display_name as staff_name,
      generated.slot_start as starts_at,
      generated.slot_start + make_interval(mins => service.duration_minutes) as ends_at,
      generated.slot_start - make_interval(mins => service.buffer_before_minutes) as occupied_starts_at,
      generated.slot_start + make_interval(mins => service.duration_minutes + service.buffer_after_minutes) as occupied_ends_at
    from eligible
    cross join policy
    cross join service
    cross join lateral private.bookcrm_working_windows(target_organization_id,target_branch_id,eligible.id,target_date) working
    cross join lateral generate_series(
      working.window_start,
      working.window_end - make_interval(mins => service.duration_minutes + service.buffer_after_minutes),
      make_interval(mins => policy.slot_interval_minutes)
    ) generated(slot_start)
    where generated.slot_start - make_interval(mins => service.buffer_before_minutes) >= working.window_start
      and target_date between (now() at time zone policy.timezone)::date
      and (now() at time zone policy.timezone)::date + policy.maximum_advance_days
  )
  select distinct candidate.staff_id, candidate.staff_name, candidate.starts_at, candidate.ends_at
  from candidate
  where candidate.starts_at >= now() + (
    select make_interval(mins => case when target_walk_in then 0 else minimum_notice_minutes end) from policy
  )
    and not exists (
      select 1 from public.bookcrm_schedule_exceptions exception
      where exception.organization_id = target_organization_id
        and exception.branch_id = target_branch_id
        and (exception.staff_id is null or exception.staff_id = candidate.staff_id)
        and not exception.available
        and tstzrange(exception.starts_at, exception.ends_at, '[)') && tstzrange(candidate.occupied_starts_at, candidate.occupied_ends_at, '[)')
    )
    and not exists (
      select 1 from public.bookcrm_appointments appointment
      where appointment.organization_id = target_organization_id
        and appointment.staff_id = candidate.staff_id
        and appointment.status in ('pending', 'confirmed', 'checked_in', 'in_service')
        and tstzrange(appointment.occupied_starts_at, appointment.occupied_ends_at, '[)') && tstzrange(candidate.occupied_starts_at, candidate.occupied_ends_at, '[)')
    )
    and not exists (
      select 1
      from public.bookcrm_service_resources requirement
      join public.bookcrm_resources resource
        on resource.organization_id = requirement.organization_id and resource.id = requirement.resource_id
      where requirement.organization_id = target_organization_id
        and requirement.service_id = target_service_id
        and requirement.required
        and resource.branch_id = target_branch_id
        and (not resource.active or exists (
          select 1 from public.bookcrm_appointment_resource_allocations allocation
          where allocation.organization_id = target_organization_id
            and allocation.resource_id = requirement.resource_id
            and allocation.active
            and tstzrange(allocation.starts_at, allocation.ends_at, '[)') && tstzrange(candidate.occupied_starts_at, candidate.occupied_ends_at, '[)')
        ))
    )
  order by candidate.starts_at, candidate.staff_name;
$$;

create or replace function public.bookcrm_create_appointment(
  target_organization_id uuid,
  target_branch_id uuid,
  target_customer_id uuid,
  target_staff_id uuid,
  target_service_id uuid,
  target_starts_at timestamptz,
  target_source public.bookcrm_appointment_source,
  target_created_by text,
  target_notes text,
  target_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  service_row public.bookcrm_services%rowtype;
  policy_row public.bookcrm_booking_policies%rowtype;
  appointment_id uuid;
  target_ends_at timestamptz;
  occupied_start timestamptz;
  occupied_end timestamptz;
  local_date date;
  local_start timestamp;
  deposit numeric(12,2);
  effective_price numeric(12,2);
  membership_discount numeric(5,2) := 0;
  resource_row record;
begin
  if target_idempotency_key is null or char_length(target_idempotency_key) < 8 then
    raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_IDEMPOTENCY_KEY';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text || ':' || target_idempotency_key, 0));

  select id into appointment_id from public.bookcrm_appointments
  where organization_id = target_organization_id and idempotency_key = target_idempotency_key;
  if appointment_id is not null then
    if not exists(select 1 from public.bookcrm_appointments a where a.id=appointment_id and a.customer_id=target_customer_id
      and a.branch_id=target_branch_id and a.staff_id=target_staff_id and a.primary_service_id=target_service_id and a.starts_at=target_starts_at) then
      raise exception using errcode='22023',message='BOOKCRM_IDEMPOTENCY_MISMATCH';
    end if;
    return jsonb_build_object('appointmentId', appointment_id, 'idempotent', true);
  end if;

  select * into strict service_row from public.bookcrm_services
  where organization_id = target_organization_id and id = target_service_id and active;
  select * into strict policy_row from public.bookcrm_booking_policies
  where organization_id = target_organization_id and branch_id = target_branch_id;

  if target_source in ('web', 'line') and not service_row.online_bookable then
    raise exception using errcode = '22023', message = 'BOOKCRM_SERVICE_NOT_ONLINE_BOOKABLE';
  end if;
  if not exists (
    select 1 from public.bookcrm_customers where organization_id = target_organization_id and id = target_customer_id
  ) then raise exception using errcode = '23503', message = 'BOOKCRM_CUSTOMER_NOT_FOUND'; end if;
  if not exists (
    select 1 from public.bookcrm_staff_services capability
    join public.bookcrm_staff_profiles staff on staff.organization_id = capability.organization_id and staff.id = capability.staff_id
    join public.bookcrm_staff_branches branch on branch.organization_id = capability.organization_id and branch.staff_id = capability.staff_id
    where capability.organization_id = target_organization_id and capability.staff_id = target_staff_id
      and capability.service_id = target_service_id and capability.active and staff.active and branch.branch_id = target_branch_id
  ) then raise exception using errcode = '22023', message = 'BOOKCRM_STAFF_CANNOT_PROVIDE_SERVICE'; end if;

  target_ends_at := target_starts_at + make_interval(mins => service_row.duration_minutes);
  occupied_start := target_starts_at - make_interval(mins => service_row.buffer_before_minutes);
  occupied_end := target_ends_at + make_interval(mins => service_row.buffer_after_minutes);
  local_start := target_starts_at at time zone policy_row.timezone;
  local_date := local_start::date;

  if target_starts_at < now() + make_interval(mins => case when target_source = 'walk_in' then 0 else policy_row.minimum_notice_minutes end)
     or local_date > (now() at time zone policy_row.timezone)::date + policy_row.maximum_advance_days then
    raise exception using errcode = '22023', message = 'BOOKCRM_BOOKING_POLICY_DENIED';
  end if;
  if not exists (select 1 from public.bookcrm_branches where organization_id = target_organization_id and id = target_branch_id and active) then
    raise exception using errcode = '22023', message = 'BOOKCRM_BRANCH_UNAVAILABLE';
  end if;
  if exists (
    select 1 from public.bookcrm_service_resources requirement
    join public.bookcrm_resources resource on resource.organization_id = requirement.organization_id and resource.id = requirement.resource_id
    where requirement.organization_id = target_organization_id and requirement.service_id = target_service_id
      and requirement.required and resource.branch_id = target_branch_id and not resource.active
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_RESOURCE_UNAVAILABLE'; end if;
  if not exists (
    select 1 from private.bookcrm_working_windows(target_organization_id,target_branch_id,target_staff_id,local_date) working
    where occupied_start >= working.window_start and occupied_end <= working.window_end
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_STAFF_NOT_WORKING'; end if;
  if exists (
    select 1 from public.bookcrm_schedule_exceptions exception
    where exception.organization_id = target_organization_id and exception.branch_id = target_branch_id
      and (exception.staff_id is null or exception.staff_id = target_staff_id) and not exception.available
      and tstzrange(exception.starts_at, exception.ends_at, '[)') && tstzrange(occupied_start, occupied_end, '[)')
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_SCHEDULE_EXCEPTION'; end if;

  select coalesce(custom_price,service_row.price) into effective_price from public.bookcrm_staff_services
  where organization_id=target_organization_id and staff_id=target_staff_id and service_id=target_service_id;
  select coalesce(plan.discount_percent,0) into membership_discount
  from public.bookcrm_memberships membership
  join public.bookcrm_membership_plans plan on plan.organization_id=membership.organization_id and plan.id=membership.plan_id
  where membership.organization_id=target_organization_id and membership.customer_id=target_customer_id
    and membership.status='active' and (membership.ends_on is null or membership.ends_on>=current_date);
  effective_price := round(coalesce(effective_price,service_row.price)*(1-coalesce(membership_discount,0)/100),2);
  deposit := case
    when not service_row.deposit_required then 0
    when service_row.deposit_type = 'percent' then round(effective_price * service_row.deposit_value / 100, 2)
    else service_row.deposit_value
  end;

  begin
    insert into public.bookcrm_appointments (
      organization_id, branch_id, customer_id, staff_id, primary_service_id,
      status, source, starts_at, ends_at, occupied_starts_at, occupied_ends_at,
      price, deposit_amount, notes, idempotency_key, created_by
    ) values (
      target_organization_id, target_branch_id, target_customer_id, target_staff_id, target_service_id,
      'confirmed', target_source, target_starts_at, target_ends_at, occupied_start, occupied_end,
      effective_price, least(deposit,effective_price), nullif(btrim(target_notes), ''), target_idempotency_key, target_created_by
    ) returning id into appointment_id;

    insert into public.bookcrm_appointment_items (
      organization_id, appointment_id, service_id, service_name, duration_minutes, unit_price, line_total
    ) values (
      target_organization_id, appointment_id, service_row.id, service_row.name,
      service_row.duration_minutes, effective_price, effective_price
    );

    for resource_row in
      select requirement.resource_id
      from public.bookcrm_service_resources requirement
      join public.bookcrm_resources resource on resource.organization_id = requirement.organization_id and resource.id = requirement.resource_id
      where requirement.organization_id = target_organization_id and requirement.service_id = target_service_id
        and requirement.required and resource.branch_id = target_branch_id and resource.active
      order by requirement.resource_id
    loop
      perform 1 from public.bookcrm_resources resource
      where resource.organization_id = target_organization_id and resource.id = resource_row.resource_id
      for update;
      insert into public.bookcrm_appointment_resource_allocations (
        organization_id, appointment_id, resource_id, starts_at, ends_at
      ) values (target_organization_id, appointment_id, resource_row.resource_id, occupied_start, occupied_end);
    end loop;
  exception when exclusion_violation then
    raise exception using errcode = '23P01', message = 'BOOKCRM_SLOT_JUST_BOOKED';
  end;

  insert into public.bookcrm_appointment_status_history (
    organization_id, appointment_id, from_status, to_status, action, actor_type, actor_id
  ) values (target_organization_id, appointment_id, null, 'confirmed', 'created', target_created_by, target_created_by);

  insert into public.audit_logs (organization_id, action, target_type, target_id, metadata)
  values (target_organization_id, 'bookcrm.appointment.created', 'appointment', appointment_id::text,
    jsonb_build_object('source', target_source, 'staff_id', target_staff_id, 'starts_at', target_starts_at));

  insert into public.bookcrm_notification_jobs (
    organization_id, appointment_id, customer_id, channel, template, recipient, payload, scheduled_for
  )
  select target_organization_id, appointment_id, customer.id,
    case when customer.line_user_id is not null then 'line' else 'email' end,
    'appointment_confirmed', coalesce(customer.line_user_id, customer.email),
    jsonb_build_object('appointmentId', appointment_id), now()
  from public.bookcrm_customers customer
  where customer.organization_id = target_organization_id and customer.id = target_customer_id
    and coalesce(customer.line_user_id, customer.email) is not null;

  return jsonb_build_object('appointmentId', appointment_id, 'status', 'confirmed', 'idempotent', false);
end;
$$;

create or replace function public.bookcrm_reschedule_appointment(
  target_organization_id uuid,
  target_appointment_id uuid,
  target_starts_at timestamptz,
  target_staff_id uuid,
  target_actor_type text,
  target_actor_id text,
  target_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  appointment_row public.bookcrm_appointments%rowtype;
  service_row public.bookcrm_services%rowtype;
  policy_row public.bookcrm_booking_policies%rowtype;
  previous_starts_at timestamptz;
  previous_staff_id uuid;
  new_ends_at timestamptz;
  new_occupied_start timestamptz;
  new_occupied_end timestamptz;
  local_start timestamp;
begin
  select * into strict appointment_row from public.bookcrm_appointments
  where organization_id = target_organization_id and id = target_appointment_id for update;
  if appointment_row.status not in ('pending', 'confirmed') then
    raise exception using errcode = '22023', message = 'BOOKCRM_APPOINTMENT_NOT_RESCHEDULABLE';
  end if;
  select * into strict service_row from public.bookcrm_services where organization_id = target_organization_id and id = appointment_row.primary_service_id;
  if not service_row.active or not exists (select 1 from public.bookcrm_staff_profiles where organization_id=target_organization_id and id=target_staff_id and active) then
    raise exception using errcode='22023', message='BOOKCRM_STAFF_CANNOT_PROVIDE_SERVICE';
  end if;
  if exists (select 1 from public.bookcrm_appointment_resource_allocations a join public.bookcrm_resources r on r.organization_id=a.organization_id and r.id=a.resource_id
    where a.organization_id=target_organization_id and a.appointment_id=target_appointment_id and a.active and not r.active) then
    raise exception using errcode='23P01',message='BOOKCRM_RESOURCE_UNAVAILABLE';
  end if;
  select * into strict policy_row from public.bookcrm_booking_policies where organization_id = target_organization_id and branch_id = appointment_row.branch_id;
  if not exists (
    select 1 from public.bookcrm_staff_services capability
    join public.bookcrm_staff_branches branch on branch.organization_id = capability.organization_id and branch.staff_id = capability.staff_id
    where capability.organization_id = target_organization_id and capability.staff_id = target_staff_id
      and capability.service_id = appointment_row.primary_service_id and capability.active and branch.branch_id = appointment_row.branch_id
  ) then raise exception using errcode = '22023', message = 'BOOKCRM_STAFF_CANNOT_PROVIDE_SERVICE'; end if;

  new_ends_at := target_starts_at + make_interval(mins => service_row.duration_minutes);
  new_occupied_start := target_starts_at - make_interval(mins => service_row.buffer_before_minutes);
  new_occupied_end := new_ends_at + make_interval(mins => service_row.buffer_after_minutes);
  local_start := target_starts_at at time zone policy_row.timezone;
  if target_starts_at < now() + make_interval(mins => policy_row.minimum_notice_minutes)
    or local_start::date > (now() at time zone policy_row.timezone)::date + policy_row.maximum_advance_days then
    raise exception using errcode = '22023', message = 'BOOKCRM_BOOKING_POLICY_DENIED';
  end if;
  if not exists (
    select 1 from private.bookcrm_working_windows(target_organization_id,appointment_row.branch_id,target_staff_id,local_start::date) working
    where new_occupied_start >= working.window_start and new_occupied_end <= working.window_end
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_STAFF_NOT_WORKING'; end if;
  if exists (
    select 1 from public.bookcrm_schedule_exceptions exception
    where exception.organization_id = target_organization_id and exception.branch_id = appointment_row.branch_id
      and (exception.staff_id is null or exception.staff_id = target_staff_id) and not exception.available
      and tstzrange(exception.starts_at, exception.ends_at, '[)') && tstzrange(new_occupied_start, new_occupied_end, '[)')
  ) then raise exception using errcode = '23P01', message = 'BOOKCRM_SCHEDULE_EXCEPTION'; end if;

  previous_starts_at := appointment_row.starts_at;
  previous_staff_id := appointment_row.staff_id;
  begin
    update public.bookcrm_appointments set
      staff_id = target_staff_id, starts_at = target_starts_at, ends_at = new_ends_at,
      occupied_starts_at = new_occupied_start, occupied_ends_at = new_occupied_end
    where organization_id = target_organization_id and id = target_appointment_id;
    update public.bookcrm_appointment_resource_allocations set
      starts_at = new_occupied_start, ends_at = new_occupied_end
    where organization_id = target_organization_id and appointment_id = target_appointment_id and active;
  exception when exclusion_violation then
    raise exception using errcode = '23P01', message = 'BOOKCRM_SLOT_JUST_BOOKED';
  end;

  insert into public.bookcrm_appointment_status_history (
    organization_id, appointment_id, from_status, to_status, action, actor_type, actor_id, reason, metadata
  ) values (
    target_organization_id, target_appointment_id, appointment_row.status, appointment_row.status,
    'rescheduled', target_actor_type, target_actor_id, target_reason,
    jsonb_build_object('from_starts_at', previous_starts_at, 'to_starts_at', target_starts_at,
      'from_staff_id', previous_staff_id, 'to_staff_id', target_staff_id)
  );
  insert into public.audit_logs (organization_id, action, target_type, target_id, metadata)
  values (target_organization_id, 'bookcrm.appointment.rescheduled', 'appointment', target_appointment_id::text,
    jsonb_build_object('from', previous_starts_at, 'to', target_starts_at, 'actor', target_actor_type));
  return jsonb_build_object('appointmentId', target_appointment_id, 'startsAt', target_starts_at);
end;
$$;

create or replace function public.bookcrm_cancel_appointment(
  target_organization_id uuid,
  target_appointment_id uuid,
  target_actor_type text,
  target_actor_id text,
  target_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  appointment_row public.bookcrm_appointments%rowtype;
  cancellation_deadline integer;
  refund_amount numeric := 0;
  before_deadline boolean;
begin
  select * into strict appointment_row from public.bookcrm_appointments
  where organization_id = target_organization_id and id = target_appointment_id for update;
  if appointment_row.status in ('completed', 'cancelled', 'no_show') then
    raise exception using errcode = '22023', message = 'BOOKCRM_APPOINTMENT_NOT_CANCELLABLE';
  end if;
  if target_actor_type='customer' and appointment_row.status not in ('pending','confirmed') then
    raise exception using errcode='22023', message='BOOKCRM_APPOINTMENT_NOT_CANCELLABLE';
  end if;
  select cancellation_hours into strict cancellation_deadline from public.bookcrm_booking_policies
    where organization_id=target_organization_id and branch_id=appointment_row.branch_id;
  before_deadline := appointment_row.starts_at >= now()+make_interval(hours=>cancellation_deadline);
  if before_deadline then
    select greatest(coalesce(sum(p.amount),0) - coalesce((select sum(r.amount) from public.bookcrm_refunds r
      join public.bookcrm_payments paid on paid.organization_id=r.organization_id and paid.id=r.payment_id
      where paid.organization_id=target_organization_id and paid.appointment_id=target_appointment_id and r.status='succeeded'),0),0)
      into refund_amount from public.bookcrm_payments p where p.organization_id=target_organization_id and p.appointment_id=target_appointment_id and p.status in ('paid','partially_refunded','refunded');
  end if;
  update public.bookcrm_appointments set status = 'cancelled', cancelled_at = now(),
    cancellation_reason = target_reason, cancelled_by = target_actor_type
  where organization_id = target_organization_id and id = target_appointment_id;
  update public.bookcrm_appointment_resource_allocations set active = false
  where organization_id = target_organization_id and appointment_id = target_appointment_id;
  insert into public.bookcrm_appointment_status_history (
    organization_id, appointment_id, from_status, to_status, action, actor_type, actor_id, reason
  ) values (target_organization_id, target_appointment_id, appointment_row.status, 'cancelled', 'cancelled', target_actor_type, target_actor_id, target_reason);
  insert into public.audit_logs (organization_id, action, target_type, target_id, metadata)
  values (target_organization_id, 'bookcrm.appointment.cancelled', 'appointment', target_appointment_id::text,
    jsonb_build_object('reason', target_reason, 'actor', target_actor_type, 'beforeDeadline',before_deadline,'refundDue',refund_amount));
  return jsonb_build_object('appointmentId', target_appointment_id, 'status', 'cancelled', 'refundRequired', refund_amount>0,'refundDue',refund_amount);
end;
$$;

create or replace function public.bookcrm_transition_appointment(
  target_organization_id uuid,
  target_appointment_id uuid,
  target_status public.bookcrm_appointment_status,
  target_actor_type text,
  target_actor_id text,
  target_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  appointment_row public.bookcrm_appointments%rowtype;
  package_row record;
  point_multiplier numeric(6,2) := 1;
  points_earned integer := 0;
  package_used boolean := false;
  return_days integer;
begin
  select * into strict appointment_row from public.bookcrm_appointments
  where organization_id = target_organization_id and id = target_appointment_id for update;
  if not (
    (appointment_row.status = 'confirmed' and target_status in ('checked_in', 'cancelled', 'no_show')) or
    (appointment_row.status = 'pending' and target_status in ('confirmed', 'cancelled')) or
    (appointment_row.status = 'checked_in' and target_status in ('in_service', 'cancelled', 'no_show')) or
    (appointment_row.status = 'in_service' and target_status = 'completed')
  ) then raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_STATUS_TRANSITION'; end if;

  update public.bookcrm_appointments set
    status = target_status,
    checked_in_at = case when target_status = 'checked_in' then now() else checked_in_at end,
    actual_started_at = case when target_status = 'in_service' then now() else actual_started_at end,
    completed_at = case when target_status = 'completed' then now() else completed_at end
  where organization_id = target_organization_id and id = target_appointment_id;
  if target_status in ('completed', 'cancelled', 'no_show') then
    update public.bookcrm_appointment_resource_allocations set active = false
    where organization_id = target_organization_id and appointment_id = target_appointment_id;
  end if;

  if target_status = 'completed' then
    perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text || ':' || appointment_row.customer_id::text, 0));
    select customer_package.id
    into package_row
    from public.bookcrm_customer_packages customer_package
    join public.bookcrm_package_items item
      on item.organization_id = customer_package.organization_id and item.package_id = customer_package.package_id
     and item.service_id = appointment_row.primary_service_id
    where customer_package.organization_id = target_organization_id
      and customer_package.customer_id = appointment_row.customer_id
      and customer_package.status = 'active'
      and (customer_package.expires_at is null or customer_package.expires_at > now())
      and (
        select coalesce(sum(ledger.quantity_delta), 0) from public.bookcrm_package_transactions ledger
        where ledger.organization_id = customer_package.organization_id and ledger.customer_package_id = customer_package.id
          and (ledger.service_id = appointment_row.primary_service_id or ledger.service_id is null)
      ) > 0
    order by customer_package.expires_at nulls last, customer_package.purchased_at
    limit 1
    for update of customer_package;
    if package_row.id is not null then
      insert into public.bookcrm_package_transactions (
        organization_id, customer_package_id, service_id, appointment_id, transaction_type, quantity_delta, reason
      ) values (target_organization_id, package_row.id, appointment_row.primary_service_id, target_appointment_id, 'use', -1, '完成服務自動扣除');
      package_used := true;
    end if;

    select coalesce(plan.points_multiplier, 1) into point_multiplier
    from public.bookcrm_memberships membership
    join public.bookcrm_membership_plans plan on plan.organization_id = membership.organization_id and plan.id = membership.plan_id
    where membership.organization_id = target_organization_id and membership.customer_id = appointment_row.customer_id
      and membership.status = 'active' and (membership.ends_on is null or membership.ends_on >= current_date)
    order by plan.level desc limit 1;
    points_earned := floor(appointment_row.price / 10 * coalesce(point_multiplier, 1));
    if points_earned > 0 then
      insert into public.bookcrm_points_ledger (
        organization_id, customer_id, appointment_id, transaction_type, points_delta, reason, expires_at
      ) values (target_organization_id, appointment_row.customer_id, target_appointment_id, 'earn', points_earned, '完成服務', now() + interval '1 year');
    end if;
    select recommended_return_days into return_days from public.bookcrm_services
    where organization_id = target_organization_id and id = appointment_row.primary_service_id;
    update public.bookcrm_customers set last_visit_at = now(),
      suggested_return_at = case when return_days is null then suggested_return_at else now() + make_interval(days => return_days) end
    where organization_id = target_organization_id and id = appointment_row.customer_id;
    if return_days is not null then
      insert into public.bookcrm_notification_jobs (
        organization_id, appointment_id, customer_id, channel, template, recipient, payload, scheduled_for
      )
      select target_organization_id, target_appointment_id, customer.id,
        case when customer.line_user_id is not null then 'line' else 'email' end,
        'revisit_reminder', coalesce(customer.line_user_id, customer.email),
        jsonb_build_object('appointmentId', target_appointment_id, 'days', return_days),
        now() + make_interval(days => return_days)
      from public.bookcrm_customers customer
      where customer.organization_id = target_organization_id and customer.id = appointment_row.customer_id
        and coalesce(customer.line_user_id, customer.email) is not null;
    end if;
  end if;

  insert into public.bookcrm_appointment_status_history (
    organization_id, appointment_id, from_status, to_status, action, actor_type, actor_id, reason
  ) values (target_organization_id, target_appointment_id, appointment_row.status, target_status,
    'status_changed', target_actor_type, target_actor_id, target_note);
  insert into public.audit_logs (organization_id, action, target_type, target_id, metadata)
  values (target_organization_id, 'bookcrm.appointment.' || target_status::text, 'appointment', target_appointment_id::text,
    jsonb_build_object('from', appointment_row.status, 'to', target_status, 'actor', target_actor_type,
      'package_used', package_used, 'points_earned', points_earned));
  return jsonb_build_object('appointmentId', target_appointment_id, 'status', target_status,
    'packageUsed', package_used, 'pointsEarned', points_earned);
end;
$$;

create or replace function public.bookcrm_record_onsite_payment(
  target_organization_id uuid,
  target_appointment_id uuid,
  target_amount numeric,
  target_operator_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare payment_id uuid; transaction_id text; appointment_price numeric; collected numeric;
begin
  if target_amount <= 0 then raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_PAYMENT_AMOUNT'; end if;
  select price into appointment_price from public.bookcrm_appointments where organization_id = target_organization_id and id = target_appointment_id for update;
  if not found then raise exception using errcode = '23503', message = 'BOOKCRM_APPOINTMENT_NOT_FOUND'; end if;
  select coalesce(sum(amount),0) into collected from public.bookcrm_payments
  where organization_id=target_organization_id and appointment_id=target_appointment_id and status in ('paid','partially_refunded','refunded');
  collected := collected - (select coalesce(sum(refund.amount),0) from public.bookcrm_refunds refund
    join public.bookcrm_payments payment on payment.organization_id=refund.organization_id and payment.id=refund.payment_id
    where refund.organization_id=target_organization_id and payment.appointment_id=target_appointment_id and refund.status='succeeded');
  if collected + target_amount > appointment_price then raise exception using errcode='22023',message='BOOKCRM_PAYMENT_EXCEEDS_BALANCE'; end if;
  transaction_id := 'ONSITE-' || replace(extensions.gen_random_uuid()::text, '-', '');
  insert into public.bookcrm_payments (
    organization_id, appointment_id, provider, provider_mode, amount, status, transaction_id, paid_at
  ) values (target_organization_id, target_appointment_id, 'onsite',
    case when exists (select 1 from public.bookcrm_demo_sandboxes where organization_id = target_organization_id) then 'test' else 'live' end,
    target_amount, 'paid', transaction_id, now())
  returning id into payment_id;
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (target_organization_id, target_operator_id, 'bookcrm.payment.onsite_recorded', 'payment', payment_id::text,
    jsonb_build_object('appointment_id', target_appointment_id, 'amount', target_amount));
  return jsonb_build_object('paymentId', payment_id, 'status', 'paid', 'transactionId', transaction_id);
end;
$$;

create or replace function public.bookcrm_refund_onsite_payment(
  target_organization_id uuid,
  target_payment_id uuid,
  target_amount numeric,
  target_reason text,
  target_operator_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare payment_row public.bookcrm_payments%rowtype; refunded numeric; refund_id uuid;
begin
  select * into strict payment_row from public.bookcrm_payments
  where organization_id = target_organization_id and id = target_payment_id for update;
  if payment_row.provider <> 'onsite' or payment_row.status not in ('paid', 'partially_refunded') then
    raise exception using errcode = '22023', message = 'BOOKCRM_PAYMENT_NOT_REFUNDABLE';
  end if;
  select coalesce(sum(amount), 0) into refunded from public.bookcrm_refunds
  where organization_id = target_organization_id and payment_id = target_payment_id and status = 'succeeded';
  if target_amount <= 0 or refunded + target_amount > payment_row.amount then
    raise exception using errcode = '22023', message = 'BOOKCRM_INVALID_REFUND_AMOUNT';
  end if;
  insert into public.bookcrm_refunds (
    organization_id, payment_id, amount, reason, status, operator_user_id, refunded_at
  ) values (target_organization_id, target_payment_id, target_amount, target_reason, 'succeeded', target_operator_id, now())
  returning id into refund_id;
  update public.bookcrm_payments set status = case when refunded + target_amount = amount then 'refunded'::public.bookcrm_payment_status else 'partially_refunded'::public.bookcrm_payment_status end
  where organization_id = target_organization_id and id = target_payment_id;
  insert into public.audit_logs (organization_id, actor_user_id, action, target_type, target_id, metadata)
  values (target_organization_id, target_operator_id, 'bookcrm.payment.refunded', 'refund', refund_id::text,
    jsonb_build_object('payment_id', target_payment_id, 'amount', target_amount, 'reason', target_reason));
  return jsonb_build_object('refundId', refund_id, 'status', 'succeeded');
end;
$$;

create or replace function public.bookcrm_schedule_reminders()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare inserted_count integer;
begin
  with due as (
    select appointment.organization_id, appointment.id as appointment_id, appointment.customer_id,
      customer.line_user_id, customer.email, appointment.starts_at,
      policy.reminder_hours
    from public.bookcrm_appointments appointment
    join public.bookcrm_booking_policies policy
      on policy.organization_id = appointment.organization_id and policy.branch_id = appointment.branch_id
    join public.bookcrm_customers customer
      on customer.organization_id = appointment.organization_id and customer.id = appointment.customer_id
    where appointment.status = 'confirmed'
      and appointment.starts_at between now() and now() + make_interval(hours => policy.reminder_hours)
      and coalesce(customer.line_user_id, customer.email) is not null
  ), inserted as (
    insert into public.bookcrm_notification_jobs (
      organization_id, appointment_id, customer_id, channel, template, recipient, payload, scheduled_for
    )
    select organization_id, appointment_id, customer_id,
      case when line_user_id is not null then 'line' else 'email' end,
      'appointment_reminder', coalesce(line_user_id, email),
      jsonb_build_object('appointmentId', appointment_id, 'startsAt', starts_at), starts_at - make_interval(hours => reminder_hours)
    from due
    where not exists (
      select 1 from public.bookcrm_notification_jobs existing
      where existing.organization_id=due.organization_id and existing.appointment_id=due.appointment_id
        and existing.template='appointment_reminder' and existing.status<>'cancelled'
    )
    on conflict do nothing
    returning 1
  ) select count(*)::integer into inserted_count from inserted;
  return inserted_count;
end;
$$;

revoke all on function public.bookcrm_available_slots(uuid, uuid, uuid, date, uuid, boolean, boolean) from public, anon, authenticated;
revoke all on function public.bookcrm_create_appointment(uuid, uuid, uuid, uuid, uuid, timestamptz, public.bookcrm_appointment_source, text, text, text) from public, anon, authenticated;
revoke all on function public.bookcrm_reschedule_appointment(uuid, uuid, timestamptz, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.bookcrm_cancel_appointment(uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.bookcrm_transition_appointment(uuid, uuid, public.bookcrm_appointment_status, text, text, text) from public, anon, authenticated;
revoke all on function public.bookcrm_record_onsite_payment(uuid, uuid, numeric, uuid) from public, anon, authenticated;
revoke all on function public.bookcrm_refund_onsite_payment(uuid, uuid, numeric, text, uuid) from public, anon, authenticated;
revoke all on function public.bookcrm_schedule_reminders() from public, anon, authenticated;
grant execute on function public.bookcrm_available_slots(uuid, uuid, uuid, date, uuid, boolean, boolean) to service_role;
grant execute on function public.bookcrm_create_appointment(uuid, uuid, uuid, uuid, uuid, timestamptz, public.bookcrm_appointment_source, text, text, text) to service_role;
grant execute on function public.bookcrm_reschedule_appointment(uuid, uuid, timestamptz, uuid, text, text, text) to service_role;
grant execute on function public.bookcrm_cancel_appointment(uuid, uuid, text, text, text) to service_role;
grant execute on function public.bookcrm_transition_appointment(uuid, uuid, public.bookcrm_appointment_status, text, text, text) to service_role;
grant execute on function public.bookcrm_record_onsite_payment(uuid, uuid, numeric, uuid) to service_role;
grant execute on function public.bookcrm_refund_onsite_payment(uuid, uuid, numeric, text, uuid) to service_role;
grant execute on function public.bookcrm_schedule_reminders() to service_role;

do $$
declare table_name text;
begin
  foreach table_name in array array[
    'bookcrm_branches','bookcrm_staff_profiles','bookcrm_staff_branches','bookcrm_customers',
    'bookcrm_membership_plans','bookcrm_memberships','bookcrm_services','bookcrm_staff_services',
    'bookcrm_resources','bookcrm_service_resources','bookcrm_branch_hours','bookcrm_schedules','bookcrm_schedule_exceptions',
    'bookcrm_booking_policies','bookcrm_appointments','bookcrm_appointment_items',
    'bookcrm_appointment_resource_allocations','bookcrm_appointment_status_history','bookcrm_customer_notes',
    'bookcrm_customer_note_revisions','bookcrm_packages','bookcrm_package_items','bookcrm_customer_packages',
    'bookcrm_package_transactions','bookcrm_points_ledger','bookcrm_payments','bookcrm_refunds',
    'bookcrm_notification_jobs','bookcrm_notification_logs','bookcrm_demo_sandboxes'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('alter table public.%I force row level security', table_name);
  end loop;
end;
$$;

create policy bookcrm_branches_member_select on public.bookcrm_branches for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_staff_member_select on public.bookcrm_staff_profiles for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_staff_branches_member_select on public.bookcrm_staff_branches for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_services_member_select on public.bookcrm_services for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_staff_services_member_select on public.bookcrm_staff_services for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_resources_member_select on public.bookcrm_resources for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_service_resources_member_select on public.bookcrm_service_resources for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_schedules_member_select on public.bookcrm_schedules for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_policies_member_select on public.bookcrm_booking_policies for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_customers_scoped_select on public.bookcrm_customers for select to authenticated
using (private.bookcrm_is_team_member(organization_id) or user_id = auth.uid());
create policy bookcrm_appointments_scoped_select on public.bookcrm_appointments for select to authenticated
using (private.bookcrm_is_team_member(organization_id) or private.bookcrm_is_customer(organization_id, customer_id));
create policy bookcrm_membership_plans_member_select on public.bookcrm_membership_plans for select to authenticated
using (private.is_organization_member(organization_id));
create policy bookcrm_memberships_scoped_select on public.bookcrm_memberships for select to authenticated
using (private.bookcrm_is_team_member(organization_id) or private.bookcrm_is_customer(organization_id, customer_id));
create policy bookcrm_customer_packages_scoped_select on public.bookcrm_customer_packages for select to authenticated
using (private.bookcrm_is_team_member(organization_id) or private.bookcrm_is_customer(organization_id, customer_id));
create policy bookcrm_points_scoped_select on public.bookcrm_points_ledger for select to authenticated
using (private.bookcrm_is_team_member(organization_id) or private.bookcrm_is_customer(organization_id, customer_id));
create policy bookcrm_internal_exceptions_select on public.bookcrm_schedule_exceptions for select to authenticated
using (private.bookcrm_is_team_member(organization_id));
create policy bookcrm_internal_notes_select on public.bookcrm_customer_notes for select to authenticated
using (private.bookcrm_is_team_member(organization_id));
create policy bookcrm_internal_audit_select on public.bookcrm_appointment_status_history for select to authenticated
using (private.bookcrm_is_team_member(organization_id));

grant select on public.bookcrm_branches, public.bookcrm_staff_profiles, public.bookcrm_staff_branches,
  public.bookcrm_customers, public.bookcrm_membership_plans, public.bookcrm_memberships,
  public.bookcrm_services, public.bookcrm_staff_services, public.bookcrm_resources,
  public.bookcrm_service_resources, public.bookcrm_schedules, public.bookcrm_schedule_exceptions,
  public.bookcrm_booking_policies, public.bookcrm_appointments, public.bookcrm_appointment_status_history,
  public.bookcrm_customer_notes, public.bookcrm_customer_packages, public.bookcrm_points_ledger
to authenticated;

commit;
