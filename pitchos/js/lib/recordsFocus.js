// 기록 탭의 경기 선택 계산 — 순수 로직.
//
// 기록 탭 첫 화면은 대시보드다. 맨 위 한 줄짜리 경기 선택 바가 지금 보고 있는
// 경기를 알려 주고, 누르면 경기 목록(바텀 시트)이 열린다. 등록된 경기에 없는
// 경기(플랩·용병·직접 입력)도 기록할 수 있어야 하므로, 그 경우는 경기 대신
// **경기 종류 이름표**(player_sessions.match_label)로 묶는다.
// 화면(views/records.js)은 여기서 만든 목록·이름표만 그린다.

/** 등록된 경기가 아닐 때 고를 수 있는 종류. 기타만 직접 입력할 수 있다. */
export const PRACTICE_KINDS = [
  { id: 'flap', label: '플랩', hint: '플랩풋볼에서 잡은 경기' },
  { id: 'mercenary', label: '용병', hint: '다른 팀에 용병으로 뛴 경기' },
  { id: 'custom', label: '기타', hint: '이름을 직접 입력' },
];

/** 이름표 길이 — 카드 한 줄에 들어가는 만큼만. */
export const LABEL_MAX = 24;

export function normalizeLabel(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, LABEL_MAX);
}

/**
 * 고른 종류를 저장할 이름표로 바꾼다. 기타는 입력값을 다듬고, 비어 있으면 null.
 * @param {string} kindId PRACTICE_KINDS의 id
 * @param {string} [custom] 기타일 때 입력한 이름
 */
export function practiceLabel(kindId, custom = '') {
  const kind = PRACTICE_KINDS.find((item) => item.id === kindId);
  if (!kind) return null;
  if (kind.id !== 'custom') return kind.label;
  const text = normalizeLabel(custom);
  return text || null;
}

function kickoffMs(match) {
  const value = new Date(match?.kickoff_at || 0).getTime();
  return Number.isFinite(value) ? value : 0;
}

/**
 * 선택지로 세울 경기 — 다가오는 경기가 위, 그 다음 최근 지난 경기.
 * 취소된 경기는 고를 이유가 없어 뺀다. 같은 경기가 두 번 들어와도 한 번만.
 *
 * @param {Array<object>} matches 팀 경기 목록
 * @param {number} [now]
 * @param {number} [limit]
 */
export function pickerMatches(matches = [], now = Date.now(), { limit = 8 } = {}) {
  const seen = new Set();
  const rows = [];
  for (const match of matches || []) {
    if (!match || !match.id || seen.has(match.id)) continue;
    if (match.status === 'canceled') continue;
    seen.add(match.id);
    rows.push(match);
  }
  const upcoming = rows
    .filter((match) => match.status === 'scheduled' && kickoffMs(match) > now - 2 * 3_600_000)
    .sort((a, b) => kickoffMs(a) - kickoffMs(b));
  const past = rows
    .filter((match) => !upcoming.includes(match))
    .sort((a, b) => kickoffMs(b) - kickoffMs(a));
  return [...upcoming, ...past].slice(0, Math.max(0, limit));
}

/**
 * 경기 한 줄의 표시용 제목·종류. 제목이 종류와 같으면(`자체전` 경기의 제목
 * `자체전`) 태그를 겹쳐 붙이지 않는다 — 화면에 `자체전 [자체전]`이 두 번 나오지 않게.
 */
export function pickMeta(match) {
  const kind = !match || match.kind === 'practice' ? '팀 연습' : match.match_type === 'scrimmage' ? '자체전' : '매칭';
  const title = String(match?.title ?? '').trim() || kind;
  return { title, kind, showKind: title !== kind };
}

/**
 * 컴팩트 경기 선택 줄(1줄 바)에 들어갈 문구 — 지금 보고 있는 경기·이름표를 요약한다.
 * 날짜 같은 서식은 화면(records.js)이 붙이고, 여기서는 종류와 알약만 정한다.
 *
 * @returns {{ icon: string, title: string, kind: string|null,
 *             badge: {text:string, tone:string}|null, match: object|null }}
 */
