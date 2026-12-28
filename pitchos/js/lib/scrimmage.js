// 자체전 자동 팀 짜기 — 참석 인원을 티어와 포지션으로 두세 팀에 나누는 순수 함수.
//
// 화면 코드와 분리해 두는 이유: "누가 어느 팀에 들어갔는가"를
// `web/tests/scrimmage.test.js`에서 그대로 확인하고, 같은 입력이면 같은 편성이
// 나오는지(다시 짜기의 variant 포함)를 숫자로 검증하기 위해서다.
//
// 우선순위(2026-11-30 정성민님 요청)
//   1. 포지션 분산 — 골키퍼·수비·중원·공격이 한 팀에 몰리지 않게.
//   2. 티어 균형 — 팀별 티어 총점/평균 차이를 최소로(스네이크 드래프트 + 스왑 최적화).
//   3. 전주·전전주 중복 최소화(2026-12-15 추가) — 1·2를 해치지 않는 선에서,
//      직전 자체전에서 같은 팀이었던 선수 쌍이 또 같은 팀이 되지 않게 섞는다.
//
// 티어 점수는 팀 화면의 티어(0036)와 같은 값: 1티어=6, 2티어=5, 3티어=4, 4티어=3, 5티어=2, 6티어=1, 미지정=3.
// (0036에서 티어 값을 '1'..'6'으로 통일하면서 1티어가 가장 높은 점수가 됐다.)

// 티어 점수표는 tiers.js가 단일 출처다(1티어=6점 … 6티어=1점, 미지정=3점).
// 기존 import 경로(`scrimmage.js`)를 쓰는 코드·테스트를 위해 그대로 다시 내보낸다.
import { TIERS, UNKNOWN_TIER, TIER_SCORE, UNKNOWN_TIER_SCORE, tierKeyOf, tierScore } from './tiers.js';

export { TIER_SCORE, UNKNOWN_TIER_SCORE, tierScore };

/** 포지션 표시 순서(골키퍼 → 수비 → 중원 → 공격 → 미지정). */
export const POSITION_ORDER = ['GK', 'DF', 'MF', 'FW', '—'];

// 자체전 조끼 색 팔레트(2026-12-28) — 예전에는 청·백·홍 3색 고정이었으나,
// 운영진이 팀마다 8가지 조끼 색 중에서 골라 바꿀 수 있게 넓혔다.
// 각 색은 라이트·다크 화면 모두에서 읽히도록 color(조끼 점·막대)와
// soft(옅은 배경)·text(진한 글자)를 한 벌로 가진다.
//   · key  : 저장·조회용 식별자(영문 소문자)
//   · name : 기본 팀 이름(팀 이름을 따로 바꾸지 않았을 때 색을 따라간다)
//   · label: 색 고르기 칩에 보이는 짧은 색 이름
//   · 청팀/백팀/홍팀(blue/white/red)은 예전 저장 데이터와 같은 key·name·color를 그대로 둔다.
export const TEAM_PALETTE = [
  { key: 'yellow', label: '옐로우', name: '옐로우팀', color: '#FACC15', soft: '#FEF9C3', text: '#854D0E' },
  { key: 'orange', label: '주황', name: '주황팀', color: '#F97316', soft: '#FFEDD5', text: '#9A3412' },
  { key: 'black', label: '검정', name: '검정팀', color: '#1F2937', soft: '#E5E7EB', text: '#111827' },
  { key: 'blue', label: '파랑', name: '청팀', color: '#3B82F6', soft: '#E7F0FE', text: '#1D4ED8' },
  { key: 'white', label: '흰색', name: '백팀', color: '#94A3B8', soft: '#F1F5F9', text: '#475569' },
  { key: 'red', label: '빨강', name: '홍팀', color: '#EF4444', soft: '#FEE9E9', text: '#B91C1C' },
  { key: 'green', label: '초록', name: '초록팀', color: '#22C55E', soft: '#DCFCE7', text: '#166534' },
  { key: 'purple', label: '보라', name: '보라팀', color: '#8B5CF6', soft: '#EDE9FE', text: '#5B21B6' },
];

// 예전 이름 — 3색 고정 시절 코드·시험이 그대로 읽어도 팔레트 전체를 가리킨다.
export const TEAM_PRESETS = TEAM_PALETTE;

// 팀 수별 기본 색(2026-12-28 요청: 팀 배분 기본을 옐로우·주황·검정으로).
export const DEFAULT_TEAM_KEYS = ['yellow', 'orange', 'black'];

export const TEAM_COUNTS = [2, 3];

/** 팔레트에서 key·팀 이름·색상 코드 중 아는 값 하나로 색 항목을 찾는다. */
export function paletteFor(value) {
  if (!value) return null;
  // 문자열 하나만 주면 key·팀 이름·색 코드 중 어디든 해당될 수 있게 세 자리로 함께 본다.
  const raw = typeof value === 'string' ? { key: value, name: value, color: value } : value;
  const key = String(raw.key || '').trim().toLowerCase();
  if (key) {
    const byKey = TEAM_PALETTE.find((item) => item.key === key);
    if (byKey) return byKey;
  }
  const name = String(raw.name || '').trim();
  if (name) {
    const byName = TEAM_PALETTE.find((item) => item.name === name || item.label === name);
    if (byName) return byName;
  }
  const color = String(raw.color || '').trim().toLowerCase();
  if (color) {
    const byColor = TEAM_PALETTE.find((item) => item.color.toLowerCase() === color);
    if (byColor) return byColor;
  }
  return null;
}

