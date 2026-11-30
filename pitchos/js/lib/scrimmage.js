// 자체전 자동 팀 짜기 — 참석 인원을 티어와 포지션으로 두세 팀에 나누는 순수 함수.
//
// 화면 코드와 분리해 두는 이유: "누가 어느 팀에 들어갔는가"를
// `web/tests/scrimmage.test.js`에서 그대로 확인하고, 같은 입력이면 같은 편성이
// 나오는지(다시 짜기의 variant 포함)를 숫자로 검증하기 위해서다.
//
// 우선순위(2026-11-30 정성민님 요청)
//   1. 포지션 분산 — 골키퍼·수비·중원·공격이 한 팀에 몰리지 않게.
//   2. 티어 균형 — 팀별 티어 총점/평균 차이를 최소로(스네이크 드래프트 + 스왑 최적화).
//
// 티어 점수는 팀 화면의 티어(0013)와 같은 값: S=5, A=4, B=3, C=2, 루키=1, 미지정=3.

export const TIER_SCORE = { s: 5, a: 4, b: 3, c: 2, rookie: 1 };
export const UNKNOWN_TIER_SCORE = 3;

/** 포지션 표시 순서(골키퍼 → 수비 → 중원 → 공격 → 미지정). */
export const POSITION_ORDER = ['GK', 'DF', 'MF', 'FW', '—'];

export const TEAM_PRESETS = [
  { key: 'blue', name: '청팀', color: '#3B82F6', soft: '#E7F0FE', text: '#1D4ED8' },
  { key: 'white', name: '백팀', color: '#94A3B8', soft: '#F1F5F9', text: '#475569' },
  { key: 'red', name: '홍팀', color: '#EF4444', soft: '#FEE9E9', text: '#B91C1C' },
];

export const TEAM_COUNTS = [2, 3];

/** 티어 문자열(S/A/B/C/rookie/null) → 점수. 모르는 값은 미지정과 같이 3. */
export function tierScore(value) {
  if (!value) return UNKNOWN_TIER_SCORE;
  const key = String(value).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(TIER_SCORE, key) ? TIER_SCORE[key] : UNKNOWN_TIER_SCORE;
}

/** 넓은 포지션(GK/DF/MF/FW)만 남긴다. 모르는 값은 '—'. */
export function groupOf(position) {
  const key = String(position || '').trim().toUpperCase();
  return POSITION_ORDER.includes(key) && key !== '—' ? key : '—';
}

/**
 * 투표 행 + 팀원 정보를 선수 목록으로 바꾼다.
 * @param {Array} rows  match_rsvp_directory 행 (status, user_id, display_name, position …)
 * @param {Object} options { includeLate=true, tierOf: (userId)=>tier, positionOf: (row)=>broad }
 */
export function normalizePlayers(rows, { includeLate = true, tierOf = null, positionOf = null } = {}) {
  return (rows || [])
    .filter((row) => row && (row.status === 'going' || (includeLate && row.status === 'late')))
    .map((row) => ({
      user_id: row.user_id,
      name: row.display_name || '팀원',
      status: row.status,
      tier: (tierOf ? tierOf(row.user_id) : row.tier) || null,
      position: groupOf(positionOf ? positionOf(row) : row.position),
      score: tierScore(tierOf ? tierOf(row.user_id) : row.tier),
      row,
    }));
}

function average(total, count) {
  if (!count) return 0;
  return Math.round((total / count) * 10) / 10;
}

function teamStats(members) {
  const total = members.reduce((sum, player) => sum + player.score, 0);
  const counts = {};
  for (const key of POSITION_ORDER) counts[key] = 0;
  for (const player of members) counts[player.position] = (counts[player.position] || 0) + 1;
  return { total, avg: average(total, members.length), count: members.length, counts };
}

/** 포지션 분산(작을수록 좋음) + 팀 인원 차이 + 티어 점수 차이를 하나의 비용으로. */
function costOf(teamList) {
  const stats = teamList.map((team) => teamStats(team));
  let positionGap = 0;
  for (const key of POSITION_ORDER) {
    const values = stats.map((item) => item.counts[key] || 0);
    positionGap += Math.max(...values) - Math.min(...values);
  }
  const sizes = stats.map((item) => item.count);
  const totals = stats.map((item) => item.total);
  const sizeGap = Math.max(...sizes) - Math.min(...sizes);
  const tierGap = Math.max(...totals) - Math.min(...totals);
  return positionGap * 100 + sizeGap * 40 + tierGap;
}

