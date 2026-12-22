-- 코치 회원관리 앱: Supabase SQL Editor에 붙여넣고 Run 하세요
-- 1단계(표 만들기) 다음에 2단계(동기화 덮어쓰기 방지)가 이어져요. 전부 여러 번 실행해도 안전해요.
-- 이미 1단계를 실행한 프로젝트는 supabase-sync.sql(2단계와 같은 내용)만 실행하면 돼요.

-- ================= 1단계: 표 만들기 =================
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

-- ================= 2단계: 폰·PC 동기화 덮어쓰기 방지 (supabase-sync.sql과 같은 내용) =================
-- Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 실행하면:
--   1) 지금 클라우드 데이터가 "이전 판" 첫 줄로 남아요 (실행 자체가 백업)
--   2) 저장할 때마다 서버가 버전 번호를 1씩 올리고, 다른 기기가 먼저 저장했으면 저장을 거절해요(-1)
--   3) 저장 직전 내용을 이전 판으로 남겨요 (계정마다 최근 50개)
--   4) 아직 업데이트 안 된 옛 앱은 클라우드에 직접 저장할 수 없어요 ("저장 실패(다시 시도)"가 떠요. 정상이며 기기에는 저장돼요)

-- ---------- 1. 버전 번호 (기존 줄은 1부터. 0은 "줄 없음"만 뜻함) ----------
alter table public.coach_state add column if not exists version bigint;
update public.coach_state set version = 1 where version is null or version < 1;
alter table public.coach_state alter column version set default 1;
alter table public.coach_state alter column version set not null;

-- ---------- 2. 이전 판 이력표 ----------
create table if not exists public.coach_state_history (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  version bigint not null,
  data jsonb not null,
  why text,
  saved_at timestamptz not null default now()
);
create index if not exists coach_state_history_user_idx on public.coach_state_history (user_id, id desc);
alter table public.coach_state_history enable row level security;
drop policy if exists "own history select" on public.coach_state_history;
create policy "own history select" on public.coach_state_history for select to authenticated using (user_id = auth.uid());
revoke all on public.coach_state_history from anon, authenticated;
grant select on public.coach_state_history to authenticated;      -- 본인 것만 읽기. 앱에서 쓰기·지우기 불가
revoke all on sequence public.coach_state_history_id_seq from anon, authenticated;

-- 실행 자체가 백업: 지금 클라우드 데이터를 이전 판 첫 줄로 (이미 남겼으면 다시 남기지 않음)
insert into public.coach_state_history (user_id, version, data, why, saved_at)
select s.user_id, s.version, s.data, 'sql-setup', now()
  from public.coach_state s
 where not exists (select 1 from public.coach_state_history h where h.user_id = s.user_id and h.why = 'sql-setup');

-- ---------- 3. 저장할 때마다: 서버 시각, 버전 +1, 필요하면 이전 판 남기기 ----------
create or replace function public.coach_state_touch() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  last_at timestamptz;
  keep boolean;
begin
  new.updated_at := now();                                  -- 앱이 보낸 시각은 무시
  if tg_op = 'INSERT' then
    new.version := 1;
    return new;
  end if;
  new.version := old.version + 1;
  new.user_id := old.user_id;                                -- 주인은 바뀌지 않음
  -- 이전 판을 남기는 때: (가) 고친 기기가 바뀜 (나) 합치기·고르기·파일 불러오기·되살리기 (다) 마지막 이력이 30분보다 오래됨
  select max(h.saved_at) into last_at from public.coach_state_history h where h.user_id = old.user_id;
  keep := (old.data->>'dev') is distinct from (new.data->>'dev')
       or coalesce(new.data->>'syncWhy', '') in ('merge', 'pick', 'import', 'restore', 'clear')
       or last_at is null or last_at < now() - interval '30 minutes';
  if keep then
    insert into public.coach_state_history (user_id, version, data, why)
    values (old.user_id, old.version, old.data, nullif(coalesce(new.data->>'syncWhy', ''), ''));
    delete from public.coach_state_history h
     where h.user_id = old.user_id
       and h.why is distinct from 'sql-setup'          -- SQL 실행 직전 판(첫 줄)은 정리하지 않고 늘 남긴다
       and h.id not in (select id from public.coach_state_history where user_id = old.user_id and why is distinct from 'sql-setup' order by id desc limit 50);
  end if;
  return new;
end $$;
drop trigger if exists coach_state_touch on public.coach_state;
create trigger coach_state_touch before insert or update on public.coach_state
for each row execute function public.coach_state_touch();

-- ---------- 4. 조건부 저장: 내가 아는 버전일 때만 저장 → 새 버전, 아니면 -1 ----------
create or replace function public.save_coach_state(p_data jsonb, p_version bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  v bigint;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'p_data must be an object' using errcode = '22023'; end if;
  if p_version is null or p_version < 0 then return -1; end if;
  if p_version = 0 then                                      -- 줄이 없을 때만 새로 넣음
    begin
      insert into public.coach_state (user_id, data) values (uid, p_data) returning version into v;
      return v;
    exception when unique_violation then
      return -1;                                             -- 이미 줄이 있음 / 두 기기가 동시에 처음 넣음
    end;
  end if;
  update public.coach_state set data = p_data
   where user_id = uid and version = p_version               -- 본인 줄만
  returning version into v;
  if v is null then return -1; end if;
  return v;
end $$;
revoke all on function public.save_coach_state(jsonb, bigint) from public, anon;
grant execute on function public.save_coach_state(jsonb, bigint) to authenticated;

-- ---------- 5. 옛 앱의 직접 저장 막기 (저장은 위 함수로만. 읽기는 그대로) ----------
revoke all on public.coach_state from anon, authenticated;
grant select on public.coach_state to authenticated;

-- 확인용: 아래가 보이면 끝 (버전, 이력 수)
select s.version, (select count(*) from public.coach_state_history h where h.user_id = s.user_id) as history_count
  from public.coach_state s;
