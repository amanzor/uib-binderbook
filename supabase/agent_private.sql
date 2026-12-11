-- Locked table for agents' private info (SSN, driver's license, DOB).
-- Each agent can read/write only their own row; Executive Admins can read/write all.
create table if not exists public.agent_private (
  email       text primary key,
  ssn         text,
  dl_number   text,
  dl_state    text,
  dl_exp      date,
  dob         date,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

alter table public.agent_private enable row level security;
revoke all on public.agent_private from anon;
grant select, insert, update on public.agent_private to authenticated;

create or replace function public.uib_is_executive() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'executive'
      or lower(coalesce(auth.jwt() ->> 'email', '')) in
         ('admin@universalinsurancebroker.com','amanzor89@gmail.com','randy@universalinsurancebroker.com');
$$;

drop policy if exists agent_private_read  on public.agent_private;
drop policy if exists agent_private_write on public.agent_private;
drop policy if exists agent_private_edit  on public.agent_private;

create policy agent_private_read on public.agent_private for select to authenticated
  using (email = lower(auth.jwt() ->> 'email') or public.uib_is_executive());
create policy agent_private_write on public.agent_private for insert to authenticated
  with check (email = lower(auth.jwt() ->> 'email') or public.uib_is_executive());
create policy agent_private_edit on public.agent_private for update to authenticated
  using (email = lower(auth.jwt() ->> 'email') or public.uib_is_executive())
  with check (email = lower(auth.jwt() ->> 'email') or public.uib_is_executive());
