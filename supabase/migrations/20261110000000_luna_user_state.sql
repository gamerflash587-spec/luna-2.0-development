-- One versioned private state document per authenticated LUNA account.
-- The browser uses only the publishable key; RLS is the authorization boundary.
create table if not exists public.luna_user_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  state jsonb not null check (
    jsonb_typeof(state) = 'object'
    and state ?& array['profile', 'persona', 'messages', 'memories', 'memoryEnabled']
    and jsonb_typeof(state->'profile') = 'object'
    and jsonb_typeof(state->'persona') = 'string'
    and jsonb_typeof(state->'messages') = 'array'
    and jsonb_typeof(state->'memories') = 'array'
    and jsonb_typeof(state->'memoryEnabled') = 'boolean'
    and octet_length(state::text) <= 1000000
    and case when jsonb_typeof(state->'messages') = 'array' then jsonb_array_length(state->'messages') <= 1000 else false end
    and case when jsonb_typeof(state->'memories') = 'array' then jsonb_array_length(state->'memories') <= 500 else false end
  ),
  updated_at timestamptz not null default now()
);

alter table public.luna_user_state enable row level security;
alter table public.luna_user_state force row level security;

revoke all on table public.luna_user_state from anon, authenticated;
grant select, insert, update, delete on table public.luna_user_state to authenticated;

drop policy if exists "users read their own LUNA state" on public.luna_user_state;
create policy "users read their own LUNA state"
  on public.luna_user_state for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "users create their own LUNA state" on public.luna_user_state;
create policy "users create their own LUNA state"
  on public.luna_user_state for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "users update their own LUNA state" on public.luna_user_state;
create policy "users update their own LUNA state"
  on public.luna_user_state for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "users delete their own LUNA state" on public.luna_user_state;
create policy "users delete their own LUNA state"
  on public.luna_user_state for delete to authenticated
  using ((select auth.uid()) = user_id);