/** 팀 자리(index)의 기본 색 — 0=옐로우, 1=주황, 2=검정. */
export function defaultTeamColor(index = 0) {
  const count = DEFAULT_TEAM_KEYS.length;
  const key = DEFAULT_TEAM_KEYS[((Number(index) || 0) % count + count) % count];
  return TEAM_PALETTE.find((item) => item.key === key) || TEAM_PALETTE[0];
}

/** 팀 이름이 팔레트 기본 이름(청팀·옐로우팀 …)인지 — 색을 바꾸면 이름도 따라 바꿔도 되는지. */
export function isAutoTeamName(name) {
  const text = String(name || '').trim();
  if (!text) return true;
  return TEAM_PALETTE.some((item) => item.name === text);
}

/**
 * 팀 하나의 조끼 색을 팔레트 색으로 바꾼 새 팀 객체.
 *   · 팀 이름이 팔레트 기본 이름이면 새 색의 기본 이름으로 따라 바꾼다(청팀 → 옐로우팀).
 *   · 운영진이 직접 붙인 이름이면 그 이름은 그대로 둔다.
 */
export function setTeamColor(team, key) {
  const preset = paletteFor(key) || paletteFor(team) || defaultTeamColor(0);
  const autoName = isAutoTeamName(team?.name);
  return {
    ...team,
    key: preset.key,
    name: autoName ? preset.name : team.name,
    color: preset.color,
    soft: preset.soft,
    text: preset.text,
  };
}

/** 팀 목록에서 index 팀의 색만 바꾼 새 배열. */
export function recolorTeam(teams, index, key) {
  if (!Array.isArray(teams) || !teams[index]) return teams;
  return teams.map((team, i) => (i === index ? setTeamColor(team, key) : team));
}

/** 팀 수만큼의 기본 색 목록 — teamKeys가 있으면 그 색을 먼저 쓰고 모자란 자리는 기본 색. */
export function teamColorsFor(teamCount, teamKeys = null) {
  const count = Number(teamCount) === 3 ? 3 : 2;
  const keys = Array.isArray(teamKeys) ? teamKeys : [];
  return Array.from({ length: count }, (_, index) => paletteFor(keys[index]) || defaultTeamColor(index));
}

/** 넓은 포지션(GK/DF/MF/FW)만 남긴다. 모르는 값은 '—'. */
export function groupOf(position) {
  const key = String(position || '').trim().toUpperCase();
  return POSITION_ORDER.includes(key) && key !== '—' ? key : '—';
}

/**
 * 투표 행 + 팀원 정보를 선수 목록으로 바꾼다.
 * @param {Array} rows  match_rsvp_directory 행 (status, user_id, display_name, position …)
 *   또는 0043 가입 전 팀원 투표 행(pre_member_id → user_id 자리, row.tier 마스킹 값 그대로)
 * @param {Object} options { includeLate=true, tierOf: (userId)=>tier, positionOf: (row)=>broad }
 */
export function normalizePlayers(rows, { includeLate = true, tierOf = null, positionOf = null } = {}) {
  return (rows || [])
    .filter((row) => row && (row.status === 'going' || (includeLate && row.status === 'late')))
    .map((row) => {
      const tier = (tierOf ? tierOf(row.user_id) : row.tier) || null;
      return {
        user_id: row.user_id,
        name: row.display_name || row.name || '팀원',
        status: row.status,
        tier,
        position: groupOf(positionOf ? positionOf(row) : row.position),
        score: tierScore(tier),
        // 0043: 가입 전 팀원 선수면 pre_member_id·linked_user_id를 달아 둔다.
        // (user_id 자리에 pre_member_id를 쓰므로 자체전 편성의 선수 id는 그대로 겹치지 않는다)
        pre_member_id: row.pre_member_id || null,
        linked_user_id: row.linked_user_id ?? null,
        is_pre_member: Boolean(row.pre_member_id || row.is_pre_member),
        row,
      };
    });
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

/** 최근 자체전 편성의 이름표. 가장 최근이 '전주', 그 전이 '전전주'. */
export const RECENT_LABELS = ['전주', '전전주'];
export const RECENT_WEIGHTS = [3, 1.5];

export function pairKey(first, second) {
  const left = String(first);
  const right = String(second);
  return left < right ? `${left}|${right}` : `${right}|${left}`;
}

/**
 * 최근 자체전 편성을 계산하기 좋은 모양으로 정리한다(가장 최근이 앞).
 * 받아들이는 모양:
 *   · [{ label?, weight?, teams: [[userId…], …] }]  — recentScrimmageTeams 결과
 *   · [[userId…], …]                                 — 팀별 id 배열
 *   · [{ teams: [{ members: [id…] }] }]              — matches.scrimmage_teams 저장 객체
 * 팀이 하나뿐인 기록은 '같은 팀' 쌍이 없으므로 건너뛴다.
 */
export function normalizeRecentTeams(recentTeams, { limit = 2 } = {}) {
  const list = Array.isArray(recentTeams) ? recentTeams.filter(Boolean).slice(0, Math.max(0, limit)) : [];
  const out = [];
  for (const entry of list) {
    const teams = Array.isArray(entry)
      ? entry
      : Array.isArray(entry?.teamIds)
        ? entry.teamIds
        : Array.isArray(entry?.teams)
          ? entry.teams
          : [];
    const teamIds = teams
      .map((team) => (Array.isArray(team) ? team : team?.members || []).map((id) => String(id)).filter(Boolean))
      .filter((ids) => ids.length > 1);
    if (!teamIds.length) continue;
    const meta = Array.isArray(entry) ? {} : entry;
    const label = meta.label || RECENT_LABELS[out.length] || `최근 ${out.length + 1}회`;
    const weight = Number.isFinite(meta.weight) && meta.weight > 0 ? meta.weight : RECENT_WEIGHTS[out.length] ?? 1;
    out.push({ label, weight, teamIds, matchId: meta.matchId || null, kickoffAt: meta.kickoffAt || null });
  }
  return out;
}

/** 최근 편성의 같은 팀 쌍을 (쌍 → 가중치 합)으로 펼친다. */
export function pairWeightsOf(recentTeams) {
  const weights = new Map();
  for (const record of normalizeRecentTeams(recentTeams)) {
    for (const ids of record.teamIds) {
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const key = pairKey(ids[i], ids[j]);
          weights.set(key, (weights.get(key) || 0) + record.weight);
        }
      }
    }
  }
  return weights;
}

