// 홈 화면의 순서와 그 안에 들어가는 목록을 만드는 순수 로직.
//
// web-0.12.0에서 홈은 네 구역으로 고정됐다(2026-12-14 요청):
//   ① 다가오는 경기 — 자체전은 '내 경기'로 강조
//   ② 다른 팀 매치 결과
//   ③ 게시판 요약보기
//   ④ 스토어
// 라인업·지난경기·구장은 홈에서 빠져 팀 상세의 탭으로 갔다. 여기서는 화면이
// 그리는 순서(HOME_SECTIONS)와, 서버에서 받은 목록을 그 구역에 맞게 자르는
// 계산만 한다 — DOM·네트워크가 없어 web/tests/homeFeed.test.js가 그대로 검증한다.

/** 홈 구역의 순서(위 → 아래). 화면과 테스트가 같은 값을 본다. */
export const HOME_SECTIONS = [
  { id: 'upcoming', title: '다가오는 경기', note: '내 경기 우선' },
  { id: 'others', title: '다른 팀 매치 결과', note: '내 다른 팀의 지난 경기' },
  { id: 'board', title: '게시판 요약보기', note: '모집 · 매칭 · 자유' },
  { id: 'store', title: '스토어', note: '팀 장비' },
];

/** 다가오는 경기로 볼 시간 여유 — 시작 2시간 전까지는 아직 '다가오는' 경기다. */
export const UPCOMING_GRACE_MS = 2 * 3_600_000;

function kickoffMs(match) {
  const value = new Date(match?.kickoff_at || 0).getTime();
  return Number.isFinite(value) ? value : 0;
}

/** 팀 연습 / 자체전 / 매칭. lib/…가 아니라 여기 두는 이유는 홈이 유일한 소비자여서. */
export function isScrimmageMatch(match) {
  return match?.kind !== 'practice' && match?.match_type === 'scrimmage';
}

export function matchKindLabel(match) {
  if (!match || match.kind === 'practice') return '팀 연습';
  return match.match_type === 'scrimmage' ? '자체전' : '매칭';
}

/**
 * '내 경기' 강조 대상인가.
 * 자체전은 우리 팀끼리 뛰는 경기라 홈에서 내 경기로 세운다. 매칭(다른 팀과의
 * 경기)은 참석 투표를 한 경우에만 내 경기로 본다 — 투표하지 않은 경기까지
 * 내 경기라고 하면 강조가 의미를 잃는다.
 *
 * @param {object} match
 * @param {Array<{user_id:string,status:string}>} [rsvps] 이 경기의 참석 투표 행
 * @param {string} [userId] 로그인한 사람
 */
export function isMyMatch(match, rsvps = [], userId = null) {
  if (!match) return false;
  if (isScrimmageMatch(match)) return true;
  const mine = (rsvps || []).find((row) => row.user_id && row.user_id === userId);
  return Boolean(mine && (mine.status === 'going' || mine.status === 'late'));
}

/**
 * 히어로 카드에 붙는 '내 경기' 알약(강조 대상이 아니면 null).
 * 종류(자체전·매칭)는 바로 옆 칩이 알려 주므로 알약은 두 글자만 쓴다 — 좁은 폰에서
 * 히어로 상단 줄이 넘치지 않게.
 */
export function myMatchBadge(match, rsvps = [], userId = null) {
  if (!isMyMatch(match, rsvps, userId)) return null;
  return '내 경기';
}

/**
 * 일정 목록을 다가오는 경기 / 지난 경기로 가른다.
 * 다가오는 경기는 시작 시각이 가까운 순, 지난 경기는 최근 순으로 정렬한다.
 * '내 경기'(자체전)가 있으면 다가오는 목록의 맨 앞으로 올린다 — 홈의 첫 카드가 된다.
 */
export function splitMatches(matches = [], now = Date.now(), { isMine = () => false } = {}) {
  const upcoming = [];
  const past = [];
  for (const match of matches) {
    const at = kickoffMs(match);
    if (match?.status === 'scheduled' && at > now - UPCOMING_GRACE_MS) upcoming.push(match);
    else past.push(match);
  }
  upcoming.sort((a, b) => kickoffMs(a) - kickoffMs(b));
  // 안정 정렬: 자체전(내 경기)만 앞으로, 같은 무리 안에서는 시각 순서를 지킨다.
  const mine = upcoming.filter((match) => isMine(match));
  const rest = upcoming.filter((match) => !isMine(match));
  past.sort((a, b) => kickoffMs(b) - kickoffMs(a));
  return { upcoming: [...mine, ...rest], past };
}

