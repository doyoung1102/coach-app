-- 매치업 회원 화면 10단계(개인레슨 상담): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql과 supabase-member-request.sql이 실행돼 있어야 해요. (다른 회원 화면 SQL과는 순서가 상관없어요)
-- 그룹 반원이 개인레슨 상담을 요청하면 요청한 때와 고른 요일·시간대만 남겨요. 일정, 남은 횟수, 결제는 바뀌지 않아요.

do $$ begin
  if to_regclass('public.member_view') is null or to_regprocedure('public.mv_key_view(text)') is null then
    raise exception '먼저 supabase-member-request.sql을 실행해 주세요';
  end if;
end $$;

create table if not exists public.member_ask (
  id uuid primary key default gen_random_uuid(),
  view_id uuid not null references public.member_view(id) on delete cascade,   -- 링크를 끊으면 요청도 지워짐 (코치 앱에 옮긴 것은 남음)
  days int[] not null default '{}' check (days <@ array[0,1,2,3,4,5,6]),       -- 원하는 요일 (일 0 ~ 토 6). 안 고를 수 있음
  slots text[] not null default '{}' check (slots <@ array['am','pm','eve']),  -- 원하는 시간대
  st text not null default 'wait' check (st in ('wait', 'cancel')),            -- 상담 중·보류 같은 상태는 코치 앱에만 있음
  at timestamptz not null default clock_timestamp(),
  off_at timestamptz                                                           -- 회원이 취소한 시각
);
create index if not exists member_ask_view on public.member_ask (view_id, at desc);
alter table public.member_ask enable row level security;                       -- 정책 없음 = 직접 접근 불가
revoke all on public.member_ask from public, anon, authenticated;

-- ---------- 회원용 (로그인 열쇠로만) ----------
-- 본인의 마지막 요청 { id, days, slots, st, at } 또는 null
create or replace function public.mv_ask_get(p_key text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', a.id, 'days', to_jsonb(a.days), 'slots', to_jsonb(a.slots), 'st', a.st, 'at', a.at)
    from member_ask a where a.view_id = mv_key_view(p_key) order by a.at desc, a.id limit 1 $$;

-- 돌려주는 st: ok(id도) / bad(로그인 끊김) / inv(값이 이상함) / gone(지금은 요청을 받지 않음) / dup(진행 중인 요청이 있음) / many(24시간에 5번)
create or replace function public.mv_ask_add(p_key text, p_days jsonb, p_slots jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view; q jsonb; a member_ask; d int[]; s text[]; n uuid;
begin
  select * into r from member_view where id = mv_key_view(p_key) for update;     -- 동시에 눌러도 차례로
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  if p_days is null or p_slots is null or jsonb_typeof(p_days) <> 'array' or jsonb_typeof(p_slots) <> 'array' then return jsonb_build_object('st', 'inv'); end if;
  if jsonb_array_length(p_days) > 7 or jsonb_array_length(p_slots) > 3
     or exists (select 1 from jsonb_array_elements(p_days) x where x::text not in ('0', '1', '2', '3', '4', '5', '6'))
     or exists (select 1 from jsonb_array_elements(p_slots) x where x::text not in ('"am"', '"pm"', '"eve"')) then return jsonb_build_object('st', 'inv'); end if;
  q := case when jsonb_typeof(r.data->'ask') = 'object' then r.data->'ask' end;
  if q is null or q->'on' is distinct from 'true'::jsonb then return jsonb_build_object('st', 'gone'); end if;
  select * into a from member_ask where view_id = r.id order by at desc, id limit 1;
  -- 진행 중인 요청: 코치 앱이 마쳤다고(end) 알리지 않은 마지막 요청, 코치님이 상담 중인 것, 링크를 다시 만들어 코치 앱에만 남은 요청
  if (a.st = 'wait' and not (coalesce(q->>'id', '') = a.id::text and coalesce(q->>'st', '') = 'end'))
     or q->>'st' = 'talk'
     or (q->>'st' = 'wait' and not exists (select 1 from member_ask x where x.view_id = r.id and x.id::text = q->>'id' and x.st = 'cancel'))
  then return jsonb_build_object('st', 'dup'); end if;
  if (select count(*) from member_ask x where x.view_id = r.id and x.at > now() - interval '24 hours') >= 5 then return jsonb_build_object('st', 'many'); end if;
  select coalesce(array_agg(distinct x::int), '{}') into d from jsonb_array_elements_text(p_days) x;
  select coalesce(array_agg(distinct x), '{}') into s from jsonb_array_elements_text(p_slots) x;
  insert into member_ask (view_id, days, slots) values (r.id, d, s) returning id into n;
  return jsonb_build_object('st', 'ok', 'id', n);
end $$;

-- 돌려주는 st: ok / bad / gone(없거나 이미 취소한 요청) / seen(코치님이 이미 확인함)
create or replace function public.mv_ask_cancel(p_key text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view;
begin
  select * into r from member_view where id = mv_key_view(p_key) for update;
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  if not exists (select 1 from member_ask where id = p_id and view_id = r.id and st = 'wait') then return jsonb_build_object('st', 'gone'); end if;   -- 본인 요청만
  if r.data->'ask'->>'id' = p_id::text and coalesce(r.data->'ask'->>'st', '') <> 'wait' then return jsonb_build_object('st', 'seen'); end if;
  update member_ask set st = 'cancel', off_at = clock_timestamp() where id = p_id and view_id = r.id;
  return jsonb_build_object('st', 'ok');
end $$;

-- ---------- 코치용 (로그인한 본인의 회원만) ----------
-- [{ id, mid, days, slots, st, at, offAt }] 오래된 것부터. 1년 지난 요청은 이때 지운다
create or replace function public.mv_ask_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from member_ask a using member_view v where v.id = a.view_id and v.user_id = auth.uid() and a.at < now() - interval '1 year';
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'mid', v.mid, 'days', to_jsonb(a.days), 'slots', to_jsonb(a.slots), 'st', a.st, 'at', a.at, 'offAt', a.off_at) order by a.at, a.id), '[]'::jsonb)
    from member_ask a join member_view v on v.id = a.view_id where v.user_id = auth.uid());
end $$;

-- ---------- 실행 권한 ----------
revoke all on function public.mv_ask_get(text), public.mv_ask_add(text, jsonb, jsonb), public.mv_ask_cancel(text, uuid) from public;
grant execute on function public.mv_ask_get(text), public.mv_ask_add(text, jsonb, jsonb), public.mv_ask_cancel(text, uuid) to anon, authenticated;
revoke all on function public.mv_ask_list() from public, anon, authenticated;
grant execute on function public.mv_ask_list() to authenticated;

notify pgrst, 'reload schema';
select '상담 준비 끝' as result, (select count(*) from public.member_ask) as asks;
