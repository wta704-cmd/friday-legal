// 인원 모집(용병·팀원 구하기) 게시글의 순수 로직.
//
// 화면(views/board.js)과 API(api.js)는 여기 값만 쓴다. DOM·네트워크가 없어
// web/tests/recruit.test.js에서 그대로 검증한다.
//
// 카드에 실제로 보이는 순서(레츠고알레·플랩풋볼 벤치마크):
//   날짜·시간 → 구장 → 제목 → 인원 막대(n/m) → 레벨·포지션·회비 알약 → [참여 신청]

import { formatShortDate, formatTime, formatWon, toInt, isPastDate, todayInSeoul } from './board.js';

export const RECRUIT_SPORTS = [
  { value: 'futsal', label: '풋살', format: '5인제' },
  { value: 'soccer', label: '축구', format: '11인제' },
];

/** 포지션. ANY는 "무관". 알약 색은 레츠고알레 방식(FW 빨강·MF 파랑·DF 초록·GK 노랑). */
export const POSITIONS = [
  { value: 'ANY', label: '무관', tone: 'any' },
  { value: 'GK', label: 'GK', tone: 'gk' },
  { value: 'DF', label: 'DF', tone: 'df' },
  { value: 'MF', label: 'MF', tone: 'mf' },
  { value: 'FW', label: 'FW', tone: 'fw' },
];

export const LEVELS = [
  { value: 'any', label: '무관' },
  { value: 'rookie', label: '입문' },
  { value: 'beginner', label: '초급' },
  { value: 'intermediate', label: '중급' },
  { value: 'advanced', label: '상급' },
];

export const NEED_MIN = 1;
export const NEED_MAX = 30;
export const FEE_MAX = 1_000_000;
export const TITLE_MAX = 60;
export const NOTE_MAX = 600;

export function positionLabel(value) {
  return POSITIONS.find((item) => item.value === value)?.label || '무관';
}

export function positionTone(value) {
  return POSITIONS.find((item) => item.value === value)?.tone || 'any';
}

export function levelLabel(value) {
  return LEVELS.find((item) => item.value === value)?.label || '무관';
}

export function sportLabel(value) {
  return RECRUIT_SPORTS.find((item) => item.value === value)?.label || '풋살';
}

export function normalizePosition(value) {
  const upper = String(value || '').toUpperCase();
  return POSITIONS.some((item) => item.value === upper) ? upper : 'ANY';
}

export function normalizeLevel(value) {
  return LEVELS.some((item) => item.value === value) ? value : 'any';
}

/** ['MF','DF'] -> 'MF·DF', [] / ['ANY'] -> '무관' */
export function positionsLabel(list) {
  const values = (Array.isArray(list) ? list : [list]).map(normalizePosition).filter((v) => v !== 'ANY');
  const unique = [...new Set(values)];
  return unique.length ? unique.join('·') : '무관';
}

/** 회비. 0·비어 있음 = 무료. */
export function feeLabel(fee) {
  const amount = toInt(fee);
  if (amount === null || amount <= 0) return '무료';
  return formatWon(amount);
}

/** '12/14(토) 20:00' */
export function formatWhen(post = {}) {
  const date = formatShortDate(post.match_date);
  const time = formatTime(post.start_time);
  return [date, time].filter(Boolean).join(' ');
}

function seoulToday(now = new Date()) {
  return todayInSeoul(now);
}

function dayDiff(fromIso, toIso) {
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(fromIso || ''));
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(toIso || ''));
  if (!a || !b) return null;
  const one = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const two = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((two - one) / 86_400_000);
}

/** 모집 마감일까지 남은 표기: '오늘 마감' · '내일 마감' · 'D-3' · '마감 지남'. */
export function deadlineLabel(post = {}, now = new Date()) {
  const deadline = post.deadline || post.match_date;
  const diff = dayDiff(seoulToday(now), deadline);
  if (diff === null) return '';
  if (diff < 0) return '마감 지남';
  if (diff === 0) return '오늘 마감';
  if (diff === 1) return '내일 마감';
  return `D-${diff}`;
}

/** 경기 날짜 표기: 오늘 · 내일 · 12/14(토) */
export function matchDayLabel(post = {}, now = new Date()) {
  const diff = dayDiff(seoulToday(now), post.match_date);
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  return formatShortDate(post.match_date);
}

