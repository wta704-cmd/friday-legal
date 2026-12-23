# 배포 위치 안내

이 폴더는 `wta704-cmd/pitch-os` 저장소의 `web/` (아이폰 Safari용 JOKBAL.L(족발) 모바일 웹/PWA)를
그대로 옮긴 정적 배포본입니다.

- 배포 주소: https://wta704-cmd.github.io/friday-legal/pitchos/
- 원본(소스·테스트·PR): `wta704-cmd/pitch-os` → `web/`. 단위 테스트(`web/tests/`)는 원본에서만 돌리고 이 배포 사본에는 넣지 않는다(동기화할 때 `tests/` 는 빼고 복사).
- 이 사본은 GitHub Pages가 이미 켜져 있는 이 저장소를 빌려 배포합니다.
  (Pickle의 GitHub 연결에는 저장소 생성·Pages 활성화 권한이 없어서, 새 저장소
  `pitch-os-web`을 만들 수 없었습니다.)
- 전용 저장소로 옮길 때: `pitch-os-web` 생성 → Settings → Pages(main / root) →
  `web/` 내용을 루트에 푸시 → 이 `pitchos/` 폴더 삭제.
- 2026-11-30 v4 폴리싱: `refine.css`가 추가되어 `index.html`이 app.css 다음에 로드합니다.
  셸 캐시는 `jokbal-shell-v16`(sw.js)이며, 오프라인 셸 목록에도 refine.css가 들어 있습니다.
- 2026-11-30 팀원 티어·포지션(web-0.5.1): `js/lib/positions.js` 추가, 셸 캐시 `jokbal-shell-v17`,
  DB는 마이그레이션 0013(`tier`/`position_soccer`/`position_futsal`).
- 2026-11-30 캐릭터 로고·스플래시(web-0.5.2): `icons/` 아이콘 4종 교체 + `favicon-64.png`·
  `boot-character.png` 추가, 셸 캐시 `jokbal-shell-v18`.
- 2026-11-30 공 차는 스플래시·전환 모션 + 소셜 로그인 풀와이드 버튼(web-0.5.3):
  `icons/boot-character.webp`(투명 배경으로 교체, 기존 png 삭제)·`icons/ball-fill.webp` 추가,
  셸 캐시 `jokbal-shell-v19`, 매니페스트 시작 배경 `#1FC25F`, 아이콘·파비콘 `?v=053` 캐시 버스팅.
- 2026-11-30 새 캐릭터 스플래시 킥 모션 + 프로필 아바타(web-0.5.5): `icons/boot-idle.webp`·
  `icons/boot-kick.webp`(구 `boot-character.webp` 삭제)·`icons/avatar-{default,kick,celebrate,keeper,chill}.webp`·
  `icons/logo-hero.png` 추가, `js/lib/avatar.js`·`js/views/avatarSheet.js` 추가,
  셸 캐시 `jokbal-shell-v21`, 아이콘·파비콘·매니페스트 `?v=055`, DB는 마이그레이션 0015
  (`profiles.avatar_preset` + 아바타 노출 뷰 4종).
- 2026-11-30 아바타 10종(web-0.5.6): `icons/avatar-{closeup,angle,ball,gloves,cleats}.webp` 추가,
  프로필 사진 시트가 5열 2줄(10종 스크롤 없음), `js/lib/avatar.js`·`js/views/avatarSheet.js`·
  `refine.css` 갱신, 셸 캐시 `jokbal-shell-v22`, DB는 마이그레이션 0016
  (`profiles_avatar_preset_check`를 10개 값으로 교체).
- 비밀값 없음: Supabase URL과 anon key만 들어 있습니다(둘 다 공개 전제 값, RLS 보호).
- 2026-11-30 경기 구분·추가 쿼터·자체전 자동 팀 짜기 + 메뉴 테두리 제거(web-0.5.7):
  `js/lib/scrimmage.js` 추가(순수 함수 + 테스트 16건), `js/views/home.js`(경기 만들기/수정·경기 상세 쿼터 카드·
  자체전 팀 카드·자동 팀 짜기 시트), `js/views/records.js`(기록 저장 시 경기 쿼터 동기화), `js/app.js`(탭 진입 모션),
  `refine.css`(iOS 탭 하이라이트·포커스 링·회색 테두리 제거·프레스/fade-up/범프 모션), 셸 캐시 `jokbal-shell-v23`,
  DB는 마이그레이션 0017(`matches.match_type`·`matches.scrimmage_teams`, `create_match` p_match_type,
  `set_match_quarters`, `save_scrimmage_teams`).
