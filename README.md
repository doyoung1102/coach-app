# 코치 회원관리 앱 (1차 버전)

휴대폰 홈 화면에 설치해서 쓰는 웹앱(PWA)이에요.
- **오늘**: 오늘 레슨 목록. 누르면 진행·휴강·노쇼·보강·시간변경. "모두 진행", "날씨 휴강" 한 번에 처리.
- **주간**: 이번 주 레슨. 다음 달 레슨 자동 생성.
- **회원**: 회원·그룹반, 고정 시간, 재등록·결제, 레슨 노트, 회원에게 보낼 문구.
- **더보기**: 정산(비율제·시급제), 상품·가격, 할인, 백업, 로그인.

회차는 앱이 자동으로 계산해요. 고정 시간을 넣어두면 매달 레슨이 자동으로 생겨요.

---

## 처음 한 번만 하는 설정

### 1. Supabase에 표 만들기
1. supabase.com → coach-app 프로젝트 → 왼쪽 메뉴 **SQL Editor**
2. `supabase.sql` 파일 내용을 전부 복사해서 붙여넣기 → **Run**
3. "Success"가 나오면 끝

### 1-2. 폰·PC 동기화 덮어쓰기 방지 (2단계, 한 번만)
1. 먼저 폰과 PC **각각**에서 더보기 → "백업 파일 받기", Supabase Table Editor에서 `coach_state`를 CSV로 내보내기
2. SQL Editor에 `supabase-sync.sql` 내용을 전부 붙여넣고 **Run** (여러 번 실행해도 안전해요. 처음 설치라면 `supabase.sql`에 이미 들어 있어요)
3. 새 앱을 올린 뒤 폰·PC에서 앱을 다시 열고, 더보기 → 계정 · 동기화에 "앱 coach-v16 · 서버 버전 확인: 켜짐"이 보이는지 확인
   - SQL 실행 직후 아직 옛 앱인 기기는 "저장 실패(다시 시도)"가 떠요. 정상이며 기기에는 저장돼 있다가 새 앱에서 합쳐져요.

### 1-3. 비밀번호 재설정 메일이 앱으로 돌아오게 (한 번만)
1. 왼쪽 메뉴 **Authentication → URL Configuration**
2. **Site URL**과 **Redirect URLs**에 앱 주소(예: `https://아이디.github.io/coach-app/`)를 넣고 Save
3. 로그인 화면의 "비밀번호를 잊었어요" → 메일의 링크 → 앱에서 새 비밀번호를 두 번 넣으면 끝

### 1-4. 이번 업데이트 할 때 (계정별 저장, coach-v13)
- **업데이트는 원래 쓰던 계정으로 로그인된 상태에서** 앱을 다시 여세요. 이 기기에 있던 데이터가 그 계정 것으로 옮겨져요(먼저 복사해 두고 확인한 뒤 옮기므로 지워지지 않아요).
- 저장 공간이 부족하면 위쪽에 빨간 안내가 떠요. 데이터는 그대로이고 전처럼 저장돼요. "백업 파일 받기"를 눌러 두세요.

### 1-5. 이미 섞인 계정 정리 (옛 앱에서 다른 계정으로 가입해 본 적이 있을 때만)
옛 앱은 로그아웃 후 다른 계정으로 가입하면 앞 계정 회원이 새 계정 클라우드에 올라갔어요. 새 버전은 더 섞지 않지만, 이미 올라간 것은 남아 있어요.
1. 먼저 원래 계정으로 로그인한 상태에서 더보기 → "백업 파일 받기"
2. Supabase 대시보드 → **Table Editor → coach_state**에서 시험으로 만든 계정의 줄(user_id)을 확인하고, 그 줄만 지우기 (원래 계정 줄은 지우지 않기)
3. **Authentication → Users**에서 시험 계정 삭제
4. 그 기기에서 시험 계정으로 다시 로그인하지 않기. 원래 계정으로 로그인한 채 앱을 다시 열면 끝
(어느 줄이 원래 계정인지 모르겠으면 지우지 말고 개발부에 물어보세요)

### 1-6. 회원 화면 켜기 (한 번만, 회원에게 링크를 보내려면)
1. 폰과 PC에서 더보기 → "백업 파일 받기"
2. SQL Editor에 `supabase-member.sql` 내용을 전부 붙여넣고 **Run** → "회원 화면 준비 끝"이 보이면 끝 (1-2를 먼저 해야 해요. 여러 번 실행해도 안전해요)
3. 앱 → 회원 → 회원 이름 → "회원 화면" → **초대 링크 만들기** → 복사·공유로 본인에게만 보내기
   - 실행 전에는 이 칸에 준비 안내만 보이고 나머지는 전과 똑같아요.
   - 링크가 다른 사람에게 갔으면 "새 링크"를 만들거나 "링크 끊기"를 누르세요.

### 2. 이메일 인증 끄기 (혼자 쓰니까 간단하게)
1. 왼쪽 메뉴 **Authentication → Sign In / Providers → Email**
2. **Confirm email** 끄기 → Save

### 3. GitHub에 올려서 웹 주소 만들기
1. github.com → 오른쪽 위 **+ → New repository**
2. 이름: `coach-app`, **Public** 선택 → Create repository
3. "uploading an existing file" 링크 클릭
4. 이 폴더의 파일을 전부 끌어다 놓기
   - index.html, app.js, logic.js, sync.js, account.js, member-share.js, member.html, member.js, config.js, sw.js, manifest.webmanifest, icon-192.png, icon-512.png, supabase.sql, supabase-sync.sql, supabase-member.sql, README.md
   - **coach-seed.json(회원 데이터)은 절대 올리지 마세요**
5. 아래 **Commit changes**
6. 저장소 **Settings → Pages** → Source: **Deploy from a branch**, Branch: **main / (root)** → Save
7. 1~2분 뒤 주소가 생겨요: `https://(GitHub이름).github.io/coach-app/`

### 4. 휴대폰에 설치
- 아이폰: Safari로 주소 열기 → 공유 버튼 → **홈 화면에 추가**
- 안드로이드: 크롬으로 열기 → 메뉴(⋮) → **홈 화면에 추가 / 앱 설치**

### 5. 가입하고 데이터 넣기
1. 앱 → **더보기 → 계정** → 이메일·비밀번호 넣고 **처음 가입**
2. **더보기 → 데이터 → 불러오기** → `coach-seed.json` 선택
3. 자동으로 클라우드에 저장돼요. PC에서 같은 계정으로 로그인하면 같은 데이터가 보여요.
4. (선택) 가입이 끝나면 Supabase **Authentication → Sign In / Providers**에서 **Allow new users to sign up**을 꺼두면 다른 사람이 가입할 수 없어요.

---

## 보안
- `config.js`의 키는 공개용(publishable)이라 GitHub에 올려도 괜찮아요.
- 데이터는 로그인한 본인만 읽고 쓸 수 있게 막혀 있어요(RLS).
- 회원 데이터 파일(coach-seed.json, 백업 파일)은 GitHub에 올리지 마세요.

## 다음 단계 (2차)
- 회사 대관레슨표에 내 칸 자동 기록 (구글 로그인 연결)
- 날씨 알림·재등록 알림 푸시
- 가격표 사진 읽기, 매니저·대표·회원 계정 분리
