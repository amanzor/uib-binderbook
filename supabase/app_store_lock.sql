-- Lock app_store: only signed-in employees can read or write it.
-- Before this, anyone holding the public (anon) key could read every row.
-- Server functions use the service role and are not affected.

alter table public.app_store enable row level security;

-- Remove every existing policy on app_store (they allowed anon access).
do $$
declare p record;
begin
  for p in select policyname from pg_policies
           where schemaname = 'public' and tablename = 'app_store'
  loop
    execute format('drop policy %I on public.app_store', p.policyname);
  end loop;
end $$;

-- Signed-in users only.
create policy app_store_signed_in on public.app_store
  for all to authenticated
  using (true) with check (true);

-- Take away the anonymous role's table rights entirely.
revoke all on public.app_store from anon;
grant select, insert, update, delete on public.app_store to authenticated;
