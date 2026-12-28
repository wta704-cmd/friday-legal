// 초대 링크(#/join/CODE) 자동 입장 — 로그인·가입(또는 온보딩) 직후 별도 '팀 가입' 버튼 없이
// join_team_with_code(CODE)를 자동 호출하고 그 팀 상세 화면으로 보낸다.
//
//   · 이미 그 팀의 팀원이면 RPC 없이 그 팀으로 이동한다('이미 참여 중인 팀이에요').
//   · 잘못된/만료된 초대코드는 실패를 돌려준다 — 화면은 가입 시트로 안전하게 폴백한다.
//   · 중복 호출 방지: 같은 사용자·같은 코드의 진행 중 요청은 in-flight 잠금으로 공유하고,
//     성공/실패 결과를 sessionStorage에 남겨 화면을 다시 그려도 RPC를 반복하지 않는다.
//
// 테스트: web/tests/inviteJoin.test.js

export const INVITE_PENDING_KEY = 'jokbal.invite.pending.v1';
export const INVITE_ATTEMPT_KEY = 'jokbal.invite.attempt.v1';
// 소셜 로그인 리다이렉트를 거쳐도 살아남게 이 탭 sessionStorage에 초대코드를 남긴다.
// 오래된 코드가 나중 로그인에 끼어들지 않게 30분이 지나면 무시한다.
export const INVITE_PENDING_TTL_MS = 30 * 60 * 1000;

const inflight = new Map();

function storageOrNull(storage) {
  if (storage) return storage;
  try {
    return globalThis.sessionStorage || null;
  } catch {
    return null;
  }
}

function readJson(storage, key) {
  try {
    const raw = storageOrNull(storage)?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  try {
    storageOrNull(storage)?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeKey(storage, key) {
  try {
    storageOrNull(storage)?.removeItem(key);
  } catch {
    /* 저장소를 못 쓰는 브라우저 — 기록 없이 동작만 한다 */
  }
}

/** 초대코드는 대문자 영숫자 6자리만 남긴다(주소에 붙은 잡음 제거). */
export function normalizeInviteCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function isInviteCode(value) {
  return /^[A-Z0-9]{6}$/.test(String(value ?? ''));
}

export function inviteAttemptKey(userId, code) {
  return `${String(userId || 'anon')}:${normalizeInviteCode(code)}`;
}

/** 내 팀 목록에서 그 초대코드의 팀을 찾는다(이미 참여 중인지 판정). */
export function findTeamByCode(teams, code) {
  const wanted = normalizeInviteCode(code);
  if (!isInviteCode(wanted) || !Array.isArray(teams)) return null;
  return teams.find((team) => normalizeInviteCode(team?.invite_code) === wanted) || null;
}

/** 자동 입장 뒤 바로 열 팀 상세 주소. */
export function teamDetailHash(teamId) {
  return `#/team?team=${encodeURIComponent(String(teamId || ''))}&seg=members`;
}

// --- 이 탭에서 아직 처리하지 않은 초대코드 (소셜 로그인 리다이렉트에서 잃지 않게) ---

export function rememberPendingInvite(storage, code) {
  const wanted = normalizeInviteCode(code);
  if (!isInviteCode(wanted)) return null;
  writeJson(storage, INVITE_PENDING_KEY, { code: wanted, at: Date.now() });
  return wanted;
}

export function pendingInviteCode(storage, now = Date.now) {
  const saved = readJson(storage, INVITE_PENDING_KEY);
  if (!isInviteCode(saved?.code)) return null;
  if (Number.isFinite(saved.at) && now() - saved.at > INVITE_PENDING_TTL_MS) return null;
  return saved.code;
}

export function clearPendingInvite(storage) {
  removeKey(storage, INVITE_PENDING_KEY);
}

// --- 자동 입장 시도 기록(성공/실패) ---

export function readInviteAttempt(storage) {
  const saved = readJson(storage, INVITE_ATTEMPT_KEY);
  if (!saved || typeof saved.key !== 'string') return null;
  if (saved.status !== 'joined' && saved.status !== 'failed') return null;
  return saved;
}

export function writeInviteAttempt(storage, attempt) {
  writeJson(storage, INVITE_ATTEMPT_KEY, attempt);
}

export function clearInviteAttempt(storage) {
  removeKey(storage, INVITE_ATTEMPT_KEY);
}

/** 테스트용 — 진행 중 잠금을 비운다. */
export function resetInviteJoinLocks() {
  inflight.clear();
}

/**
 * 초대코드 자동 입장을 한 번 시도한다.
 *
 * @param {object} args
 * @param {string} args.code    초대코드(정규화 전 가능)
 * @param {string} args.uid     로그인한 사용자 id
 * @param {Array}  [args.teams] 지금 불러온 내 팀 목록
 * @param {(code: string) => Promise<string|{team_id?: string, id?: string}|null>} args.join
 *        join_team_with_code 호출 — 팀 id(문자열 또는 {team_id})를 돌려준다.
 * @param {Storage} [args.storage] sessionStorage(테스트에서는 가짜 저장소)
 * @param {() => number} [args.now]
 * @returns {Promise<{status:'joined'|'already-member'|'failed'|'skipped', teamId?:string, key?:string, cached?:boolean, reason?:string, error?:any}>}
 */
export async function runInviteJoin({ code, uid, teams = [], join, storage = null, now = Date.now }) {
  const wanted = normalizeInviteCode(code);
  if (!isInviteCode(wanted)) return { status: 'skipped', reason: 'bad-code' };
  if (!uid) return { status: 'skipped', reason: 'signed-out' };
  if (typeof join !== 'function') return { status: 'skipped', reason: 'no-join' };
  const key = inviteAttemptKey(uid, wanted);

  // 같은 사용자·같은 코드가 이미 진행 중이면 그 요청을 함께 기다린다(중복 RPC 방지).
  if (inflight.has(key)) return inflight.get(key);

  const task = (async () => {
    const saved = readInviteAttempt(storage);
    if (saved?.key === key) {
      if (saved.status === 'failed') return { status: 'skipped', reason: 'already-failed', key };
      if (saved.status === 'joined') {
        const team = (teams || []).find((item) => item.id === saved.teamId);
        if (team) return { status: 'joined', teamId: team.id, key, cached: true };
        clearInviteAttempt(storage); // 팀을 나갔거나 기록이 낡음 — 다시 시도한다
      }
    }

    const member = findTeamByCode(teams, wanted);
    if (member) {
      writeInviteAttempt(storage, { key, status: 'joined', teamId: member.id, at: now() });
      return { status: 'already-member', teamId: member.id, key };
    }

    try {
      const joined = await join(wanted);
      const teamId = typeof joined === 'string' ? joined : joined?.team_id || joined?.id || null;
      if (!teamId) {
        writeInviteAttempt(storage, { key, status: 'failed', teamId: null, at: now() });
        return { status: 'failed', key, error: null };
      }
      writeInviteAttempt(storage, { key, status: 'joined', teamId, at: now() });
      return { status: 'joined', teamId, key };
    } catch (error) {
      writeInviteAttempt(storage, { key, status: 'failed', teamId: null, at: now() });
      return { status: 'failed', key, error };
    }
  })();

  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}
