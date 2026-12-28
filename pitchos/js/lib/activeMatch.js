// 경기 직전 '오늘의 팀' 팝업 · 하단 '현재 매치 보기' 플로팅 바의 순수 판정.
//
// 2026-12-28 요청(web-0.22.0): 자체전 팀 편성이 저장된 경기가 곧 시작하면
//   1) 앱에 들어올 때 '오늘의 팀' 바텀시트를 한 번 자동으로 띄우고(같은 경기를
//      닫으면 다시 자동으로 띄우지 않는다 — localStorage에 기록),
//   2) 하단 탭바 바로 위에 '현재 매치 보기' 플로팅 바를 띄운다(탭하면 팝업을 다시 연다).
//
// 활성 매치 시간: 킥오프 10분 전 ~ 킥오프 2시간 뒤.
//   · 0022(라인업 10분 전 공개)와 같은 10분 리드 타임이다(LINEUP_REVEAL_LEAD_MS).
//   · 운영진이 라인업을 먼저 수동 공개(lineup_revealed_at / lineup_reveal_mode='now')한
//     경기는 공개한 순간부터 창이 열린다 — 이미 팀이 공개됐으니 팝업·바를 바로 보여 준다.
//   · 창의 끝은 언제나 킥오프 + 2시간이다. 시간이 지나면 팝업·바 모두 자동으로 사라진다.
//
// DOM·네트워크 없이 여기 있는 함수만 web/tests/activeMatch.test.js가 검증한다.
// 시험에 쓰는 이름·id는 모두 가짜다.

import { formatClock } from './format.js';

export const ACTIVE_LEAD_MS = 10 * 60 * 1000;
export const ACTIVE_TAIL_MS = 2 * 60 * 60 * 1000;
/** 같은 경기의 '오늘의 팀' 자동 팝업을 다시 띄우지 않기 위한 localStorage 접두어. */
export const SEEN_TEAM_POPUP_PREFIX = 'jokbal:seenTeamPopup:';

function toMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function nowMs(value) {
  const ms = toMs(value ?? Date.now());
  return ms === null ? Date.now() : ms;
}

/** 저장된 자체전 팀(matches.scrimmage_teams)이 있는가 — 팀이 저장돼야 팝업·바를 띄운다. */
export function hasScrimmageTeams(match) {
  const teams = match?.scrimmage_teams?.teams;
  return Array.isArray(teams) && teams.length > 0;
}

/**
 * 활성 매치 창(ms). 킥오프를 읽을 수 없으면 null.
 * @returns {{start:number, end:number, kickoffMs:number, revealAt:number, manual:boolean}|null}
 */
export function activeWindow(match) {
  const kickoffMs = toMs(match?.kickoff_at);
  if (kickoffMs === null) return null;
  const revealAt = kickoffMs - ACTIVE_LEAD_MS;
  let start = revealAt;
  const revealedAt = toMs(match?.lineup_revealed_at);
  const manualMode = String(match?.lineup_reveal_mode ?? '').trim().toLowerCase() === 'now';
  if (revealedAt !== null) start = Math.min(start, revealedAt);
  else if (manualMode) start = -Infinity;
  return {
    start,
    end: kickoffMs + ACTIVE_TAIL_MS,
    kickoffMs,
    revealAt,
    manual: revealedAt !== null || manualMode,
  };
}

/**
 * 지금이 이 경기의 활성 시간인가.
 *   · 자체전(팀 연습 제외) · 취소되지 않은 경기 · scrimmage_teams 저장됨
 *   · now ∈ [kickoff - 10분, kickoff + 2시간] (수동 공개면 공개 시각부터)
 */
export function isActiveMatch(match, now = Date.now()) {
  if (!match || match.status === 'canceled' || match.kind === 'practice') return false;
  if (match.match_type !== 'scrimmage') return false;
  if (!hasScrimmageTeams(match)) return false;
  const window = activeWindow(match);
  if (!window) return false;
  const at = nowMs(now);
  return at >= window.start && at <= window.end;
}

/** 활성 매치 중 하나 — 지금 시각에 가장 가까운 킥오프의 경기. 없으면 null. */
export function pickActiveMatch(matches = [], now = Date.now()) {
  const at = nowMs(now);
  const active = (matches || []).filter((match) => isActiveMatch(match, at));
  if (!active.length) return null;
  return active
    .map((match) => ({ match, gap: Math.abs((toMs(match.kickoff_at) ?? 0) - at) }))
    .sort((a, b) => a.gap - b.gap)[0].match;
}

