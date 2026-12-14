-- Local platform boundaries only. Workers, auth and delivery are deliberately inert.
create role anon; create role authenticated; create role service_role bypassrls;
create schema extensions; create schema auth; create schema storage;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;$$;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,owner uuid);
create function storage.foldername(name text) returns text[] language sql immutable as $$select string_to_array(name,'/');$$;
create schema cron; create schema vault; create schema net;
create table cron.job(jobid bigint generated always as identity primary key,jobname text unique,schedule text,command text,active boolean);
create function cron.schedule(jobname text,schedule text,command text) returns bigint language sql as $$insert into cron.job(jobname,schedule,command,active) values($1,$2,$3,true) returning jobid;$$;
create function cron.alter_job(job_id bigint,active boolean) returns void language sql as $$update cron.job set active=$2 where jobid=$1;$$;
create table vault.secrets(id uuid primary key default gen_random_uuid(),name text unique,secret text);
create view vault.decrypted_secrets as select id,name,secret decrypted_secret from vault.secrets;
create function vault.create_secret(secret text,name text,description text) returns uuid language sql as $$insert into vault.secrets(secret,name) values($1,$2) returning id;$$;
create function net.http_get(url text,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$select 1::bigint;$$;
alter table auth.users add column instance_id uuid, add column aud text, add column role text,
  add column email_confirmed_at timestamptz, add column raw_app_meta_data jsonb,
  add column created_at timestamptz, add column updated_at timestamptz;
grant usage on schema extensions,auth to authenticated,service_role;
