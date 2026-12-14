// 기록 탭의 '어떤 경기를 선택하시겠습니까?' 계산 — 순수 로직.
//
// 기록 탭에 들어오면 먼저 내가 등록된 경기 중 어느 경기의 기록을 볼지 고른다.
// 등록된 경기에 없는 경기(플랩·용병·직접 입력)도 기록할 수 있어야 하므로, 그
// 경우는 경기 대신 **경기 종류 이름표**(player_sessions.match_label)로 묶는다.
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
 *   · 둘 다 없으면 지금처럼 가장 최근 세션의 경기(경기가 없으면 같은 날 연습)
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
  return {
    kind: 'recent',
    rows,
    matchId: first?.match_id || null,
    label: first?.match_id ? null : normalizeLabel(first?.match_label) || null,
    startedAt: first?.started_at || null,
  };
}

/** 세션 한 줄의 제목 — 경기 이름 > 이름표 > 개인 연습. */
export function sessionTitle(session, matchTitle = null) {
  if (matchTitle) return matchTitle;
  const label = normalizeLabel(session?.match_label);
  if (label) return label;
  return '개인 연습';
}