/** localStorage 키: jokbal:seenTeamPopup:<matchId> */
export function teamPopupSeenKey(matchId) {
  return `${SEEN_TEAM_POPUP_PREFIX}${matchId || ''}`;
}

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** 사용자가 이 경기의 '오늘의 팀' 팝업을 이미 닫았는가. */
export function hasSeenTeamPopup(matchId, storage = defaultStorage()) {
  if (!matchId) return false;
  try {
    return Boolean(storage?.getItem(teamPopupSeenKey(matchId)));
  } catch {
    return false;
  }
}

/** 팝업을 닫았을 때 기록한다. 저장소를 못 쓰면 false(화면은 세션 기억으로 한 번만 띄운다). */
export function markTeamPopupSeen(matchId, storage = defaultStorage()) {
  if (!matchId) return false;
  try {
    if (!storage) return false;
    storage.setItem(teamPopupSeenKey(matchId), new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}

/** 앱에 들어올 때 '오늘의 팀' 팝업을 자동으로 띄울지 — 활성 시간이고 아직 안 닫은 경기. */
export function shouldAutoOpenTeamPopup({ match, now = Date.now(), storage = defaultStorage() } = {}) {
  if (!isActiveMatch(match, now)) return false;
  return !hasSeenTeamPopup(match.id, storage);
}

/**
 * 내가 팀 명단에 있는지 찾을 때 쓰는 id 목록.
 *   · 내 계정 id(user_id)
 *   · 내 계정에 연결된 가입 전 팀원 id — 저장된 팀 명단은 linked_user_id가 아니라
 *     pre_member_id로 선수를 담는다(0043). preRows(match_pre_member_rsvp_directory)의
 *     linked_user_id가 내 계정과 같으면 그 행의 pre_member_id도 내 id다.
 */
export function myTeamMemberIds(userId, preRows = []) {
  const ids = [];
  if (userId) ids.push(String(userId));
  for (const row of preRows || []) {
    const linked = row?.linked_user_id;
    if (!userId || !linked || String(linked) !== String(userId)) continue;
    const preId = row?.pre_member_id || row?.id || null;
    if (preId && !ids.includes(String(preId))) ids.push(String(preId));
  }
  return ids;
}

/**
 * 저장된 자체전 팀에서 내 팀을 찾는다(user_id 또는 linked_user_id 경유).
 * @returns {{ index:number, team:object, via:'user'|'linked', memberId:string }|null}
 */
export function findMyTeam(match, { userId = null, preRows = [] } = {}) {
  if (!userId) return null;
  const teams = match?.scrimmage_teams?.teams;
  if (!Array.isArray(teams)) return null;
  const ids = myTeamMemberIds(userId, preRows);
  const linked = new Set(ids.filter((id) => id !== String(userId)));
  for (let index = 0; index < teams.length; index += 1) {
    const team = teams[index];
    const members = Array.isArray(team?.members) ? team.members.map(String) : [];
    for (const memberId of ids) {
      if (!members.includes(memberId)) continue;
      return { index, team, via: linked.has(memberId) ? 'linked' : 'user', memberId };
    }
  }
  return null;
}

/**
 * 하단 '현재 매치 보기' 플로팅 바가 그릴 내용. 활성 매치가 아니면 null(바를 숨긴다).
 *   · 내 팀이 있으면: 내 팀 조끼 색 점 · 팀 이름 · "20:00 · 구장" · "현재 매치 보기 →"
 *   · 팀에 없으면   : '자체전 팀 확인' · "20:00 · 구장" · "현재 매치 보기 →"
 */
export function floatingBarModel({ match, now = Date.now(), userId = null, preRows = [] } = {}) {
  if (!isActiveMatch(match, now)) return null;
  const mine = findMyTeam(match, { userId, preRows });
  const team = mine?.team || null;
  const timeText = formatClock(match.kickoff_at);
  const venueText = String(match.pitch_name || '').trim() || '구장 미정';
  return {
    matchId: match.id,
    hasTeam: Boolean(team),
    lead: team ? String(team.name || '내 팀') : '자체전 팀 확인',
    teamKey: team ? team.key || null : null,
    teamColor: team ? team.color || null : null,
    timeText,
    venueText,
    subtitle: `${timeText} · ${venueText}`,
    cta: '현재 매치 보기 →',
  };
}
