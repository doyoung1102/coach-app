-- 매치업 회원 화면 8단계(휴강 규칙): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql과 supabase-member-request.sql이 실행돼 있어야 해요. (그룹 SQL과는 순서가 상관없어요)
-- 지금 있는 신청, 회원 링크, 비밀번호는 그대로예요. 코치님이 앱에서 규칙을 켜기 전에는 회원 화면도 그대로예요.
-- 회원은 규정을 확인하고 신청만 남겨요. 레슨 일정과 남은 횟수는 코치 앱에서 승인할 때만 바뀌어요.

do $$ begin
  if to_regclass('public.member_request') is null or to_regprocedure('public.mv_key_view(text)') is null then
    raise exception '먼저 supabase-member-request.sql을 실행해 주세요';
  end if;
end $$;

-- ---------- 1. 신청 표에 더하는 것 ----------
-- ack: 회원이 확인한 규정 { r: 그 레슨의 규칙, rtx: 문구 }, ack_at: 확인한 시각(서버 시계). 예전 신청은 비어 있음
alter table public.member_request add column if not exists ack jsonb;
alter table public.member_request add column if not exists ack_at timestamptz;
-- 신청 종류에 'abs'(그룹 불참)를 더한다
alter table public.member_request drop constraint if exists member_request_kind_check;
alter table public.member_request add constraint member_request_kind_check check (kind in ('move', 'off', 'abs'));

-- ---------- 2. 회원용 (로그인 열쇠로만) ----------
-- 두 신청 함수가 함께 쓰는 안쪽 함수. p_new: 규정을 확인하는 새 함수(mv_request_ack)에서 불렀는지
-- 돌려주는 st: ok / bad(로그인 끊김) / late(당일·지난 레슨) / gone(없거나 바뀐 레슨) / dup(이미 신청함) / many(너무 많음) / want(신청 종류나 희망 시간이 맞지 않음)
--              ack(규정 확인이 없음) / stale(확인한 규정이 지금과 다름 → 다시 읽고 다시 확인)
create or replace function public.mv_request_add(p_key text, p_kind text, p_lid text, p_wants jsonb, p_memo text, p_ack jsonb, p_new boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view; l jsonb; q jsonb; w jsonb; ws jsonb := '[]'::jsonb; ld date; wd date; today date := (now() at time zone 'Asia/Seoul')::date; rid uuid;
begin
  select * into r from member_view where id = mv_key_view(p_key) for update;      -- 동시에 눌러도 차례로
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  if p_kind is null or p_kind not in ('move', 'off', 'abs') or (p_kind = 'abs' and not p_new) then return jsonb_build_object('st', 'want'); end if;
  if jsonb_typeof(r.data->'next') = 'array' then
    select x into l from jsonb_array_elements(r.data->'next') x where x->>'id' = p_lid limit 1;   -- 본인 화면에 있는 예정 레슨만
  end if;
  if l is null then return jsonb_build_object('st', 'gone'); end if;
  q := case when jsonb_typeof(l->'r') = 'object' then l->'r' end;                 -- 휴강 규칙이 적용되는 레슨
  if not p_new and q is not null then return jsonb_build_object('st', 'gone'); end if;   -- 옛 화면: "화면을 다시 열어 확인해 주세요"가 보인다
  ld := (l->>'d')::date;
  if ld <= today then return jsonb_build_object('st', 'late'); end if;             -- 마감: 전날 밤 12시 (한국 시간)
  if p_new then
    if p_ack is null or jsonb_typeof(p_ack) <> 'object' or jsonb_typeof(p_ack->'r') is distinct from 'object' then return jsonb_build_object('st', 'ack'); end if;
    if q is null or p_ack->'r' <> q or p_ack->>'rtx' is distinct from r.data->>'rtx' then return jsonb_build_object('st', 'stale'); end if;
    if (p_kind = 'abs') <> (q ? 'g') then return jsonb_build_object('st', 'want'); end if;   -- 그룹은 불참만, 1:1~4:1은 시간 변경·못 가요만
  end if;
  if p_kind = 'move' then
    if p_wants is null or jsonb_typeof(p_wants) <> 'array' or jsonb_array_length(p_wants) not between 1 and 2 then return jsonb_build_object('st', 'want'); end if;
    for w in select * from jsonb_array_elements(p_wants) loop
      if coalesce(w->>'d', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(w->>'t', '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then return jsonb_build_object('st', 'want'); end if;
      begin wd := (w->>'d')::date; exception when others then return jsonb_build_object('st', 'want'); end;
      if wd <= today or wd > today + 90 or (wd = ld and w->>'t' = l->>'t') then return jsonb_build_object('st', 'want'); end if;
      ws := ws || jsonb_build_array(jsonb_build_object('d', w->>'d', 't', w->>'t'));
    end loop;
  end if;
  if exists (select 1 from member_request where view_id = r.id and lid = p_lid and st = 'wait') then return jsonb_build_object('st', 'dup'); end if;
  if (select count(*) from member_request where view_id = r.id and created_at > now() - interval '1 day') >= 10 then return jsonb_build_object('st', 'many'); end if;
  insert into member_request (view_id, kind, lid, d, t, wants, memo, ack, ack_at)
  values (r.id, p_kind, p_lid, ld, l->>'t', ws, left(btrim(coalesce(p_memo, '')), 100),
          case when p_new then jsonb_build_object('r', q, 'rtx', r.data->>'rtx') end, case when p_new then now() end) returning id into rid;   -- 서버가 가진 값을 적는다
  return jsonb_build_object('st', 'ok', 'id', rid);
end $$;

-- 예전 신청: 규칙이 없는 레슨은 전과 똑같다. 규칙이 있는 레슨은 확인 없이 신청되지 않게 거절한다
create or replace function public.mv_request(p_key text, p_kind text, p_lid text, p_wants jsonb, p_memo text) returns jsonb
language sql security definer set search_path = public, pg_temp as $$ select mv_request_add(p_key, p_kind, p_lid, p_wants, p_memo, null, false) $$;

-- 규정을 확인하고 신청. p_ack: 화면에 보여 준 { r, rtx }
create or replace function public.mv_request_ack(p_key text, p_kind text, p_lid text, p_wants jsonb, p_memo text, p_ack jsonb) returns jsonb
language sql security definer set search_path = public, pg_temp as $$ select mv_request_add(p_key, p_kind, p_lid, p_wants, p_memo, p_ack, true) $$;

-- ---------- 3. 코치용 (로그인한 본인의 회원만) ----------
-- 코치 앱이 휴강 규칙을 회원 화면에 보내도 되는지 묻는 함수
create or replace function public.mv_rule_ready() returns boolean
language sql immutable set search_path = pg_catalog as $$ select true $$;

-- 신청 목록: 전과 같고 ack, ackAt을 더함
create or replace function public.mv_req_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from member_request q using member_view v where v.id = q.view_id and v.user_id = auth.uid() and q.st <> 'wait' and q.done_at < now() - interval '90 days';
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.at), '[]'::jsonb) from (
    select q.id, v.mid, q.kind, q.lid, q.d, q.t, q.wants, q.memo, q.st, q.pick, q.reply, q.created_at as at, q.done_at as "doneAt", q.ack, q.ack_at as "ackAt"
      from member_request q join member_view v on v.id = q.view_id
     where v.user_id = auth.uid() and (q.st = 'wait' or q.done_at > now() - interval '30 days')) x);