function teamIdsOf(team) {
  if (Array.isArray(team)) return team.map((member) => String(member?.user_id ?? member));
  return (team?.members || []).map((member) => String(member?.user_id ?? member));
}

/**
 * 지금 편성이 최근 자체전과 몇 쌍이나 겹치는지 센다.
 * @returns {{ total:number, prev:number, items:Array<{label:string, weight:number, count:number}> }}
 */
export function overlapSummary(teams, recentTeams) {
  const recent = normalizeRecentTeams(recentTeams);
  const items = recent.map((record) => {
    const pairs = new Set();
    for (const ids of record.teamIds) {
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) pairs.add(pairKey(ids[i], ids[j]));
      }
    }
    let count = 0;
    for (const team of teams || []) {
      const ids = teamIdsOf(team);
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          if (pairs.has(pairKey(ids[i], ids[j]))) count += 1;
        }
      }
    }
    return { label: record.label, weight: record.weight, count };
  });
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return { total, prev: items[0]?.count ?? 0, items };
}

/**
 * 팀 목록에서 '같은 팀이면 1'인 쌍을 가중치로 더한 값(작을수록 최근 편성과 덜 겹친다).
 */
export function overlapCost(teamList, pairWeights) {
  let total = 0;
  for (const team of teamList) {
    const ids = teamIdsOf(team);
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        total += pairWeights.get(pairKey(ids[i], ids[j])) || 0;
      }
    }
  }
  return total;
}

/**
 * 자체전 팀 목록에서 곧바로 쓸 최근 편성 이력(matches 중 scrimmage_teams가 있는 것).
 * 기준 경기보다 **먼저 열린** 자체전만, 최근 순서로 limit(기본 2)건.
 */
export function recentScrimmageTeams(matches, { matchId = null, kickoffAt = null, limit = 2 } = {}) {
  const cutoff = kickoffAt ? new Date(kickoffAt).getTime() : null;
  const pool = (matches || [])
    .filter((match) => match && match.id !== matchId && match.match_type === 'scrimmage')
    .filter((match) => Array.isArray(match.scrimmage_teams?.teams) && match.scrimmage_teams.teams.length >= 2)
    .filter((match) => {
      if (cutoff === null || Number.isNaN(cutoff)) return true;
      const time = new Date(match.kickoff_at).getTime();
      return !Number.isNaN(time) && time < cutoff;
    })
    .sort((a, b) => new Date(b.kickoff_at).getTime() - new Date(a.kickoff_at).getTime())
    .slice(0, Math.max(0, limit));
  return pool.map((match, index) => ({
    label: RECENT_LABELS[index] || `최근 ${index + 1}회`,
    weight: RECENT_WEIGHTS[index] ?? 1,
    matchId: match.id,
    kickoffAt: match.kickoff_at || null,
    teams: match.scrimmage_teams.teams.map((team) => (team?.members || []).map(String)),
  }));
}

function positionGapOf(stats) {
  let gap = 0;
  for (const key of POSITION_ORDER) {
    const values = stats.map((item) => item.counts[key] || 0);
    gap += Math.max(...values) - Math.min(...values);
  }
  return gap;
}

function primaryOf(stats) {
  const sizes = stats.map((item) => item.count);
  const totals = stats.map((item) => item.total);
  return positionGapOf(stats) * 100 + (Math.max(...sizes) - Math.min(...sizes)) * 40 + (Math.max(...totals) - Math.min(...totals));
}

/**
 * 티어 차이 허용폭: 팀 합계로 2점(팀 평균 0.2점)까지는 겹침을 줄이려고 내준다.
 * 포지션 분산은 1선(포지션 한 줄 인원 차이 1명)까지만, 팀 인원 차이는 양보하지 않는다.
 */
export const POSITION_SLACK = 1;
export const TIER_SLACK = 2;

/** 비용 구성: 포지션 분산 · 팀 인원 차이 · 티어 점수 차이 · 최근 편성 겹침. */
function costFrom(stats, overlap) {
  const sizes = stats.map((item) => item.count);
  const totals = stats.map((item) => item.total);
  return {
    positionGap: positionGapOf(stats),
    sizeGap: Math.max(...sizes) - Math.min(...sizes),
    tierGap: Math.max(...totals) - Math.min(...totals),
    overlap,
  };
}