/** 같은 점수끼리의 순서를 variant로 돌려 '다시 짜기'가 다른 편성을 만들게 한다. */
function rotate(list, variant) {
  if (!list.length) return list;
  const offset = ((variant % list.length) + list.length) % list.length;
  return [...list.slice(offset), ...list.slice(0, offset)];
}

function sortForDraft(players, variant) {
  const rank = (player) => POSITION_ORDER.indexOf(player.position);
  const ordered = [...players].sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (b.score !== a.score) return b.score - a.score;
    return String(a.name).localeCompare(String(b.name), 'ko');
  });
  // 포지션 안에서 같은 점수 그룹만 돌린다(밸런스는 유지하고 배치만 달라지게).
  const out = [];
  for (let i = 0; i < ordered.length; ) {
    let j = i;
    while (j < ordered.length && ordered[j].position === ordered[i].position && ordered[j].score === ordered[i].score) j += 1;
    out.push(...rotate(ordered.slice(i, j), variant));
    i = j;
  }
  return out;
}

/** 지금 인원이 가장 적은 팀부터(같으면 점수가 낮은 팀) 순서를 만든다. */
function weakestFirst(teams) {
  const stats = teams.map((team) => teamStats(team.members));
  return teams
    .map((_, index) => index)
    .sort((a, b) => {
      if (stats[a].count !== stats[b].count) return stats[a].count - stats[b].count;
      if (stats[a].total !== stats[b].total) return stats[a].total - stats[b].total;
      return a - b;
    });
}

/** 서로 다른 팀의 두 선수를 맞바꿨을 때 비용이 줄면 바꾼다(수동 스왑과 같은 규칙). */
function optimize(teams, maxPasses = 40) {
  let best = costOf(teams.map((team) => team.members));
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let improved = false;
    for (let a = 0; a < teams.length; a += 1) {
      for (let b = a + 1; b < teams.length; b += 1) {
        for (let i = 0; i < teams[a].members.length; i += 1) {
          for (let j = 0; j < teams[b].members.length; j += 1) {
            const left = teams[a].members[i];
            const right = teams[b].members[j];
            teams[a].members[i] = right;
            teams[b].members[j] = left;
            const cost = costOf(teams.map((team) => team.members));
            if (cost < best) {
              best = cost;
              improved = true;
            } else {
              teams[a].members[i] = left;
              teams[b].members[j] = right;
            }
          }
        }
      }
    }
    if (!improved) break;
  }
  return best;
}

function memberSort(a, b) {
  const rank = (player) => POSITION_ORDER.indexOf(player.position);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (b.score !== a.score) return b.score - a.score;
  return String(a.name).localeCompare(String(b.name), 'ko');
}

/**
 * 자동 배분.
 * @param {Array} players normalizePlayers 결과
 * @param {{teamCount?:number, variant?:number}} options
 * @returns {{teams:Array, teamCount:number, playerCount:number, spread:number}}
 *   teams[i] = { key, name, color, soft, text, members, total, avg, count, counts }
 */
