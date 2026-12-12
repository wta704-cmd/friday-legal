// 라인업 공개 시각 — "경기 시작 10분 전에 공개" 규칙의 순수 판정.
//
// 2026-12-12 요청: 팀원(일반 선수)은 경기 시작 10분 전까지 실제 라인업을 볼 수
// 없고, 운영진(회장·부회장·주장·코치·서기)은 미리 보고 고칠 수 있어야 한다.
// 플랩풋볼이 매치 시작 60분 전에 팀(조끼 색)을 공개하는 것과 같은 "경기 직전
// 공개" 장치인데, JOKBAL.L은 우리 팀 로테이션이므로 10분으로 정했다.
//
// 판정만 여기서 하고(DOM·네트워크 없음), 화면은 이 결과로 잠금 카드/명단을
// 고른다. 테스트: web/tests/lineupReveal.test.js
//
//   · now >= kickoff_at - 10분  → 공개
//   · 그 전                     → 잠금 (남은 시간 계산)
//   · 운영진                    → 항상 공개(미리보기·수정)
//   · 수동 공개(0022)           → revealMode 'now' 또는 revealedAt 값이 있으면 공개
//   · kickoff_at을 읽을 수 없음 → 공개 (계산 근거가 없을 때 화면을 막지 않는다)

export const LINEUP_REVEAL_LEAD_MS = 10 * 60 * 1000;

function toMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

/** 공개 시각(ms) = 킥오프 - 10분. 킥오프를 읽을 수 없으면 null. */
export function lineupRevealAt(kickoffAt, leadMs = LINEUP_REVEAL_LEAD_MS) {
  const kickoff = toMs(kickoffAt);
  if (kickoff === null) return null;
  const lead = Number.isFinite(Number(leadMs)) ? Math.max(0, Number(leadMs)) : LINEUP_REVEAL_LEAD_MS;
  return kickoff - lead;
}

/**
 * @param {object} input
 * @param {string|number|Date} input.kickoffAt 경기 시작 시각(matches.kickoff_at)
 * @param {number} [input.now] 판정 기준 시각(ms). 테스트에서 고정한다.
 * @param {boolean} [input.canManage] 운영진이면 true — 항상 미리 볼 수 있다.
 * @param {string} [input.revealMode] 0022 matches.lineup_reveal_mode ('auto' | 'now')
 * @param {string|number|Date} [input.revealedAt] 0022 matches.lineup_revealed_at
 * @param {number} [input.leadMs] 공개 리드 타임(기본 10분)
 * @returns {{locked:boolean, reason:'manager'|'manual'|'time'|'unknown'|'locked',
 *   revealAt:number|null, kickoffMs:number|null, remainingMs:number, manual:boolean}}
 */
export function lineupReveal({
  kickoffAt = null,
  now = Date.now(),
  canManage = false,
  revealMode = 'auto',
  revealedAt = null,
  leadMs = LINEUP_REVEAL_LEAD_MS,
} = {}) {
  const kickoffMs = toMs(kickoffAt);
  const revealAt = lineupRevealAt(kickoffAt, leadMs);
  const manual = String(revealMode || '').trim().toLowerCase() === 'now' || toMs(revealedAt) !== null;
  const base = { revealAt, kickoffMs, remainingMs: 0, manual };

  if (canManage) return { ...base, locked: false, reason: 'manager' };
  if (manual) return { ...base, locked: false, reason: 'manual' };
  if (revealAt === null) return { ...base, locked: false, reason: 'unknown' };

  const remaining = revealAt - Number(now);
  if (!Number.isFinite(remaining) || remaining <= 0) return { ...base, locked: false, reason: 'time' };
  return { ...base, locked: true, reason: 'locked', remainingMs: remaining };
}

/** 남은 시간 → "19분 51초" / "2시간 41분 03초". 시계 시각과 헷갈리지 않게 한국어로 쓴다. */
export function countdownText(ms) {
  const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  // 이틀 뒤 경기까지 초를 세는 건 소음이라, 하루가 넘으면 분 단위로 낮춘다.
  if (days > 0) return `${days}일 ${hours}시간 ${minutes}분`;
  if (hours > 0) return `${hours}시간 ${minutes}분 ${pad(seconds)}초`;
  if (minutes > 0) return `${minutes}분 ${pad(seconds)}초`;
  return `${seconds}초`;
}

/**
 * 잠금 카드·운영진 배너의 한 줄 안내.
 *   locked   → "라인업은 경기 시작 10분 전에 공개됩니다"
 *   공개 후  → "라인업이 공개되었습니다"
 */
export function revealHeadline(state) {
  if (state?.locked) return '라인업은 경기 시작 10분 전에 공개됩니다';
  if (state?.reason === 'manual') return '라인업이 공개되었습니다';
  return '라인업';
}
