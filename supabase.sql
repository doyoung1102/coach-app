-- 코치 회원관리 앱: Supabase SQL Editor에 붙여넣고 Run 하세요 (한 번만)
create table if not exists public.coach_state (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.coach_state enable row level security;

drop policy if exists "own row select" on public.coach_state;
drop policy if exists "own row insert" on public.coach_state;
drop policy if exists "own row update" on public.coach_state;

create policy "own row select" on public.coach_state for select to authenticated using (user_id = auth.uid());
create policy "own row insert" on public.coach_state for insert to authenticated with check (user_id = auth.uid());
create policy "own row update" on public.coach_state for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update on public.coach_state to authenticated;