- 2026-11-30 쿼터 타이머 + 경기 종료 휘슬 + GPX 타이머 시간표 분할(web-0.6.0, pitch-os#53):
  `js/lib/quarterTimer.js`·`js/lib/quarterTimerService.js`·`js/lib/quarterAlarm.js`·`js/quarterTimerStore.js` 추가,
  `js/views/records.js`(쿼터 타이머 카드·휘슬 테스트·워치 기록 시트의 '타이머 시간표 적용'), `js/lib/gpx.js`
  (`quarterRanges` 구간 분할), `js/api.js`(`quarter_stats.is_rest`, engine `web-gpx-1.1.0`), `js/app.js`(전역 타이머 감시),
  `refine.css`(`.qt-*` 카드·표), 셸 캐시 `jokbal-shell-v26`. DB 마이그레이션 없음.
- 2026-11-30 쿼터 타이머 마감(web-0.6.1): 진행 중 0쿼터 푸터 문구(0쿼터 요약 숨김), 남은 10초 이하 막대 주황,
  셸 캐시 `jokbal-shell-v27`.
- 2026-11-30 쿼터 타이머 칩 정리(web-0.6.2): 목표 시간 칩 6개가 390px 한 줄에 들어오도록 `.qt-targets` 여백·간격 조정,
  셸 캐시 `jokbal-shell-v28`.
- 2026-12-01 GPS 피치 히트맵(web-0.6.3, pitch-os#56): `js/lib/heatmap.js` 추가(위경도 → 피치 정규화,
  28×18 밀도 그리드, 구장 4점 보정/주축 자동 정렬, Canvas 렌더러), `js/lib/gpx.js`(쿼터별 heatmap),
  `js/api.js`(`quarter_stats.heatmap`·`grid_cols`·`grid_rows`·`flipped` 저장, `matches.pitch_id`),
  `js/views/records.js`(기록 탭 '피치 히트맵' 카드·세션 상세·업로드 미리보기), `refine.css`(`.heat-*`),
  셸 캐시 `jokbal-shell-v29`. DB는 0019(형식 고정 — 0001에 이미 있는 `quarter_stats.heatmap jsonb`).
- 2026-12-06 쿼터 번호 자동 이어 붙이기 + 100 m 미만 기록 제외(web-0.6.4):
  `js/lib/quarterNumbering.js` 추가(같은 경기·같은 날 기록을 시작 시각 순으로 세워 1, 2, 3… 쿼터를 잇는
  순수 함수 + 테스트 11건), `js/api.js`(`sessions.uploadWatch`가 저장 시 번호 부여·100 m 미만 거부·실패 시
  세션 정리), `js/views/records.js`(GPX 여러 개 한 번에 선택, 파일별 목록과 100 m 미만 제외 안내, 목록의
  쿼터 표시를 '2쿼터'/'1~4쿼터'로), `js/lib/gpx.js`(`MIN_RECORD_DISTANCE_M=100`), `js/lib/format.js`
  (`formatQuarterSpan`), 셸 캐시 `jokbal-shell-v31`. 단위 테스트 209건. DB 스키마 변경 없음
  (실DB 정리는 2026-11-30 admin2 기록 7건 중 19 m 삭제 + 나머지 6건 1~6쿼터).
- 2026-12-09 3D 입체 히트맵 + 2D/3D 토글(web-0.6.5, pitch-os#57):
  `js/lib/heatmap3d.js` 추가(외부 3D 라이브러리 없이 Canvas 2D 직접 원근 투영 — yaw/tilt 핀홀 카메라,
  28×18 밀도 → 꼭짓점 높이장, 칸별 법선 조명, 화가 알고리즘 정렬, 잔디·라인 원근 드로잉, 접지 그림자),
  `js/views/records.js`(히트맵 카드 오른쪽 위 `2D / 3D` 토글 + 3D 초기화 버튼, 드래그 회전·두 번 탭 복귀,
  선택은 `localStorage` `jokbal.heatmap.view`), `refine.css`(`.heat-view-*`·`.heat-canvas.is-3d`·`.heat-3d-hint`),
  셸 캐시 `jokbal-shell-v32`, `APP_VERSION` web-0.6.5. DB 스키마 변경 없음. 단위 테스트 238건.
- 2026-12-11 P0~P2 UI/UX 리디자인(web-0.7.0, pitch-os#61): 주 CTA `#15A34A`·눌림 `#0E8A3D`
  (`#22C55E`는 데이터 전용), 그라디언트·그린 글로우 제거(평면 1겹 면), 본문 500, 탭 라벨 11.5px,
  좌우 20px, 단색 바탕 `#F2F4F6`, 모서리 8/12/16/24. 기록 탭 쿼터 비교 칩 1Q~6Q + 전체 쿼터 막대,
  2D 히트맵 가로 밝은 피치(칩·2D/3D는 필드 밖), 이동 인사이트 한 줄, 2×2 수치,
  `js/lib/heatcard.js`(공유 카드 1080×1350 PNG) 추가, 경기 상세 그린 요약 카드 + 전술판 기본 노출,
  마이 중복 버튼 정리·프로젝트 ID 노출 제거, 세션 행 공유 스위치 제거. 셸 캐시 `jokbal-shell-v33`,
  `shared-spec/design-tokens.json`(pitch-os) v4 동기화.
- 2026-12-12 4탭 v3 · 라이트/다크 + 전국 구장 연동(web-0.8.0, pitch-os#70·#71):
  하단 탭을 경기·기록·팀·마이 4개로 정리(게시판은 팀 탭 '매칭·양도' 구역), `v3.css` 추가
  (라이트/다크/시스템 토큰 + 4탭 레이아웃), `js/lib/{theme,tabs,heatPref,schemaFallback,attendance}.js`
  추가, `js/lib/{venueLinks,venueSearch}.js`·`js/views/venues.js`(0020 구장 카탈로그) 포함,
  `js/views/{home,records,team,my,board,teamForms}.js` 갱신. 셸 캐시 `jokbal-shell-v36`.
  0020 마이그레이션이 아직 적용되지 않은 서버에서도 경기 생성은 9인자로 자동 폴백하고
  venue_id 열·카탈로그 조회는 조용히 생략합니다.
- 2026-12-12 web-0.9.0 5탭 + 게시판 분리(인원 모집·매칭·양도·자유) + v9 UI (pitch-os#76): 하단 탭을 경기·기록·게시판·팀·마이 5개로. `js/views/{board,recruit,freeboard,boardkit}.js`와 `js/lib/recruit.js`, `v9.css` 추가. 게시판은 인원 모집(카드·필터·신청·상세·글쓰기)·매칭·양도·자유(댓글) 세 구역. 팀 탭은 팀원/구장 두 구역으로, 앱바 부제(팀명)를 눌러 팀을 바꿉니다(팀 필 한 줄 제거). 인원 모집·자유·댓글은 Supabase 0021이 필요하고, 없으면 모집 구역만 'supabase db push' 안내 카드로 남습니다. 셸 캐시 `jokbal-shell-v37`.
- 2026-12-12 web-0.10.0 플랩풋볼식 라인업 + 경기 10분 전 공개 (pitch-os#78): 라인업 카드를 쿼터 조끼 색(1Q 초록·2Q 파랑·3Q 주황·4Q 보라)·명단(포지션 알약·나)·내 조끼·대기·쿼터별 출전 표로 다시 짰습니다. 일반 팀원은 `kickoff_at - 10분`까지 잠금 카드(공개 시각 + 1초 카운트다운)만 보고, 운영진(회장·부회장·주장·코치·서기)은 미리 보고 고치며 "팀원에게는 10분 전(HH:MM) 공개" 배너와 `지금 공개`를 씁니다. `js/lib/lineupReveal.js` 추가, `js/lib/lineup.js`·`js/views/home.js`·`js/api.js`·`v9.css` 갱신, 셸 캐시 `jokbal-shell-v38`. 라인업 서버 잠금·수동 공개는 Supabase **0022**(`0022_lineup_reveal.sql`)가 필요하고, 없으면 화면에서만 잠그며 `지금 공개`는 "서버 준비(0022) 후에" 안내를 냅니다.
- 2026-12-13 부팅 인트로 03 Night Stadium Floodlight (pitch-os#83): 캐릭터 스플래시·킥 전환을 걷어내고 확정 로고 02C만으로 만든
  2.05초 모션그래픽 인트로로 바꿨습니다. `js/intro.js`(플러드라이트·볼 낙하·충격 링·스파크·J 스냅·워드마크 스태거, `render(t)` 순수 함수)과
  `js/lib/mark.js`(릴리스된 `logo-mark.svg` 좌표 그대로, 패널 15개) 추가, `index.html`의 `#splash`를 다크 아레나 인트로로 교체.
  인트로와 앱 준비는 서로를 기다리지 않습니다 — 앱이 먼저면 인트로 끝(2.05s)까지 두었다 220ms 페이드로 걷고, 인트로가 먼저 끝나면
  `#app`에 02C 마크 로딩 화면(`.boot-mark`)을 깔고 걷습니다. `prefers-reduced-motion`은 정지 락업 1프레임.
  로그인 히어로 아이콘은 `icons/icon-192.png`(02C)로, 매니페스트 `background_color`는 `#0B0F14`로. 캐릭터 자산
  `icons/{boot-idle,boot-kick,ball-fill}.webp`·`icons/logo-hero.png` 삭제, 셸 캐시 `jokbal-shell-v39`.
- 2026-12-13 약관 운영자 정보 기입(pitch-os#87): `legal/terms.html`·`legal/privacy.html`·`legal/location.html`에
  상호 원픽커머스·대표 정성민·사업자등록번호 `106-16-79728`·통신판매업 신고 `제 2026-인천연수구-3219 호`·
  연락처 `010-5785-6307`·이메일 `wta704@gmail.com`·주소 `인천광역시 연수구`를 채웠습니다. 이 약관 문서 머리의
  이 문서들의 구 명칭 표기도 `JOKBAL.L(족발)`로 정리했습니다. 웹 버전·셸 캐시 변경 없음.
- 2026-12-13 같은 구장 4점·사진 공유 (pitch-os#85): 같은 구장을 다른 팀이 먼저 등록했으면 그 4점·사진을
  우리 팀도 그대로 씁니다. `js/lib/venueShare.js` 추가(경기의 4점 고르기 — pitch_id → 같은 구장 최근 4점,
  다른 팀 4점을 폼에 채울 값, 사진 주인 표기), `js/views/venues.js`(구장 고르기 목록의 대표 사진 썸네일·사진 수,
  사진 칸 '대표로' 버튼과 "사진은 이 구장을 쓰는 모든 팀이 함께 봅니다" 안내, '4점 공유' 배지),
  `js/views/home.js`(4점 등록 폼이 기존 4점을 빈 칸에만 채움), `js/views/records.js`(pitch_id가 없어도
  구장이 같으면 공유 4점으로 히트맵 방향), `js/lib/venueSearch.js`(같은 이름·120m 중복 행을 하나로 접기),
  셸 캐시 `jokbal-shell-v40`. 서버는 Supabase **0023**(`0023_shared_venue_info.sql`)이 필요합니다 —
  그 전에도 웹은 동작하고(사진 수 칸만 빼고 조회, 공유 4점 빈 목록), 대표 사진 바꾸기만 "서버 준비(0023) 후" 안내를 냅니다.
  후속(pitch-os#86): 사진 '대표로' 배지가 다크 테마에서 흰 배경 위 흰 글자가 되던 것 수정(글자 #1f2937 고정), 셸 캐시 `jokbal-shell-v41`.
- 2026-12-14 약관 확정·카톡 공유·팀원 나이·중복 구장(web-0.11.0, pitch-os#89): 약관·개인정보처리방침·위치정보
  동의의 **시행일을 2026년 12월 14일로 확정**("법률 검토 후 확정" 삭제)하고 주소를 **인천광역시 연수구 먼우금로 69**
  (도로명까지)로 정리했습니다. 경기 상세 **[카톡으로 공유]**·히어로 카드 공유 아이콘은 카카오 피드 템플릿
  (`[참석 투표]` = `?match={id}` 딥링크, `[구장 길찾기]` = 카카오맵) → Web Share → 링크 복사 순으로 동작하고,
  `?match={id}`로 들어오면 로그인 후 그 경기 상세가 바로 열립니다. 팀원 목록 나이(`30세`)는 서버에 **0025**가
  올라간 뒤 표시되고, 그 전에는 두 칸만 빼고 조회합니다. `index.html`에 OG 태그 추가, `js/lib/share.js` 신규,
  셸 캐시 `jokbal-shell-v42`. 카카오 키(`js/config.js`의 `KAKAO_JS_KEY`)가 비어 있으면 공유는 폴백으로 동작합니다.
  서버는 Supabase **0024**(시드 중복 구장 49쌍 병합)·**0025**(팀원 나이)가 맥에서 `supabase db push`로 적용되어야 합니다.
- 2026-12-15 하위 탭 개편(web-0.12.0, pitch-os#96): 탭을 `홈·팀·기록·게시판·마이`로 바꾸고
  홈을 4섹션(다가오는 경기·다른 팀 매치 결과·게시판 요약·스토어)으로 나눴다. 홈 맨 위에 광고 배너
  슬롯(`#home-ad-slot`, 72~90px, `js/config.js`의 `HOME_AD_BANNER`), 팀 탭은 `+ 팀추가`+`공유하기` →
  팀 목록 → 팀 상세(팀원·라인업·지난경기·구장) 탭, 기록 탭은 `어떤 경기를 선택하시겠습니까?`
  (플랩·용병·기타 이름표), 마이는 작은 화면 설정 토글 + `계정 · 기록` 통합.
  `js/lib/{homeFeed,homeAd,recordsFocus,storeCatalog}.js` 추가, 셸 캐시 `jokbal-shell-v43`,
  DB는 마이그레이션 0026(`player_sessions.match_label`).
- 2026-12-15 카카오톡 공유 카드 켜기(pitch-os#99): `js/config.js` KAKAO_JS_KEY 입력(공개 값, 등록 도메인에서만 동작), 셸 캐시 `jokbal-shell-v44`.
- 2026-12-15 공유 카드 [구장 길찾기]를 네이버지도로(pitch-os#100), 셸 캐시 `jokbal-shell-v45`.
- 2026-12-15 자체전 엑셀 명단·전주 중복 최소화(web-0.13.0, pitch-os#101): 자체전 팀 카드에
  **[양식 받기(CSV)]**·**[명단 올리기(CSV)]**를 붙였습니다. 양식은 서버에서 받지 않고 브라우저가 `Blob`으로
  만든 UTF-8 BOM CSV(`이름,티어,포지션`, `jokbal-roster-template.csv`)이고, 업로드는 `.csv/.tsv/.txt`만
  (1MB·200명, `.xlsm`·`.xls`·`.exe`·`.js`·`.html` 차단), 브라우저 안에서만 읽으며(UTF-8 → EUC-KR 폴백)
  수식 인젝션(`=`,`+`,`-`,`@`,탭,CR)을 벗겨 냅니다. 익명 확인 시 팀원 티어·포지션 일괄 반영(`set_member_profile`) +
  용병 포함 자동 편성. `js/lib/scrimmage.js`는 직전 자체전 2건(`matches.scrimmage_teams`)을 받아 전주(가중치 3)·
  전전주(1.5) 같은 팀 쌍을 줄이고, 시트에 "전주 대비 겹침 N쌍" 배지와 팀별 포지션 분포를 보여 줍니다.
  `js/lib/rosterImport.js` 추가, `js/ui.js`(download/upload 아이콘), `v9.css`, 셸 캐시 `jokbal-shell-v46`.
  DB 변경 없음(기존 0017 `matches.scrimmage_teams`·0013 `set_member_profile` 그대로). 단위 테스트 411건.
- 2026-12-15 팀 상세 회비 탭(web-0.14.0, pitch-os#102): 카카오뱅크 모임통장 거래내역(CSV)을 올려
  통장 잔액·이번 달 입출금·팀원별 납부/미납·확인 필요 입금을 정리합니다. 팀 상세 구역이 다섯으로 늘었습니다
  (`팀원 · 라인업 · 지난경기 · 구장 · 회비`, `#/team?team=<id>&seg=dues`). 원칙은 명단 올리기와 같습니다 —
  `.csv/.tsv/.txt`만(1MB·500건), 브라우저 안에서만 읽고(UTF-8 → EUC-KR), 수식 인젝션 무력화, 같은 거래는
  `external_key`로 두 번 저장하지 않음. 입금자명은 `김민수님`·`김민수(회비)`·`김*수`까지 같은 사람으로 보고,
  동명이인은 확인 필요로 남깁니다. `js/lib/duesImport.js`·`js/views/dues.js` 추가, `js/api.js`(dues),
  `js/lib/tabs.js`, `js/views/team.js`, `v9.css`, 셸 캐시 `jokbal-shell-v47`.
  **서버는 Supabase 0027(`0027_team_dues.sql`: `teams.monthly_dues_amount`·`team_dues_entries`·RLS·
  `set_team_monthly_dues`)이 필요합니다.** 0027 전에는 회비 탭이 "서버 준비(0027) 후" 안내 카드만 그리고
  나머지 화면은 그대로 동작합니다. 0024·0025·0026도 아직이면 맥에서 `supabase db push`로 함께 올려 주세요.
- 2026-12-15 pitch-os#103 반영: 계정 삭제 안내 페이지(legal/delete-account.html)
- 2026-12-21 pitch-os#114 반영: 좌표 없이 시간·쿼터만 저장된 세션(실내·지붕 구장, 애플워치)은
  기록 상세에서 거리 0 m 대신 기록 시간·쿼터만 보여 주고, 히트맵 카드에 "GPS 좌표 없이 기록한 세션" 안내를
  띄웁니다(`js/views/records.js`). 셸 캐시 `jokbal-shell-v48`.
- 2026-12-22 pitch-os#116 반영: 다크 테마에서 선택 표시가 기본 면 규칙에 덮여 안 보이던 곳 보정
  (경기 만들기·수정의 종류/경기 구분 선택 칩, 팀원 시트 티어·포지션, 프로필 사진 캐릭터 타일,
  자체전 팀 짜기, GPX 업로드 단계, 구장 고르기 탭, 스위치 꺼짐 트랙), 회비 탭 글자 `null` 제거,
  '구장 고르기' 버튼 한 줄 고정. 팀 공유 기록(섹션·공유 토글·API)과 쿼터 타이머(홈 도크·기록 탭
  타이머 카드·GPX 타이머 시간표·quarterTimer 모듈·qt-* CSS) 제거. 셸 캐시 `jokbal-shell-v49`.
- 2026-12-22 경기 리뷰 · 칭찬 카드(web-0.15.0, pitch-os#119): 경기 상세에 **[경기 리뷰]**와 **[칭찬 카드]** 두 카드를
  넣었습니다. 경기 리뷰는 팀원 누구나 별점(1~5) + 한 줄 의견을 남기고 수정하며, **운영진에게만 공개** 토글(기본 켜짐 —
  켜면 회장·부회장·주장·코치·서기와 본인만, 끄면 팀원 전체)을 고릅니다. 칭찬 카드는 팀원에게 배지 6종(패스 장인·
  무한 체력·결정력 최고·든든한 수비·분위기 메이커·매너 킹)과 짧은 한마디를 **익명**으로 보내고, 경기 상세의
  "이 경기에서 내가 받은 칭찬"과 마이 화면 맨 위 **내가 받은 칭찬 카드** 보드(6칸 누적)에서 받은 카드를 봅니다.
  `js/lib/reviewPraise.js`·`js/views/reviewPraise.js` 추가, `js/api.js`(matchReviews·matchPraises), `js/views/home.js`·
  `js/views/my.js`·`js/ui.js`(star·award 아이콘)·`v9.css`, 셸 캐시 `jokbal-shell-v50`.
  **서버는 Supabase 0031(`0031_match_reviews_and_praises.sql`: `match_reviews`·`match_review_feed`·`match_praises`와
  SECURITY DEFINER RPC 5개)이 필요합니다.** 0031 전에는 두 카드가 "서버 준비(0031) 후" 안내만 그리고, 마이 화면
  칭찬 보드는 스스로 숨깁니다(나머지 화면은 그대로).
- 2026-12-22 가입 전 팀원 명단(web-0.16.0, pitch-os#120): 팀 상세 > **팀원** 구역 아래 **[가입 전 팀원]** 목록이 생겼습니다.
  아직 앱에 가입하지 않아 계정이 없는 팀원을 가짜 계정 없이 **이름 + 출생연도**로만 명단에 두고, 각 줄이
  이름 · `가입 전` 배지(연결되면 `연결됨`) · **나이**(올해 - 출생연도)로 보입니다. 같은 팀 팀원은 누구나 보고,
  추가·수정·삭제·계정 연결은 **운영진**(회장·부회장·주장·코치·서기)만 합니다. 본인이 초대코드로 팀에 가입하면
  운영진이 시트에서 **그 계정을 직접 골라 연결**합니다(이름만으로 자동 연결하지 않음). 이미 팀에 가입한 활동 팀원과
  이름이 같으면 추가 전에 한 번 더 확인합니다. `js/lib/preMembers.js`·`js/views/preMembers.js` 추가,
  `js/api.js`(teamPreMembers), `js/views/team.js`, `v9.css`, 셸 캐시 `jokbal-shell-v51`.
  **서버는 Supabase 0032(`0032_team_pre_members.sql`: `team_pre_members`·RLS·가드 트리거·`link_pre_member`/`unlink_pre_member`)가
  필요합니다.** 0032 전에는 운영진에게 "서버 준비(0032) 후" 안내만 보이고, 일반 팀원에게는 이 구역이 숨습니다(나머지 화면은 그대로).
  운영 DB 입력용 명단 시드는 저장소 밖에서 별도로 실행합니다(이 저장소에 개인 명단 없음).
- 2026-12-22 축구 필드 기본 배경·기본 프로필 + 가입 전 팀원 통합(web-0.16.0, pitch-os#121): 기본 배경이 라이트(밝은 세이지)·다크(짙은 네이비-딥그린) 전술 피치로 바뀌었습니다(`pitch-bg.css` — 외부 이미지 없이 CSS 그라디언트 + 인라인 SVG 데이터 URI, `body` 바로 아래 고정 레이어, 로그인·부팅 화면도 같은 피치 위). 카드는 불투명 `--card` 그대로이고 배경 위 보조 글자 `--ink-4`를 라이트 `#5e6774` / 다크 `#8791a0`로 보정해 대비 4.5:1 이상을 유지합니다.
  팀 상세 **팀원** 탭은 가입 전 팀원(`team_pre_members`)을 별도 박스 대신 일반 팀원 목록(`.v3-member-list`) 안에 같은 카드로 합쳐 총원(`팀원 38명` 등)에 포함합니다. 목록의 노란 `가입 전` 배지가 사라지고, 운영진이 카드를 눌렀을 때 여는 상세 시트에만 `계정 미연결 · 실제 가입 시 계정 연결` 안내와 연결/수정/삭제 버튼이 보입니다. `.content` 하단 여백에 `env(safe-area-inset-bottom)`을 더해 마지막 버튼이 하단 탭바에 가리지 않습니다.
  기본 프로필이 족발 캐릭터 대신 축구 필드 이미지(`assets/default-pitch-avatar.svg`, 320×320)로 바뀝니다 — 사진 없는 신규 가입·팀원·가입 전 팀원 행·홈 라인업 누락 자리가 모두 이 이미지이고, 우선순위는 업로드 사진(`avatar_path`) → 고른 족발 캐릭터 9종 → 기본 축구 필드로 유지됩니다. 기존 운영 DB의 사진·프리셋 값은 변경 없이 표시만 달라집니다. 프로필 사진 시트 기본 타일이 축구 필드이고, 옛 `icons/avatar-default.webp`는 삭제했습니다. `js/lib/avatar.js`·`js/ui.js`·`js/views/avatarSheet.js`·`js/views/home.js`·`js/views/preMembers.js`, `sw.js` 셸 캐시 `jokbal-shell-v53`(셸 목록에 `pitch-bg.css`·`assets/default-pitch-avatar.svg` 포함, `icons/avatar-default.webp` 제거). DB 마이그레이션 없음.
- 2026-12-22 가입 전 팀원 상세정보(web-0.17.0, pitch-os#123): 계정이 아직 연결되지 않은 가입 전 팀원(`team_pre_members`)도 운영진이 **직책·티어·포지션·등번호**를 넣고 고칠 수 있습니다. 운영진 상세 시트에 일반 팀원과 같은 **직책 그리드(주장·코치·서기·선수) · 티어 칩(S/A/B/C/루키) · 축구/풋살 포지션 · 등번호(0~99)** 입력이 생기고, `계정 미연결 · 실제 가입 시 계정 연결` 안내와 수동 연결/해제·삭제 흐름은 그대로입니다. 팀 상세 **팀원** 통합 목록은 가입 전 팀원도 직책 배지·포지션·나이(`FIXO · 34세`, 없으면 `포지션 미지정`)를 일반 팀원처럼 보여 주고 **티어 칩 필터(전체/S/A/B/C/루키/미지정)** 인원수와 목록에 포함해 **직책 순 → 이름 순**으로 합쳐 정렬합니다. 계정을 연결하면 옮긴 값이 계정 줄에도 바로 보이도록 팀원 목록을 다시 읽습니다. `js/lib/preMembers.js`·`js/views/preMembers.js`·`js/views/team.js`·`js/api.js`, 단위 테스트 9건 추가(가명만 사용, 웹 테스트 440/440), `APP_VERSION` web-0.17.0, 셸 캐시 `jokbal-shell-v54`. **서버는 Supabase 0034(`0034_team_pre_member_details.sql`: `team_pre_members`에 `role`·`tier`·`position_soccer`·`position_futsal`·`position`·`jersey_number` 컬럼과 CHECK 6종·가드 트리거 추가, `link_pre_member`가 빈 `team_members` 칸으로 티어·포지션·등번호를 옮김)가 필요합니다.** 0034 전에는 운영진 시트의 상세 입력칸 자리에 "서버 준비(0034) 후" 안내만 보이고(PGRST204 → 0032 컬럼으로 폴백) 나머지 화면은 그대로 동작합니다.
- 2026-12-22 피치 배경 ↔ 콘텐츠 확실 분리(web-0.17.0, pitch-os#124): 축구 필드 배경(`pitch-bg.css`)과 전경 콘텐츠를 라이트·다크 모두에서 **불투명 면 + 1px 보더 + 은은한 그림자**로 떼어 놓았습니다. 필드 라인·잔디 줄무늬 대비를 낮추고(라이트 0.11/0.38, 다크 0.10/0.032) 전경 분리 레이어 `--sep-*`를 추가했습니다. 앱바·탭바는 `backdrop-filter`를 빼고 불투명 단색 + 1px 구분선 + 그림자로, 세그먼트 탭·필터 칩은 불투명 트랙 + 보더 + 선명한 활성 탭으로, 카드·목록·빈 상태·점선 안내 바·AD 카드·퀵 액션 바·브랜드 틴트 면은 불투명 100% + 보더 + 그림자로, 섹션 제목(`다가오는 경기`·`다른 팀 매치 결과`·`내 팀`·`계정 · 기록` 등)은 불투명 제목 바로 바꿨습니다. `sw.js` 셸 캐시 `jokbal-shell-v55`(main의 v54 위에 +1, #123과 합친 뒤 로컬 `npm test` 440/440 통과). DB 마이그레이션 없음.
- 2026-12-23 전 화면 간격·UI 개편 + 티어 6단계 SS(web-0.18.0, 캐시 v56): `ux.css`·`js/lib/ux.js` 추가, DB는 마이그레이션 0035(0033은 미적용).
- 2026-12-23 티어를 1티어~6티어로 단순화(web-0.19.0, 캐시 v57, pitch-os#127): DB는 마이그레이션 0036(0033은 미적용).
- 2026-12-23 신고 기능과 관리자 검토 후 제재(web-0.20.0, 캐시 v58, pitch-os#122): DB는 마이그레이션 0033. 처리방침 1.1.
- 2026-12-23 등번호 UI 제거 · 포지션 설명 선택창 아래 · 숫자 프로필 배지 + 하단 탭바 뷰포트 고정·단색 바탕 원복(web-0.20.1, 캐시 v59, pitch-os#128): 팀원 상세·가입 전 팀원 시트/헤더에서 등번호 입력·표시를 뺐습니다(DB 컬럼과 기존 값은 그대로 보존). 포지션 설명은 선택창(칩·피커 행) 바로 아래 `.ux-pos-desc`로 옮겼습니다. 프로필 사진 시트에 **숫자 탭(0~99)**을 더해 `avatar_preset = 'num:<숫자>'` 원형 SVG 배지(윤곽선 path, 글꼴 비의존)를 저장·표시합니다. 하단 탭바는 `position: fixed; bottom: 0`에 `env(safe-area-inset-bottom)` 패딩으로 iOS 하단 바·홈 인디케이터까지 불투명 배경을 잇고, 전술 피치 배경(`.pitch-bg` 레이어·`--pitch-*`)은 걷어내 PR #121 이전 단색 바탕으로 원복했습니다(전경 분리 `--sep-*` 레이어는 유지). `js/lib/avatar.js`·`js/views/avatarSheet.js`·`js/lib/ux.js`·`js/views/preMembers.js`·`js/views/team.js`·`ux.css`·`refine.css`·`pitch-bg.css`·`index.html`, 셸 캐시 `jokbal-shell-v59`, `APP_VERSION` web-0.20.1. **서버는 Supabase 0037(`0037_avatar_number_preset.sql`: `profiles_avatar_preset_check` CHECK를 기존 10종 + `num:0`~`num:99`로 확장, 컬럼·권한·함수 변경 없음)이 필요합니다.** 0037 전에는 숫자 아바타 저장이 23514로 거부되어 앱이 \"서버 준비(0037) 후\" 안내 토스트를 띄우고 나머지 화면은 그대로 동작합니다.
- 2026-12-23 Phase 0 응급 핫픽스 — 다크 대비·보조 텍스트·홈 광고 끔·내부 문구 정리·44px 터치(web-0.20.2, 캐시 v60, pitch-os#131): UI/UX 감사 P0 중 DB·구조 변경 없이 되돌리기 쉬운 것만 먼저 반영했습니다. `v3.css` 다크 토큰에 `--brand-deep: #86efac` 추가(라이트 `#06401d` 유지)로 D-5 배지 등 12곳이 1.46:1 → 9.82:1, `--ink-4`는 라이트 `#5c6674`·다크 `#9aa3b2`로 WCAG AA(4.5:1) 이상. `js/config.js` `HOME_AD_BANNER.enabled = false`(코드·문구 유지, 스토어 오픈 때 `true`로 되돌리면 됨). 팀 앱바·팀 행·팀 전환의 `무료 플랜` 제거, Apple 로그인 버튼 숨김(`enabled:false` provider는 아예 그리지 않음), 로그인 하단 `웹 버전` 제거, 마이의 `서버 Supabase` 행 삭제·메일 발송 한도 문구 교체, `기본 이미지` 배지 삭제·`구장 4점` → `구장 크기`, SQL/마이그레이션 안내를 친근한 문구로 바꾸고 기술 상세는 `console.warn`에만 남깁니다. `.icon-btn`·`.sheet-head .icon-btn`·`.install-hint .icon-btn`·`.hero-edit` 터치 영역 44px, 마이 설정 토글은 `라이트 · 다크 · 시스템` 라벨 상시 표시 3칸 세그먼트. `APP_VERSION` web-0.20.2, 셸 캐시 `jokbal-shell-v60`, 단위 테스트 481/481(신규 `tests/phase0.test.js` 5건). DB 마이그레이션 없음.
- 2026-12-23 프로필 변경 시트 최소 리디자인(web-0.20.3, 캐시 v61, pitch-os#132): 마이 탭 > 프로필 시트를 참고 화면(오이피클 모습 변경하기)처럼 화면 전체를 덮는 최소 UI로 바꿨습니다. 상단 한 줄(뒤로 44 · `프로필 변경` · `저장` 알약, 변경 없으면 잠김), 116px 원형 미리보기 + 카메라 배지(44, 누르면 사진 크롭), 캡슐 탭 `캐릭터` | `숫자`(5열 원형 그리드 10종 / 0~99 입력 + 자주 쓰는 번호 12개). 고르는 즉시 미리보기·저장 버튼이 바뀌고 `저장` 한 번에 저장합니다. 시트 CSS를 `refine.css` → `ux.css` 끝으로 이동, `js/ui.js`에 `camera` 아이콘 추가. DB 변경 없음(0037 `num:0`~`num:99` 그대로). 단위 테스트 486/486.
- 2026-12-23 프로필 단색 탭 · 0038(web-0.20.4, 캐시 v62, pitch-os#132): 캡슐 탭을 `단색` | `캐릭터` | `숫자` 셋(같은 폭 44px)으로 맞추고 **단색 8색**(크림 `#f6efc8`·스카이 `#b8dff8`·슬레이트 `#7fa3b8`·미스트 `#dfe3e0`·네이비 `#3c4257`·그린 `#0e8064`·로즈 `#e6a9c6`·라벤더 `#c8b4f0`)을 5열 원형 스와치(5 + 3, 58px)로 둡니다. 고른 스와치만 초록 링 + 체크(밝은 색은 짙은 잉크·어두운 색은 흰 잉크, 8색 모두 4.5:1 이상). 저장 값은 `profiles.avatar_preset = 'solid:<키>'`·`avatar_path = null`, `js/lib/avatar.js`의 `solidAvatarSrc()` 원형 SVG data URI로 모든 화면(팀원 목록·라인업·댓글·카드)에 파일 없이 라이트·다크 동일하게 그립니다. 누르면 116px 미리보기와 `단색 · 그린` 자막이 즉시 바뀝니다. **서버는 Supabase 마이그레이션 0038(`shared-spec/supabase/migrations/0038_avatar_solid_preset.sql` — `profiles_avatar_preset_check`만 멱등하게 다시 만듦: null + 캐릭터 10종 + `num:0`~`num:99` + `solid:` 8색, 0037 적용 여부 무관, 기존 행 유지)이 필요합니다.** 0038 전에는 단색 저장이 23514로 거부되어 앱이 `지금은 단색 프로필을 저장할 수 없어요. 잠시 후 다시 시도해 주세요.` 한 줄 안내만 띄우고(SQL 이름은 화면에 없음) 나머지 화면은 그대로 동작합니다. 단위 테스트 494/494(신규 `tests/avatarSolid.test.js`).
