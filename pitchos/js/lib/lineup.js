// Lineup draft: spread the attending players over the quarters as evenly as
// possible, one goalkeeper per quarter when the roster has one, nobody twice in
// the same quarter. Pure function so the rules are unit tested.

export const PER_SIDE = { futsal: 5, soccer: 11 };

/**
 * @param {object} input
 * @param {number} input.quarterCount
 * @param {Array<{user_id: string, position?: string|null}>} input.players attending players
 * @param {number} [input.perSide] players on the pitch per quarter
 * @returns {Array<{user_id: string, quarter: number, position: string|null, is_starter: boolean}>}
 */
export function draftLineup({ quarterCount, players, perSide = 5 }) {
  const quarters = Math.max(1, Math.min(20, Number(quarterCount) || 4));
  const side = Math.max(1, Number(perSide) || 5);
  const pool = (players || [])
    .filter((player) => player && player.user_id)
    .map((player, index) => ({
      user_id: player.user_id,
      position: normalizePosition(player.position),
      index,
      played: 0,
    }));
  if (pool.length === 0) return [];

  const keepers = pool.filter((player) => player.position === 'GK');
  const outfield = pool.filter((player) => player.position !== 'GK');
  const rows = [];

  const byLoad = (a, b) => a.played - b.played || a.index - b.index;

  for (let quarter = 1; quarter <= quarters; quarter += 1) {
    const chosen = [];
    const used = new Set();

    if (keepers.length > 0 && side > 0) {
      const keeper = [...keepers].sort(byLoad)[0];
      chosen.push(keeper);
      used.add(keeper.user_id);
    }

    const candidates = [...outfield, ...(keepers.length ? [] : [])]
      .filter((player) => !used.has(player.user_id))
      .sort(byLoad);

    for (const player of candidates) {
      if (chosen.length >= side) break;
      chosen.push(player);
      used.add(player.user_id);
    }

    // Fewer outfield players than slots: top up from the keepers that are not
    // already standing in this quarter, then from anyone left in the pool.
    if (chosen.length < side) {
      for (const player of [...pool].sort(byLoad)) {
        if (chosen.length >= side) break;
        if (used.has(player.user_id)) continue;
        chosen.push(player);
        used.add(player.user_id);
      }
    }

    for (const player of chosen) {
      player.played += 1;
      rows.push({
        user_id: player.user_id,
        quarter,
        position: player.position,
        is_starter: quarter === 1,
      });
    }
  }

  return rows;
}

export function normalizePosition(value) {
  const text = String(value || '').trim().toUpperCase();
  return ['GK', 'DF', 'MF', 'FW'].includes(text) ? text : null;
}

/** Group lineup rows by quarter for rendering: Map<quarter, rows[]>. */
export function groupByQuarter(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const quarter = Number(row.quarter);
    if (!map.has(quarter)) map.set(quarter, []);
    map.get(quarter).push(row);
  }
  return new Map([...map.entries()].sort((a, b) => a[0] - b[0]));
}

// ---------------------------------------------------------------------------
// 플랩풋볼식 조끼(팀) 색 — 쿼터마다 다른 조끼를 입는 우리 로테이션을 색으로 읽는다.
// 플랩은 매치마다 조끼 색(노랑·빨강·초록·파랑)으로 팀을 보여 주고, 내 팀 색을
// 따로 강조한다. JOKBAL.L은 '쿼터 = 조끼 팀'이므로 1Q부터 차례로 색을 준다.
// ---------------------------------------------------------------------------

