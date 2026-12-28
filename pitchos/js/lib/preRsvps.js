// 가입 전 팀원 경기 참석 투표(match_pre_member_rsvps, 0043) — 화면이 쓰는 순수 규칙.
//
// 아직 앱에 가입하지 않은 팀원(team_pre_members)은 계정(user_id)이 없어 match_rsvps에
// 투표할 수 없다. 운영진이 대신 체크한 가입 전 팀원의 참석을 팀원 투표와 합쳐서
//  · 참석 인원(참석·지각·미정·불참) 합산
//  · 경기 상세 '투표 현황' 목록
//  · 자체전 자동 팀 배정(선수 목록 + 티어)
// 에 함께 넣는다.
//
// 0040 규칙: 가입 전 명단의 개인 tier 는 운영진 또는 연결된 본인에게만 내려온다
// (match_pre_member_rsvp_directory 뷰가 그 밖에는 NULL). 이 파일은 내려온 값을 그대로
// 쓰기만 하고 따로 가려내지 않는다 — 개인 티어 배지는 화면에서 canSeeTier로 한 번 더 가린다.
//
// 0043 중복 제거: team_pre_members.linked_user_id 가 지금 그 팀의 활동 팀원(user_id)과
// 같으면, 그 사람은 계정 투표(match_rsvps)로 이미 세므로 가입 전 투표 행은 뺀다.
// (서버 뷰와 save_scrimmage_teams·scrimmage_team_summary 도 같은 규칙으로 뺀다.)
//
// DOM·네트워크 없이 여기 있는 함수만 web/tests에서 그대로 불러 검증한다.

import { tierScore } from './tiers.js';

export const PRE_RSVP_STATUSES = ['going', 'late', 'maybe', 'declined'];
export const PRE_RSVP_ATTENDING = ['going', 'late'];

/** 'going' | 'late' | 'maybe' | 'declined' 중 하나면 그 값, 아니면 null. */
export function normalizePreRsvpStatus(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return PRE_RSVP_STATUSES.includes(key) ? key : null;
}

/** 참석으로 세는 상태인가(참석·지각). */
export function isPreRsvpAttending(status) {
  return PRE_RSVP_ATTENDING.includes(String(status ?? '').trim().toLowerCase());
}

/** 지금 이 팀의 활동 팀원(active)인지. status가 없으면(구 데이터) active로 본다. */
function isActiveMember(member) {
  return (member?.status || 'active') === 'active';
}

/** 가입 전 명단 행의 linked_user_id — 행에 없으면 preMemberById(명단 목록)에서 찾는다. */
function linkedUserIdOf(row, preMemberById = null) {
  if (row?.linked_user_id) return row.linked_user_id;
  const id = row?.pre_member_id || row?.id || null;
  if (id && preMemberById?.get) return preMemberById.get(id)?.linked_user_id || null;
  return null;
}

/**
 * 가입 전 명단 항목이 지금 활동 중인 팀원 계정과 연결되어 있는가.
 * true면 그 사람은 계정 투표(match_rsvps)로 이미 세므로 가입 전 투표에서는 뺀다.
 */
export function isPreMemberLinkedActive(row, members = [], preMemberById = null) {
  const linked = linkedUserIdOf(row, preMemberById);
  if (!linked) return false;
  return (members || []).some((member) => member?.user_id === linked && isActiveMember(member));
}

/**
 * 활동 중인 팀원 계정과 겹치는(이미 연결된) 가입 전 투표 행을 뺀다 — 0043 중복 제거.
 * linked_user_id 가 있는데 그 계정이 팀에서 나갔으면(비활성) 다시 가입 전 팀원으로 센다.
 */
export function excludeLinkedPreRsvps(preRows, members = [], preMemberById = null) {
  return (preRows || []).filter((row) => row && !isPreMemberLinkedActive(row, members, preMemberById));
}

/**
 * 가입 전 투표 행(match_pre_member_rsvp_directory)을 팀원 투표 행(match_rsvp_directory)과
 * 같은 모양으로 바꾼다. user_id 자리에 가입 전 명단 id(pre_member_id)를 쓰고,
 * is_pre_member: true 로 구분한다.
 */
export function preRsvpAsRow(row, preMemberById = null) {
  const id = row?.pre_member_id || row?.id || null;
  const reg = id && preMemberById?.get ? preMemberById.get(id) : null;
  return {
    match_id: row?.match_id || null,
    user_id: id,
    pre_member_id: id,
    status: normalizePreRsvpStatus(row?.status) || row?.status || null,
    note: row?.note ?? null,
    responded_at: row?.responded_at ?? null,
    display_name: row?.name || reg?.name || '가입 전 팀원',
    role: row?.role || reg?.role || 'player',
    jersey_number: row?.jersey_number ?? reg?.jersey_number ?? null,
    position: row?.position ?? reg?.position ?? null,
    tier: row?.tier ?? null,
    linked_user_id: linkedUserIdOf(row, preMemberById),
    is_pre_member: true,
  };
}

