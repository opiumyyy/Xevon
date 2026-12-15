-- Xevon accounts setup for Supabase.
--
-- Run this once in the SQL Editor of the Xevon Supabase project.
-- It is safe to run again.

-- Profiles: one row for each account.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 24),
  role text not null default 'reg' check (role in ('reg', 'dev', 'staff', 'owner')),
  created_at timestamptz not null default now()
);

-- Team codes, saved as SHA-256 hashes. The codes are not in this file.
create table if not exists public.team_codes (
  role text primary key check (role in ('dev', 'staff', 'owner')),
  code_hash text not null
);

insert into public.team_codes (role, code_hash) values
  ('owner', 'ddb5077e6189fc1844fc7d4735461ceabf2e39e7026a9d7e364812b5fd1d6f05'),
  ('dev', 'f6360d4cb220f6017a0c4cd21aec2e920ea2b14ef062d49edcf00c8b63f4215d'),
  ('staff', '2e00f32a777678029663f3340e5714aa8a2277a82eab08a8e68247c8d7d1c3ad')
on conflict (role) do update set code_hash = excluded.code_hash;

-- Row level security for both tables.
alter table public.profiles enable row level security;
alter table public.team_codes enable row level security;

revoke all on public.profiles from anon, authenticated;
revoke all on public.team_codes from anon, authenticated;

-- Signed-in users can read profiles. Only these columns are readable.
grant select (id, name, role, created_at) on public.profiles to authenticated;

-- Role of the signed-in user. Used by the read rule below.
create or replace function public.xevon_my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid()
$$;

revoke all on function public.xevon_my_role() from public;
grant execute on function public.xevon_my_role() to authenticated;

drop policy if exists "Read own profile or team list" on public.profiles;
create policy "Read own profile or team list"
  on public.profiles
  for select
  to authenticated
  using (
    id = auth.uid()
    or public.xevon_my_role() in ('staff', 'owner')
  );

-- Role for a team code. The sign-up form calls this before the account is made.
create or replace function public.xevon_code_role(p_code text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role
  from public.team_codes
  where p_code is not null
    and trim(p_code) <> ''
    and code_hash = encode(sha256(convert_to(upper(trim(p_code)), 'UTF8')), 'hex')
  limit 1
$$;

revoke all on function public.xevon_code_role(text) from public;
grant execute on function public.xevon_code_role(text) to anon, authenticated;

-- Make a profile when a new account signs up. The team code is checked here too.
create or replace function public.xevon_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_code text;
  v_role text := 'reg';
begin
  v_name := left(trim(coalesce(new.raw_user_meta_data ->> 'name', '')), 24);
  if char_length(v_name) < 2 then
    v_name := 'User';
  end if;

  v_code := new.raw_user_meta_data ->> 'code';
  if v_code is not null and trim(v_code) <> '' then
    select tc.role
      into v_role
      from public.team_codes tc
     where tc.code_hash = encode(sha256(convert_to(upper(trim(v_code)), 'UTF8')), 'hex');
    v_role := coalesce(v_role, 'reg');
  end if;

  insert into public.profiles (id, name, role)
  values (new.id, v_name, v_role)
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.xevon_handle_new_user() from public, anon, authenticated;

drop trigger if exists xevon_on_auth_user_created on auth.users;
create trigger xevon_on_auth_user_created
  after insert on auth.users
  for each row execute function public.xevon_handle_new_user();

-- Make profiles for accounts that already exist (for example, an account
-- made before this script ran).
insert into public.profiles (id, name, role)
select
  u.id,
  case
    when char_length(left(trim(coalesce(u.raw_user_meta_data ->> 'name', '')), 24)) >= 2
      then left(trim(coalesce(u.raw_user_meta_data ->> 'name', '')), 24)
    else 'User'
  end,
  coalesce(
    (
      select tc.role
        from public.team_codes tc
       where tc.code_hash = encode(sha256(convert_to(upper(trim(u.raw_user_meta_data ->> 'code')), 'UTF8')), 'hex')
    ),
    'reg'
  )
from auth.users u
where u.id is not null
on conflict (id) do nothing;