/**
 * 포지션 분산(작을수록 좋음) + 팀 인원 차이 + 티어 점수 차이 + 최근 편성 겹침.
 */
export function costOf(teamList, recentTeams = []) {
  const stats = (teamList || []).map((team) => teamStats(Array.isArray(team) ? team : team?.members || []));
  const pairWeights = recentTeams?.length ? pairWeightsOf(recentTeams) : null;
  const overlap = pairWeights ? overlapCost(teamList, pairWeights) : 0;
  return costFrom(stats, overlap);
}

/** 같은 점수끼리의 순서를 variant로 돌려 '다시 짜기'가 다른 편성을 만들게 한다. */
function rotate(list, variant) {
  if (!list.length) return list;
  const offset = ((variant % list.length) + list.length) % list.length;
  return [...list.slice(offset), ...list.slice(0, offset)];
}

/** 재현 가능한 난수(같은 seed → 같은 순서). 후보 편성을 여러 번 짜 보는 데만 쓴다. */
function seededRandom(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, seed) {
  const random = seededRandom(seed + 1);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function sortForDraft(players, variant, seed = null, prevIndex = null) {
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
    const group = ordered.slice(i, j);
    if (seed === null) out.push(...(prevIndex ? interleaveByPrevious(group, prevIndex) : rotate(group, variant)));
    else out.push(...shuffle(group, seed + i));
    i = j;
  }
  return out;
}

/** 가장 최근 자체전에서 각 선수가 몇 번 팀에 있었는지(userId → 팀 index). */
function previousTeamIndex(recentTeams) {
  const record = normalizeRecentTeams(recentTeams)[0];
  const index = new Map();
  record?.teamIds.forEach((ids, teamIndex) => {
    for (const id of ids) if (!index.has(id)) index.set(id, teamIndex);
  });
  return index;
}

/**
 * 같은 (포지션·티어) 그룹에서 직전에 같이 뛴 선수가 연달아 나오지 않게 섞는다.
 * 드래브트는 한 명씩 다른 팀으로 나눠 주므로, 이웃이 다른 조끼가 되면 자연스럽게 갈라진다.
 */
function interleaveByPrevious(list, prevIndex) {
  const buckets = new Map();
  for (const player of list) {
    const key = prevIndex.get(String(player.user_id)) ?? 'new';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(player);
  }
  const out = [];
  while (out.length < list.length) {
    const order = [...buckets.values()].filter((items) => items.length).sort((a, b) => b.length - a.length);
    for (const items of order) {
      if (items.length) out.push(items.shift());
    }
  }
  return out;
}

/**
 * 지금 인원이 가장 적은 팀부터(같으면 점수가 낮은 팀) 순서를 만든다.
 * (스네이크 드래프트 순서일 뿐이고, 최근 편성 이력은 아래 refineOverlap이 맡는다.)
 */
function weakestFirst(teams, { player = null, pairWeights = null, preferRecency = false } = {}) {
  const stats = teams.map((team) => teamStats(team.members));
  const affinity =
    player && pairWeights
      ? teams.map((team) =>
          team.members.reduce(
            (sum, member) => sum + (pairWeights.get(pairKey(player.user_id, member.user_id)) || 0),
            0,
          ),
        )
      : null;
  return teams
    .map((_, index) => index)
    .sort((a, b) => {
      if (stats[a].count !== stats[b].count) return stats[a].count - stats[b].count;
      if (preferRecency && affinity && affinity[a] !== affinity[b]) return affinity[a] - affinity[b];
      if (stats[a].total !== stats[b].total) return stats[a].total - stats[b].total;
      if (affinity && affinity[a] !== affinity[b]) return affinity[a] - affinity[b];
      return a - b;
    });
}

/**
 * '이 팀에 들어가면 최근 같이 뛴 선수와 얼마나 겹치는가'를 팀 밖 선수까지 계산해 둔다.
 * 스왑 한 번의 겹침 변화를 O(1)로 구하기 위한 표다(키: 선수 id, 값: 가중치 합).
 */
function affinityFor(members, pairWeights, roster) {
  const map = new Map();
  for (const player of roster) map.set(String(player.user_id), 0);
  for (const member of members) {
    const memberId = String(member.user_id);
    for (const player of roster) {
      const otherId = String(player.user_id);
      if (otherId === memberId) continue;
      const weight = pairWeights.get(pairKey(memberId, otherId)) || 0;
      if (weight) map.set(otherId, (map.get(otherId) || 0) + weight);
    }
  }
  return map;
}

/**
 * 두 선수를 맞바꿨을 때 달라지는 겹침(가중치 합). 음수면 최근 편성과 덜 겹친다.
 * 쌍 하나는 양쪽에서 각각 세므로 두 번 빼 준다.
 */
function overlapDeltaForSwap(affinity, a, b, left, right, pairWeights) {
  const leftId = String(left.user_id);
  const rightId = String(right.user_id);
  const shared = pairWeights.get(pairKey(leftId, rightId)) || 0;
  return (
    (affinity[b].get(leftId) || 0) -
    (affinity[a].get(leftId) || 0) +
    (affinity[a].get(rightId) || 0) -
    (affinity[b].get(rightId) || 0) -
    2 * shared
  );
}