export function selectionSummary(selection, matches = [], { fallbackTitle = '', now = Date.now() } = {}) {
  const sel = selection || {};
  if (sel.kind === 'label') {
    return { icon: 'flag', title: sel.label || '이름표', kind: '이름표', badge: null, match: null };
  }
  const match = sel.matchId ? (matches || []).find((item) => item && item.id === sel.matchId) || null : null;
  if (match) {
    const meta = pickMeta(match);
    return {
      icon: meta.kind === '팀 연습' ? 'calendar' : 'whistle',
      title: meta.title,
      kind: meta.showKind ? meta.kind : null,
      badge: pickerBadge(match, now),
      match,
    };
  }
  if (sel.kind === 'match') {
    return { icon: 'calendar', title: fallbackTitle || '경기 기록', kind: null, badge: null, match: null };
  }
  if (sel.kind === 'recent') {
    const label = normalizeLabel(sel.label);
    if (label) return { icon: 'flag', title: fallbackTitle || label, kind: '이름표', badge: null, match: null };
    return { icon: 'chart', title: fallbackTitle || '개인 연습', kind: null, badge: null, match: null };
  }
  return { icon: 'chart', title: fallbackTitle || '개인 연습', kind: null, badge: null, match: null };
}

/** 경기 선택 줄에 붙는 상태 알약. */
export function pickerBadge(match, now = Date.now()) {
  if (!match) return null;
  const at = kickoffMs(match);
  if (match.status === 'scheduled' && at > now - 2 * 3_600_000) {
    const day = new Date(at);
    const today = new Date(now);
    const sameDay =
      day.getFullYear() === today.getFullYear() &&
      day.getMonth() === today.getMonth() &&
      day.getDate() === today.getDate();
    return { text: sameDay ? '오늘' : '예정', tone: 'primary' };
  }
  if (match.status === 'live') return { text: '진행 중', tone: 'primary' };
  return { text: '지난 경기', tone: 'muted' };
}

/**
 * 지금 보여 줄 기록을 고른다.
 *   · matchId가 있으면 그 경기의 내 세션
 *   · label이 있으면 그 이름표를 단 세션(플랩·용병·직접 입력)
 *   · 둘 다 없으면 **가장 최근 기록 있는 경기**의 세션 — 첫 진입 대시보드가
 *     최근 경기의 KPI를 바로 보여 주도록, 최근 세션이 속한 경기(없으면 그 이름표,
 *     경기·이름표가 둘 다 없으면 경기 없는 연습 기록)만 남긴다.
 *
 * @returns {{ kind: 'match'|'label'|'recent', rows: Array<object>,
 *             matchId: string|null, label: string|null, startedAt: string|null }}
 */
export function focusSessions(sessions = [], { matchId = null, label = null } = {}) {
  const rows = (sessions || []).filter(Boolean);
  if (matchId) {
    const mine = rows.filter((session) => session.match_id === matchId);
    return { kind: 'match', rows: mine, matchId, label: null, startedAt: mine[0]?.started_at || null };
  }
  const wanted = normalizeLabel(label);
  if (wanted) {
    const mine = rows.filter((session) => normalizeLabel(session.match_label) === wanted);
    return { kind: 'label', rows: mine, matchId: null, label: wanted, startedAt: mine[0]?.started_at || null };
  }
  const first = rows[0] || null;
  if (!first) return { kind: 'recent', rows: [], matchId: null, label: null, startedAt: null };
  if (first.match_id) {
    const mine = rows.filter((session) => session.match_id === first.match_id);
    return { kind: 'recent', rows: mine, matchId: first.match_id, label: null, startedAt: mine[0]?.started_at || null };
  }
  const firstLabel = normalizeLabel(first.match_label);
  if (firstLabel) {
    const mine = rows.filter((session) => !session.match_id && normalizeLabel(session.match_label) === firstLabel);
    return { kind: 'recent', rows: mine, matchId: null, label: firstLabel, startedAt: mine[0]?.started_at || null };
  }
  const mine = rows.filter((session) => !session.match_id && !normalizeLabel(session.match_label));
  return { kind: 'recent', rows: mine, matchId: null, label: null, startedAt: mine[0]?.started_at || null };
}

/** 세션 한 줄의 제목 — 경기 이름 > 이름표 > 개인 연습. */
export function sessionTitle(session, matchTitle = null) {
  if (matchTitle) return matchTitle;
  const label = normalizeLabel(session?.match_label);
  if (label) return label;
  return '개인 연습';
}
