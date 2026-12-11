-- Agent self-service ("My Profile" at /agent). Run AFTER hr_store.sql.
-- Each signed-in employee can read their own HR record, time off, reviews and
-- documents, edit only their personal/licensing fields, request time off,
-- and add documents to their own file. Admin access is unchanged.

create or replace function public.uib_jwt_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- Employee ids that belong to the signed-in person (security definer avoids policy recursion).
create or replace function public.uib_my_emp_ids() returns setof text
language sql stable security definer set search_path = public as $$
  select value ->> 'id' from public.hr_store
   where key like 'emp:%' and lower(value ->> 'email') = public.uib_jwt_email() and public.uib_jwt_email() <> '';
$$;

create or replace function public.uib_can_see_file(k text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hr_store d
                  where d.key = 'doc:' || substr(k, 6)
                    and d.value ->> 'empId' in (select public.uib_my_emp_ids()));
$$;

drop policy if exists hr_self_read   on public.hr_store;
drop policy if exists hr_self_update on public.hr_store;
drop policy if exists hr_self_insert on public.hr_store;

create policy hr_self_read on public.hr_store for select to authenticated using (
     (key like 'emp:%' and lower(value ->> 'email') = public.uib_jwt_email() and public.uib_jwt_email() <> '')
  or ((key like 'pto:%' or key like 'rev:%' or key like 'doc:%') and value ->> 'empId' in (select public.uib_my_emp_ids()))
  or (key like 'file:%' and public.uib_can_see_file(key))
);

create policy hr_self_update on public.hr_store for update to authenticated
  using      (key like 'emp:%' and lower(value ->> 'email') = public.uib_jwt_email() and public.uib_jwt_email() <> '')
  with check (key like 'emp:%' and lower(value ->> 'email') = public.uib_jwt_email());

create policy hr_self_insert on public.hr_store for insert to authenticated with check (
     (key like 'pto:%' and value ->> 'status' = 'pending' and value ->> 'empId' in (select public.uib_my_emp_ids()))
  or (key like 'doc:%' and value ->> 'empId' in (select public.uib_my_emp_ids()))
  or (key like 'file:%')
);

-- Employees may only change their own personal / licensing fields; everything
-- else (title, pay, status, email, onboarding…) is kept as it was.
create or replace function public.uib_hr_protect_fields() returns trigger
language plpgsql as $$
declare
  allowed text[] := array['preferredName','phone','personalEmail','address','dob','ssn','gender','languages',
                          'emName','emRel','emPhone','licenses','dlNumber','dlState','dlExp',
                          'eoCarrier','eoPolicy','eoExp','ceDue','ceHoursDone','updatedAt','updatedBy'];
begin
  if new.key like 'emp:%' and not public.uib_is_hr_admin() then
    new.value := old.value || coalesce((select jsonb_object_agg(k, v) from jsonb_each(new.value) as e(k, v) where k = any(allowed)), '{}'::jsonb);
  end if;
  return new;
end $$;

drop trigger if exists hr_protect_fields on public.hr_store;
create trigger hr_protect_fields before update on public.hr_store
  for each row execute function public.uib_hr_protect_fields();
