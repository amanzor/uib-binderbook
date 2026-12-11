-- Human Resources storage: admin-only. One row per record ('emp:<id>', 'pto:<id>', 'rev:<id>', 'log:<id>').
-- Only Admins and Executive Admins can read or write; the public (anon) key gets nothing.
create table if not exists public.hr_store (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

alter table public.hr_store enable row level security;
revoke all on public.hr_store from anon;
grant select, insert, update, delete on public.hr_store to authenticated;

create or replace function public.uib_is_hr_admin() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('admin', 'executive')
      or lower(coalesce(auth.jwt() ->> 'email', '')) in (
         'admin@universalinsurancebroker.com', 'amanzor89@gmail.com', 'randy@universalinsurancebroker.com',
         'amanda@universalinsurancebroker.com', 'lazaro@universalinsurancebroker.com');
$$;

drop policy if exists hr_store_all on public.hr_store;
create policy hr_store_all on public.hr_store for all to authenticated
  using (public.uib_is_hr_admin()) with check (public.uib_is_hr_admin());
