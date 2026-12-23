// 가입 전 팀원 명단(team_pre_members, 0032 · 상세정보 0034) — 화면이 쓰는 순수 규칙.
//
// 아직 앱에 가입하지 않은 팀원은 계정(user_id)이 없다. 가짜 계정을 만들지 않고
// 이름 + 출생연도(birth_year)로 명단에 둔다. 나이는 저장하지 않는다 —
// 화면에서만 new Date().getFullYear() - birth_year 로 계산한다.
// 0034부터는 일반 팀원(team_members)처럼 티어(0035: SS/S/A/B/C/rookie)·축구/풋살 상세 포지션·
// 표시용 직책(주장·코치·서기·선수)·등번호(0~99)를 함께 수정할 수 있다.
// 이름만으로 가입 계정을 자동 연결하지 않는다: 연결은 운영진이 직접 고른다.
// DOM·네트워크 없이 여기 있는 함수만 web/tests에서 그대로 불러 검증한다.

import { TIERS, tierOf, primaryPosition } from './positions.js';

export const PRE_MEMBER_NAME_MAX = 24;
export const PRE_MEMBER_BIRTH_YEAR_MIN = 1940;
export const PRE_MEMBER_BIRTH_YEAR_MAX = 2020;

// 0034 — 가입 전 팀원이 고를 수 있는 직책. 회장·부회장은 계정과 권한이 붙는
// 직책이라 여기서는 두지 않는다(가입 후 팀원 화면에서 지정).
export const PRE_MEMBER_ROLE_CODES = ['captain', 'coach', 'secretary', 'player'];
export const PRE_MEMBER_JERSEY_MIN = 0;
export const PRE_MEMBER_JERSEY_MAX = 99;

const SOCCER_POSITION_CODES = ['GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LW', 'RW', 'ST'];
const FUTSAL_POSITION_CODES = ['GK', 'FIXO', 'ALA', 'PIVO'];

// 아래 값들은 DB CHECK 제약(0035)과 같은 목록이어야 한다.

/** 티어 문자열 → TIERS의 value(SS/S/A/B/C/rookie) 또는 null(미지정·모르는 값). */
export function normalizePreMemberTier(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (!key) return null;
  return TIERS.find((tier) => tier.value.toLowerCase() === key)?.value || null;
}

/** 직책 → 허용된 4종 중 하나. 비었거나 모르는 값은 선수(player). */
export function normalizePreMemberRole(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return PRE_MEMBER_ROLE_CODES.includes(key) ? key : 'player';
}

/**
 * 상세정보 입력 검증 — 티어·직책·축구/풋살 포지션·등번호.
 * 모두 선택 사항이라 비워 두면 null(직책은 'player')로 저장된다.
 * @returns {{ ok: true, value: { tier: string|null, role: string, positionSoccer: string|null, positionFutsal: string|null, jerseyNumber: number|null } } | { ok: false, code: string, message: string }}
 */
export function validatePreMemberDetails({ tier = null, role = null, soccer = null, futsal = null, jerseyNumber = null } = {}) {
  const tierText = String(tier ?? '').trim();
  const cleanTier = normalizePreMemberTier(tierText);
  if (tierText && !cleanTier) {
    return { ok: false, code: 'tier', message: '티어는 SS·S·A·B·C·루키 중에서 골라 주세요.' };
  }

  const roleText = String(role ?? '').trim().toLowerCase();
  if (roleText && !PRE_MEMBER_ROLE_CODES.includes(roleText)) {
    return { ok: false, code: 'role', message: '직책은 주장·코치·서기·선수 중에서 골라 주세요.' };
  }
  const cleanRole = roleText || 'player';

  const cleanSoccer = String(soccer ?? '').trim().toUpperCase() || null;
  if (cleanSoccer && !SOCCER_POSITION_CODES.includes(cleanSoccer)) {
    return { ok: false, code: 'position_soccer', message: '축구 포지션이 올바르지 않습니다.' };
  }
  const cleanFutsal = String(futsal ?? '').trim().toUpperCase() || null;
  if (cleanFutsal && !FUTSAL_POSITION_CODES.includes(cleanFutsal)) {
    return { ok: false, code: 'position_futsal', message: '풋살 포지션이 올바르지 않습니다.' };
  }

  const jerseyText = String(jerseyNumber ?? '').trim();
  let cleanJersey = null;
  if (jerseyText !== '') {
    if (
      !/^\d{1,2}$/.test(jerseyText) ||
      Number(jerseyText) < PRE_MEMBER_JERSEY_MIN ||
      Number(jerseyText) > PRE_MEMBER_JERSEY_MAX
    ) {
      return {
        ok: false,
        code: 'jersey_number',
        message: `등번호는 ${PRE_MEMBER_JERSEY_MIN}~${PRE_MEMBER_JERSEY_MAX} 사이 숫자로 입력해 주세요. (비워 두면 없음)`,
      };
    }
    cleanJersey = Number(jerseyText);
  }

  return {
    ok: true,
    value: {
      tier: cleanTier,
      role: cleanRole,
      positionSoccer: cleanSoccer,
      positionFutsal: cleanFutsal,
      jerseyNumber: cleanJersey,
    },
  };
}