/** 인원: {joined, need, remain, percent(0~100)} */
export function headcount(post = {}) {
  const need = Math.max(1, toInt(post.need_count) ?? 1);
  const joined = Math.max(0, toInt(post.joined_count) ?? 0);
  return {
    joined,
    need,
    remain: Math.max(0, need - joined),
    percent: Math.min(100, Math.round((joined / need) * 100)),
  };
}

/**
 * 카드 상태 배지. 마감 > 정원 > 임박 > 모집중 순으로 하나만 고른다.
 * { key: 'closed'|'full'|'urgent'|'open', label }
 */
export function statusOf(post = {}, now = new Date()) {
  const deadline = post.deadline || post.match_date;
  if (post.status === 'closed') return { key: 'closed', label: '마감' };
  if (isPastDate(deadline, now)) return { key: 'closed', label: '마감' };
  const count = headcount(post);
  if (count.joined >= count.need) return { key: 'full', label: '정원 완료' };
  const diff = dayDiff(seoulToday(now), deadline);
  if (diff !== null && diff <= 1) return { key: 'urgent', label: '마감 임박' };
  return { key: 'open', label: '모집중' };
}

/** 제목이 비었을 때 채우는 자동 제목. */
export function buildRecruitTitle(draft = {}) {
  const venue = String(draft.venue || '').trim() || '풋살';
  // 제목은 짧게 — 카드에서 구장·시간이 따로 보이므로 제목에 또 넣지 않아도 된다.
  const need = toInt(draft.need);
  const head = need && need > 0 ? `${need}명` : '인원';
  const when = formatWhen({ match_date: draft.date, start_time: draft.time });
  return `${venue} ${head} 모집${when ? ` · ${when}` : ''}`.slice(0, TITLE_MAX);
}

/** 작성 시트 입력 → recruit_posts 행 */
export function buildRecruitPayload(draft = {}, { authorId } = {}) {
  const need = toInt(draft.need) ?? 1;
  const fee = toInt(draft.fee) ?? 0;
  const positions = Array.isArray(draft.positions) ? draft.positions.map(normalizePosition) : [normalizePosition(draft.positions)];
  const unique = [...new Set(positions)];
  return {
    author_id: authorId,
    sport: draft.sport === 'soccer' ? 'soccer' : 'futsal',
    region_sido: String(draft.sido || '').trim(),
    region_sigungu: String(draft.sigungu || '').trim(),
    match_date: String(draft.date || '').trim(),
    start_time: formatTime(draft.time) || '20:00',
    venue_name: String(draft.venue || '').trim(),
    venue_address: String(draft.address || '').trim(),
    title: String(draft.title || '').trim() || buildRecruitTitle(draft),
    note: String(draft.body || '').trim(),
    need_count: need,
    positions: unique.length ? unique : ['ANY'],
    level: normalizeLevel(draft.level),
    fee: fee > 0 ? fee : 0,
    contact_info: String(draft.contact || '').trim(),
    deadline: String(draft.deadline || draft.date || '').trim(),
  };
}

/** 작성 시트 검증. { ok, errors: {field: message} } */
export function validateRecruitDraft(draft = {}, { now = new Date() } = {}) {
  const errors = {};
  const sido = String(draft.sido || '').trim();
  const date = String(draft.date || '').trim();
  const deadline = String(draft.deadline || date).trim();
  const venue = String(draft.venue || '').trim();
  const need = toInt(draft.need);
  const fee = toInt(draft.fee);

  if (!sido) errors.sido = '시/도를 골라 주세요.';
  if (!date) errors.date = '경기 날짜를 골라 주세요.';
  else if (isPastDate(date, now)) errors.date = '지난 날짜입니다. 오늘 이후로 골라 주세요.';
  if (!formatTime(draft.time)) errors.time = '시작 시간을 골라 주세요.';
  if (!venue) errors.venue = '구장 이름을 입력해 주세요.';
  else if (venue.length > 60) errors.venue = '구장 이름은 60자까지입니다.';
  if (need === null) errors.need = '모집 인원을 입력해 주세요.';
  else if (need < NEED_MIN) errors.need = '모집 인원은 1명 이상이어야 합니다.';
  else if (need > NEED_MAX) errors.need = `모집 인원은 ${NEED_MAX}명까지입니다.`;
  if (deadline && date && dayDiff(date, deadline) > 0) errors.deadline = '모집 마감일은 경기 날짜보다 늦을 수 없습니다.';
  if (String(draft.title || '').trim().length > TITLE_MAX) errors.title = `제목은 ${TITLE_MAX}자까지입니다.`;
  if (String(draft.body || '').trim().length > NOTE_MAX) errors.body = `소개는 ${NOTE_MAX}자까지입니다.`;
  if (fee !== null && fee > FEE_MAX) errors.fee = '회비는 100만원까지 입력할 수 있습니다.';

  return { ok: Object.keys(errors).length === 0, errors };
}

