// 하단 5탭 정의와 해시 라우트 해석.
//
// 탭은 **홈 · 팀 · 기록 · 게시판 · 마이**다(2026-12-14 요청으로 홈이 첫 탭, 팀이
// 두 번째). 게시판이 자기 탭을 가지고, 팀 탭 안에서 팀 목록 → 팀 상세(팀원·라인업·
// 지난경기·구장)로 들어간다. 예전 해시(#/board, #/match …)도 계속 열리도록 옛
// 경로를 새 탭으로 넘긴다 — 홈 화면에 저장된 북마크·뒤로 가기가 깨지지 않게.

export const TABS = [
  { id: 'home', label: '홈', icon: 'home' },
  { id: 'team', label: '팀', icon: 'team' },
  { id: 'records', label: '기록', icon: 'chart' },
  { id: 'board', label: '게시판', icon: 'board' },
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

/**
 * 팀 상세의 네 구역 — 홈에서 빠진 라인업·지난경기가 여기로 왔다.
 * `#/team`은 팀 목록, `#/team?seg=members`(또는 team=…)는 팀 상세다.
 */
export const TEAM_SEGMENTS = ['members', 'lineup', 'past', 'venues', 'dues'];

export const TEAM_SEGMENT_LABEL = {
  members: '팀원',
  lineup: '라인업',
  past: '지난경기',
  venues: '구장',
  dues: '회비',
};

export function boardSegment(value) {
  return BOARD_SEGMENTS.includes(value) ? value : BOARD_SEGMENTS[0];
}

export function teamSegment(value) {
  return TEAM_SEGMENTS.includes(value) ? value : TEAM_SEGMENTS[0];
}

export function tabById(id) {
  return TABS.find((tab) => tab.id === id) || null;
}

/**
 * `#/team?seg=board` 형태의 해시를 { tab, seg, team?, match?, label?, code? }로 푼다.
 * 모르는 경로는 홈 탭으로 떨어뜨린다(앱이 빈 화면을 그리지 않게).
 * team·match·label·code는 **있을 때만** 키가 붙는다(없는 화면과 구분하기 위해).
 */
export function parseRoute(hash) {
  const raw = String(hash ?? '').replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = decodeURIComponent(pathPart || '').replace(/\/+$/, '');
  let seg = null;
  let team = null;
  let match = null;
  let label = null;
  try {
    const params = new URLSearchParams(queryPart);
    seg = params.get('seg');
    team = params.get('team');
    match = params.get('match');
    label = params.get('label');
  } catch {
    seg = null;
  }

  const extras = {};
  if (team) extras.team = team;
  if (match) extras.match = match;
  if (label) extras.label = label;

  if (!path) return { tab: 'home', seg, ...extras };
  if (TAB_IDS.includes(path)) {
    // 게시판은 늘 세 구역 중 하나를 열어 둔다(빈 탭이 없게).
    if (path === 'board') return { tab: 'board', seg: boardSegment(seg), ...extras };
    // web-0.8.0의 팀 탭 안에 있던 매칭·양도(#/team?seg=board)는 게시판 탭으로.
    if (path === 'team' && seg === 'board') return { tab: 'board', seg: 'market', ...extras };
    return { tab: path, seg, ...extras };
  }
  // 1탭 초대 링크 — #/join/FPU4SY 로 들어오면 팀 탭에서 가입 시트가 코드와 함께 열린다.
  if (path.startsWith('join/') || path === 'join') {
    const code = path.slice('join/'.length).replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();
    return { tab: 'team', seg: 'members', code: code || null, ...extras };
  }
  const alias = TAB_ALIASES[path];
  if (typeof alias === 'string') return { tab: alias, seg, ...extras };
  if (alias) return { tab: alias.tab, seg: seg || alias.seg, ...extras };
  return { tab: 'home', seg, ...extras };
}

/** 새 해시 문자열. seg·team·match·label이 없으면 탭만. */
export function routeHash(tab, seg = null, extra = null) {
  const id = TAB_IDS.includes(tab) ? tab : 'home';
  const params = new URLSearchParams();
  if (seg) params.set('seg', String(seg));
  for (const key of ['team', 'match', 'label']) {
    if (extra && extra[key]) params.set(key, String(extra[key]));
  }
  const query = params.toString();
  return query ? `#/${id}?${query}` : `#/${id}`;
}