/** 명단 행의 티어 값(SS/S/A/B/C/rookie) 또는 null(미지정). */
export function preMemberTier(row) {
  return tierOf(row?.tier)?.value || null;
}

/** 명단 행의 직책(허용 4종, 비었으면 player). */
export function preMemberRole(row) {
  return normalizePreMemberRole(row?.role);
}

/** 티어 칩 필터 — 'ALL'(전체) / 'NONE'(미지정) / 'SS'·'S'·'A'·'B'·'C'·'rookie'. */
export function preMemberMatchesTier(row, filter = 'ALL') {
  if (filter === 'ALL') return true;
  const tier = preMemberTier(row);
  if (filter === 'NONE') return !tier;
  return tier === filter;
}

/**
 * 목록 카드 둘째 줄 — 일반 팀원(memberRow)과 같은 모양: "CB · 41세".
 * 포지션이 없으면 "포지션 미지정", 나이를 계산할 수 없으면 나이만 뺀다.
 */
export function preMemberCardMeta(row, teamMode, now = new Date()) {
  const primary = primaryPosition(row, teamMode);
  const age = preMemberAgeText(row?.birth_year, now);
  return [primary ? primary.code : '포지션 미지정', age].filter(Boolean).join(' · ');
}

/** 이름 다듬기 — 줄바꿈·연속 공백을 한 칸으로, 앞뒤 공백 제거. */
export function normalizePreMemberName(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 출생연도 입력 정리 — 4자리 숫자만 받는다. 아니면 null. */
export function parseBirthYear(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{4}$/.test(text)) return null;
  return Number(text);
}

/**
 * 이름·출생연도 검증(DB CHECK와 같은 범위: 이름 1~24자, 출생연도 1940~2020).
 * @returns {{ ok: true, value: { name: string, birthYear: number } } | { ok: false, code: string, message: string }}
 */
export function validatePreMember({ name, birthYear } = {}) {
  const cleanName = normalizePreMemberName(name);
  if (!cleanName) return { ok: false, code: 'name', message: '이름을 입력해 주세요.' };
  if (cleanName.length > PRE_MEMBER_NAME_MAX) {
    return { ok: false, code: 'name', message: `이름은 ${PRE_MEMBER_NAME_MAX}자 이내로 입력해 주세요.` };
  }
  const year = parseBirthYear(birthYear);
  if (year === null) {
    return { ok: false, code: 'birth_year', message: '출생연도를 4자리 숫자로 입력해 주세요. (예: 1990)' };
  }
  if (year < PRE_MEMBER_BIRTH_YEAR_MIN || year > PRE_MEMBER_BIRTH_YEAR_MAX) {
    return {
      ok: false,
      code: 'birth_year',
      message: `출생연도는 ${PRE_MEMBER_BIRTH_YEAR_MIN}~${PRE_MEMBER_BIRTH_YEAR_MAX} 사이로 입력해 주세요.`,
    };
  }
  return { ok: true, value: { name: cleanName, birthYear: year } };
}

/**
 * 화면에 보여 줄 나이 — birth_year를 저장하지 않고 그때그때 계산한다:
 *   new Date().getFullYear() - birth_year
 * 값이 범위 밖이면 null(표시하지 않는다).
 */
export function preMemberAge(birthYear, now = new Date()) {
  const year = Number(birthYear);
  if (!Number.isInteger(year) || year < PRE_MEMBER_BIRTH_YEAR_MIN || year > PRE_MEMBER_BIRTH_YEAR_MAX) {
    return null;
  }
  const age = new Date(now).getFullYear() - year;
  return age >= 0 && age < 130 ? age : null;
}

/** '31세' — 계산할 수 없으면 빈 문자열. */
export function preMemberAgeText(birthYear, now = new Date()) {
  const age = preMemberAge(birthYear, now);
  return age === null ? '' : `${age}세`;
}

