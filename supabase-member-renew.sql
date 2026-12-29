-- 매치업 회원 화면 5단계(재등록 의사): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql과 supabase-member-request.sql이 실행돼 있어야 해요.
-- 회원은 "이어서 할게요 / 이번까지만 할게요 / 아직 고민 중이에요"만 남겨요. 일정, 남은 횟수, 결제는 바뀌지 않아요.

create table if not exists public.member_renew (
  view_id uuid not null references public.member_view(id) on delete cascade,   -- 링크를 끊으면 답도 지워짐
  s text not null,                                                             -- 어느 등록분인지 (코치 앱의 등록 시작일). 새 등록분이 시작되면 옛 답은 쓰지 않음
  ans text not null check (ans in ('go', 'stop', 'think')),                    -- 이어서 / 이번까지만 / 고민 중
  at timestamptz not null default now(),
  primary key (view_id, s)                                                     -- 다시 고르면 바뀜
);
alter table public.member_renew enable row level security;                     -- 정책 없음 = 직접 접근 불가
revoke all on public.member_renew from public, anon, authenticated;

-- ---------- 회원용 (로그인 열쇠로만) ----------
-- 지금 화면에서 물어보는 등록분에 남긴 답. 없으면 null
create or replace function public.mv_renew_get(p_key text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('s', a.s, 'ans', a.ans, 'at', a.at)
    from member_view v join member_renew a on a.view_id = v.id and a.s = v.data->'rn'->>'s'
   where v.id = mv_key_view(p_key) $$;

-- 돌려주는 st: ok / bad(로그인 끊김) / gone(물어보는 중이 아니거나 이미 확정, 등록분이 바뀜) / late(기간 지남)
create or replace function public.mv_renew(p_key text, p_s text, p_ans text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view; q jsonb;
begin
  select * into r from member_view where id = mv_key_view(p_key) for update;     -- 동시에 눌러도 차례로
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  q := r.data->'rn';
  if q->>'a' is distinct from 'ask' or q->>'s' is null or q->>'s' is distinct from p_s
     or p_ans is null or p_ans not in ('go', 'stop', 'think') then return jsonb_build_object('st', 'gone'); end if;
  if q->>'until' < to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD') then return jsonb_build_object('st', 'late'); end if;   -- until 날 밤 12시까지 (한국 시간). 없으면 기간 제한 없음
  insert into member_renew (view_id, s, ans) values (r.id, p_s, p_ans)
  on conflict (view_id, s) do update set ans = excluded.ans, at = now() where member_renew.ans <> excluded.ans;   -- 같은 답을 다시 보내면 답한 시각은 그대로
  return jsonb_build_object('st', 'ok');
end $$;

-- ---------- 코치용 (로그인한 본인의 회원만) ----------
-- 1년 지난 답은 이때 지운다
create or replace function public.mv_renew_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from member_renew a using member_view v where v.id = a.view_id and v.user_id = auth.uid() and a.at < now() - interval '1 year';
  return (select coalesce(jsonb_agg(jsonb_build_object('mid', v.mid, 's', a.s, 'ans', a.ans, 'at', a.at) order by a.at), '[]'::jsonb)
    from member_renew a join member_view v on v.id = a.view_id where v.user_id = auth.uid());
end $$;

-- ---------- 실행 권한 ----------
revoke all on function public.mv_renew_get(text), public.mv_renew(text, text, text) from public;
grant execute on function public.mv_renew_get(text), public.mv_renew(text, text, text) to anon, authenticated;
revoke all on function public.mv_renew_list() from public, anon, authenticated;
grant execute on function public.mv_renew_list() to authenticated;

notify pgrst, 'reload schema';
select '재등록 의사 준비 끝' as result, (select count(*) from public.member_renew) as answers;
