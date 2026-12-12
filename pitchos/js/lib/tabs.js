// 하단 5탭 정의와 해시 라우트 해석.
//
// 탭은 경기 · 기록 · 게시판 · 팀 · 마이다. 게시판이 팀 탭 안에서 나와 자기 탭을
// 가진다(인원 모집 · 매칭·양도 · 자유). 예전 해시(#/board, #/match …)도 계속 열리도록
// 옛 경로를 새 탭으로 넘긴다 — 홈 화면에 저장된 북마크·뒤로 가기가 깨지지 않게.

export const TABS = [
  { id: 'home', label: '경기', icon: 'ball' },
  { id: 'records', label: '기록', icon: 'chart' },
  { id: 'board', label: '게시판', icon: 'board' },
  { id: 'team', label: '팀', icon: 'team' },
  { id: 'my', label: '마이', icon: 'user' },
];

export const TAB_IDS = TABS.map((tab) => tab.id);

/** 옛 경로 → 새 탭(+열 구역). 값이 문자열이면 탭만 바꾼다. */
export const TAB_ALIASES = {
  match: 'home',
  matches: 'home',
  schedule: 'home',
  posts: { tab: 'board', seg: 'recruit' },
  post: { tab: 'board', seg: 'recruit' },
  recruit: { tab: 'board', seg: 'recruit' },
  recruits: { tab: 'board', seg: 'recruit' },
  pitch: { tab: 'team', seg: 'venues' },
  pitches: { tab: 'team', seg: 'venues' },
  venues: { tab: 'team', seg: 'venues' },
  venue: { tab: 'team', seg: 'venues' },
  profile: 'my',
  settings: 'my',
};

/** 게시판 탭의 세 구역. 모르는 값은 첫 구역으로. */
export const BOARD_SEGMENTS = ['recruit', 'market', 'free'];

export function boardSegment(value) {
  return BOARD_SEGMENTS.includes(value) ? value : BOARD_SEGMENTS[0];
}

export function tabById(id) {
  return TABS.find((tab) => tab.id === id) || null;
}

/**
 * `#/team?seg=board` 형태의 해시를 { tab, seg }로 푼다.
 * 모르는 경로는 홈 탭으로 떨어뜨린다(앱이 빈 화면을 그리지 않게).
 */
export function parseRoute(hash) {
  const raw = String(hash ?? '').replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = decodeURIComponent(pathPart || '').replace(/\/+$/, '');
  let seg = null;
  try {
    seg = new URLSearchParams(queryPart).get('seg');
  } catch {
    seg = null;
  }

  if (!path) return { tab: 'home', seg };
  if (TAB_IDS.includes(path)) {
    // 게시판은 늘 세 구역 중 하나를 열어 둔다(빈 탭이 없게).
    if (path === 'board') return { tab: 'board', seg: boardSegment(seg) };
    // web-0.8.0의 팀 탭 안에 있던 매칭·양도(#/team?seg=board)는 게시판 탭으로.
    if (path === 'team' && seg === 'board') return { tab: 'board', seg: 'market' };
    return { tab: path, seg };
  }
  // 1탭 초대 링크 — #/join/FPU4SY 로 들어오면 팀 탭에서 가입 시트가 코드와 함께 열린다.
  if (path.startsWith('join/') || path === 'join') {
    const code = path.slice('join/'.length).replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();
    return { tab: 'team', seg: 'members', code: code || null };
  }
  const alias = TAB_ALIASES[path];
  if (typeof alias === 'string') return { tab: alias, seg };
  if (alias) return { tab: alias.tab, seg: seg || alias.seg };
  return { tab: 'home', seg };
}

/** 새 해시 문자열. seg가 없으면 탭만. */
export function routeHash(tab, seg = null) {
  const id = TAB_IDS.includes(tab) ? tab : 'home';
  return seg ? `#/${id}?seg=${encodeURIComponent(seg)}` : `#/${id}`;
}
