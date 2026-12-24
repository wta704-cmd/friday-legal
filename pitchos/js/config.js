// JOKBAL.L web client configuration.
//
// Only the Supabase URL and the *anon* key belong here: both are shipped to the
// browser by design and every table is protected by RLS. Admin/secret keys and
// the database password must never appear in this directory (see
// docs/SECURITY_CHECKLIST.md).

export const SUPABASE_URL = 'https://zsmoaipnnsqiwvqninzw.supabase.co';

export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpzbW9haXBubnNxaXd2cW5pbnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyODM0NDYsImV4cCI6MjExMDg1OTQ0Nn0.oxM9y16vkSHwUjrguzm_68lW9__2cLARoN3HwZp66Js';

export const APP_VERSION = 'web-0.20.5';

export const SESSION_KEY = 'pitchos.web.session.v1';
export const PREFS_KEY = 'pitchos.web.prefs.v1';

// Where the manifest and static assets live. Relative so the same build works
// at the site root and under a GitHub Pages project path.
export const BASE = new URL('../', import.meta.url).pathname;

// 카카오톡 공유 카드(카카오 JavaScript SDK) — 카카오 디벨로퍼스 앱 1661574의
// [앱 키] > JavaScript 키를 넣는다. 비어 있으면 공유 버튼은 Web Share/링크 복사로
// 동작하고, 키를 넣은 뒤에는 같은 버튼이 카톡 공유 카드(참석 투표·구장 길찾기
// 버튼 두 개)를 띄운다. 키를 넣을 때 함께 해야 할 일:
//   · 카카오 디벨로퍼스 > [앱] > [플랫폼] > Web 사이트 도메인에
//     https://wta704-cmd.github.io 등록
//   · [앱] > [제품 링크 관리] > 웹 도메인 등록 + 기본 웹 도메인 지정
// (카카오톡 공유는 카카오 로그인·사용 권한 신청 없이 쓸 수 있다.)
export const KAKAO_JS_KEY = 'dd202a33ec81e2be753109bae392255c';

// ---------------------------------------------------------------------------
// 홈 상단 광고 배너
// ---------------------------------------------------------------------------
//
// 홈 맨 위(다가오는 경기 카드 위)의 표준 모바일 배너 한 칸이다. 값은 여기 한 곳에서
// 바꾸면 되고, 화면 코드는 이 객체만 읽는다(lib/homeAd.js).
//
// · 지금은 **자체 배너**다. 외부 광고(Google AdSense 등)로 바꿀 때는 `enabled`를
//   끄고 index.html의 `#home-ad-slot` 자리에 광고 스크립트를 넣으면 된다.
//   자리(id)와 높이(72~90px)는 이미 홈에 잡혀 있어 레이아웃이 흔들리지 않는다.
// · href가 `http`로 시작하면 새 탭, `#/…`이면 앱 안 이동이다(`#/store`는 스토어 시트).
// · hideForPaidTeam: 유료 플랜 팀에게는 배너를 숨긴다(현재 팀 플랜 기준).
// · imageUrl을 비우면 브랜드 그라데이션 그림을 그린다(이미지 없이도 보이게).
//
// Phase 0 핫픽스: 스토어가 실제로 열리기 전까지 홈 첫 화면의 배너를 끈다. 코드와 문구는
// 그대로 남아 있어 스토어 오픈 당시 enabled만 true로 되돌리면 된다.
export const HOME_AD_BANNER = {
  enabled: false,
  badge: 'AD',
  sponsor: 'JOKBAL.L 스토어',
  title: '팀 유니폼·장비, 한 번에',
  subtitle: '조끼·매치볼·GPS 암밴드 — 팀 단위 주문 준비 중',
  ctaLabel: '미리 보기',
  imageUrl: '',
  href: '#/store',
  hideForPaidTeam: true,
};
