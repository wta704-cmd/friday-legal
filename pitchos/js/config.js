// JOKBAL.L web client configuration.
//
// Only the Supabase URL and the *anon* key belong here: both are shipped to the
// browser by design and every table is protected by RLS. Admin/secret keys and
// the database password must never appear in this directory (see
// docs/SECURITY_CHECKLIST.md).

export const SUPABASE_URL = 'https://zsmoaipnnsqiwvqninzw.supabase.co';

export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpzbW9haXBubnNxaXd2cW5pbnp3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyODM0NDYsImV4cCI6MjExMDg1OTQ0Nn0.oxM9y16vkSHwUjrguzm_68lW9__2cLARoN3HwZp66Js';

export const APP_VERSION = 'web-0.11.0';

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
export const KAKAO_JS_KEY = '';
