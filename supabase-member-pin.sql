-- 매치업 회원 화면 6단계(비밀번호 바꾸기): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql이 실행돼 있어야 해요. (공휴일·재등록 의사 SQL과는 순서가 상관없어요)
-- 함수 두 개만 더해요. 표를 새로 만들거나 바꾸지 않고, 지금 회원 비밀번호와 로그인도 그대로예요.

-- 회원 화면이 "비밀번호 바꾸기" 버튼을 보여도 되는지 묻는 함수
create or replace function public.mv_pin_ready() returns boolean
language sql immutable set search_path = pg_catalog as $$ select true $$;

-- 비밀번호 바꾸기: 로그인 열쇠와 현재 비밀번호가 둘 다 맞아야 바뀐다. 바꾸면 이 기기의 열쇠만 남고 다른 기기는 다시 로그인한다
-- 돌려주는 st: ok / bad(로그인 끊김) / locked(5번 틀려 잠김) / weak(쉬운 번호) / same(지금 비밀번호와 같음) / wrong(현재 비밀번호가 틀림, left: 잠기기까지 남은 횟수)
-- 틀린 횟수는 로그인(mv_login)과 같은 칸(fails)에 함께 센다
create or replace function public.mv_change_pin(p_key text, p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r member_view; h bytea := mv_hash(p_key);
begin
  select w.* into r from member_view w
   where w.id = (select s.view_id from member_view_session s where s.key_hash = h and s.expires_at > now()) for update;   -- 동시에 눌러도 차례로
  -- 기다리는 사이 다른 기기가 비밀번호를 바꿨거나 코치가 초기화했으면 이 열쇠는 이미 끊겼다
  if r.id is null or r.pin_hash is null
     or not exists (select 1 from member_view_session s where s.key_hash = h and s.expires_at > now()) then return jsonb_build_object('st', 'bad'); end if;
  if r.fails >= 5 then return jsonb_build_object('st', 'locked'); end if;
  if p_new is null or p_new !~ '^[0-9]{6}$' or p_new ~ '^(.)\1{5}$' or p_new in ('123456', '654321', '012345') then   -- mv_set_pin과 같은 규칙
    return jsonb_build_object('st', 'weak');
  end if;
  -- 새 번호가 이미 지금 비밀번호: 바뀌는 것이 없다. 저장은 됐는데 응답을 못 받아 다시 누른 경우도 여기로 온다
  if crypt(p_new, r.pin_hash) = r.pin_hash then return jsonb_build_object('st', 'same'); end if;
  if crypt(coalesce(p_old, ''), r.pin_hash) <> r.pin_hash then
    update member_view set fails = fails + 1 where id = r.id;
    return case when r.fails + 1 >= 5 then jsonb_build_object('st', 'locked') else jsonb_build_object('st', 'wrong', 'left', 5 - r.fails - 1) end;
  end if;
  update member_view set pin_hash = crypt(p_new, gen_salt('bf', 8)), fails = 0, last_at = now() where id = r.id;
  delete from member_view_session where view_id = r.id and key_hash <> h;
  return jsonb_build_object('st', 'ok');
end $$;

revoke all on function public.mv_pin_ready(), public.mv_change_pin(text, text, text) from public;
grant execute on function public.mv_pin_ready(), public.mv_change_pin(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
-- 확인용: "비밀번호 바꾸기 준비 끝"이 보이면 됐어요
select '비밀번호 바꾸기 준비 끝' as result;
