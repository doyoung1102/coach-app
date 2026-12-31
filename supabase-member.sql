-- 매치업 회원 화면 1단계(보기 전용): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-sync.sql(버전 번호)이 실행돼 있어야 해요.
-- 실행하면:
--   1) 회원에게 보여 줄 내용만 담는 표 member_view가 생겨요 (코치 데이터 coach_state는 회원에게 열지 않아요)
--   2) 표는 아무도 직접 읽고 쓸 수 없고, 아래 함수로만 다뤄요
--   3) 링크 값·비밀번호·로그인 열쇠는 원래 값 대신 해시만 남아요

create extension if not exists pgcrypto with schema extensions;

-- ---------- 1. 표 ----------
create table if not exists public.member_view (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,   -- 코치
  mid text not null,                                                   -- 코치 앱의 회원 id
  token_hash bytea not null unique,
  pin_hash text,                                                       -- 비어 있으면 회원이 아직 안 정함
  fails int not null default 0,                                        -- 5번 틀리면 잠김
  notes_from date not null,                                            -- 이날부터 쓴 노트만 보냄
  data jsonb,                                                          -- 비어 있으면 볼 수 없음(종료 등)
  ver bigint not null default 0,
  pushed_at timestamptz,
  first_at timestamptz,
  last_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, mid)
);
create table if not exists public.member_view_session (
  key_hash bytea primary key,
  view_id uuid not null references public.member_view(id) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists member_view_session_view_idx on public.member_view_session (view_id);
alter table public.member_view enable row level security;               -- 정책 없음 = 직접 접근 불가
alter table public.member_view_session enable row level security;
revoke all on public.member_view, public.member_view_session from public, anon, authenticated;

-- ---------- 2. 안에서만 쓰는 함수 ----------
create or replace function public.mv_hash(p text) returns bytea
language sql immutable set search_path = pg_catalog as $$ select sha256(convert_to(coalesce(p, ''), 'UTF8')) $$;

create or replace function public.mv_out(p_data jsonb, p_at timestamptz) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select case when p_data is null then jsonb_build_object('st', 'off')
              else jsonb_build_object('st', 'ok', 'data', p_data, 'at', p_at) end $$;

-- 코치 데이터에 지금 있는 사람들의 mid. 회원은 회원 id, 그룹 반원은 'g:<반 id>:<반원 id>' (id가 없는 옛 반원은 반 안의 순서 'i0', 'i1' …)
-- 코치 앱의 gMid(member-share.js)와 같은 모양이어야 한다
create or replace function public.mv_mids(d jsonb) returns setof text
language sql immutable set search_path = pg_catalog as $$
  select m->>'id' from jsonb_array_elements(case when jsonb_typeof(d->'members') = 'array' then d->'members' else '[]'::jsonb end) m where m->>'id' is not null
  union
  select 'g:' || (g->>'id') || ':' || coalesce(nullif(p->>'id', ''), 'i' || (n - 1))
    from jsonb_array_elements(case when jsonb_typeof(d->'groups') = 'array' then d->'groups' else '[]'::jsonb end) g,
         jsonb_array_elements(case when jsonb_typeof(g->'people') = 'array' then g->'people' else '[]'::jsonb end) with ordinality x(p, n)
   where g->>'id' is not null $$;

-- 로그인 열쇠 만들기 (180일). 지난 열쇠는 치우고, 한 회원당 최근 10개만
create or replace function public.mv_session(p_view uuid) returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare k text := encode(gen_random_bytes(32), 'hex');
begin
  delete from member_view_session where view_id = p_view and (expires_at < now() or key_hash not in
    (select key_hash from member_view_session where view_id = p_view order by expires_at desc limit 9));
  insert into member_view_session (key_hash, view_id, expires_at) values (mv_hash(k), p_view, now() + interval '180 days');
  return k;
end $$;

-- ---------- 3. 코치용 (로그인한 본인의 회원만) ----------
-- 초대 링크 만들기·새로 만들기. 링크 값은 이때 한 번만 돌려준다. 다시 만들면 옛 링크·비밀번호·로그인은 끊긴다
create or replace function public.mv_link(p_mid text) returns text
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare uid uuid := auth.uid(); t text; vid uuid;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from coach_state s, mv_mids(s.data) x where s.user_id = uid and x = p_mid) then
    raise exception 'no such member' using errcode = '22023';
  end if;
  t := translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_');
  insert into member_view as v (user_id, mid, token_hash, notes_from)
  values (uid, p_mid, mv_hash(t), (now() at time zone 'Asia/Seoul')::date)
  on conflict (user_id, mid) do update set token_hash = excluded.token_hash, pin_hash = null, fails = 0, first_at = null, last_at = null
  returning v.id into vid;
  delete from member_view_session where view_id = vid;
  return t;
end $$;

create or replace function public.mv_list() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('mid', mid, 'notesFrom', notes_from, 'firstAt', first_at, 'lastAt', last_at,
    'hasPin', pin_hash is not null, 'locked', fails >= 5, 'on', data is not null, 'ver', ver)), '[]'::jsonb)
  from member_view where user_id = auth.uid() $$;

