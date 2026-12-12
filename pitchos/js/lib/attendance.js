// 팀원 월간 출석 계산 — 경기(일정)와 참석 투표(rsvp) 행에서 팀원 한 명의
// "이번 달 4/4회 · 출석률"을 만든다. 화면(팀원 자세히 보기)에서만 부른다.
//
// 기준: 이번 달(Asia/Seoul)에 킥오프가 지난 경기 중, 그 사람이 참석·지각으로
// 응답한 경기를 출석으로 센다. 아직 오지 않은 경기와 취소된 경기는 분모에서 뺀다.

const KST_OFFSET_MS = 9 * 3_600_000;
const ATTEND_STATUSES = new Set(['going', 'late']);

/** ISO 시각 → Asia/Seoul 기준 { year, month, key }. */
export function kstMonthOf(value) {
  const time =
    value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const d = new Date(time + KST_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  return { year, month, key: `${year}-${String(month).padStart(2, '0')}` };
}

/** 생년 → 만 나이. 값이 없으면 null. */
export function ageFromBirthYear(birthYear, now = Date.now()) {
  const year = Number(birthYear);
  if (!Number.isFinite(year) || year < 1900) return null;
  const current = new Date(now).getFullYear();
  const age = current - year;
  return age >= 0 && age < 130 ? age : null;
}

/**
 * @param {object}   args
 * @param {Array}    args.matches   [{ id, kickoff_at, status }]
 * @param {Map|object} args.rsvps   matchId → [{ user_id, status }]
 * @param {string}   args.userId
 * @param {number}   [args.now]
 * @param {string}   [args.month]   'YYYY-MM' (기본: now의 이번 달)
 */
export function monthlyAttendance({ matches = [], rsvps = new Map(), userId, now = Date.now(), month = null } = {}) {
  const target = month || kstMonthOf(now)?.key || null;
  const lookup = (matchId) => {
    if (rsvps instanceof Map) return rsvps.get(matchId) || [];
    return rsvps?.[matchId] || [];
  };

  const logs = [];
  let attended = 0;
  let total = 0;

  for (const match of matches) {
    const kickoff = Date.parse(match?.kickoff_at);
    if (!Number.isFinite(kickoff)) continue;
    if (match.status === 'canceled' || match.status === 'cancelled') continue;
    const monthKey = kstMonthOf(kickoff)?.key;
    if (target && monthKey !== target) continue;
    if (kickoff > now) continue; // 아직 오지 않은 경기는 분모에서 뺀다

    total += 1;
    const mine = lookup(match.id).find((row) => row?.user_id === userId);
    const status = mine?.status || 'no_response';
    const here = ATTEND_STATUSES.has(status);
    if (here) attended += 1;
    logs.push({
      matchId: match.id,
      kickoff_at: match.kickoff_at,
      title: match.title || null,
      status,
      attended: here,
    });
  }

  logs.sort((a, b) => Date.parse(b.kickoff_at) - Date.parse(a.kickoff_at));
  const rate = total ? Math.round((attended / total) * 100) : null;
  return { month: target, total, attended, rate, logs };
}
