begin;
-- A stale client version is a permanent application conflict, not a database
-- serialization failure. PT409 prevents PostgREST retrying this request.
do $$
begin
  execute replace(pg_get_functiondef('public.quoteflow_mutate(uuid,uuid,text,uuid,jsonb)'::regprocedure), 'errcode=''40001''', 'errcode=''PT409''');
  execute replace(pg_get_functiondef('public.quoteflow_public_action(text,text,jsonb)'::regprocedure), 'errcode=''40001''', 'errcode=''PT409''');
end $$;
commit;
