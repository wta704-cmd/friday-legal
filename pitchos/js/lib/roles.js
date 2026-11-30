// 팀 직책 6종(0018): 회장 · 부회장 · 주장 · 코치 · 서기 · 선수(기본값).
// 순수 함수만 둔다(DOM·네트워크 없음) — web/tests에서 검증한다.
// 서버(0018 set_member_role)가 같은 규칙으로 최종 판단하고, 이 모듈은 화면의
// 배지·직책 선택지·버튼 노출만 같은 기준으로 맞춘다.

export const TEAM_ROLES = [
  {
    value: 'president',
    label: '회장',
    tone: 'president',
    rank: 0,
    staff: true,
    board: true,
    desc: '팀 삭제·회장 위임·직책 임명까지',
  },
  {
    value: 'vice_president',
    label: '부회장',
    tone: 'vice',
    rank: 1,
    staff: true,
    board: true,
    desc: '팀 수정·회장을 뺀 직책 임명',
  },
  {
    value: 'captain',
    label: '주장',
    tone: 'captain',
    rank: 2,
    staff: true,
    board: false,
    desc: '경기·라인업·자체전 팀 편성',
  },
  {
    value: 'coach',
    label: '코치',
    tone: 'coach',
    rank: 3,
    staff: true,
    board: false,
    desc: '전술·라인업·티어·포지션',
  },
  {
    value: 'secretary',
    label: '서기',
    tone: 'secretary',
    rank: 4,
    staff: true,
    board: false,
    desc: '일정·투표·게시판 운영 보조',
  },
  {
    value: 'player',
    label: '선수',
    tone: 'player',
    rank: 5,
    staff: false,
    board: false,
    desc: '본인 포지션·투표·기록',
  },
];

export const ROLE_CODES = TEAM_ROLES.map((role) => role.value);
export const DEFAULT_ROLE = 'player';
export const PRESIDENT_ROLE = 'president';
export const VICE_PRESIDENT_ROLE = 'vice_president';
export const STAFF_ROLE_CODES = TEAM_ROLES.filter((role) => role.staff).map((role) => role.value);
export const BOARD_ROLE_CODES = TEAM_ROLES.filter((role) => role.board).map((role) => role.value);

/** 후보 코드를 정규화한다(모르는 값·빈 값은 선수). */
export function normalizeRole(code) {
  const value = String(code || '').trim().toLowerCase();
  return ROLE_CODES.includes(value) ? value : DEFAULT_ROLE;
}

export function roleOf(code) {
  const value = String(code || '').trim().toLowerCase();
  return TEAM_ROLES.find((role) => role.value === value) || null;
}

export function roleLabel(code) {
  return roleOf(code)?.label || (code ? String(code) : roleOf(DEFAULT_ROLE).label);
}

export function roleRank(code) {
  return roleOf(code)?.rank ?? TEAM_ROLES.length;
}

export function isKnownRole(code) {
  return Boolean(roleOf(code));
}

export function isPresident(code) {
  return normalizeRole(code) === PRESIDENT_ROLE;
}

export function isBoard(code) {
  return BOARD_ROLE_CODES.includes(normalizeRole(code));
}

export function isStaff(code) {
  return STAFF_ROLE_CODES.includes(normalizeRole(code));
}

export function isPlainPlayer(code) {
  return normalizeRole(code) === DEFAULT_ROLE;
}

/**
 * 서버(0018 set_member_role)와 같은 권한표.
 *   · 회장 직책을 주거나 회장의 직책을 바꾸는 일 → 회장만
 *   · 부회장 직책, 또는 본인 직책 변경 → 회장·부회장만
 *   · 그 밖(주장/코치/서기/선수) → 운영진이 다른 팀원에게
 */
export function canAssignRole(callerRole, targetRole, nextRole, { self = false } = {}) {
  if (!isStaff(callerRole)) return false;
  const current = normalizeRole(targetRole);
  const next = normalizeRole(nextRole);
  if (current === next) return true;
  if (current === PRESIDENT_ROLE || next === PRESIDENT_ROLE) return isPresident(callerRole);
  if (current === VICE_PRESIDENT_ROLE || next === VICE_PRESIDENT_ROLE || self) return isBoard(callerRole);
  return true;
}

/** 직책 선택지(선택할 수 없는 값은 disabled로 표시). */
export function roleChoicesFor(callerRole, targetRole, { self = false } = {}) {
  return TEAM_ROLES.map((role) => ({
    ...role,
    disabled: !canAssignRole(callerRole, targetRole, role.value, { self }),
  }));
}

/**
 * 직책 이름 뒤의 조사(으로/로): 받침이 없거나 ㄹ이면 '로', 그 밖은 '으로'.
 * '주장(으)로' 같은 기계적인 표기를 피한다.
 */
export function roleParticle(label) {
  const text = String(label || '');
  const code = text.charCodeAt(text.length - 1);
  if (Number.isNaN(code) || code < 0xac00 || code > 0xd7a3) return '로';
  const jong = (code - 0xac00) % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

/** 배지 톤: 회장 골드, 부회장·주장·코치·서기 포인트, 선수는 뉴트럴. */
export function roleBadgeTone(code) {
  const role = roleOf(code);
  if (!role || role.value === DEFAULT_ROLE) return 'muted';
  return role.tone;
}

/** 서버(remove_team_member)와 같은 규칙: 회장은 회장만, 부회장은 임원만 내보낼 수 있다. */
export function canRemoveMember(callerRole, targetRole) {
  if (!isStaff(callerRole)) return false;
  const target = normalizeRole(targetRole);
  if (target === PRESIDENT_ROLE) return isPresident(callerRole);
  if (target === VICE_PRESIDENT_ROLE) return isBoard(callerRole);
  return true;
}

/** 회장은 팀에 한 명 — 이 팀원을 회장으로 올리면 기존 회장은 부회장이 된다. */
export function handsOverPresidency(callerRole, targetRole, nextRole) {
  return (
    isPresident(callerRole) &&
    normalizeRole(targetRole) !== PRESIDENT_ROLE &&
    normalizeRole(nextRole) === PRESIDENT_ROLE
  );
}

/** 직책 순(회장 → 선수), 같은 직책이면 이름 순. */
export function sortMembersByRole(members = []) {
  return [...members].sort((a, b) => {
    const diff = roleRank(a?.role) - roleRank(b?.role);
    if (diff) return diff;
    return String(a?.display_name || '').localeCompare(String(b?.display_name || ''), 'ko');
  });
}
