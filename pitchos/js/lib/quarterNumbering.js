// 기록의 쿼터 번호를 **시간 순서대로 이어 붙이는** 계산 — 순수 함수,
// `web/tests/quarterNumbering.test.js`에서 단위 테스트.
//
// 왜 필요한가
// -----------
// 워치 GPX는 경기 중 한 번에 하나씩 올라온다(하프타임에 끊고 다시 시작, 워치 배터리
// 교체, 여러 번 나눠 내보내기…). 예전에는 파일 하나가 세션 하나 + "1쿼터" 하나가 되어,
// 같은 경기의 기록 7개가 모두 `1쿼터`로 저장됐다. 그러면 기록 탭에서 어느 기록이
// 몇 번째 쿼터인지 알 수 없다.
//
// 그래서 같은 묶음(경기가 있으면 그 경기, 없으면 같은 날 개인 연습) 안의 세션을
// 시작 시각 순으로 세우고, 앞 세션이 쓴 쿼터 수만큼 번호를 밀어 1, 2, 3…을 잇는다.
// 한 세션이 쿼터 4개를 가지면 그 세션은 1~4, 다음 세션은 5~8이 된다.
//
// 순서가 뒤바뀐 업로드(늦게 시작한 기록을 먼저 올리고, 앞 기록을 나중에 올림)도
// 시작 시각으로 다시 세우므로 결과가 같다. 그래서 이미 저장된 행의 번호가 달라지면
// `renumberRows`가 바꿀 행과 안전한 적용 순서를 알려 준다.

/** DB의 `check (quarter between 1 and 20)`과 같은 상한(0001_init.sql). */
export const QUARTER_MAX = 20;

function epoch(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const parsed = Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareId(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * 세션 목록을 시작 시각 순으로 세워 각 세션의 첫 쿼터 번호를 정한다.
 *
 * @param {Array<{id:string, startedAt:string|number|Date, quarterCount:number}>} sessions
 *        이미 저장된 세션과 지금 올리는 세션을 함께 넣는다(저장된 세션은 쿼터 행이
 *        있는 것만).
 * @param {{maxQuarter?:number}} [options]
 * @returns {{assignments:Array<{id:string, count:number, first:number, last:number, overflow:boolean}>,
 *            total:number, overflow:boolean}}
 *          `total`은 이 묶음에서 마지막으로 쓴 쿼터 번호(= 경기의 쿼터 수).
 *          한 세션이 20쿼터를 넘겨 번호가 넘치면 그 세션부터 1번으로 새 묶음을 시작하고
 *          `overflow`로 알린다(DB 상한 때문에 번호를 더 밀 수 없다).
 */
export function planQuarterNumbers(sessions, { maxQuarter = QUARTER_MAX } = {}) {
  const limit = Math.max(1, Math.round(Number(maxQuarter)) || QUARTER_MAX);
  const rows = (Array.isArray(sessions) ? sessions : [])
    .filter((row) => row && row.id)
    .map((row) => ({
      id: String(row.id),
      startedAt: epoch(row.startedAt),
      count: Math.max(1, Math.min(limit, Math.round(Number(row.quarterCount)) || 1)),
    }))
    .sort((a, b) => a.startedAt - b.startedAt || compareId(a.id, b.id));

  let next = 1;
  let overflow = false;
  const assignments = rows.map((row) => {
    let first = next;
    if (first + row.count - 1 > limit) {
      // 번호가 20을 넘으면 이 세션부터 1번으로 다시 센다.
      first = 1;
      overflow = true;
    }
    next = first + row.count;
    return { id: row.id, count: row.count, first, last: first + row.count - 1, overflow };
  });

  const total = assignments.length ? Math.min(limit, Math.max(...assignments.map((row) => row.last))) : 0;
  return { assignments, total, overflow };
}

/** 세션 하나의 배정 결과. 없으면 null. */
export function assignmentFor(assignments, sessionId) {
  const id = String(sessionId);
  return (assignments || []).find((row) => row.id === id) || null;
}

/**
 * 저장된 쿼터 행(`{id, session_id, quarter}`)에 새 번호를 매긴다.
 *
 * 같은 세션 안에는 `unique (session_id, quarter)`가 걸려 있어, 번호를 올릴 때는 큰
 * 번호부터, 내릴 때는 작은 번호부터 바꿔야 중간에 부딪히지 않는다. 그래서 바꿀 행을
 * **적용해도 안전한 순서**로 돌려준다(세션끼리는 unique가 따로라 서로 영향 없음).
 *
 * @param {Array<{id:string, session_id:string, quarter:number}>} rows
 * @param {Array<{id:string, first:number, count:number}>} assignments `planQuarterNumbers` 결과
 * @returns {Array<{id:string, sessionId:string, from:number, to:number}>}
 */
export function renumberRows(rows, assignments) {
  const bySession = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !row.id || !row.session_id) continue;
    if (!bySession.has(row.session_id)) bySession.set(row.session_id, []);
    bySession.get(row.session_id).push(row);
  }

  const changes = [];
  for (const [sessionId, list] of bySession) {
    const plan = assignmentFor(assignments, sessionId);
    if (!plan) continue;
    const ordered = [...list].sort(
      (a, b) => Number(a.quarter) - Number(b.quarter) || compareId(String(a.id), String(b.id)),
    );
    // 행이 빠져 있어도 남은 행의 상대 순서를 지켜 1..N 안에서 이어 붙인다.
    const moved = [];
    ordered.forEach((row, index) => {
      const to = plan.first + index;
      if (to !== Number(row.quarter)) moved.push({ id: row.id, sessionId, from: Number(row.quarter), to });
    });
    if (!moved.length) continue;
    const up = moved.every((change) => change.to > change.from);
    changes.push(...(up ? moved.sort((a, b) => b.from - a.from) : moved.sort((a, b) => a.from - b.from)));
  }
  return changes;
}

/**
 * 기록 묶음의 날짜 경계(Asia/Seoul). 경기 없이 올린 개인 연습은 같은 날 기록끼리
 * 쿼터 번호를 잇는다.
 * @returns {{start:string, end:string}} ISO 시각(끝은 다음 날 00:00, 포함하지 않음)
 */
export function kstDayRange(value) {
  const ms = epoch(value);
  const offset = 9 * 60 * 60 * 1000; // 한국은 서머타임이 없다.
  const startShifted = Math.floor((ms + offset) / 86_400_000) * 86_400_000;
  return {
    start: new Date(startShifted - offset).toISOString(),
    end: new Date(startShifted + 86_400_000 - offset).toISOString(),
  };
}