/** 스왑 후 비용 — 포지션·티어 통계를 다시 만들지 않고 계산한다(인원은 스왑으로 안 변한다). */
function swapCost(stats, a, b, left, right, overlap) {
  const countsA = { ...stats[a].counts };
  const countsB = { ...stats[b].counts };
  countsA[left.position] = (countsA[left.position] || 0) - 1;
  countsB[left.position] = (countsB[left.position] || 0) + 1;
  countsA[right.position] = (countsA[right.position] || 0) + 1;
  countsB[right.position] = (countsB[right.position] || 0) - 1;
  const totals = stats.map((item) => item.total);
  totals[a] = stats[a].total - left.score + right.score;
  totals[b] = stats[b].total - right.score + left.score;
  let positionGap = 0;
  for (const key of POSITION_ORDER) {
    let max = Number.NEGATIVE_INFINITY;
    let min = Number.POSITIVE_INFINITY;
    for (let index = 0; index < stats.length; index += 1) {
      const value = index === a ? countsA[key] : index === b ? countsB[key] : stats[index].counts[key] || 0;
      if (value > max) max = value;
      if (value < min) min = value;
    }
    positionGap += max - min;
  }
  return {
    positionGap,
    sizeGap: stats.map((item) => item.count).reduce((gap, size) => Math.max(gap, size), 0) -
      Math.min(...stats.map((item) => item.count)),
    tierGap: Math.max(...totals) - Math.min(...totals),
    overlap,
  };
}

/**
 * 1단계 — 균형: 포지션 분산 → 팀 인원 → 티어 차이 순서로만 줄인다(2026-11-30 규칙 그대로).
 */
function balanceOptimize(teams, { pairWeights = null, maxPasses = 40 } = {}) {
  const stats = teams.map((team) => teamStats(team.members));
  const roster = teams.flatMap((team) => team.members);
  const affinity = pairWeights ? teams.map((team) => affinityFor(team.members, pairWeights, roster)) : null;
  const score = (cost) => cost.positionGap * 1e6 + cost.sizeGap * 1e5 + cost.tierGap;
  let best = score(costFrom(stats, 0));
  let overlap = pairWeights ? overlapCost(teams.map((team) => team.members), pairWeights) : 0;
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let improved = false;
    for (let a = 0; a < teams.length; a += 1) {
      for (let b = a + 1; b < teams.length; b += 1) {
        for (let i = 0; i < teams[a].members.length; i += 1) {
          for (let j = 0; j < teams[b].members.length; j += 1) {
            const left = teams[a].members[i];
            const right = teams[b].members[j];
            if (!left || !right) continue;
            const next = swapCost(stats, a, b, left, right, 0);
            const nextScore = score(next);
            // 균형이 좋아지거나, 균형이 그대로면서 전주·전전주와 덜 겹치면 바꾼다.
            const delta = affinity ? overlapDeltaForSwap(affinity, a, b, left, right, pairWeights) : 0;
            const better = nextScore < best || (nextScore === best && delta < 0);
            if (!better) continue;
            teams[a].members[i] = right;
            teams[b].members[j] = left;
            stats[a] = teamStats(teams[a].members);
            stats[b] = teamStats(teams[b].members);
            best = nextScore;
            overlap += delta;
            if (affinity) {
              affinity[a] = affinityFor(teams[a].members, pairWeights, roster);
              affinity[b] = affinityFor(teams[b].members, pairWeights, roster);
            }
            improved = true;
          }
        }
      }
    }
    if (!improved) break;
  }
  return { ...costFrom(stats, overlap), overlap };
}

/**
 * 2단계 — 최근 편성(전주·전전주)과 덜 겹치게.
 * 포지션 분산·팀 인원은 그대로 두고 티어 차이는 +1점까지 허용한다.
 * 스왑 한 번의 겹침 변화는 O(1)로 계산한다.
 */
function refineOverlap(teams, pairWeights, region, maxPasses = 60) {
  const stats = teams.map((team) => teamStats(team.members));
  const roster = teams.flatMap((team) => team.members);
  const affinity = teams.map((team) => affinityFor(team.members, pairWeights, roster));
  let overlap = overlapCost(teams.map((team) => team.members), pairWeights);
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let improved = false;
    for (let a = 0; a < teams.length; a += 1) {
      for (let b = a + 1; b < teams.length; b += 1) {
        for (let i = 0; i < teams[a].members.length; i += 1) {
          for (let j = 0; j < teams[b].members.length; j += 1) {
            const left = teams[a].members[i];
            const right = teams[b].members[j];
            if (!left || !right) continue;
            const delta = overlapDeltaForSwap(affinity, a, b, left, right, pairWeights);
            if (delta >= 0) continue;
            const next = swapCost(stats, a, b, left, right, overlap + delta);
            if (next.positionGap > region.positionGap || next.sizeGap > region.sizeGap || next.tierGap > region.tierGap) continue;
            teams[a].members[i] = right;
            teams[b].members[j] = left;
            stats[a] = teamStats(teams[a].members);
            stats[b] = teamStats(teams[b].members);
            overlap = next.overlap;
            affinity[a] = affinityFor(teams[a].members, pairWeights, roster);
            affinity[b] = affinityFor(teams[b].members, pairWeights, roster);
            improved = true;
          }
        }
      }
    }
    if (!improved) break;
  }
  return overlap;
}

