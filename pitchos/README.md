# JOKBAL.L 웹 (모바일 PWA)

아이폰 Safari에서 바로 열어 쓰는 JOKBAL.L(구 PitchOS) 모바일 웹입니다. 빌드 도구 없이 정적 파일 그대로
동작하고(모던 ESM + HTML + CSS), 실서버 Supabase에 직접 붙습니다. 앱과 **같은 DB·같은
RPC·같은 RLS**를 쓰므로 웹에서 만든 일정·투표가 폰 앱과 즉시 같아집니다.

## 폴더

```
web/
  index.html                 셸 (viewport-fit=cover, apple-mobile-web-app-*, manifest)
  app.css                    디자인 시스템 v3 (Pretendard, 피치 그린 #22C55E, 430px 프레임,
                             스쿼클 아바타, 블러 앱바·탭바, 바텀시트)
  refine.css                 v4 "매치데이" 폴리싱 레이어 (2026-11-30) — app.css 다음에 로드되어
                             타이포 스케일·면/그림자·터치 타깃·히어로/투표/전술판/GPX 3단계 UI와
                             시트·토스트·스켈레톤 모션을 덮어쓴다. 클래스 이름은 app.css와 동일.
  manifest.webmanifest       PWA 매니페스트
  sw.js                      오프라인 셸 (API 요청은 캐시하지 않음)
  icons/                     192·512·maskable·apple-touch-icon
  legal/                     이용약관·개인정보처리방침·위치정보 동의 (docs/*.md에서 변환)
  js/
    app.js                   부팅·해시 라우터·탭바·유지보수 배너
    api.js                   Supabase REST/Auth/Functions 클라이언트, 토큰 갱신
    store.js                 로그인 세션 상태(프로필·팀·팀원·경기)
    ui.js                    DOM 헬퍼·시트·모달·토스트·폼 컴포넌트
    lib/format.js            시간(KST)·거리·투표 라벨 등 순수 함수
    lib/quarters.js          총 경기 시간·쿼터 시간·쉬는 시간 → 쿼터 수 계산 (단위 테스트)
    lib/gpx.js               애플워치 GPX 파싱·거리·속도·스프린트·쿼터 분할 (타이머 시간표 구간 지원, 단위 테스트)
    lib/quarterTimer.js      쿼터 타이머 상태·목표 시간 자동 종료·localStorage 저장 (단위 테스트)
    lib/quarterTimerService.js  타이머 서비스(변경 알림·자동 종료 판정, 단위 테스트)
    lib/quarterAlarm.js      경기 종료 휘슬 합성(Web Audio)·진동·알림 (단위 테스트)
    lib/crest.js             이름 기반 자동 엠블럼 (FNV-1a)
    lib/lineup.js            라인업 자동 배분 초안
    lib/pitch.js             전술판(피치 보드) 선수 배치 계산 (단위 테스트)
    quarterTimerStore.js     앱 전역 타이머 감시(다른 탭에서도 목표 시간에 마감)·휘슬 테스트
    views/                   auth · home(경기·투표) · team · records · my
  samples/                   테스트용 풋살 GPX 샘플(4쿼터)
  tests/                     node --test 단위 테스트 (CI)
```

## 디자인 (2026-11 브랜드 v3 + v4 폴리싱 레이어)

`refine.css`(v4)가 app.css 위에 얹혀 상용 앱 수준으로 마감한다. 토큰·클래스는 v3 그대로 두고
값만 덮어쓰므로, 새 화면을 만들 때는 app.css의 클래스 이름을 그대로 쓰면 v4 스타일이 자동 적용된다.

- 타이포: 본문 15px, 목록 제목 15.5px/700, 화면 제목 21px/800, KPI 숫자 27px/850(tabular).
- 면: 흰 카드 + `#e8ebef` 헤어라인 + 2단 그림자, 배경 `#f5f6f8`. 카드 라운드 20px, 시트 28px.
- 터치: 주요 버튼 48px, 목록 행 58px, 칩 40px, 링크 44px 높이. 스위치는 보이는 크기와 별개로
  `::after`로 터치 영역을 44px까지 넓힌다.
