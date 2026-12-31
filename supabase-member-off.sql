-- 매치업 회원 화면 9단계(휴강 답): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql과 supabase-member-request.sql이 실행돼 있어야 해요. (다른 회원 화면 SQL과는 순서가 상관없어요)
-- 날씨·공휴일·코치 사정으로 쉰 레슨에 회원이 "보강을 원해요 / 미뤄도 괜찮아요"만 남겨요. 일정, 남은 횟수, 결제는 바뀌지 않아요.

do $$ begin
  if to_regclass('public.member_view') is null or to_regprocedure('public.mv_key_view(text)') is null then
    raise exception '먼저 supabase-member-request.sql을 실행해 주세요';
  end if;
end $$;

create table if not exists public.member_off (
  view_id uuid not null references public.member_view(id) on delete cascade,   -- 링크를 끊으면 답도 지워짐
  lid text not null,                                                           -- 쉰 레슨
  d date not null,                                                             -- 그 레슨의 날짜. 레슨을 다른 날로 옮기면 옛 답은 쓰지 않음
  w text not null check (w in ('y', 'n')),                                     -- 보강을 원해요 / 미뤄도 괜찮아요
  at timestamptz not null default now(),                                       -- 마지막으로 답한 시각 (코치님이 대신 적은 답과 견줘 나중 것을 씀)
  primary key (view_id, lid)                                                   -- 다시 고르면 바뀜
);
alter table public.member_off enable row level security;                       -- 정책 없음 = 직접 접근 불가
revoke all on public.member_off from public, anon, authenticated;

-- ---------- 회원용 (로그인 열쇠로만) ----------
-- 지금 화면에 있는 휴강에 남긴 답 [{ lid, d, w, at }]
create or replace function public.mv_off_get(p_key text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('lid', a.lid, 'd', a.d, 'w', a.w, 'at', a.at) order by a.d, a.lid), '[]'::jsonb)
    from member_view v join member_off a on a.view_id = v.id
   where v.id = mv_key_view(p_key)
     and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v.data->'off') = 'array' then v.data->'off' else '[]'::jsonb end) x
                  where x->>'id' = a.lid and x->>'d' = a.d::text) $$;

-- 돌려주는 st: ok / bad(로그인 끊김) / gone(화면에 없는 휴강이거나 답을 받는 중이 아님) / late(기한 지남)
create or replace function public.mv_off_set(p_key text, p_lid text, p_w text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view; q jsonb;
begin
  select * into r from member_view where id = mv_key_view(p_key) for update;     -- 동시에 눌러도 차례로
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  if jsonb_typeof(r.data->'off') = 'array' then
    select x into q from jsonb_array_elements(r.data->'off') x where x->>'id' = p_lid limit 1;   -- 본인 화면에 있는 휴강만
  end if;
  if q is null or q->'ask' is distinct from 'true'::jsonb or p_w is null or p_w not in ('y', 'n') then return jsonb_build_object('st', 'gone'); end if;
  if coalesce(q->>'by', '') < to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD') then return jsonb_build_object('st', 'late'); end if;   -- by 날 밤 12시까지 (한국 시간)
  insert into member_off (view_id, lid, d, w) values (r.id, p_lid, (q->>'d')::date, p_w)
  on conflict (view_id, lid) do update set d = excluded.d, w = excluded.w, at = now();   -- 같은 답이라도 시각을 새로 적음: 그사이 코치님이 바꾼 답보다 나중이 되게
  return jsonb_build_object('st', 'ok');
end $$;

-- ---------- 코치용 (로그인한 본인의 회원만) ----------
-- [{ mid, lid, d, w, at }]. 1년 지난 답은 이때 지운다
create or replace function public.mv_off_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from member_off a using member_view v where v.id = a.view_id and v.user_id = auth.uid() and a.at < now() - interval '1 year';
  return (select coalesce(jsonb_agg(jsonb_build_object('mid', v.mid, 'lid', a.lid, 'd', a.d, 'w', a.w, 'at', a.at) order by a.at), '[]'::jsonb)
    from member_off a join member_view v on v.id = a.view_id where v.user_id = auth.uid());
end $$;

-- ---------- 실행 권한 ----------
revoke all on function public.mv_off_get(text), public.mv_off_set(text, text, text) from public;
grant execute on function public.mv_off_get(text), public.mv_off_set(text, text, text) to anon, authenticated;
revoke all on function public.mv_off_list() from public, anon, authenticated;
grant execute on function public.mv_off_list() to authenticated;

notify pgrst, 'reload schema';
select '휴강 답 준비 끝' as result, (select count(*) from public.member_off) as answers;
