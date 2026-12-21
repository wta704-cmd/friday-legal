// 경기 리뷰(match_reviews) · 칭찬 카드(match_praises) — 화면이 쓰는 순수 규칙.
//
// DB(0031)는 권한을 최종 판단하고, 이 모듈은 입력을 다듬고 검증하며 목록을 보드 모양으로
// 정리한다. DOM을 만지지 않아 Node 테스트에서 그대로 불러 쓸 수 있다.

export const REVIEW_RATING_MIN = 1;
export const REVIEW_RATING_MAX = 5;
export const REVIEW_COMMENT_MAX = 120;
export const PRAISE_NOTE_MAX = 60;

/** 칭찬 배지 6종 — DB의 match_praises_badge_check와 같은 id를 쓴다. */
export const PRAISE_BADGES = [
  { id: 'pass_master', label: '패스 장인', hint: '한 번에 꿰뚫는 패스', iconName: 'link' },
  { id: 'infinite_stamina', label: '무한 체력', hint: '지치지 않는 엔진', iconName: 'activity' },
  { id: 'finisher', label: '결정력 최고', hint: '기회를 놓치지 않는 마무리', iconName: 'flag' },
  { id: 'rock_defense', label: '든든한 수비', hint: '뚫리지 않는 벽', iconName: 'shield' },
  { id: 'mood_maker', label: '분위기 메이커', hint: '팀을 웃게 하는 에너지', iconName: 'sparkles' },
  { id: 'manner_king', label: '매너 킹', hint: '깔끔한 플레이와 배려', iconName: 'heart' },
];

export const PRAISE_BADGE_IDS = PRAISE_BADGES.map((item) => item.id);

export function praiseBadge(id) {
  return PRAISE_BADGES.find((item) => item.id === id) || null;
}

export function praiseLabel(id) {
  return praiseBadge(id)?.label || '칭찬 카드';
}

/** 한 줄 의견을 다듬는다 — 줄바꿈·연속 공백을 한 칸으로, 앞뒤 공백 제거, 길이 제한. */
export function normalizeReviewComment(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, REVIEW_COMMENT_MAX);
}

/**
 * 별점(1~5 정수)과 한 줄 의견 검증. 의견은 비워 둘 수 있다(별점만 남기는 빠른 리뷰).
 * @returns {{ ok: true, value: { rating: number, comment: string } } | { ok: false, code: string, message: string }}
 */
export function validateReview({ rating, comment = '' } = {}) {
  const value = Number(rating);
  if (!Number.isInteger(value) || value < REVIEW_RATING_MIN || value > REVIEW_RATING_MAX) {
    return { ok: false, code: 'rating', message: '별점을 1~5개 중에서 골라 주세요.' };
  }
  return { ok: true, value: { rating: value, comment: normalizeReviewComment(comment) } };
}

/** 짧은 칭찬 한마디를 다듬는다. */
export function normalizePraiseNote(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PRAISE_NOTE_MAX);
}

/**
 * 칭찬 카드 보내기 검증 — 받는 사람·배지·한마디·본인 여부.
 * @returns {{ ok: true, value: { toUserId: string, badge: string, note: string } } | { ok: false, code: string, message: string }}
 */
export function validatePraise({ toUserId, badge, note = '', selfId = null } = {}) {
  if (!toUserId) return { ok: false, code: 'to', message: '칭찬할 팀원을 골라 주세요.' };
  if (selfId && toUserId === selfId) return { ok: false, code: 'self', message: '본인에게는 보낼 수 없어요.' };
  if (!PRAISE_BADGE_IDS.includes(badge)) return { ok: false, code: 'badge', message: '칭찬 배지를 골라 주세요.' };
  return { ok: true, value: { toUserId, badge, note: normalizePraiseNote(note) } };
}

/** 별점 평균(0이면 아직 리뷰 없음). */
export function averageRating(rows) {
  const list = (rows || [])
    .map((row) => Number(row?.rating))
    .filter((n) => Number.isFinite(n) && n >= REVIEW_RATING_MIN && n <= REVIEW_RATING_MAX);
  if (!list.length) return 0;
  return list.reduce((sum, n) => sum + n, 0) / list.length;
}

export function formatAverage(average) {
  return average > 0 ? average.toFixed(1) : '';
}

/** 리뷰 요약 — 개수·평균·평균 글자. */
export function reviewSummary(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const average = averageRating(list);
  return { count: list.length, average, averageText: formatAverage(average) };
}

/** 최근에 고친 것부터. 같은 시각이면 id로 안정 정렬(화면이 깜빡이지 않게). */
export function sortReviews(rows) {
  const time = (row) => {
    const value = Date.parse(row?.updated_at || row?.created_at || '');
    return Number.isFinite(value) ? value : 0;
  };
  return [...(rows || [])].sort((a, b) => {
    const diff = time(b) - time(a);
    if (diff !== 0) return diff;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
}

/** 이 리뷰가 지금 나에게 보이는가 — DB RLS와 같은 규칙(화면 테스트·목 데이터용). */
export function canSeeReview(row, { userId = null, isStaff = false } = {}) {
  if (!row) return false;
  if (!row.staff_only) return true;
  if (isStaff) return true;
  return Boolean(userId) && row.user_id === userId;
}

/**
 * 칭찬 누적 요약(RPC my_praise_summary / my_match_praises 행)을 6칸 보드로.
 * 받지 못한 배지도 0으로 남겨 "6종 중 무엇을 받았나"를 한눈에 보게 한다.
 */
export function buildPraiseBoard(summaryRows) {
  const byBadge = new Map();
  for (const row of summaryRows || []) {
    if (row?.badge) byBadge.set(row.badge, row);
  }
  return PRAISE_BADGES.map((badge) => {
    const row = byBadge.get(badge.id) || null;
    return {
      ...badge,
      count: Number(row?.praise_count) || 0,
      latestNote: String(row?.latest_note || '').trim(),
      latestAt: row?.latest_at || null,
      matchCount: Number(row?.match_count) || 0,
      lastMatchId: row?.last_match_id || null,
    };
  });
}

/** 받은 칭찬 카드 총 개수. */
export function praiseTotal(summaryRows) {
  return (summaryRows || []).reduce((sum, row) => sum + (Number(row?.praise_count) || 0), 0);
}

/** 보냄 표시용 키 — 받는 사람 + 배지. */
export function sentPraiseKey(toUserId, badge) {
  return `${toUserId}|${badge}`;
}

/** 내가 보낸 카드 목록을 빠르게 찾는 Set. */
export function sentPraiseSet(rows) {
  return new Set((rows || []).filter((row) => row?.to_user_id && row?.badge).map((row) => sentPraiseKey(row.to_user_id, row.badge)));
}

/**
 * 칭찬 카드를 보낼 수 있는 사람 — 지금 팀의 활동 중(active)인 팀원 중 나를 뺀 사람.
 * 나간 팀원(left)·초대 중(invited)은 서버(send_praise)도 거부하므로 여기서도 뺀다.
 */
export function praiseRecipients(members, selfId) {
  const seen = new Set();
  const out = [];
  for (const row of members || []) {
    const id = row?.user_id;
    if (!id || id === selfId || seen.has(id)) continue;
    if (row.status && row.status !== 'active') continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}