- 대비: 보조 텍스트 `--ink-4 #646e7c`(흰 배경 4.8:1), `--ink-3 #5a6370`(5.9:1) — WCAG AA.
- 히어로: D-day 배지 + 킥오프 시각(34px) + 구장/쿼터 칩 + 참석 아바타 요약.
- 투표: 4분할 세그먼트(56px), 상태별 채도 다른 활성 색(참석 그린·지각 앰버·미정 차콜·불참 레드).
- 전술판: 1:1 비율(최대 360px) 잔디, 38px 선수 뱃지 + 이름표, 쿼터 탭은 9쿼터까지 한 줄.
- GPX 업로드: 1 GPX 선택 → 2 쿼터 확인 → 3 저장 3단계 표시, 드롭존, 분석 결과 KPI+쿼터 막대.
- 모션: 시트 슬라이드(340ms), 토스트 인/아웃, 스켈레톤 셔머. `prefers-reduced-motion`에서 전부 끔.
- 첫 화면은 스피너 대신 스켈레톤(`ui.skeletonScreen`)으로 그려 레이아웃 점프를 줄인다.

## 디자인 (2026-11 브랜드 v3 — JOKBAL.L)

핏치(Pitch) 디자인 시스템(pitchlabs.kr/design)을 레퍼런스로 삼아, 블루 일변도에서
**피치 그린 + 딥 차콜 + 오프화이트** 조합으로 옮겼다. 원칙은 `app.css` 머리말에 적어 두었다.

- **컬러**: `--brand #22C55E`(누르는 곳) · `--brand-strong #16A34A` · `--brand-ink #0E8A3D`(작은 글자).
  면은 채도 없는 그레이(`--bg #F5F6F8`, `--surface #FFF`, `--line #EBEEF1`)로만 나누고,
  넓은 면을 그린으로 칠하지 않는다. 시맨틱은 success `#16A34A` / warning `#F5A623` / error `#EF4444`.
- **브랜드**: 앱 아이콘(`icons/`)은 족발 캐릭터가 축구공 위로 얼굴을 내미는 피치 그린
  로고(1254px 원본의 둥근 사각형 바깥 흰 모서리를 같은 초록으로 채워 192·512·마스커블·애플
  터치·파비콘·로그인 히어로 `logo-hero.png`로 생성). 로고 워드마크는 v3-1 시안의
  기울인 헤비 산세리프 + 네온 그린 도트(`--neon #76FD0F`)를 CSS 타이포그래피(`.wordmark`)로 옮겨
  로그인 히어로와 홈 앱바에 쓴다.
- **포지션 배지**: GK `#F6C453` · DF `#3B82F6` · MF `#22C55E` · FW `#EF4444` — 색 점 + 옅은 면으로
  역할을 한눈에 읽게 하고, 경기 상태는 `LIVE`(빨간 점이 맥동) · `마감`(차콜) · D-Day(네온)로 나눈다.
- **타이포**: 본문 500, 히어로 숫자(킥오프 시각·KPI·참석 인원·D-Day)는 900 + `tabular-nums` +
  좁은 자간으로 스코어보드 감성을 낸다.
- **모양**: 팀 로고는 `border-radius` 대신 SVG 스쿼클(`#squircle-clip`, index.html)로 자르고(사람
  아바타는 캐릭터 그림·사진이 원 안에 그려져 있어 원형),
  그림자는 저채도 단일 레이어만 쓴다(그린 그림자는 주 CTA에만).
- **소셜 로그인**: 가로 4분할 텍스트 버튼 대신 브랜드 색을 그대로 쓰는 세로 풀와이드 버튼
  (카카오 `#FEE500` · 네이버 `#03C75A` · Google 흰 배경 + `#E2E8F0` 테두리 · Apple `#111827`).
  로고는 왼쪽 고정(22px), 문구는 버튼 가운데 — 높이 50px, 라운드 15px.

