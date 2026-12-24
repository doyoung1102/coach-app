-- 매치업 레슨 클립: Supabase SQL Editor에 전부 붙여 넣고 Run 하세요. 여러 번 실행해도 안전해요.
-- 실행하면:
--   1) 영상 전용 비공개 저장소 clips가 생겨요 (파일 하나 15MB까지, mp4·webm만)
--   2) 로그인한 코치는 자기 폴더(계정 id)의 영상만 올리고, 보고, 지울 수 있어요
--   3) 회원·레슨 데이터 표는 건드리지 않아요

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('clips', 'clips', false, 15728640, array['video/mp4', 'video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "clips own select" on storage.objects;
drop policy if exists "clips own insert" on storage.objects;
drop policy if exists "clips own delete" on storage.objects;
create policy "clips own select" on storage.objects for select to authenticated
  using (bucket_id = 'clips' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "clips own insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'clips' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "clips own delete" on storage.objects for delete to authenticated
  using (bucket_id = 'clips' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 확인용: "클립 준비 끝"이 보이면 됐어요
select '클립 준비 끝' as result;