export function buildTeams(players, { teamCount = 2, variant = 0 } = {}) {
  const count = TEAM_COUNTS.includes(Number(teamCount)) ? Number(teamCount) : 2;
  const prepared = (players || []).map((player) => ({
    ...player,
    name: player.name || player.display_name || '팀원',
    tier: player.tier || null,
    position: groupOf(player.position),
    score: Number.isFinite(player.score) ? player.score : tierScore(player.tier),
  }));
  const roster = sortForDraft(prepared, Math.max(0, Math.floor(variant) || 0));
  const teams = Array.from({ length: count }, (_, index) => ({
    ...TEAM_PRESETS[index],
    members: [],
  }));

  if (roster.length) {
    // 1) 골키퍼는 팀마다 한 명씩 먼저 — GK가 모자라면 있는 만큼만.
    const keepers = roster.filter((player) => player.position === 'GK');
    const rest = roster.filter((player) => player.position !== 'GK');
    for (const keeper of keepers) {
      const target = weakestFirst(teams)[0];
      teams[target].members.push(keeper);
    }

    // 2) 나머지는 티어 순 스네이크 드래프트 — 한 라운드에 팀마다 한 명씩,
    //    인원이 적은 팀부터 받고 다음 라운드는 순서를 뒤집는다.
    const field = rest.slice();
    let cursor = 0;
    let round = 0;
    while (cursor < field.length) {
      const order = weakestFirst(teams);
      const fullRound = field.length - cursor >= teams.length;
      if (round % 2 === 1 && fullRound) order.reverse();
      for (const index of order) {
        if (cursor >= field.length) break;
        teams[index].members.push(field[cursor]);
        cursor += 1;
      }
      round += 1;
    }

    // 3) 스왑 최적화 — 포지션 분산을 해치지 않는 선에서 티어 차이를 줄인다.
    optimize(teams);
  }

  const result = teams.map((team) => {
    const members = [...team.members].sort(memberSort);
    const stats = teamStats(members);
    return {
      key: team.key,
      name: team.name,
      color: team.color,
      soft: team.soft,
      text: team.text,
      members,
      total: stats.total,
      avg: stats.avg,
      count: stats.count,
      counts: stats.counts,
    };
  });

  const totals = result.map((team) => team.total);
  const spread = totals.length ? Math.max(...totals) - Math.min(...totals) : 0;

  return { teams: result, teamCount: count, playerCount: roster.length, spread };
}

/** 두 팀 사이에서 선수 두 명을 맞바꾼 새 편성(수동 미세 조정). */
export function swapPlayers(teams, first, second) {
  if (!first || !second || first.teamIndex === second.teamIndex) return teams;
  const next = teams.map((team) => ({ ...team, members: [...team.members] }));
  const leftIndex = next[first.teamIndex]?.members.findIndex((player) => player.user_id === first.userId);
  const rightIndex = next[second.teamIndex]?.members.findIndex((player) => player.user_id === second.userId);
  if (leftIndex === undefined || leftIndex < 0 || rightIndex === undefined || rightIndex < 0) return teams;
  const left = next[first.teamIndex].members[leftIndex];
  next[first.teamIndex].members[leftIndex] = next[second.teamIndex].members[rightIndex];
  next[second.teamIndex].members[rightIndex] = left;
  return next.map((team) => {
    const members = [...team.members].sort(memberSort);
    const stats = teamStats(members);
    return { ...team, members, total: stats.total, avg: stats.avg, count: stats.count, counts: stats.counts };
  });
}

/** 저장된 편성(matches.scrimmage_teams)을 지금 참석자 기준으로 되살린다. */
export function hydrateTeams(saved, players, { teamCount = 2 } = {}) {
  const byId = new Map((players || []).map((player) => [player.user_id, player]));
  const stored = Array.isArray(saved?.teams) ? saved.teams : [];
  if (!stored.length) return null;
  const teams = stored.slice(0, 3).map((team, index) => {
    const preset = TEAM_PRESETS[index] || TEAM_PRESETS[0];
    const members = (team.members || [])
      .map((userId) => byId.get(userId))
      .filter(Boolean)
      .sort(memberSort);
    const stats = teamStats(members);
    return {
      key: team.key || preset.key,
      name: team.name || preset.name,
      color: team.color || preset.color,
      soft: preset.soft,
      text: preset.text,
      members,
      total: stats.total,
      avg: stats.avg,
      count: stats.count,
      counts: stats.counts,
    };
  });
  return { teams, teamCount: stored.length || teamCount, savedAt: saved?.savedAt || null };
}

/** 편성 점수 요약: "청팀 20.5 · 백팀 20.0 (차이 0.5)". 시트 상단 문구에 쓴다. */
export function describeSpread(teams) {
  if (!teams?.length) return '';
  const totals = teams.map((team) => team.total);
  const gap = Math.max(...totals) - Math.min(...totals);
  return `팀 점수 차이 ${gap}점`;
}