### 화면

- 상단 고정 앱바(반투명 블러) + 하단 iOS 스타일 탭바(경기·팀·기록·마이, safe-area 대응, 활성 탭 상단 인디케이터).
  홈 앱바는 제목 대신 JOKBAL.L 워드마크를 둔다.
- 생성·수정 폼은 화면에 펼치지 않고 바텀시트로 분리: 경기 만들기, 구장 4점 등록,
  팀 만들기/참여, 회원가입, 1:1 문의, 프로필·Q&A, 워치 기록 올리기.
- 홈: D-Day 히어로 카드 → 원탭 RSVP 4칩 + 참석 요약 바/아바타 → 전술판 라인업
  (초록 피치 위 포지션별 선수 뱃지, 쿼터 탭, 자동 배분/저장) → 일정·지난 경기·구장.
- 팀: 배너 + 초대코드 원탭 복사 + 포지션 필터 칩 + 팀원 목록(이니셜 아바타·포지션·역할 뱃지).
- 기록: 2×2 KPI(총 거리·최고 속도·스프린트·활동 시간) + 쿼터별 미니 바 차트 +
  iOS 토글 공유 + 팀 공유 기록 피드 + 워치 GPX 업로드.
- 마이: 프로필 카드 + iOS 그룹 목록(프로필·Q&A 15문항 시트·1:1 문의·앱 정보·로그아웃·탈퇴).
- Pretendard는 jsDelivr CDN에서 받고, 오프라인이면 시스템 한글 폰트로 대체된다.
- 모바일 화면: 320~430px 대응, 입력창 16px 이상(아이폰 자동 확대 방지),
  `touch-action: manipulation`, 세로 고정(PWA `orientation: portrait`), 가로에서는
  430px 프레임을 가운데 정렬하고 가로 스크롤을 만들지 않는다.

## 로그인 유지

- 세션은 `localStorage`에 저장되어 탭을 닫거나 홈 화면 앱을 나갔다 와도 유지된다.
  로그인 화면의 **로그인 유지**(기본 ON)를 끄면 `sessionStorage`에만 남아 탭과 함께 끝나고,
  마지막 로그인 이메일도 저장하지 않는다.
- 만료 5분 전 자동 갱신 타이머 + 요청 직전 갱신 + 401 응답 시 1회 갱신·재시도 +
  화면 복귀(`visibilitychange`·`pageshow`·`online`) 시 갱신.
- 탭과 홈 화면 앱이 동시에 살아 있을 때를 위해 갱신 직전 저장소를 다시 읽고,
  다른 쪽이 이미 회전시킨 refresh_token이면 그 토큰을 쓴다(이전 토큰 재사용은 세션 폐기로 이어진다).

## 경기 시간 계산

경기 만들기 시트에서 **총 경기 시간 · 쿼터 시간 · 쉬는 시간**을 넣으면 쿼터 수가 자동으로 정해진다.
마지막 쿼터 뒤에는 쉬지 않으므로 `floor((총시간 + 휴식) / (쿼터 + 휴식))`
(예: 120분 · 12분 · 1분 → 9쿼터, 실제 9×12 + 8×1 = 116분). 계산 근거는 시트에
`총 116분 진행 · 휴식 1분×8회 · 여유 4분`처럼 보이고, `− / +`로 쿼터 수를 직접 조정하면
`직접 조정`으로 표시된다. 총 시간보다 진행 시간이 길어지면 저장을 막는다.

## 쿼터 타이머 (web-0.6.0)

경기 중 폰 웹에서 **1쿼터 시작 → 1쿼터 종료 → 2쿼터 시작 …** 만 누르면 실제 시작·종료 시각이
`localStorage`(`jokbal.quarterTimer.v1:<user id>`)에 남는다. 화면을 껐다 켜거나 새로고침해도
`Date.now()` 기준으로 이어지고, 경기 후 워치 GPX 1개를 올릴 때 이 시간표를 고르면 GPX를
**실제 쿼터 구간으로만 잘라** 거리·m/min·최고 속도·스프린트·심박을 계산한다(휴식 시간은 섞이지 않는다).
기존 **녹음 시간 균등 분할**도 토글로 그대로 쓸 수 있다.