function memberSort(a, b) {
  const rank = (player) => POSITION_ORDER.indexOf(player.position);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (b.score !== a.score) return b.score - a.score;
  return String(a.name).localeCompare(String(b.name), 'ko');
}

/** 스네이크 드래프트 한 판 — 티어·포지션으로 균형을 맞춰 나누는 기본 배분. */
function draftTeams(roster, count, { pairWeights = null, preferRecency = false, colors = null } = {}) {
  const palette = colors || teamColorsFor(count);
  const teams = Array.from({ length: count }, (_, index) => ({ ...(palette[index] || defaultTeamColor(index)), members: [] }));
  if (!roster.length) return teams;

  // 1) 골키퍼는 팀마다 한 명씩 먼저 — GK가 모자라면 있는 만큼만.
  const keepers = roster.filter((player) => player.position === 'GK');
  const rest = roster.filter((player) => player.position !== 'GK');
  for (const keeper of keepers) {
    const target = weakestFirst(teams, { player: keeper, pairWeights, preferRecency })[0];
    teams[target].members.push(keeper);
  }

  // 2) 나머지는 티어 순 스네이크 드래프트 — 한 라운드에 팀마다 한 명씩,
  //    인원이 적은 팀부터 받고 다음 라운드는 순서를 뒤집는다.
  //    인원·점수가 같은 팀끼리는 최근에 같이 뛴 선수가 적은 팀을 먼저 고른다.
  const field = rest.slice();
  let cursor = 0;
  let round = 0;
  while (cursor < field.length) {
    const order = weakestFirst(teams, { player: field[cursor], pairWeights, preferRecency });
    const fullRound = field.length - cursor >= teams.length;
    if (round % 2 === 1 && fullRound) order.reverse();
    for (const index of order) {
      if (cursor >= field.length) break;
      teams[index].members.push(field[cursor]);
      cursor += 1;
    }
    round += 1;
  }
  return teams;
}

/**
 * 자동 배분.
 * @param {Array} players normalizePlayers 결과(또는 CSV 명단에서 만든 선수 목록)
 * @param {{teamCount?:number, variant?:number, recentTeams?:Array, teamKeys?:Array<string>}} options
 *   recentTeams: 직전 1~2회 자체전 팀 편성 — 같은 팀 겹침을 줄이는 데만 쓴다.
 *   teamKeys: 팀 자리별 조끼 색 key(없으면 옐로우·주황·검정).
 * @returns {{teams:Array, teamCount:number, playerCount:number, spread:number,
 *   overlapCount:number, overlapPrev:number, overlap:Object}}
 *   teams[i] = { key, name, color, soft, text, members, total, avg, count, counts }
 */