/**
 * 팀원 투표 + 가입 전 팀원 투표를 하나의 목록으로 합친다.
 * 가입 전 행 중 활동 중인 팀원 계정에 연결된 사람(linked_active)은 뺀다(중복 제거).
 * @param {Array} memberRows match_rsvp_directory 행
 * @param {Array} preRows    match_pre_member_rsvp_directory 행
 * @param {Array} members    지금 팀원 목록(team_member_directory) — linked_user_id 중복 제거에만 쓴다
 */
export function combineRsvpRows(memberRows, preRows, members = [], preMemberById = null) {
  const pre = excludeLinkedPreRsvps(preRows, members, preMemberById).map((row) => preRsvpAsRow(row, preMemberById));
  return [...(memberRows || []), ...pre];
}

/** 상태별 인원 — { going, late, maybe, declined, no_response, pre_member }. */
export function rsvpCounts(rows) {
  const out = { going: 0, late: 0, maybe: 0, declined: 0, no_response: 0, pre_member: 0 };
  for (const row of rows || []) {
    if (!row) continue;
    const status = String(row.status || 'no_response');
    out[status] = (out[status] || 0) + 1;
    if (row.is_pre_member) out.pre_member = (out.pre_member || 0) + 1;
  }
  return out;
}

/** 참석(참석·지각) 행만. 가입 전 행(is_pre_member)도 함께 들어온다. */
export function attendingRows(rows) {
  return (rows || []).filter((row) => row && isPreRsvpAttending(row.status));
}

/**
 * 가입 전 투표 행을 자체전 선수 목록 입력(normalizePlayers가 읽는 모양)으로 바꾼다.
 *   · user_id 자리에 pre_member_id — 자체전 편성의 선수 id 로 쓴다(계정 UUID와 겹치지 않는다).
 *   · tier 는 뷰가 0040 규칙으로 마스킹해 내려준 값 그대로 — 운영진은 실제 값, 일반 팀원은 NULL.
 *   · position 은 넓은 포지션(GK/DF/MF/FW).
 */
export function preRsvpPlayerRows(preRows, { members = [], preMemberById = null } = {}) {
  return excludeLinkedPreRsvps(preRows, members, preMemberById).map((source) => {
    const row = preRsvpAsRow(source, preMemberById);
    return {
      user_id: row.pre_member_id,
      pre_member_id: row.pre_member_id,
      linked_user_id: row.linked_user_id,
      display_name: row.display_name,
      status: row.status,
      tier: row.tier,
      position: row.position,
      is_pre_member: true,
      row,
    };
  });
}

/** 자체전 선수 한 명의 점수 — 정규화된 뒤에도 pre-member의 tier로 점수가 맞는지 확인할 때 쓴다. */
export function preRsvpPlayerScore(row) {
  return tierScore(row?.tier);
}

/**
 * 운영진 대리 체크 목록 — 지금 팀의 가입 전 명단(pending) 중, 이 경기의 체크 상태를 붙여 돌려준다.
 * 이미 활동 팀원 계정에 연결된 명단 항목(linked_active)은 계정으로 투표하므로 뺀다.
 * @param {Array} preMembers team_pre_member_directory 행(또는 team_pre_members 행)
 * @param {Array} preRows    match_pre_member_rsvp_directory 행
 * @param {Array} members    지금 팀원 목록
 * @returns {Array<{ preMember, preMemberId, name, position, status, rsvp }>}
 */
export function preMemberChecklist(preMembers, preRows = [], members = []) {
  const byId = new Map((preMembers || []).map((row) => [row?.id, row]).filter(([id]) => Boolean(id)));
  const rsvpById = new Map(
    excludeLinkedPreRsvps(preRows, members, byId)
      .map((row) => [row?.pre_member_id, row])
      .filter(([id]) => Boolean(id)),
  );
  return (preMembers || [])
    .filter((pm) => pm?.id && !isPreMemberLinkedActive(pm, members))
    .map((pm) => {
      const rsvp = rsvpById.get(pm.id) || null;
      return {
        preMember: pm,
        preMemberId: pm.id,
        name: pm.name || '가입 전 팀원',
        position: pm.position || null,
        status: normalizePreRsvpStatus(rsvp?.status),
        rsvp,
      };
    });
}

/** 상태별 인원 요약 문구용 — ['참석 3', '지각 1', '미정 2', '불참 1']에서 0이 아닌 것만. */
export function describePreRsvpCounts(rows) {
  const c = rsvpCounts(rows);
  const parts = [];
  if (c.going) parts.push(`참석 ${c.going}`);
  if (c.late) parts.push(`지각 ${c.late}`);
  if (c.maybe) parts.push(`미정 ${c.maybe}`);
  if (c.declined) parts.push(`불참 ${c.declined}`);
  return parts.join(' · ');
}
