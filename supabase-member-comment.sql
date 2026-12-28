-- 매치업 회원 화면 3단계(노트 댓글): Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 먼저 supabase-member.sql과 supabase-member-request.sql이 실행돼 있어야 해요.
-- 댓글은 그 회원님과 코치님만 볼 수 있어요. 코치 데이터(coach_state)는 바꾸지 않아요.

create table if not exists public.member_comment (
  id uuid primary key,                                                         -- 보내는 쪽이 정함 (응답을 못 받아 다시 보내도 한 번만 남게)
  view_id uuid not null references public.member_view(id) on delete cascade,   -- 링크를 끊으면 댓글도 지워짐
  k text not null,                                                             -- 노트 번호 (member-share.js noteRef)
  who text not null check (who in ('m', 'c')),                                 -- 회원 / 코치
  body text not null check (length(body) between 1 and 300),
  created_at timestamptz not null default now(),
  seen_at timestamptz                                                          -- 상대가 본 시각
);
create index if not exists member_comment_view_idx on public.member_comment (view_id, created_at desc);
alter table public.member_comment enable row level security;                   -- 정책 없음 = 직접 접근 불가
revoke all on public.member_comment from public, anon, authenticated;

-- ---------- 안에서만 쓰는 함수 ----------
-- 돌려주는 st: ok / empty(빈 글) / gone(회원 화면에 없는 노트) / many(너무 많음)
create or replace function public.mv_comment_put(p_view uuid, p_who text, p_id uuid, p_k text, p_body text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r member_view; b text := left(btrim(coalesce(p_body, ''), E' \t\r\n'), 300);
begin
  select * into r from member_view where id = p_view for update;               -- 동시에 눌러도 차례로
  if r.id is null then return jsonb_build_object('st', 'gone'); end if;
  if p_id is null or b = '' then return jsonb_build_object('st', 'empty'); end if;
  if exists (select 1 from member_comment where id = p_id and view_id = r.id and who = p_who) then   -- 응답을 못 받아 다시 보냄: 그사이 글을 고쳤으면 고친 글로
    update member_comment set body = b, seen_at = null where id = p_id and body <> b;
    return jsonb_build_object('st', 'ok');
  end if;
  if jsonb_typeof(r.data->'notes') is distinct from 'array' or not exists (select 1 from jsonb_array_elements(r.data->'notes') n where n->>'k' = p_k) then
    return jsonb_build_object('st', 'gone');
  end if;
  if (p_who = 'm' and (select count(*) from member_comment where view_id = r.id and who = 'm' and created_at > now() - interval '1 day') >= 30)
     or (select count(*) from member_comment where view_id = r.id and k = p_k) >= 100 then return jsonb_build_object('st', 'many'); end if;
  insert into member_comment (id, view_id, k, who, body) values (p_id, r.id, p_k, p_who, b);
  return jsonb_build_object('st', 'ok');
end $$;

-- ---------- 회원용 (로그인 열쇠로만) ----------
create or replace function public.mv_comments(p_key text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.at, x.id), '[]'::jsonb) from (
    select c.id, c.k, c.who, c.body as t, c.created_at as at, (c.who = 'c' and c.seen_at is null) as nw
      from member_comment c join member_view v on v.id = c.view_id
     where v.id = mv_key_view(p_key) and v.data is not null order by c.created_at desc limit 500) x $$;

create or replace function public.mv_comment_add(p_key text, p_id uuid, p_k text, p_body text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare vid uuid := mv_key_view(p_key);
begin
  if vid is null then return jsonb_build_object('st', 'bad'); end if;
  return mv_comment_put(vid, 'm', p_id, p_k, p_body);
end $$;

create or replace function public.mv_comment_del(p_key text, p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from member_comment where id = p_id and view_id = mv_key_view(p_key) and who = 'm';
  return found;
end $$;

-- p_ids: 화면에 보인 댓글 id 목록. 보는 사이 새로 온 댓글을 본 것으로 만들지 않게 id로 받는다
create or replace function public.mv_comment_seen(p_key text, p_ids jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  update member_comment set seen_at = now() where view_id = mv_key_view(p_key) and who = 'c' and seen_at is null and coalesce(p_ids, '[]'::jsonb) ? id::text $$;

-- ---------- 코치용 (로그인한 본인의 회원만) ----------
create or replace function public.mv_cmt_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.at, x.id), '[]'::jsonb) from (
    select c.id, v.mid, c.k, c.who, c.body as t, c.created_at as at, (c.who = 'm' and c.seen_at is null) as nw
      from member_comment c join member_view v on v.id = c.view_id
     where v.user_id = auth.uid() order by (c.who = 'm' and c.seen_at is null) desc, c.created_at desc limit 1000) x);
end $$;

create or replace function public.mv_cmt_add(p_mid text, p_id uuid, p_k text, p_body text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  return mv_comment_put((select id from member_view where user_id = auth.uid() and mid = p_mid), 'c', p_id, p_k, p_body);
end $$;

create or replace function public.mv_cmt_del(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from member_comment c using member_view v where c.id = p_id and v.id = c.view_id and v.user_id = auth.uid() and c.who = 'c';
  return found;
end $$;

create or replace function public.mv_cmt_seen(p_ids jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  update member_comment c set seen_at = now() from member_view v
   where v.id = c.view_id and v.user_id = auth.uid() and c.who = 'm' and c.seen_at is null and coalesce(p_ids, '[]'::jsonb) ? c.id::text $$;

-- ---------- 실행 권한 ----------
revoke all on function public.mv_comment_put(uuid, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.mv_comments(text), public.mv_comment_add(text, uuid, text, text), public.mv_comment_del(text, uuid), public.mv_comment_seen(text, jsonb) from public;
grant execute on function public.mv_comments(text), public.mv_comment_add(text, uuid, text, text), public.mv_comment_del(text, uuid), public.mv_comment_seen(text, jsonb) to anon, authenticated;
revoke all on function public.mv_cmt_list(), public.mv_cmt_add(text, uuid, text, text), public.mv_cmt_del(uuid), public.mv_cmt_seen(jsonb) from public, anon, authenticated;
grant execute on function public.mv_cmt_list(), public.mv_cmt_add(text, uuid, text, text), public.mv_cmt_del(uuid), public.mv_cmt_seen(jsonb) to authenticated;

notify pgrst, 'reload schema';
select '노트 댓글 준비 끝' as result, (select count(*) from public.member_comment) as comments;