export function buildTeams(players, { teamCount = 2, variant = 0, recentTeams = [], teamKeys = null } = {}) {
  const count = TEAM_COUNTS.includes(Number(teamCount)) ? Number(teamCount) : 2;
  const colors = teamColorsFor(count, teamKeys);
  const recent = normalizeRecentTeams(recentTeams);
  const pairWeights = recent.length ? pairWeightsOf(recent) : null;
  const prepared = (players || []).map((player) => ({
    ...player,
    name: player.name || player.display_name || '팀원',
    tier: player.tier || null,
    position: groupOf(player.position),
    score: Number.isFinite(player.score) ? player.score : tierScore(player.tier),
  }));
  const roster = sortForDraft(prepared, Math.max(0, Math.floor(variant) || 0));

  // 후보 편성을 여러 번 짜 보고, 균형은 지키면서 최근 편성 겹침이 가장 적은 것을 쓴다.
  // (같은 입력이면 같은 결과 — 난수는 seed로 고정되어 있다.)
  const candidates = [];
  const consider = (teams) => {
    const base = balanceOptimize(teams, { pairWeights });
    const overlap = pairWeights ? overlapCost(teams.map((team) => team.members), pairWeights) : 0;
    candidates.push({ teams, cost: { ...base, overlap } });
  };
  consider(draftTeams(roster, count, { colors }));
  if (pairWeights && roster.length > 2) {
    consider(draftTeams(roster, count, { pairWeights, preferRecency: true, colors }));
    // 직전 편성에서 같이 뛴 선수를 먼저 갈라놓은 순서로 짜 본 후보 — 가장 효과가 크다.
    const prevIndex = previousTeamIndex(recent);
    consider(draftTeams(sortForDraft(prepared, 0, null, prevIndex), count, { colors }));
    const starts = roster.length > 60 ? 0 : 6;
    for (let index = 0; index < starts; index += 1) {
      consider(draftTeams(sortForDraft(prepared, 0, index + 1, prevIndex), count, { colors }));
    }
  }

  // 가장 좋은 균형을 기준으로, 포지션 1선·티어 2점까지의 작은 여유 안에서 겹침이 적은 편성을 고른다.
  const minPosition = Math.min(...candidates.map((item) => item.cost.positionGap));
  const nearBest = candidates.filter((item) => item.cost.positionGap === minPosition);
  const minSize = Math.min(...nearBest.map((item) => item.cost.sizeGap));
  const tightest = nearBest.filter((item) => item.cost.sizeGap === minSize);
  const minTier = Math.min(...tightest.map((item) => item.cost.tierGap));
  const region = {
    positionGap: minPosition + POSITION_SLACK,
    sizeGap: minSize,
    tierGap: minTier + TIER_SLACK,
  };
  const allowed = candidates.filter(
    (item) => item.cost.positionGap <= region.positionGap && item.cost.sizeGap <= region.sizeGap && item.cost.tierGap <= region.tierGap,
  );
  const chosen = allowed.reduce((best, item) => (item.cost.overlap < best.cost.overlap ? item : best), allowed[0] || candidates[0]);
  // 포지션·인원·티어 균형을 지킨 채 전주·전전주와 덜 겹치게 다듬는다.
  if (pairWeights) refineOverlap(chosen.teams, pairWeights, region);
  const teams = chosen.teams;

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
  const overlap = overlapSummary(result, recent);

  return {
    teams: result,
    teamCount: count,
    playerCount: roster.length,
    spread,
    overlap,
    overlapCount: overlap.total,
    overlapPrev: overlap.prev,
  };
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

/**
 * 저장된 편성(matches.scrimmage_teams)을 지금 참석자 기준으로 되살린다.
 * 저장된 팀의 key·이름·색을 팔레트에서 다시 찾아 soft/text까지 맞춘다.
 * 예전 청팀·백팀·홍팀 저장 데이터도 그대로 복원된다(색을 못 찾으면 자리 기본 색).
 */
export function hydrateTeams(saved, players, { teamCount = 2 } = {}) {
  const byId = new Map((players || []).map((player) => [player.user_id, player]));
  const stored = Array.isArray(saved?.teams) ? saved.teams : [];
  if (!stored.length) return null;
  const teams = stored.slice(0, 3).map((team, index) => {
    const preset = paletteFor(team) || defaultTeamColor(index);
    const members = (team.members || [])
      .map((userId) => byId.get(userId))
      .filter(Boolean)
      .sort(memberSort);
    const stats = teamStats(members);
    return {
      key: team.key || preset.key,
      name: team.name || preset.name,
      color: team.color || preset.color,
      soft: team.soft || preset.soft,
      text: team.text || preset.text,
      members,
      total: stats.total,
      avg: stats.avg,
      count: stats.count,
      counts: stats.counts,
    };
  });
  return { teams, teamCount: stored.length || teamCount, savedAt: saved?.savedAt || null };
}

/** 겹침 배지 문구: "전주 대비 겹침 3쌍 · 전전주 대비 겹침 5쌍". 기록이 없으면 빈 문자열. */
export function describeOverlap(overlap) {
  const items = overlap?.items || [];
  if (!items.length) return '';
  return items.map((item) => `${item.label} 대비 겹침 ${item.count}쌍`).join(' · ');
}

/** 편성 점수 요약: "청팀 20.5 · 백팀 20.0 (차이 0.5)". 시트 상단 문구에 쓴다. */
export function describeSpread(teams) {
  if (!teams?.length) return '';
  const totals = teams.map((team) => team.total);
  const gap = Math.max(...totals) - Math.min(...totals);
  return `팀 점수 차이 ${gap}점`;
}

// ---------------------------------------------------------------------------
// 플랩식 팀 현황 — 티어 비율 막대 · 팀 평균 · 밸런스 편차
// ---------------------------------------------------------------------------

const TIER_KEYS = TIERS.map((tier) => tier.value);
const MIX_BUCKETS = [
  ...TIERS.map((tier) => ({ value: tier.value, label: tier.label, grade: tier.grade, color: tier.color })),
  { value: 'none', label: UNKNOWN_TIER.label, grade: UNKNOWN_TIER.grade, color: UNKNOWN_TIER.color },
];

function round1(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

/**
 * 티어별 인원수(0040 scrimmage_team_summary의 tiers 등)에서 비율 막대·범례를 만든다.
 *   · counts의 키는 '1'..'6' 또는 'none'(미지정). 모르는 키는 'none'으로 합친다.
 *   · 막대는 ratio(0~1)를 그대로 flex-grow로 쓰고, 요약 숫자는 pct(합이 100)를 쓴다.
 * @returns {{ total:number, known:number, unknown:number, items:Array<{value,label,grade,color,count,ratio,pct}> }}
 */
export function tierMixFromCounts(source) {
  const counts = { none: 0 };
  for (const key of TIER_KEYS) counts[key] = 0;
  if (source && typeof source === 'object') {
    for (const [key, value] of Object.entries(source)) {
      const count = Math.max(0, Math.trunc(Number(value) || 0));
      const bucket = TIER_KEYS.includes(String(key)) ? String(key) : 'none';
      counts[bucket] = (counts[bucket] || 0) + count;
    }
  }
  const total = TIER_KEYS.reduce((sum, key) => sum + counts[key], 0) + counts.none;
  const items = MIX_BUCKETS.filter((bucket) => counts[bucket.value] > 0).map((bucket) => ({
    ...bucket,
    count: counts[bucket.value],
    ratio: total ? counts[bucket.value] / total : 0,
  }));
  // 정수 퍼센트 합을 100으로 맞춘다 — 큰 나머지부터 1씩 채운다.
  const raw = items.map((item) => item.ratio * 100);
  const pct = raw.map((value) => Math.floor(value));
  let remainder = total ? 100 - pct.reduce((sum, value) => sum + value, 0) : 0;
  const order = raw
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let i = 0; i < order.length && remainder > 0; i += 1, remainder -= 1) pct[order[i].index] += 1;
  items.forEach((item, index) => {
    item.pct = pct[index];
  });
  return { total, known: total - counts.none, unknown: counts.none, items, counts };
}

/**
 * 팀원 목록의 티어 비율(1티어~6티어 + 미지정).
 *   · 막대는 ratio(0~1)를 그대로 flex-grow로 쓰고, 요약 숫자는 pct(합이 100)를 쓴다.
 *   · 미지정(NULL)은 'none' 버킷으로 함께 센다(점수는 3점).
 * @returns {{ total:number, known:number, unknown:number, items:Array<{value,label,grade,color,count,ratio,pct}> }}
 */
export function tierMix(members) {
  const list = Array.isArray(members) ? members : [];
  const counts = { none: 0 };
  for (const key of TIER_KEYS) counts[key] = 0;
  for (const member of list) {
    const key = tierKeyOf(member?.tier);
    counts[key] = (counts[key] || 0) + 1;
  }
  return tierMixFromCounts(counts);
}

/**
 * 저장된 자체전 편성(hydrateTeams 결과)에 서버가 준 팀별 집계(scrimmage_team_summary, 0040)를 얹는다.
 *   · 일반 팀원에게는 남의 개인 티어가 NULL로 내려오므로(0040), 팀 비율 막대·평균·밸런스는
 *     개인 값 대신 이 집계(count/total/avg/tiers)로 그린다.
 *   · summary가 없으면(운영진 보기이거나 0040 이전 서버) saved를 그대로 돌려준다.
 *   · 팀 순서는 저장된 편성과 집계가 같은 순서(ord)다.
 */
export function applyScrimmageSummary(saved, summary) {
  if (!saved || !Array.isArray(saved.teams) || !Array.isArray(summary?.teams)) return saved;
  const num = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));
  const teams = saved.teams.map((team, index) => {
    const stat = summary.teams[index];
    if (!stat || !stat.tiers || typeof stat.tiers !== 'object') return team;
    const mix = tierMixFromCounts(stat.tiers);
    const count = Number.isFinite(num(stat.count)) ? num(stat.count) : mix.total;
    const total = Number.isFinite(num(stat.total)) ? num(stat.total) : team.total;
    const avg = Number.isFinite(num(stat.avg)) ? num(stat.avg) : count ? round1(total / count) : 0;
    return { ...team, count, total, avg, tiers: stat.tiers, mix, summary: true };
  });
  return { ...saved, teams };
}