/**
 * '다른 팀 매치 결과' — 지금 고른 팀이 아닌, 내가 가입한 다른 팀의 지난 경기.
 * 팀별로 받은 경기 목록을 한 줄 목록으로 합치고 최근 순으로 자른다.
 *
 * @param {object} input
 * @param {Array<{id:string,name:string}>} input.teams 내가 가입한 팀
 * @param {string} input.currentTeamId 지금 화면이 보고 있는 팀
 * @param {Map<string, Array<object>>|object} input.matchesByTeam 팀 id → 경기 목록
 * @param {number} [input.now]
 * @param {number} [input.limit]
 */
export function otherTeamResults({ teams = [], currentTeamId = null, matchesByTeam = new Map(), now = Date.now(), limit = 4 } = {}) {
  const lookup = matchesByTeam instanceof Map ? (id) => matchesByTeam.get(id) || [] : (id) => matchesByTeam[id] || [];
  const rows = [];
  for (const team of teams) {
    if (!team || team.id === currentTeamId) continue;
    for (const match of lookup(team.id)) {
      if (!match) continue;
      const at = kickoffMs(match);
      if (match.status === 'scheduled' && at > now - UPCOMING_GRACE_MS) continue;
      rows.push({ team, match });
    }
  }
  rows.sort((a, b) => kickoffMs(b.match) - kickoffMs(a.match));
  return rows.slice(0, Math.max(0, limit));
}

/** 결과 알약 문구 — 취소된 경기는 결과가 아니다. */
export function resultBadge(match) {
  if (match?.status === 'canceled') return { text: '취소', tone: 'bad' };
  if (match?.status === 'live') return { text: '진행 중', tone: 'primary' };
  return { text: '완료', tone: 'muted' };
}

/**
 * 홈 '다른 팀 매치 결과' 구역을 어떻게 그릴지 — 첫 화면에 큰 빈 카드를 남기지 않는다.
 *   · list      결과가 있으면 목록
 *   · slim-add  결과도 없고 다른 팀도 없을 때만 슬림 1줄 `+ 팀 추가` 링크
 *   · hidden    다른 팀은 있는데 지난 경기가 아직 없으면 구역을 통째로 숨긴다
 */
export function otherResultsMode({ rows = [], teams = [], currentTeamId = null } = {}) {
  if ((rows || []).length) return 'list';
  const hasOtherTeam = (teams || []).some((team) => team && team.id !== currentTeamId);
  return hasOtherTeam ? 'hidden' : 'slim-add';
}

const CATEGORY_LABEL = { match: '매칭', transfer: '양도' };

export function boardCategoryLabel(category) {
  return CATEGORY_LABEL[category] || '자유';
}

/** 지난 시간을 짧게: 방금 · 12분 · 3시간 · 2일 · 12.13 */
export function relativeAge(value, now = Date.now()) {
  const at = new Date(value || 0).getTime();
  if (!Number.isFinite(at) || at <= 0) return '';
  const diff = Math.max(0, now - at);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}일`;
  const date = new Date(at);
  return `${date.getMonth() + 1}.${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * 게시판 요약 — 최근 글 몇 개만. 제목·분류·지역·경과 시간만 남긴다.
 * 목록을 못 받았을 때(서버 오류·아직 글 없음)는 빈 배열이고, 화면은 빈 상태를 그린다.
 */
export function boardSummaryRows(posts = [], { limit = 3, now = Date.now() } = {}) {
  return (posts || [])
    .filter((post) => post && post.title)
    .slice(0, Math.max(0, limit))
    .map((post) => ({
      id: post.id || null,
      title: String(post.title).trim(),
      category: post.category || null,
      categoryLabel: boardCategoryLabel(post.category),
      region: [post.region_sido, post.region_sigungu].filter(Boolean).join(' '),
      author: post.author_name || '팀원',
      age: relativeAge(post.created_at, now),
      post,
    }));
}
