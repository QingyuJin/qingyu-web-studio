begin;
-- Never reopen a previously revoked link. Mark only links superseded by
-- a revision in a demo tenant, in the same transaction that revokes them.
alter table public.quoteflow_shares add column demo_history boolean not null default false;

create function private.quoteflow_archive_revision() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if old.current_version_id is not null and new.current_version_id <> old.current_version_id
     and exists(select from public.quoteflow_sandboxes where organization_id=new.organization_id) then
    update public.quoteflow_shares set demo_history=true
      where quote_id=new.id and version_id=old.current_version_id
      and revoked_at=now() and published_at is not null;
  end if;
  return new;
end $$;
revoke all on function private.quoteflow_archive_revision() from public,anon,authenticated;
create trigger quoteflow_archive_revision after update of current_version_id on public.quoteflow_quotes
  for each row execute function private.quoteflow_archive_revision();

-- Keep the original active-share checks, row lock, audit and idempotent write.
-- Do not expose the inner function over PostgREST.
alter function public.quoteflow_public_action(text,text,jsonb) set schema private;
revoke all on function private.quoteflow_public_action(text,text,jsonb) from public,anon,authenticated,service_role;

create function public.quoteflow_public_action(token_digest text, operation text, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s public.quoteflow_shares; q public.quoteflow_quotes; v public.quoteflow_versions;
        latest public.quoteflow_versions; result jsonb;
begin
  select * into s from public.quoteflow_shares where token_hash=token_digest and published_at is not null;
  if not found then raise exception using errcode='P0002',message='QUOTEFLOW_LINK_UNAVAILABLE'; end if;
  select * into strict q from public.quoteflow_quotes where id=s.quote_id for update;
  select * into strict s from public.quoteflow_shares where id=s.id;
  if s.demo_history and q.status<>'lost' and s.version_id<>q.current_version_id and
      exists(select from public.quoteflow_sandboxes where organization_id=q.organization_id and expires_at>now()) then
    if operation not in ('view','read','latest') then
      raise exception using errcode='PT409',message='QUOTEFLOW_LINK_REPLACED';
    end if;
    select * into strict v from public.quoteflow_versions where id=s.version_id;
    -- Access to one customer's old quote must not follow a change of recipient.
    select * into latest from public.quoteflow_versions n
      where n.id=q.current_version_id and n.quote_id=q.id
        and n.input->>'customer_id'=v.input->>'customer_id'
        and n.snapshot->'customer'=v.snapshot->'customer'
        and exists(select from public.quoteflow_shares link where link.version_id=n.id
          and link.published_at is not null and link.revoked_at is null);
    if operation='latest' then
      if latest.id is null or latest.id is distinct from (payload->>'version_id')::uuid then
        raise exception using errcode='PT409',message='QUOTEFLOW_VERSION_CONFLICT';
      end if;
      insert into public.quoteflow_shares(organization_id,quote_id,version_id,token_hash,published_at)
        values(q.organization_id,q.id,latest.id,payload->>'token_hash',now())
        on conflict(token_hash) do nothing;
      return jsonb_build_object('version_id',latest.id);
    end if;
    return jsonb_build_object('id',q.id,'quote_number',q.quote_number,'version_id',v.id,'version',v.version,
      'created_at',v.created_at,'status','superseded','latest_version',latest.version,
      'latest_version_id',latest.id,'snapshot',public.quoteflow_public_snapshot(v.snapshot));
  end if;
  -- Validate the submitted version even for an already accepted quote.
  if operation in ('accepted','revision_requested') and (payload->>'version_id')::uuid is distinct from s.version_id then
    raise exception using errcode='PT409',message='QUOTEFLOW_VERSION_CONFLICT';
  end if;
  result:=private.quoteflow_public_action(token_digest,operation,payload);
  if operation='accepted' then
    select accepted_at into q.accepted_at from public.quoteflow_quotes where id=s.quote_id;
  end if;
  return result || jsonb_build_object('accepted_at',q.accepted_at);
end $$;
revoke all on function public.quoteflow_public_action(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.quoteflow_public_action(text,text,jsonb) to service_role;
commit;
