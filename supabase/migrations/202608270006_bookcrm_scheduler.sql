begin;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
revoke execute on all functions in schema net from public,anon,authenticated;
revoke all on all tables in schema net from public,anon,authenticated;

create table private.bookcrm_runtime_config(name text primary key,value text not null);
revoke all on private.bookcrm_runtime_config from public,anon,authenticated;

create or replace function private.bookcrm_invoke_worker()
returns bigint language plpgsql security definer set search_path=pg_catalog as $$
declare worker_url text; worker_secret text; request_id bigint;
begin
  select value into worker_url from private.bookcrm_runtime_config where name='worker_url';
  select decrypted_secret into worker_secret from vault.decrypted_secrets where name='bookcrm_worker_secret';
  if worker_url is null or worker_secret is null then return null; end if;
  select net.http_get(url:=worker_url,headers:=jsonb_build_object('Authorization','Bearer '||worker_secret),timeout_milliseconds:=55000) into request_id;
  return request_id;
end;
$$;
revoke all on function private.bookcrm_invoke_worker() from public,anon,authenticated;

-- No runtime credentials are placed in migrations, cron commands, source, or logs.
select cron.schedule('bookcrm-delivery','*/5 * * * *','select private.bookcrm_invoke_worker();');
select cron.alter_job((select jobid from cron.job where jobname='bookcrm-delivery'),active:=false);
select cron.schedule('bookcrm-expired-sandboxes','17 * * * *','select public.bookcrm_cleanup_expired_sandboxes();');

create or replace function public.bookcrm_configure_scheduler(requested_secret text,requested_url text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
  if length(requested_secret)<32 or requested_url !~ '^https://[a-zA-Z0-9.-]+/bookcrm/jobs/reminders$' then
    raise exception using errcode='22023',message='BOOKCRM_INVALID_SCHEDULER_CONFIG';
  end if;
  if exists(select 1 from vault.secrets where name='bookcrm_worker_secret') then
    raise exception using errcode='23505',message='BOOKCRM_SCHEDULER_ALREADY_CONFIGURED';
  end if;
  perform vault.create_secret(requested_secret,'bookcrm_worker_secret','BookCRM queue worker authorization');
  insert into private.bookcrm_runtime_config(name,value) values('worker_url',requested_url);
  perform cron.alter_job((select jobid from cron.job where jobname='bookcrm-delivery'),active:=true);
end;
$$;
revoke all on function public.bookcrm_configure_scheduler(text,text) from public,anon,authenticated;
grant execute on function public.bookcrm_configure_scheduler(text,text) to service_role;

commit;