- **목표 시간**: 없음(수동)·10·15·20·25분 프리셋과 직접 입력(1~60분). 시작하면 남은 시간이
  줄어드는 막대와 함께 표시되고, 목표에 **정확히** 도달한 시각(`startedAt + 목표`)으로 자동 종료된다.
  수동 종료가 목표보다 늦으면 목표 시각에서 끊는다.
- **알람**: 실제 심판 경기 종료 휘슬(짧게 2번 0.22s + 길게 1번 0.85s)을 Web Audio로 합성한다
  — 2750/3050Hz 두 톤 + 40Hz LFO 트릴(진폭·음높이) + 밴드패스 노이즈 호흡감. 진동(지원 기기)과
  화면 배너·토스트도 함께, 알림 권한이 있으면 시스템 알림까지 시도한다.
- **iOS 잠금 해제**: `쿼터 시작` 탭(제스처) 안에서 `AudioContext.resume()` + 무음 재생으로 컨텍스트를
  깨워 둔다. 카드의 **[휘슬 테스트]** 버튼으로 언제든 소리를 미리 확인할 수 있다.
- **화면 꺼짐 복구**: 목표 시간이 지난 뒤 앱을 다시 열면(복귀·bfcache·탭 전환) 저장된 시작 시각을
  보고 즉시 정확한 시각으로 마감한다. 감시는 기록 탭이 아니어도 1초마다 돌고, 여러 탭이면 먼저
  마감한 탭의 저장값을 받아들여 휘슬이 두 번 울리지 않는다.

## 피치 히트맵 (2D / 3D, web-0.6.3 → web-0.6.5)

워치 GPX를 올리면 `quarter_stats.heatmap`(28×18 밀도, 0..100)이 쌓이고, 기록 탭·세션 상세·업로드
미리보기의 **피치 히트맵** 카드가 이를 그립니다. 카드 오른쪽 위 **`2D / 3D`** 토글로 바꿉니다(선택은
`localStorage` `jokbal.heatmap.view`에 남음).

- **2D** (`js/lib/heatmap.js`): 잔디 위에 밀도를 파랑→초록→노랑→주황→빨강으로 칠한다.
- **3D** (`js/lib/heatmap3d.js`): 외부 3D 라이브러리 없이 Canvas 2D에 직접 원근 투영(핀홀 + yaw/tilt)한다.
  28×18 칸의 꼭짓점 높이에서 법선을 구해 빛을 곱하므로(면 단위 셰이딩) 프레임당 1~2ms 수준이고,
  언덕 위까지 들어오도록 카메라가 화면에 꼭 맞춘다. 잔디 바닥·하프라인·센터서클·페널티박스·골대를
  원근으로 깔고 그 위에 밀도에 비례한 언덕이 솟는다(옅은 곳은 투명한 초록, 많이 뛴 곳은 빨강 + 가장 높음).
- **조작**: 캔버스를 **드래그**하면 좌우 yaw(±34°)·상하 tilt(26~76°)가 돌아가고, **두 번 탭**(또는
  오른쪽 위 초기화 버튼)이면 기본 각도(좌 -14°, 상하 48°)로 돌아온다. 3D일 때만 캔버스가
  `touch-action: none`이라 페이지 스크롤과 부딪히지 않는다(2D에서는 그대로 스크롤).
- 단위 테스트: `tests/heatmap.test.js`(2D 그리드·투영), `tests/heatmap3d.test.js`(투영·높이장·
  메쉬·색·렌더러). 렌더러는 가짜 캔버스로 실제 그리기 횟수까지 확인한다.

## 화면

