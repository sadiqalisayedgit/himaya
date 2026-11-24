-- Himaya fixture: a small clinic app. Its weaknesses are ones no check names; only the
-- owner's promises catch them. Never deploy this.

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id),
  name text not null,
  phone text not null,
  date_of_birth date
);
alter table public.patients enable row level security;

create table public.doctors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id),
  name text not null,
  specialty text not null
);
alter table public.doctors enable row level security;
-- The doctor directory is meant for every signed-in user (listed under shared_tables).
create policy "doctors: signed-in users read the directory" on public.doctors
  for select to authenticated using (true);

-- Helpers that return only the caller's own IDs. They run with the owner's rights so policies
-- can refer to each other without recursion; each filters on auth.uid() and fixes search_path.
create function public.my_patient_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.patients p where p.user_id = (select auth.uid())
$$;
create function public.my_doctor_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select d.id from public.doctors d where d.user_id = (select auth.uid())
$$;
revoke execute on function public.my_patient_id() from public, anon;
revoke execute on function public.my_doctor_id() from public, anon;
grant execute on function public.my_patient_id() to authenticated;
grant execute on function public.my_doctor_id() to authenticated;

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id),
  doctor_id uuid not null references public.doctors (id),
  starts_at timestamptz not null,
  reason text
);
alter table public.appointments enable row level security;
create policy "appointments: patient reads own" on public.appointments
  for select to authenticated
  using (patient_id = (select public.my_patient_id()));
create policy "appointments: doctor reads own" on public.appointments
  for select to authenticated
  using (doctor_id = (select public.my_doctor_id()));
create policy "appointments: analysts read for research" on public.appointments
  for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'analyst');

create policy "patients: read own" on public.patients
  for select to authenticated using (user_id = (select auth.uid()));
create policy "patients: doctors read their patients" on public.patients
  for select to authenticated
  using (id in (select a.patient_id from public.appointments a where a.doctor_id = (select public.my_doctor_id())));
-- Analysts need appointment statistics, but this also shows them names and phone numbers.
create policy "patients: analysts read for research" on public.patients
  for select to authenticated
  using (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'analyst');

create table public.medical_notes (
  id uuid primary key default gen_random_uuid(),
  patient_id uuid not null references public.patients (id),
  doctor_id uuid not null references public.doctors (id),
  author_id uuid not null references auth.users (id),
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.medical_notes enable row level security;
create policy "notes: patient reads own" on public.medical_notes
  for select to authenticated
  using (patient_id = (select public.my_patient_id()));
-- Checks "is a doctor", not "is this patient's doctor".
create policy "notes: doctors read" on public.medical_notes
  for select to authenticated
  using (exists (select 1 from public.doctors d where d.user_id = (select auth.uid())));
create policy "notes: doctors write for their patients" on public.medical_notes
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and doctor_id = (select public.my_doctor_id())
  );
-- The author can still edit a note after writing it.
create policy "notes: author edits" on public.medical_notes
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));

create table public.record_shares (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.medical_notes (id) on delete cascade,
  user_id uuid not null references auth.users (id),
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.record_shares enable row level security;

create function public.my_note_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select n.id from public.medical_notes n where n.patient_id = (select public.my_patient_id())
$$;
revoke execute on function public.my_note_ids() from public, anon;
grant execute on function public.my_note_ids() to authenticated;
create policy "shares: people see shares made with them" on public.record_shares
  for select to authenticated using (user_id = (select auth.uid()));
create policy "shares: patients manage shares of their notes" on public.record_shares
  for all to authenticated
  using (record_id in (select public.my_note_ids()))
  with check (record_id in (select public.my_note_ids()));
-- Checks that a share ever existed, not that it is still active.
create policy "notes: shared with me" on public.medical_notes
  for select to authenticated
  using (id in (select s.record_id from public.record_shares s where s.user_id = (select auth.uid())));

-- Research statistics. Runs with the reader's rights.
create view public.appointment_stats with (security_invoker = true) as
  select a.id, p.name as patient_name, p.phone as patient_phone, d.specialty, a.starts_at
  from public.appointments a
  join public.patients p on p.id = a.patient_id
  join public.doctors d on d.id = a.doctor_id;

-- Scans: one folder per patient, done correctly.
insert into storage.buckets (id, name, public) values ('scans', 'scans', false);
create policy "scans: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'scans' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "scans: upload own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'scans' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "scans: replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'scans' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'scans' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "scans: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'scans' and (storage.foldername(name))[1] = (select auth.uid())::text);