end $$;

-- 승인·거절: 전과 같고, 불참(abs)도 희망 시간 없이 승인할 수 있음
create or replace function public.mv_req_done(p_id uuid, p_ok boolean, p_pick jsonb, p_reply text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update member_request q
     set st = case when p_ok then 'ok' else 'no' end, pick = case when p_ok and q.kind = 'move' then jsonb_build_object('d', p_pick->>'d', 't', p_pick->>'t') end,
         reply = left(btrim(coalesce(p_reply, '')), 100), done_at = now()
    from member_view v
   where q.id = p_id and v.id = q.view_id and v.user_id = auth.uid() and q.st = 'wait' and p_ok is not null
     and (not p_ok or q.kind in ('off', 'abs') or exists (select 1 from jsonb_array_elements(q.wants) w where w->>'d' = p_pick->>'d' and w->>'t' = p_pick->>'t'));
  return found;
end $$;

-- ---------- 4. 실행 권한 ----------
revoke all on function public.mv_request_add(text, text, text, jsonb, text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.mv_request(text, text, text, jsonb, text), public.mv_request_ack(text, text, text, jsonb, text, jsonb) from public;
grant execute on function public.mv_request(text, text, text, jsonb, text), public.mv_request_ack(text, text, text, jsonb, text, jsonb) to anon, authenticated;
revoke all on function public.mv_req_list(), public.mv_req_done(uuid, boolean, jsonb, text), public.mv_rule_ready() from public, anon, authenticated;
grant execute on function public.mv_req_list(), public.mv_req_done(uuid, boolean, jsonb, text), public.mv_rule_ready() to authenticated;

notify pgrst, 'reload schema';
-- 확인용: "휴강 규칙 준비 끝"이 보이면 됐어요. requests는 지금 있는 신청 수(실행 전과 같아야 해요)
select '휴강 규칙 준비 끝' as result, (select count(*) from public.member_request) as requests;
