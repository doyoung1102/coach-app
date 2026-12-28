-- 매치업 회원 화면 4단계(공휴일 레슨 여부): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql과 supabase-member-request.sql이 실행돼 있어야 해요.
-- 회원은 "할게요 / 쉴게요"만 남겨요. 레슨 일정과 남은 횟수는 코치 앱에서 확정할 때만 바뀌어요.

create table if not exists public.member_answer (
  view_id uuid not null references public.member_view(id) on delete cascade,   -- 링크를 끊으면 답도 지워짐
  lid text not null,                                                           -- 코치 앱의 레슨 id
  d date not null,
  t text not null,                                                             -- 물어본 때의 레슨 날짜·시각 (레슨을 옮기면 옛 답은 쓰지 않음)
  ans text not null check (ans in ('go', 'off')),                              -- 할게요 / 쉴게요
  at timestamptz not null default now(),
  primary key (view_id, lid, d, t)                                             -- 다시 고르면 바뀜
);
alter table public.member_answer enable row level security;                    -- 정책 없음 = 직접 접근 불가
revoke all on public.member_answer from public, anon, authenticated;

-- ---------- 회원용 (로그인 열쇠로만) ----------
create or replace function public.mv_answers(p_key text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('lid', a.lid, 'd', a.d, 't', a.t, 'ans', a.ans, 'at', a.at) order by a.d, a.t), '[]'::jsonb)
    from member_answer a join member_view v on v.id = a.view_id
   where v.id = mv_key_view(p_key) and v.data is not null and a.d >= (now() at time zone 'Asia/Seoul')::date $$;

-- 돌려주는 st: ok / bad(로그인 끊김) / gone(물어보는 중이 아니거나 바뀐 레슨) / late(당일·지난 레슨)
create or replace function public.mv_answer(p_key text, p_lid text, p_ans text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view; l jsonb;
begin
  select * into r from member_view where id = mv_key_view(p_key) for update;     -- 동시에 눌러도 차례로
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  if jsonb_typeof(r.data->'next') = 'array' then
    select x into l from jsonb_array_elements(r.data->'next') x where x->>'id' = p_lid and x->'h'->>'a' = 'ask' limit 1;   -- 본인 화면에서 물어보는 중인 레슨만
  end if;
  if l is null or p_ans is null or p_ans not in ('go', 'off') then return jsonb_build_object('st', 'gone'); end if;
  if (l->>'d')::date <= (now() at time zone 'Asia/Seoul')::date then return jsonb_build_object('st', 'late'); end if;      -- 마감: 전날 밤 12시 (한국 시간)
  insert into member_answer (view_id, lid, d, t, ans) values (r.id, p_lid, (l->>'d')::date, l->>'t', p_ans)
  on conflict (view_id, lid, d, t) do update set ans = excluded.ans, at = now() where member_answer.ans <> excluded.ans;   -- 같은 답을 다시 보내면 답한 시각은 그대로
  return jsonb_build_object('st', 'ok');
end $$;

-- ---------- 코치용 (로그인한 본인의 회원만) ----------
-- 오늘 이후 레슨의 답. 레슨 날짜가 90일 지난 답은 이때 지운다
create or replace function public.mv_ans_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from member_answer a using member_view v where v.id = a.view_id and v.user_id = auth.uid() and a.d < today - 90;
  return (select coalesce(jsonb_agg(jsonb_build_object('mid', v.mid, 'lid', a.lid, 'd', a.d, 't', a.t, 'ans', a.ans, 'at', a.at) order by a.d, a.t), '[]'::jsonb)
    from member_answer a join member_view v on v.id = a.view_id where v.user_id = auth.uid() and a.d >= today);
end $$;

-- ---------- 실행 권한 ----------
revoke all on function public.mv_answers(text), public.mv_answer(text, text, text) from public;
grant execute on function public.mv_answers(text), public.mv_answer(text, text, text) to anon, authenticated;
revoke all on function public.mv_ans_list() from public, anon, authenticated;
grant execute on function public.mv_ans_list() to authenticated;

notify pgrst, 'reload schema';
select '공휴일 확인 준비 끝' as result, (select count(*) from public.member_answer) as answers;
