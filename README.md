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

### 2. 이메일 인증 끄기 (혼자 쓰니까 간단하게)
1. 왼쪽 메뉴 **Authentication → Sign In / Providers → Email**
2. **Confirm email** 끄기 → Save

### 3. GitHub에 올려서 웹 주소 만들기
1. github.com → 오른쪽 위 **+ → New repository**
2. 이름: `coach-app`, **Public** 선택 → Create repository
3. "uploading an existing file" 링크 클릭
4. 이 폴더의 파일을 전부 끌어다 놓기
   - index.html, app.js, config.js, sw.js, manifest.webmanifest, icon-192.png, icon-512.png, supabase.sql, README.md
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