-- 비밀번호 초기화(잠김도 풀림). 같은 링크로 회원이 새로 정한다
create or replace function public.mv_reset_pin(p_mid text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare vid uuid;
begin
  update member_view set pin_hash = null, fails = 0 where user_id = auth.uid() and mid = p_mid returning id into vid;
  delete from member_view_session where view_id = vid;
  return vid is not null;
end $$;

create or replace function public.mv_cut(p_mid text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from member_view where user_id = auth.uid() and mid = p_mid;
  return found;
end $$;

-- 그룹 반원의 회원 화면을 쓸 수 있는지 코치 앱이 묻는 함수
create or replace function public.mv_group_ready() returns boolean
language sql immutable set search_path = pg_catalog as $$ select true $$;

-- 회원용 내용 올리기. p_version이 서버의 지금 버전과 다르면 -1 (오래된 기기가 옛 횟수로 덮지 못함)
-- p_items: [{ "mid": "...", "data": {...} 또는 null }]. 링크를 만든 회원 것만 바뀐다. 코치가 삭제한 회원의 줄은 지운다
-- (반에서 뺀 반원은 코치 데이터에 남아 있으므로 줄도 남고, data가 null이라 볼 수 없게 된다)
create or replace function public.mv_push(p_version bigint, p_items jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); v bigint; d jsonb; n int;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'p_items must be an array' using errcode = '22023'; end if;
  select version, data into v, d from coach_state where user_id = uid for share;
  if v is null or p_version is null or v <> p_version then return -1; end if;
  if exists (select 1 from jsonb_array_elements(p_items) i where length((i->'data')::text) > 100000) then
    raise exception 'item too large' using errcode = '22023';
  end if;
  delete from member_view w where w.user_id = uid
     and jsonb_typeof(d->(case when w.mid like 'g:%' then 'groups' else 'members' end)) = 'array'   -- 목록이 통째로 없으면 지우지 않는다
     and w.mid not in (select mv_mids(d));
  update member_view w set data = case when jsonb_typeof(i->'data') = 'object' then i->'data' end, ver = v, pushed_at = now()
    from jsonb_array_elements(p_items) i where w.user_id = uid and w.mid = i->>'mid';
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- 4. 회원용 (로그인 없이 링크 값·열쇠로만. 코치 데이터를 바꾸지 않는다) ----------
-- 돌려주는 st: new(비밀번호 정하기) pin(비밀번호 넣기) locked(잠김) bad(맞지 않음) weak(쉬운 번호) off(볼 수 없음) ok
create or replace function public.mv_status(p_token text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('st', coalesce((select case when fails >= 5 then 'locked' when pin_hash is null then 'new' else 'pin' end
    from member_view where token_hash = mv_hash(p_token)), 'bad')) $$;

create or replace function public.mv_set_pin(p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r member_view;
begin
  select * into r from member_view where token_hash = mv_hash(p_token) for update;
  if r.id is null or r.pin_hash is not null then return jsonb_build_object('st', 'bad'); end if;   -- 이미 정했으면 바꿀 수 없음
  if p_pin is null or p_pin !~ '^[0-9]{6}$' or p_pin ~ '^(.)\1{5}$' or p_pin in ('123456', '654321', '012345') then
    return jsonb_build_object('st', 'weak');
  end if;
  update member_view set pin_hash = crypt(p_pin, gen_salt('bf', 8)), fails = 0, first_at = coalesce(first_at, now()), last_at = now() where id = r.id;
  return mv_out(r.data, r.pushed_at) || jsonb_build_object('key', mv_session(r.id));
end $$;

create or replace function public.mv_login(p_token text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r member_view;
begin
  select * into r from member_view where token_hash = mv_hash(p_token) for update;   -- 동시에 여러 번 시도해도 차례로 센다
  if r.id is null or r.pin_hash is null then return jsonb_build_object('st', 'bad'); end if;
  if r.fails >= 5 then return jsonb_build_object('st', 'locked'); end if;
  if crypt(coalesce(p_pin, ''), r.pin_hash) <> r.pin_hash then
    update member_view set fails = fails + 1 where id = r.id;
    return jsonb_build_object('st', case when r.fails + 1 >= 5 then 'locked' else 'bad' end);
  end if;
  update member_view set fails = 0, last_at = now() where id = r.id;
  return mv_out(r.data, r.pushed_at) || jsonb_build_object('key', mv_session(r.id));
end $$;

create or replace function public.mv_read(p_key text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view;
begin
  select w.* into r from member_view_session s join member_view w on w.id = s.view_id
   where s.key_hash = mv_hash(p_key) and s.expires_at > now();
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  if r.last_at is null or r.last_at < now() - interval '1 minute' then update member_view set last_at = now() where id = r.id; end if;
  return mv_out(r.data, r.pushed_at);
end $$;

create or replace function public.mv_logout(p_key text) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from member_view_session where key_hash = mv_hash(p_key) $$;

-- ---------- 5. 실행 권한 ----------
revoke all on function public.mv_hash(text), public.mv_out(jsonb, timestamptz), public.mv_session(uuid), public.mv_mids(jsonb) from public, anon, authenticated;
revoke all on function public.mv_link(text), public.mv_list(), public.mv_reset_pin(text), public.mv_cut(text), public.mv_push(bigint, jsonb), public.mv_group_ready() from public, anon, authenticated;
grant execute on function public.mv_link(text), public.mv_list(), public.mv_reset_pin(text), public.mv_cut(text), public.mv_push(bigint, jsonb), public.mv_group_ready() to authenticated;
revoke all on function public.mv_status(text), public.mv_set_pin(text, text), public.mv_login(text, text), public.mv_read(text), public.mv_logout(text) from public;
grant execute on function public.mv_status(text), public.mv_set_pin(text, text), public.mv_login(text, text), public.mv_read(text), public.mv_logout(text) to anon, authenticated;

notify pgrst, 'reload schema';
-- 확인용: "회원 화면 준비 끝"이 보이면 됐어요
select '회원 화면 준비 끝' as result, (select count(*) from public.member_view) as links;
