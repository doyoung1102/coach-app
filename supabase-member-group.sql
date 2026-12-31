-- 매치업 회원 화면 7단계(그룹 반원도 각자 회원 화면): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql이 실행돼 있어야 해요. (다른 회원 화면 SQL과는 순서가 상관없어요)
-- 함수만 바꾸고 더해요. 표를 새로 만들거나 바꾸지 않고, 지금 회원 링크·비밀번호·로그인도 그대로예요.
-- 여기 있는 함수는 supabase-member.sql에도 똑같이 들어 있어요. 한쪽을 고치면 다른 쪽도 같이 고쳐요 (tests/member.test.mjs가 확인)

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

-- 초대 링크 만들기: 회원뿐 아니라 그룹 반원도 (나머지는 전과 같음)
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

-- 그룹 반원의 회원 화면을 쓸 수 있는지 코치 앱이 묻는 함수
create or replace function public.mv_group_ready() returns boolean
language sql immutable set search_path = pg_catalog as $$ select true $$;

-- 회원용 내용 올리기: 그룹 반원의 줄도 남기고, 코치 데이터에서 없어진 사람의 줄만 지운다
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

revoke all on function public.mv_mids(jsonb) from public, anon, authenticated;
revoke all on function public.mv_link(text), public.mv_push(bigint, jsonb), public.mv_group_ready() from public, anon, authenticated;
grant execute on function public.mv_link(text), public.mv_push(bigint, jsonb), public.mv_group_ready() to authenticated;

notify pgrst, 'reload schema';
-- 확인용: "그룹 회원 화면 준비 끝"이 보이면 됐어요. links는 지금 있는 회원 링크 수(실행 전과 같아야 해요)
select '그룹 회원 화면 준비 끝' as result, (select count(*) from public.member_view) as links;
