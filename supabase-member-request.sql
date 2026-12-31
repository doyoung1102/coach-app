-- 매치업 회원 화면 2단계(레슨 변경 신청): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql이 실행돼 있어야 해요.
-- 휴강 규칙(supabase-member-rule.sql)을 실행한 뒤에 이 파일을 다시 실행했다면, 휴강 규칙 파일도 꼭 다시 실행해 주세요. (이 파일이 신청 함수를 옛것으로 되돌려요)
-- 회원은 신청만 남겨요. 레슨 일정과 남은 횟수는 코치 앱에서 승인할 때만 바뀌어요.

create table if not exists public.member_request (
  id uuid primary key default gen_random_uuid(),
  view_id uuid not null references public.member_view(id) on delete cascade,   -- 링크를 끊으면 신청도 지워짐
  kind text not null check (kind in ('move', 'off')),                          -- 시간 변경 / 못 가요
  lid text not null,                                                           -- 코치 앱의 레슨 id
  d date not null,
  t text not null,                                                             -- 신청할 때의 레슨 날짜·시각
  wants jsonb not null default '[]'::jsonb,                                    -- 희망 [{d,t}] 1~2개
  memo text not null default '',
  st text not null default 'wait' check (st in ('wait', 'ok', 'no', 'cancel')),
  pick jsonb,                                                                  -- 승인한 희망 시간
  reply text not null default '',
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create unique index if not exists member_request_one_wait on public.member_request (view_id, lid) where st = 'wait';
create index if not exists member_request_view_idx on public.member_request (view_id, created_at desc);
alter table public.member_request enable row level security;                    -- 정책 없음 = 직접 접근 불가
revoke all on public.member_request from public, anon, authenticated;

-- ---------- 회원용 (로그인 열쇠로만) ----------
create or replace function public.mv_key_view(p_key text) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select view_id from member_view_session where key_hash = mv_hash(p_key) and expires_at > now() $$;

create or replace function public.mv_requests(p_key text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]'::jsonb) from (
    select id, kind, lid, d, t, wants, memo, st, pick, reply, created_at as at from member_request
     where view_id = mv_key_view(p_key) and created_at > now() - interval '30 days' order by created_at desc limit 20) x $$;

-- 돌려주는 st: ok / bad(로그인 끊김) / late(당일·지난 레슨) / gone(없거나 바뀐 레슨) / dup(이미 신청함) / many(너무 많음) / want(희망 시간이 맞지 않음)
create or replace function public.mv_request(p_key text, p_kind text, p_lid text, p_wants jsonb, p_memo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view; l jsonb; w jsonb; ws jsonb := '[]'::jsonb; ld date; wd date; today date := (now() at time zone 'Asia/Seoul')::date; rid uuid;
begin
  select * into r from member_view where id = mv_key_view(p_key) for update;      -- 동시에 눌러도 차례로
  if r.id is null then return jsonb_build_object('st', 'bad'); end if;
  if p_kind is null or p_kind not in ('move', 'off') then return jsonb_build_object('st', 'want'); end if;
  if jsonb_typeof(r.data->'next') = 'array' then
    select x into l from jsonb_array_elements(r.data->'next') x where x->>'id' = p_lid limit 1;   -- 본인 화면에 있는 예정 레슨만
  end if;
  if l is null then return jsonb_build_object('st', 'gone'); end if;
  ld := (l->>'d')::date;
  if ld <= today then return jsonb_build_object('st', 'late'); end if;             -- 마감: 전날 밤 12시 (한국 시간)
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
  insert into member_request (view_id, kind, lid, d, t, wants, memo)
  values (r.id, p_kind, p_lid, ld, l->>'t', ws, left(btrim(coalesce(p_memo, '')), 100)) returning id into rid;
  return jsonb_build_object('st', 'ok', 'id', rid);
end $$;

create or replace function public.mv_request_cancel(p_key text, p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update member_request set st = 'cancel', done_at = now() where id = p_id and view_id = mv_key_view(p_key) and st = 'wait';
  return found;
end $$;

-- ---------- 코치용 (로그인한 본인의 회원만) ----------
-- 처리 안 한 신청 전부 + 최근 30일 처리한 것. 처리한 지 90일 지난 신청은 이때 지운다
create or replace function public.mv_req_list() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  delete from member_request q using member_view v where v.id = q.view_id and v.user_id = auth.uid() and q.st <> 'wait' and q.done_at < now() - interval '90 days';
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.at), '[]'::jsonb) from (
    select q.id, v.mid, q.kind, q.lid, q.d, q.t, q.wants, q.memo, q.st, q.pick, q.reply, q.created_at as at, q.done_at as "doneAt"
      from member_request q join member_view v on v.id = q.view_id
     where v.user_id = auth.uid() and (q.st = 'wait' or q.done_at > now() - interval '30 days')) x);
end $$;

-- 승인·거절. 아직 기다리는 신청일 때만 true (회원이 취소했거나 다른 기기에서 먼저 처리했으면 false → 레슨을 바꾸지 않는다)
-- 시간 변경 승인은 p_pick이 회원이 적은 희망 시간 중 하나여야 한다
create or replace function public.mv_req_done(p_id uuid, p_ok boolean, p_pick jsonb, p_reply text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update member_request q
     set st = case when p_ok then 'ok' else 'no' end, pick = case when p_ok and q.kind = 'move' then jsonb_build_object('d', p_pick->>'d', 't', p_pick->>'t') end,
         reply = left(btrim(coalesce(p_reply, '')), 100), done_at = now()
    from member_view v
   where q.id = p_id and v.id = q.view_id and v.user_id = auth.uid() and q.st = 'wait' and p_ok is not null
     and (not p_ok or q.kind = 'off' or exists (select 1 from jsonb_array_elements(q.wants) w where w->>'d' = p_pick->>'d' and w->>'t' = p_pick->>'t'));
  return found;
end $$;

revoke all on function public.mv_key_view(text) from public, anon, authenticated;
revoke all on function public.mv_requests(text), public.mv_request(text, text, text, jsonb, text), public.mv_request_cancel(text, uuid) from public;
grant execute on function public.mv_requests(text), public.mv_request(text, text, text, jsonb, text), public.mv_request_cancel(text, uuid) to anon, authenticated;
revoke all on function public.mv_req_list(), public.mv_req_done(uuid, boolean, jsonb, text) from public, anon, authenticated;
grant execute on function public.mv_req_list(), public.mv_req_done(uuid, boolean, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
select '레슨 변경 신청 준비 끝' as result, (select count(*) from public.member_request) as requests;