export const BIB_TONES = [
  { key: 'green', name: '초록', color: '#12b76a', soft: '#e6f8ee', ink: '#06673a' },
  { key: 'blue', name: '파랑', color: '#2e6bff', soft: '#e8efff', ink: '#1a3fca' },
  { key: 'orange', name: '주황', color: '#f79009', soft: '#fff1e0', ink: '#b45309' },
  { key: 'violet', name: '보라', color: '#7a5af8', soft: '#efeaff', ink: '#4c2fd0' },
  { key: 'red', name: '빨강', color: '#e11d48', soft: '#ffe7ec', ink: '#a30f33' },
  { key: 'yellow', name: '노랑', color: '#d9a400', soft: '#fff7d6', ink: '#8a6600' },
];

/** 1부터 시작하는 쿼터 → 조끼 색(6색을 돌려 쓴다). */
export function bibToneForQuarter(quarter) {
  const value = Math.max(1, Math.trunc(Number(quarter) || 1));
  return BIB_TONES[(value - 1) % BIB_TONES.length];
}

function quarterLimit(quarterCount, rows) {
  const declared = Math.trunc(Number(quarterCount) || 0);
  const highest = (rows || []).reduce((max, row) => Math.max(max, Number(row.quarter) || 0), 0);
  return Math.max(1, Math.min(20, Math.max(declared, highest, 1)));
}

/**
 * 라인업 행 → 쿼터별 조끼 팀 목록. 빈 쿼터도 포함해 탭을 항상 같은 폭으로 그린다.
 * @returns {Array<{quarter:number, tone:object, players:Array, count:number}>}
 */
export function lineupTeams(rows, quarterCount) {
  const byQuarter = groupByQuarter(rows);
  const limit = quarterLimit(quarterCount, rows);
  return Array.from({ length: limit }, (_, index) => {
    const quarter = index + 1;
    const players = byQuarter.get(quarter) || [];
    return { quarter, tone: bibToneForQuarter(quarter), players, count: players.length };
  });
}

/**
 * 출전 균형 표 — 선수마다 어느 쿼터에 뛰는지 한 줄로.
 * 플랩의 쿼터 순서/로테이션을 우리 방식(선수 × 쿼터)으로 보여 준다.
 * @returns {{quarters:number[], players:Array<{user_id:string, cells:boolean[], played:number, first:number, position:string|null}>}}
 */
export function rotationGrid(rows, quarterCount) {
  const limit = quarterLimit(quarterCount, rows);
  const byUser = new Map();
  for (const row of rows || []) {
    const quarter = Number(row.quarter);
    if (!row?.user_id || !Number.isFinite(quarter) || quarter < 1 || quarter > limit) continue;
    if (!byUser.has(row.user_id)) {
      byUser.set(row.user_id, {
        user_id: row.user_id,
        cells: Array.from({ length: limit }, () => false),
        played: 0,
        first: limit + 1,
        position: normalizePosition(row.position),
      });
    }
    const entry = byUser.get(row.user_id);
    if (!entry.cells[quarter - 1]) {
      entry.cells[quarter - 1] = true;
      entry.played += 1;
    }
    entry.first = Math.min(entry.first, quarter);
    if (!entry.position) entry.position = normalizePosition(row.position);
  }
  const players = [...byUser.values()].sort(
    (a, b) => b.played - a.played || a.first - b.first || String(a.user_id).localeCompare(String(b.user_id)),
  );
  return { quarters: Array.from({ length: limit }, (_, index) => index + 1), players };
}

/** 참석·지각 인원 중 이번 라인업에 한 번도 배치되지 않은 사람(대기). */
export function benchPlayers(attendees, rows) {
  const placed = new Set((rows || []).map((row) => row?.user_id).filter(Boolean));
  return (attendees || []).filter((row) => row?.user_id && !placed.has(row.user_id));
}

/** 내가 뛰는 쿼터들(오름차순). 배치가 없으면 빈 배열. */
export function myQuarters(rows, userId) {
  if (!userId) return [];
  const quarters = new Set();
  for (const row of rows || []) {
    if (row?.user_id === userId && Number(row.quarter) > 0) quarters.add(Number(row.quarter));
  }
  return [...quarters].sort((a, b) => a - b);
}