/** 팀 평균 티어 점수 편차(평균 차이)에 따른 밸런스 등급. */
export const BALANCE_LEVELS = [
  { maxAvgGap: 0.3, label: '아주 좋음', tone: 'good' },
  { maxAvgGap: 0.6, label: '좋음', tone: 'good' },
  { maxAvgGap: 1.0, label: '보통', tone: 'mid' },
];

export function balanceLevel(avgGap) {
  const gap = Math.max(0, Number(avgGap) || 0);
  const found = BALANCE_LEVELS.find((level) => gap <= level.maxAvgGap);
  return found ? { ...found } : { maxAvgGap: Infinity, label: '조정 필요', tone: 'warn' };
}

/**
 * 팀별 평균 티어 점수와 밸런스 편차.
 *   · avg: 팀원 티어 점수(1티어=6 … 6티어=1, 미지정=3)의 평균(소수 1자리)
 *   · avgGap: 가장 높은 팀 평균 - 가장 낮은 팀 평균(소수 1자리)
 *   · totalGap: 팀 점수 합의 최대-최소 차이
 * @returns {{teams:Array, avgGap:number, totalGap:number, label:string, tone:string}}
 */
export function teamBalance(teams) {
  const list = (teams || []).map((team) => {
    const members = Array.isArray(team?.members) ? team.members : [];
    const count = Number.isFinite(team?.count) ? team.count : members.length;
    const total = Number.isFinite(team?.total)
      ? team.total
      : members.reduce((sum, member) => sum + (Number.isFinite(member?.score) ? member.score : tierScore(member?.tier)), 0);
    const avg = Number.isFinite(team?.avg) ? round1(team.avg) : count ? round1(total / count) : 0;
    return {
      key: team?.key || null,
      name: team?.name || '팀',
      color: team?.color || null,
      count,
      total,
      avg,
    };
  });
  const filled = list.filter((team) => team.count > 0);
  const avgs = filled.map((team) => team.avg);
  const totals = filled.map((team) => team.total);
  const avgGap = avgs.length ? round1(Math.max(...avgs) - Math.min(...avgs)) : 0;
  const totalGap = totals.length ? Math.max(...totals) - Math.min(...totals) : 0;
  const level = balanceLevel(avgGap);
  return { teams: list, avgGap, totalGap, label: level.label, tone: level.tone };
}

/** 한 줄 밸런스 요약: "평균 차이 0.2점 · 균형 아주 좋음". 팀이 없으면 빈 문자열. */
export function describeBalance(teams) {
  const balance = teamBalance(teams);
  if (!balance.teams.some((team) => team.count > 0)) return '';
  return `평균 차이 ${balance.avgGap.toFixed(1)}점 · 균형 ${balance.label}`;
}

/** 팀별 평균 비교 문구: "청팀 4.2 · 백팀 4.0". */
export function describeTeamAverages(teams) {
  const balance = teamBalance(teams);
  return balance.teams
    .filter((team) => team.count > 0)
    .map((team) => `${team.name} ${team.avg.toFixed(1)}`)
    .join(' · ');
}