| 탭 | 하는 일 | 쓰는 서버 규격 |
|---|---|---|
| 로그인 | 이메일 로그인/가입, 약관·개인정보·위치 동의 3종, 비밀번호 재설정 메일 | `/auth/v1/*` |
| 경기·투표 | 다음 경기 카드, 참석/지각(분)/미정/불참 투표, 투표 현황, 마감, 라인업 초안·저장, 구장 4점 등록 | `create_match`, `upsert_rsvp`, `match_rsvp_directory`, `finalize_rsvp`, `replace_lineup`, `pitches` |
| 팀 | 내 팀 목록, 팀 만들기, 초대코드 참여·복사, 팀원 목록, 포지션, 내보내기, 나가기 | `create_team_with_owner`, `join_team_with_code`, `team_member_directory`, `set_member_position`, `remove_team_member`, `leave_team` |
| 기록 | **쿼터 타이머**(시작/종료·목표 시간 자동 종료·종료 휘슬), 내 세션·쿼터 지표, 팀 공유 토글, 팀원 공유 기록, **애플워치 GPX 업로드(타이머 시간표로 분할)** | `player_sessions`, `quarter_stats` |
| 마이 | 프로필 확인·수정, Q&A 15문항, 1:1 문의, 로그아웃, 계정 탈퇴 | `my_profile`, `PATCH profiles?select=`, `support_tickets`, `delete-account` |

GPS 기록은 웹에서 실시간으로 만들지 않습니다. 대신 **애플워치 운동 기록(GPX)** 을 올리면
거리(Haversine)·이동 창 속도·최고 속도·스프린트(5.5 m/s 이상 1초 이상)·활동 시간·쿼터별 거리를
브라우저에서 계산해 `player_sessions`(record_source `watch`)와 `quarter_stats`에 저장합니다.
원본 GPX는 서버로 보내지 않고 요약만 저장합니다. 30초 넘는 공백(멈춤)과 15 m/s 넘는 GPS 튐은
계산에서 뺍니다. 위치 권한은 구장 4점 등록 때만 씁니다.

## 키

`js/config.js`에는 **Supabase URL과 anon key만** 있습니다. 둘 다 브라우저로 내려가는 값이고,
모든 테이블은 RLS로 보호됩니다. `service_role`, DB 비밀번호, Edge Function 시크릿은 이 폴더에
절대 넣지 않습니다.

## 로컬 확인

```bash
# 아무 정적 서버나 (예: python)
cd web && python3 -m http.server 8080
# http://localhost:8080
```

```bash
# 단위 테스트
node --test "web/tests/*.test.js"
```

CI(`.github/workflows/ci.yml`)의 **Web tests (Node)** job 이 `web` 폴더에서 Node 22 로 `npm test`(= `node --test "tests/*.test.js"`)를 PR·main push 마다 돌립니다. 같은 워크플로에 Swift 엔진·Kotlin 엔진·**Android app unit tests**(`android` 폴더, Java 17, `./gradlew :app:testDebugUnitTest`) job 이 함께 있습니다.

## 배포

정적 파일이므로 아무 HTTPS 정적 호스팅이나 됩니다.

현재 배포: **GitHub Pages** — `https://wta704-cmd.github.io/friday-legal/pitchos/`

Pickle의 GitHub 연결에는 저장소 생성·Pages 활성화 권한이 없어서, Pages가 이미 켜져 있는 공개
저장소 `wta704-cmd/friday-legal`의 `pitchos/` 하위 경로에 사본을 올려 배포했습니다(그 폴더의
`DEPLOY-NOTE.md` 참고). 전용 저장소(`pitch-os-web`)로 옮기려면 저장소를 만들고 Settings →
Pages(main / root)를 켠 뒤 이 폴더 내용을 루트에 푸시하면 됩니다.

- GitHub Pages: `web/` 내용을 저장소 루트로 올리고 Settings → Pages → Branch `main` / `/root`.
- Cloudflare Pages: 루트 `web`, 빌드 명령 없음, 출력 디렉터리 `web`.

HTTPS여야 서비스워커와 "홈 화면에 추가"가 동작합니다.