// ---------------------------------------------------------------------------
// 목록 필터 · 정렬 · 상태
// ---------------------------------------------------------------------------

export const EMPTY_RECRUIT_FILTERS = { status: 'open', position: 'all' };

export function matchesRecruitFilters(post, filters = EMPTY_RECRUIT_FILTERS, now = new Date()) {
  if (!post) return false;
  const status = statusOf(post, now);
  if (filters.status === 'open' && status.key === 'closed') return false;
  if (filters.status === 'closed' && status.key !== 'closed') return false;
  if (filters.position && filters.position !== 'all') {
    const wanted = normalizePosition(filters.position);
    const list = (post.positions || []).map(normalizePosition);
    const open = list.includes('ANY') || list.length === 0;
    if (!open && !list.includes(wanted)) return false;
  }
  return true;
}

export function filterRecruits(posts = [], filters = EMPTY_RECRUIT_FILTERS, now = new Date()) {
  return posts.filter((post) => matchesRecruitFilters(post, filters, now));
}

/** 모집중 먼저(경기 날짜 가까운 순), 마감은 최근 글부터. */
export function sortRecruits(posts = [], now = new Date()) {
  return [...posts].sort((a, b) => {
    const closedA = statusOf(a, now).key === 'closed' ? 1 : 0;
    const closedB = statusOf(b, now).key === 'closed' ? 1 : 0;
    if (closedA !== closedB) return closedA - closedB;
    const whenA = `${a.match_date || ''}${formatTime(a.start_time)}`;
    const whenB = `${b.match_date || ''}${formatTime(b.start_time)}`;
    if (whenA !== whenB) return closedA ? (whenA < whenB ? 1 : -1) : whenA < whenB ? -1 : 1;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
}

/**
 * 카드 버튼 상태.
 *   mine    — 내가 만든 글        → [마감하기]
 *   joined  — 이미 신청함         → [신청 취소]
 *   closed  — 마감된 글           → 버튼 없음
 *   full    — 정원이 참             → 버튼 없음
 *   open    — 신청할 수 있음       → [참여 신청]
 */
export function recruitAction(post = {}, { userId = null, now = new Date() } = {}) {
  if (post.author_id && userId && post.author_id === userId) return { state: 'mine', label: post.status === 'closed' ? '다시 열기' : '마감하기' };
  const status = statusOf(post, now);
  if (post.joined_by_me || post.joinedByMe) return { state: 'joined', label: '신청 취소' };
  if (status.key === 'closed') return { state: 'closed', label: '마감' };
  if (status.key === 'full') return { state: 'full', label: '정원 완료' };
  return { state: 'open', label: '참여 신청' };
}

/** 마감 글을 목록에 남길지. 내가 쓴 마감 글은 언제나 보인다. */
export function visibleRecruits(posts = [], { userId = null, includeClosed = false, now = new Date() } = {}) {
  const base = includeClosed ? posts : posts.filter((post) => statusOf(post, now).key !== 'closed' || post.author_id === userId);
  return sortRecruits(base, now);
}

/** 카드 아래 알약들: [레벨][포지션][회비]. 포지션 알약 색은 값 하나일 때만 칠한다. */
export function recruitChips(post = {}) {
  const list = [
    ...new Set((Array.isArray(post.positions) ? post.positions : [post.positions]).map(normalizePosition)),
  ].filter((value) => value !== 'ANY');
  return [
    { kind: 'level', label: levelLabel(post.level), tone: 'level' },
    { kind: 'pos', label: positionsLabel(post.positions), tone: list.length === 1 ? positionTone(list[0]) : 'any' },
    { kind: 'fee', label: feeLabel(post.fee), tone: 'fee' },
  ];
}