/** 이름 가나다 순, 같으면 출생연도 순. 원본 배열은 건드리지 않는다. */
export function sortPreMembers(rows) {
  return [...(rows || [])].sort((a, b) => {
    const byName = String(a?.name || '').localeCompare(String(b?.name || ''), 'ko');
    if (byName !== 0) return byName;
    return (Number(a?.birth_year) || 0) - (Number(b?.birth_year) || 0);
  });
}

/** 같은 이름·출생연도가 명단에 이미 있는가(수정 중인 자기 자신은 제외). */
export function findDuplicatePreMember(rows, { name, birthYear, excludeId = null } = {}) {
  const target = normalizePreMemberName(name);
  const year = Number(birthYear);
  return (
    (rows || []).find(
      (row) =>
        row?.id !== excludeId &&
        normalizePreMemberName(row?.name) === target &&
        Number(row?.birth_year) === year,
    ) || null
  );
}

/** 이름이 이미 팀에 가입한 활동 팀원과 같은가 — '중복 추가' 경고용(자동 연결 아님). */
export function activeMemberWithName(members, name) {
  const target = normalizePreMemberName(name);
  if (!target) return null;
  return (
    (members || []).find(
      (member) =>
        (member?.status || 'active') === 'active' &&
        normalizePreMemberName(member?.display_name) === target,
    ) || null
  );
}

/** linked_user_id에 해당하는 팀원 행(없으면 null — 나갔거나 다른 팀). */
export function linkedMemberOf(row, members) {
  if (!row?.linked_user_id) return null;
  return (members || []).find((member) => member?.user_id === row.linked_user_id) || null;
}

/**
 * 화면 표시 상태.
 *   · linked  — 연결된 계정이 지금 이 팀의 활동 팀원이다("연결됨").
 *   · pending — 연결이 없거나, 연결된 계정이 더 이상 활동 팀원이 아니다("가입 전").
 * 이름이 같다는 이유만으로 linked가 되지 않는다 — linked_user_id만 본다.
 */
export function preMemberStatus(row, members) {
  const member = linkedMemberOf(row, members);
  return member && (member.status || 'active') === 'active' ? 'linked' : 'pending';
}

/** 상태 배지 — { label, tone }. 가입 전은 주의(노랑), 연결됨은 확인(초록). */
export function preMemberBadge(row, members) {
  return preMemberStatus(row, members) === 'linked'
    ? { label: '연결됨', tone: 'ok' }
    : { label: '가입 전', tone: 'warn' };
}

/** 목록 한 줄의 둘째 줄 — "31세" · "31세 · 계정 홍길동" · "31세 · 연결된 계정이 팀에 없음". */
export function preMemberMeta(row, members, now = new Date()) {
  const parts = [preMemberAgeText(row?.birth_year, now)];
  const member = linkedMemberOf(row, members);
  if (member && (member.status || 'active') === 'active') {
    parts.push(`계정 ${member.display_name}`);
  } else if (row?.linked_user_id) {
    parts.push('연결된 계정이 팀에 없음');
  }
  return parts.filter(Boolean).join(' · ');
}

/** 연결할 수 있는 계정 — 지금 활동 중인 팀원 중, 다른 명단 항목에 이미 연결된 계정은 뺀다. */
export function linkCandidates(members, rows, rowId = null) {
  const taken = new Set(
    (rows || [])
      .filter((row) => row?.id !== rowId && row?.linked_user_id)
      .map((row) => row.linked_user_id),
  );
  return (members || []).filter(
    (member) => member?.user_id && (member.status || 'active') === 'active' && !taken.has(member.user_id),
  );
}

/** 요약 — { total, pending, linked }. */
export function preMemberSummary(rows, members) {
  const list = Array.isArray(rows) ? rows : [];
  let linked = 0;
  for (const row of list) {
    if (preMemberStatus(row, members) === 'linked') linked += 1;
  }
  return { total: list.length, pending: list.length - linked, linked };
}

/**
 * 팀원 목록에 합쳐 보여 줄 '계정 미연결' 인원.
 * 이미 활동 팀원 계정과 연결된 항목(linked)은 그 계정이 팀원 목록에 이미 있으므로 뺀다
 * (연결된 계정이 팀에서 나갔으면 다시 pending으로 돌아와 목록에 보인다).
 */
export function pendingPreMembers(rows, members) {
  return sortPreMembers((rows || []).filter((row) => preMemberStatus(row, members) !== 'linked'));
}

/** 팀원 목록 총 인원 — 활동 팀원 수 + 계정 미연결 인원 수. */
export function rosterCount(members, rows) {
  const active = (members || []).filter((member) => (member?.status || 'active') === 'active').length;
  return active + pendingPreMembers(rows, members).length;
}