## 부팅 스플래시와 전환 모션

`index.html`이 첫 페인트부터 **피치 그린(#1FC25F) 전면 스플래시**를 직접 들고 있다(초록 피치 위
족발 캐릭터 두 프레임 `icons/boot-idle.webp`·`icons/boot-kick.webp` + 흰 `JOKBAL.L` +
`불러오는 중…`). 앱 모듈이 붙는 순간 같은 화면이 그대로 이어지므로 스플래시가 두 번 깜빡이지 않는다.

`app.js`의 `finishSplash()`가 로딩을 마치면(로그인 화면이든 홈이든) ① 캐릭터가 발밑을 축으로
뒤로 젖혔다(윈드업) ② 앞으로 스윙하는 순간 그림이 대기 → **킥 자세**로 바뀌고 ③ 발앞에서
`icons/ball-fill.webp` 축구공이 회전하며 화면 대각선을 덮을 때까지(약 0.54초,
`cubic-bezier(.42,.02,.24,1)`) 커진다. 공이 화면을 다 덮은 시점에 초록 배경을 걷고 공만 0.3초
페이드아웃해 뒤의 메인 화면을 드러낸 뒤, 오버레이를 DOM에서 지운다.
`prefers-reduced-motion: reduce`에서는 확대 없이 0.18초 페이드로 바로 넘어간다.

## 아이폰에서 설치

Safari로 주소를 연 뒤 **공유 → 홈 화면에 추가**. 이후에는 전체 화면(standalone)으로 열리고
주소 표시줄이 사라집니다. `index.html`의 `apple-touch-icon`·파비콘·매니페스트 아이콘은
`?v=055` 쿼리로 버전을 붙여, 이전 홈 화면 아이콘이 캐시에 남지 않게 한다(아이콘을 다시
바꿀 때 이 값을 올린다).

## 알려진 제약

- 소셜 로그인은 카카오·네이버·구글 3종이 동작합니다(카카오는 2026-11-22 비즈 앱 전환 +
  `account_email` 필수 동의 설정 후 활성화). Apple은 Apple Developer 계정과 Supabase
  Apple provider 키가 준비되면 `PROVIDERS`의 `enabled`만 바꾸면 열립니다.
- 이메일 가입은 기본 SMTP라 시간당 2통 한도가 있습니다(커스텀 SMTP 연결 전까지).
- 히트맵은 2D/3D 두 가지이고 리플레이는 이번 웹 범위에 없습니다(쿼터 지표·공유 설정까지).
- 워치 GPX는 기본이 **시간 기준 균등 분할**입니다(쉬는 시간 구간을 알 수 없기 때문). **쿼터 타이머**로
  경기 중 시작·종료를 찍어 두면 그 실제 구간으로 나눌 수 있습니다. 웹은 GPS를 직접 기록하지 않습니다.
  기록 경로는 **추가 앱 설치 없는 무료 방법**으로만 안내합니다: 워치 기본 [운동] 앱 →
  [실외 달리기]로 기록·종료 → 아이폰 기본 [건강] 앱 → 프로필 → [모든 건강 데이터 내보내기] →
  파일 앱에서 압축 풀기 → `workout-routes/`의 오늘 날짜 `.gpx` → 기록 탭
  **[+ 워치 기록 올리기]**로 업로드. 테스트용 샘플은 `samples/apple-watch-futsal-sample.gpx`.
- 계정 탈퇴는 `delete-account` Edge Function을 먼저 부르고, 브라우저 CORS 프리플라이트가
  막히면(배포된 v3 함수에 CORS 헤더가 없음) `delete_my_account()` RPC로 대체합니다. RPC는
  프로필·팀·경기·계정까지 지우지만 스토리지 원본 파일은 지우지 않습니다. 함수의 CORS 수정본은
  `shared-spec/supabase/functions/delete-account/index.ts`에 있고, `supabase functions deploy
  delete-account`로 배포하면 웹에서도 스토리지까지 정리되는 원래 경로가 쓰입니다.
