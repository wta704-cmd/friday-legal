// Supabase access for the web client: session storage, token refresh, and one
// thin wrapper per endpoint the UI uses. Every call goes through PostgREST/RPC
// with the caller's JWT, so RLS decides what a user may see — the client never
// filters security-critical data on its own.

import { SUPABASE_URL, SUPABASE_ANON_KEY, SESSION_KEY } from './config.js';
import { filtersToQuery } from './lib/board.js';
import { heatmapToStored } from './lib/heatmap.js';
import { isRecordTooShort } from './lib/gpx.js';
import { assignmentFor, kstDayRange, planQuarterNumbers, renumberRows } from './lib/quarterNumbering.js';
import { createMatchBody, isMissingFunction, isMissingRelation, isMissingColumn, isVenueSchemaMissing } from './lib/schemaFallback.js';

export class ApiError extends Error {
  constructor(message, { status = 0, code = null, body = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }

  get isAuthError() {
    return this.status === 401 || this.code === 'session_expired';
  }
}

/** Phase 0: 사용자에게는 친근한 문구만 보이고, 기술 상세(코드·원문)는 콘솔에만 남긴다. */
function warnSchema(label, error) {
  try {
    console.warn(
      `[jokbal] ${label}`,
      error?.code || error?.status || '',
      error?.message || error?.body?.message || '',
    );
  } catch {
    /* 콘솔이 없는 환경은 무시 */
  }
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------
//
// 세션은 localStorage에 둔다: 아이폰에서 탭을 닫거나 홈 화면(PWA)에서 나갔다 와도
// 로그인이 유지된다. '로그인 유지'를 끄면 sessionStorage로 들어가 탭과 함께 끝난다.
//
// Safari는 탭과 홈 화면 앱을 동시에 살려 둘 수 있고, 마지막에 갱신한 쪽만 유효한
// refresh_token을 가진다. 그래서 ① 시작할 때 두 저장소를 모두 읽고, ② storage
// 이벤트로 다른 탭의 갱신을 메모리에 반영하고, ③ 갱신 직전에 저장소를 다시 읽어
// 이미 회전된 토큰이면 그 토큰을 쓴다(이전 토큰 재사용은 세션 폐기로 이어진다).

let session = null;
let persistSession = true; // '로그인 유지' 기본 ON

function readRaw(kind) {
  try {
    const store = kind === 'tab' ? window.sessionStorage : window.localStorage;
    return store.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function parseSession(raw) {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && value.access_token ? value : null;
  } catch {
    return null;
  }
}

function storedSession() {
  return parseSession(readRaw('local')) || parseSession(readRaw('tab'));
}

function storageKind() {
  if (readRaw('local')) return 'local';
  if (readRaw('tab')) return 'tab';
  return persistSession ? 'local' : 'tab';
}

function writeRaw(entry, kind = null) {
  const target = entry ? kind || storageKind() : null;
  try {
    if (!entry) {
      window.localStorage.removeItem(SESSION_KEY);
      window.sessionStorage.removeItem(SESSION_KEY);
      return;
    }
    const raw = JSON.stringify(entry);
    if (target === 'tab') {
      window.sessionStorage.setItem(SESSION_KEY, raw);
      window.localStorage.removeItem(SESSION_KEY);
    } else {
      window.localStorage.setItem(SESSION_KEY, raw);
      window.sessionStorage.removeItem(SESSION_KEY);
    }
  } catch {
    /* 사파리 프라이빗 모드: 메모리 세션으로 이 탭에서만 동작한다 */
  }
}

export function getSession() {
  if (session) return session;
  session = storedSession();
  return session;
}

function saveSession(next, { persist = null } = {}) {
  if (persist !== null) persistSession = Boolean(persist);
  session = next;
  writeRaw(next, next ? (persist === null ? storageKind() : persist ? 'local' : 'tab') : null);
  scheduleRefresh(next);
  return session;
}

export function clearSession() {
  saveSession(null);
}

export function currentUser() {
  return getSession()?.user || null;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

const BASES = {
  rest: '/rest/v1',
  auth: '/auth/v1',
  functions: '/functions/v1',
};

function buildUrl(base, path) {
  return `${SUPABASE_URL}${BASES[base] || BASES.rest}${path}`;
}

async function send(url, { method = 'GET', body, token, headers = {} }) {
  const finalHeaders = { apikey: SUPABASE_ANON_KEY, ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  else if (!finalHeaders.Authorization) finalHeaders.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;

  const init = { method, headers: finalHeaders };
  if (body !== undefined && body !== null) {
    if (typeof body === 'string' || body instanceof Blob) {
      init.body = body;
    } else {
      finalHeaders['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError('네트워크에 연결하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.', {
      code: 'network',
    });
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { ok: response.ok, status: response.status, data };
}

const MESSAGE_MAP = [
  ['invalid login credentials', '아이디(이메일) 또는 비밀번호가 올바르지 않습니다.'],
  ['email not confirmed', '이메일 인증이 아직 끝나지 않았습니다. 받은 메일의 인증 링크를 먼저 눌러 주세요.'],
  ['email_not_confirmed', '이메일 인증이 아직 끝나지 않았습니다. 받은 메일의 인증 링크를 먼저 눌러 주세요.'],
  ['user already registered', '이미 가입된 이메일입니다. 로그인해 주세요.'],
  ['already been registered', '이미 가입된 이메일입니다. 로그인해 주세요.'],
  ['over_email_send_rate_limit', '메일을 너무 자주 보냈어요. 잠시 후 다시 시도해 주세요.'],
  ['email rate limit exceeded', '메일을 너무 자주 보냈어요. 잠시 후 다시 시도해 주세요.'],
  ['for security purposes', '요청이 너무 잦습니다. 잠시 뒤 다시 시도해 주세요.'],
  ['password should be at least', '비밀번호는 6자 이상이어야 합니다.'],
  ['unable to validate email', '이메일 주소 형식을 확인해 주세요.'],
  ['invalid format', '입력 형식이 올바르지 않습니다.'],
  ['invalid invite code', '초대코드를 확인해 주세요. 6자리 코드입니다.'],
  ['rsvp deadline passed', '투표가 마감되어 바꿀 수 없습니다.'],
  ['deadline not reached', '마감 시각 전에는 투표를 마감할 수 없습니다.'],
  ['a team must keep at least one active president', '팀에는 회장이 한 명 이상 남아야 합니다.'],
  ['only the president or vice president can edit the team', '팀 수정은 회장·부회장만 할 수 있습니다.'],
  ['only the president or vice president can change this role', '이 직책은 회장·부회장만 바꿀 수 있습니다.'],
  ['only the president can change the presidency', '회장 직책은 회장만 바꿀 수 있습니다(회장 위임).'],
  ['only the president or vice president may remove this member', '회장·부회장만 이 팀원을 내보낼 수 있습니다.'],
  ['only the president may rotate the invite code', '초대코드는 회장만 새로 만들 수 있습니다.'],
  ['only a team staff member can change roles', '운영진만 직책을 바꿀 수 있습니다.'],
  ['only a team staff member', '운영진만 할 수 있습니다.'],
  ['not a team staff member', '운영진만 할 수 있습니다.'],
  ['unknown role', '직책 값을 확인해 주세요.'],
  ['invalid crest colour', '엠블럼 색을 다시 골라 주세요.'],
  ['a team must keep at least one owner', '팀에는 회장이 한 명 이상 남아야 합니다.'],
  ['only a team manager', '운영진만 할 수 있습니다.'],
  ['only an owner', '회장만 할 수 있습니다.'],
  ['not a member of this match', '이 경기의 팀원만 투표할 수 있습니다.'],
  ['team name must be', '팀 이름은 1~30자로 입력해 주세요.'],
  ['unknown rsvp status', '투표 값을 확인해 주세요.'],
  ['permission denied', '이 작업을 할 권한이 없습니다.'],
  ['bucket not found', '파일 저장소를 찾지 못했습니다.'],
  ['운영진만 명단과 계정을 연결할 수 있습니다.', '운영진만 명단과 계정을 연결할 수 있습니다.'],
  ['이 팀에 가입한 활동 팀원만 연결할 수 있습니다.', '이 팀에 가입한 활동 팀원만 연결할 수 있습니다.'],
  ['이 계정은 이미 다른 가입 전 명단 항목에 연결되어 있습니다.', '이 계정은 이미 다른 가입 전 명단 항목에 연결되어 있습니다.'],
  ['가입한 활동 팀원만 연결할 수 있습니다.', '이 팀에 가입한 활동 팀원만 연결할 수 있습니다.'],
  ['가입 전 명단에서 이 사람을 찾을 수 없습니다.', '가입 전 명단에서 이 사람을 찾지 못했습니다. 새로고침 후 다시 시도해 주세요.'],
  ['연결할 팀원 계정을 골라 주세요.', '연결할 팀원 계정을 골라 주세요.'],
];

function describe(status, data) {
  const raw =
    (data && (data.msg || data.message || data.error_description)) ||
    (data && typeof data.error === 'string' ? data.error : null) ||
    (typeof data === 'string' ? data : null) ||
    '';
  const lower = String(raw).toLowerCase();
  for (const [needle, korean] of MESSAGE_MAP) {
    if (lower.includes(needle)) return korean;
  }
  if (status === 401) return '로그인이 필요합니다. 다시 로그인해 주세요.';
  if (status === 403) return '이 작업을 할 권한이 없습니다.';
  if (status === 404) return '요청한 정보를 찾지 못했습니다.';
  if (status === 409) return '이미 처리된 요청입니다.';
  if (status === 429) return '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.';
  if (status >= 500) return '서버에서 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  return raw || `요청을 처리하지 못했습니다. (${status})`;
}

function toError(status, data) {
  const code = (data && (data.error_code || data.code)) || null;
  return new ApiError(describe(status, data), { status, code, body: data });
}

// ---------------------------------------------------------------------------
// Token refresh
// ---------------------------------------------------------------------------

// 만료 5분 전에 미리 갱신한다. iOS는 백그라운드에서 타이머를 멈추므로 이 타이머는
// 보조 수단이고, 확실한 갱신은 ① 요청 직전(authorize) ② 앱이 다시 앞으로 나올 때
// (app.js의 visibilitychange/pageshow) ③ 401 응답 후 재시도에서 이뤄진다.
const REFRESH_LEAD_MS = 5 * 60_000;
let refreshTimer = null;
let refreshPromise = null;

function scheduleRefresh(entry) {
  if (typeof window === 'undefined' || !window.setTimeout) return;
  if (refreshTimer) window.clearTimeout(refreshTimer);
  refreshTimer = null;
  if (!entry?.expires_at) return;
  const delay = entry.expires_at - Date.now() - REFRESH_LEAD_MS;
  refreshTimer = window.setTimeout(
    () => {
      refreshTimer = null;
      if (!getSession()) return;
      refreshSession().catch(() => undefined);
    },
    Math.max(2_000, Math.min(delay, 6 * 3_600_000)),
  );
}

function sessionExpired() {
  return new ApiError('로그인 정보가 만료되었습니다. 다시 로그인해 주세요.', {
    status: 401,
    code: 'session_expired',
  });
}

export async function refreshSession() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const current = getSession();
    if (!current?.refresh_token) {
      clearSession();
      throw sessionExpired();
    }

    // 다른 탭(또는 홈 화면 앱)이 먼저 갱신해 저장소가 더 새로우면 그 토큰을 쓴다.
    const stored = storedSession();
    if (
      stored?.access_token &&
      stored.refresh_token !== current.refresh_token &&
      (!stored.expires_at || stored.expires_at > Date.now() + 30_000)
    ) {
      session = stored;
      scheduleRefresh(stored);
      return stored;
    }

    const { ok, status, data } = await send(
      buildUrl('auth', '/token?grant_type=refresh_token'),
      { method: 'POST', body: { refresh_token: current.refresh_token } },
    );

    if (!ok || !data?.access_token) {
      // 회전 경합: 방금 다른 곳이 갱신해 저장소에 새 토큰이 들어왔다면 그걸 채택한다.
      const newer = storedSession();
      if (
        newer?.access_token &&
        newer.refresh_token &&
        newer.refresh_token !== current.refresh_token &&
        (!newer.expires_at || newer.expires_at > Date.now())
      ) {
        session = newer;
        scheduleRefresh(newer);
        return newer;
      }
      // 서버 장애는 세션을 지우지 않는다 — 다음 요청에서 다시 시도한다.
      if (status >= 500) {
        throw new ApiError('서버에서 로그인 연장을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', {
          status,
        });
      }
      // 400/401(invalid_grant 등)만 진짜 만료다.
      clearSession();
      throw sessionExpired();
    }

    return saveSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token || current.refresh_token,
      expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
      user: data.user
        ? { id: data.user.id, email: data.user.email }
        : current.user,
      refreshed_at: Date.now(),
    });
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

/**
 * 앱이 다시 앞으로 나올 때 부른다. 만료가 가까우면 먼저 갱신하고, 오프라인처럼
 * 서버에 닿지 못한 경우에는 지금 세션 그대로 돌려준다(로그아웃시키지 않는다).
 */
export async function ensureFreshSession({ leadMs = 10 * 60_000 } = {}) {
  const current = getSession();
  if (!current?.access_token) return null;
  const due = !Number.isFinite(current.expires_at) || current.expires_at - Date.now() < leadMs;
  if (!due) {
    scheduleRefresh(current);
    return current;
  }
  try {
    return await refreshSession();
  } catch (error) {
    if (error instanceof ApiError && error.isAuthError) throw error;
    return current;
  }
}

async function accessToken() {
  const current = getSession();
  if (!current?.access_token) {
    throw new ApiError('로그인이 필요합니다.', { status: 401, code: 'session_expired' });
  }
  if (!current.expires_at || current.expires_at - Date.now() < 60_000) {
    const refreshed = await refreshSession();
    return refreshed.access_token;
  }
  return current.access_token;
}

async function authorize() {
  const current = getSession();
  if (!current?.access_token) {
    throw new ApiError('로그인이 필요합니다.', { status: 401, code: 'session_expired' });
  }
  // Expiry is advisory: a token can be revoked server-side while its clock is
  // still valid, and a 401 from PostgREST triggers one refresh-and-retry below.
  if (current.expires_at && current.expires_at - Date.now() < 60_000) {
    const refreshed = await refreshSession();
    return refreshed.access_token;
  }
  return current.access_token;
}

async function request(path, { method = 'GET', body, base = 'rest', prefer, retry = true } = {}) {
  const token = await authorize();
  const headers = {};
  if (prefer) headers.Prefer = prefer;
  const { ok, status, data } = await send(buildUrl(base, path), { method, body, token, headers });

  if (status === 401 && retry) {
    await refreshSession();
    return request(path, { method, body, base, prefer, retry: false });
  }
  if (!ok) throw toError(status, data);
  return data;
}

function qs(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

// ---------------------------------------------------------------------------
// Social sign-in
// ---------------------------------------------------------------------------
//
// 구글·카카오는 Supabase Auth의 OAuth를, 네이버는 Supabase에 네이버 provider가
// 없어서 우리 `naver-oauth` Edge Function을 쓴다. 두 경로 모두 PKCE(S256) 코드
// 교환으로 끝나므로 토큰이 URL에 실리지 않는다. 코드 검증기(verifier)와 돌아올
// 주소는 이 탭의 sessionStorage에만 두고 15분이 지나면 버린다.

const OAUTH_KEY = 'pitchos.oauth.v1';
const OAUTH_TTL_MS = 15 * 60 * 1000;

function base64url(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomToken(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** Edge Function과 Supabase가 돌려주는 짧은 오류 코드를 사용자가 읽을 문장으로. */
function oauthMessage(code) {
  const messages = {
    access_denied: '로그인을 취소하셨습니다.',
    naver_canceled: '네이버 로그인을 취소하셨습니다.',
    naver_not_configured: '네이버 로그인이 아직 설정되지 않았습니다.',
    naver_email_required: '네이버 계정에서 이메일 제공에 동의해야 로그인할 수 있습니다.',
    naver_token_failed: '네이버 인증에 실패했습니다. 다시 시도해 주세요.',
    naver_code_failed: '로그인 처리에 실패했습니다. 다시 시도해 주세요.',
    naver_user_lookup_failed: '계정을 확인하지 못했습니다. 다시 시도해 주세요.',
    naver_user_create_failed: '계정을 만들지 못했습니다. 다시 시도해 주세요.',
    redirect_not_allowed: '이 주소에서는 소셜 로그인을 쓸 수 없습니다.',
    invalid_state: '로그인 요청이 만료되었습니다. 다시 시도해 주세요.',
    code_challenge_required: '브라우저가 로그인 요청을 확인하지 못했습니다. 다시 시도해 주세요.',
  };
  return messages[code] || `로그인에 실패했습니다. (${code})`;
}

function readOAuthContext() {
  try {
    const raw = window.sessionStorage.getItem(OAUTH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearOAuthContext() {
  try {
    window.sessionStorage.removeItem(OAUTH_KEY);
  } catch {
    /* 저장소를 못 쓰는 브라우저도 있다: 이 경우 로그인만 실패하고 앱은 그대로 */
  }
}

/** 단위 테스트용 내부 함수 공개(RFC 7636 벡터 검증). 런타임 동작에는 영향이 없다. */
export const socialPkce = { base64url, randomToken, pkceChallenge };

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

function adopt(entry, { persist = null } = {}) {
  return saveSession(
    {
      access_token: entry.access_token,
      refresh_token: entry.refresh_token,
      expires_at: Date.now() + (Number(entry.expires_in) || 3600) * 1000,
      user: entry.user ? { id: entry.user.id, email: entry.user.email } : null,
      signed_in_at: Date.now(),
    },
    { persist },
  );
}

export const auth = {
  /** @param {{persist?: boolean}} opts persist=false면 이 탭에서만 로그인 유지 */
  async signIn(email, password, { persist = true } = {}) {
    const { ok, status, data } = await send(buildUrl('auth', '/token?grant_type=password'), {
      method: 'POST',
      body: { email: email.trim(), password },
    });
    if (!ok || !data?.access_token) throw toError(status, data);
    return adopt(data, { persist });
  },

  /**
   * 소셜 로그인을 시작한다. 지금 페이지를 provider로 넘기고, 돌아오면
   * finishSocial()이 URL의 코드를 세션으로 바꾼다.
   */
  async startSocial(provider, { returnTo } = {}) {
    const verifier = randomToken(48);
    const state = randomToken(18);
    const back = returnTo || `${window.location.origin}${window.location.pathname}`;
    try {
      window.sessionStorage.setItem(
        OAUTH_KEY,
        JSON.stringify({ provider, verifier, state, returnTo: back, at: Date.now() }),
      );
    } catch {
      throw new ApiError('브라우저 저장소를 쓸 수 없어 소셜 로그인을 시작하지 못했습니다.', {
        code: 'storage_unavailable',
      });
    }
    const params = new URLSearchParams({
      redirect_to: back,
      code_challenge: await pkceChallenge(verifier),
      code_challenge_method: 's256',
      state,
    });
    if (provider === 'naver') {
      window.location.assign(buildUrl('functions', `/naver-oauth/authorize?${params}`));
      return;
    }
    params.set('provider', provider);
    window.location.assign(buildUrl('auth', `/authorize?${params}`));
  },

  /**
   * 소셜 로그인 콜백을 세션으로 바꾼다. 콜백이 아니면 null.
   * URL의 code·error는 곧바로 지워서 새로고침으로 재사용되지 않게 한다.
   */
  async finishSocial() {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const errorParam = url.searchParams.get('error');
    if (!code && !errorParam) return null;

    const context = readOAuthContext();
    clearOAuthContext();
    const clean = context?.returnTo || `${url.origin}${url.pathname}`;
    window.history.replaceState(null, '', `${clean}${url.hash || ''}`);

    if (errorParam) throw new ApiError(oauthMessage(errorParam), { code: errorParam });
    if (!context || !code) {
      throw new ApiError('로그인 정보를 찾지 못했습니다. 다시 시도해 주세요.', {
        code: 'oauth_context_missing',
      });
    }
    if (Date.now() - Number(context.at || 0) > OAUTH_TTL_MS) {
      throw new ApiError('로그인 시간이 만료되었습니다. 다시 시도해 주세요.', { code: 'oauth_expired' });
    }
    const returnedState = url.searchParams.get('state');
    if (context.state && returnedState && context.state !== returnedState) {
      throw new ApiError('로그인 요청이 일치하지 않습니다. 다시 시도해 주세요.', {
        code: 'oauth_state_mismatch',
      });
    }

    if (context.provider === 'naver') {
      // 네이버는 일회성 코드 → (검증기로) 세션 교환 두 단계다.
      const exchanged = await send(buildUrl('functions', '/naver-oauth/exchange'), {
        method: 'POST',
        body: { code, code_verifier: context.verifier },
      });
      if (!exchanged.ok || !exchanged.data?.token_hash) throw toError(exchanged.status, exchanged.data);
      const verified = await send(buildUrl('auth', '/verify'), {
        method: 'POST',
        body: {
          type: exchanged.data.type || 'magiclink',
          token_hash: exchanged.data.token_hash,
        },
      });
      if (!verified.ok || !verified.data?.access_token) throw toError(verified.status, verified.data);
      return adopt(verified.data, { persist: true });
    }

    // 구글·카카오: Supabase Auth가 돌려준 인증 코드를 PKCE로 교환한다.
    const issued = await send(buildUrl('auth', '/token?grant_type=pkce'), {
      method: 'POST',
      body: { auth_code: code, code_verifier: context.verifier },
    });
    if (!issued.ok || !issued.data?.access_token) throw toError(issued.status, issued.data);
    return adopt(issued.data, { persist: true });
  },

  /** @returns {{ needsConfirm: boolean, email: string, userId: string|null }} */
  async signUp(email, password, displayName, { persist = true } = {}) {
    const { ok, status, data } = await send(buildUrl('auth', '/signup'), {
      method: 'POST',
      body: {
        email: email.trim(),
        password,
        data: { display_name: displayName.trim(), platform: 'apple' },
      },
    });
    if (!ok) throw toError(status, data);
    if (data?.access_token) {
      const saved = adopt(data, { persist });
      return { needsConfirm: false, email, userId: saved?.user?.id || null };
    }
    // Email confirmation is on: no session until the link in the mail is opened.
    // (아이디 가입의 가상 이메일 @id.jokbal.local은 0045 트리거가 확인 처리하므로 보통 여기까지 오지 않는다 —
    //  트리거가 없는 환경이면 화면이 안내한다.)
    return { needsConfirm: true, email, userId: data?.user?.id || data?.id || null };
  },

  async recover(email) {
    const { ok, status, data } = await send(buildUrl('auth', '/recover'), {
      method: 'POST',
      body: { email: email.trim() },
    });
    if (!ok) throw toError(status, data);
    return true;
  },

  async signOut() {
    const current = getSession();
    if (current?.access_token) {
      try {
        await send(buildUrl('auth', '/logout'), { method: 'POST', token: current.access_token });
      } catch {
        /* the local session is cleared regardless */
      }
    }
    clearSession();
  },

  /** Server-side identity check used on boot. */
  async me() {
    let data;
    try {
      data = await request('/user', { base: 'auth' });
    } catch (error) {
      // GoTrue answers 403 user_not_found when the account behind the stored
      // token was deleted (e.g. the same phone signed out by deleting it), and
      // 401 when the token expired. Both mean "log in again", not "retry".
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        throw new ApiError('로그인이 필요합니다. 다시 로그인해 주세요.', {
          status: 401,
          code: 'session_expired',
        });
      }
      throw error;
    }
    const current = getSession();
    if (current) {
      saveSession({ ...current, user: { id: data.id, email: data.email } });
    }
    return data;
  },

  /**
   * 공개 Auth 설정 — 이메일 확인(Confirm email)이 켜져 있는지(mailer_autoconfirm=false)를 본다.
   * 운영은 이 설정을 켜 둔 채(0045 auto_confirm_id_signup 트리거가 @id.jokbal.local 가입만 자동 확인),
   * 웹 가입 흐름은 이 값으로 막지 않는다. 설정 확인·진단용으로 둔다.
   */
  async settings() {
    const { ok, status, data } = await send(buildUrl('auth', '/settings'), { method: 'GET' });
    if (!ok) throw toError(status, data);
    return data || {};
  },
};

// ---------------------------------------------------------------------------
// Data endpoints
// ---------------------------------------------------------------------------

export const profiles = {
  async mine() {
    const rows = await request('/rpc/my_profile', { method: 'POST', body: {} });
    return Array.isArray(rows) ? rows[0] : rows;
  },

  async update(patch) {
    const uid = currentUser()?.id;
    if (!uid) throw new ApiError('로그인이 필요합니다.', { status: 401 });
    // No `select` here: 0006 revoked SELECT on birth_year/height_cm/weight_kg
    // from every teammate, so a representation of the whole row is refused.
    // Read the values back through my_profile() instead.
    await request(`/profiles?id=eq.${uid}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=minimal',
    });
    return this.mine();
  },
};

// ---------------------------------------------------------------------------
// 프로필 사진 (storage `avatars` 버킷 — 0002: 공개 읽기, 본인 폴더만 쓰기)
// ---------------------------------------------------------------------------

export const avatars = {
  /**
   * 256×256 JPEG 한 장을 avatars/{내 id}/avatar-<시각>.jpg 로 올리고 경로를 돌려준다.
   * 파일 이름에 시각이 들어가므로 새 사진은 항상 새 URL이다(브라우저 캐시에 옛 사진이 남지 않음).
   */
  async upload(blob, { uid } = {}) {
    const owner = uid || currentUser()?.id;
    if (!owner) throw new ApiError('로그인이 필요합니다.', { status: 401, code: 'session_expired' });
    if (!(blob instanceof Blob) || !blob.size) {
      throw new ApiError('사진을 읽지 못했습니다. 다른 사진으로 다시 시도해 주세요.', { status: 400 });
    }
    const path = `${owner}/avatar-${Date.now()}.jpg`;
    const token = await authorize();
    const { ok, status, data } = await send(
      `${SUPABASE_URL}/storage/v1/object/avatars/${encodeURI(path)}`,
      {
        method: 'POST',
        body: blob,
        token,
        headers: { 'Content-Type': 'image/jpeg', 'cache-control': 'max-age=31536000' },
      },
    );
    if (!ok) throw toError(status, data);
    return path;
  },

  /** 이전 사진을 지운다(실패해도 저장은 계속 — 남은 파일은 용량만 차지한다). */
  async remove(path) {
    if (!path) return;
    try {
      const token = await authorize();
      await send(`${SUPABASE_URL}/storage/v1/object/avatars/${encodeURI(path)}`, { method: 'DELETE', token });
    } catch {
      /* best effort */
    }
  },
};

// 팀원 목록 뷰의 열. 0025가 끝에 붙이는 `birth_year`·`age`(팀원에게만 보이는 나이)는
// 아직 없는 서버(PGRST204)에서는 빼고 다시 읽는다 — 목록은 계속 보이고 나이만 빠진다.
// 한 번 400을 받은 사실은 30분 기억한다(다시 열 때마다 실패하는 요청을 보내지 않게).
const MEMBER_COLUMNS =
  'team_id,user_id,role,status,jersey_number,position,display_name,avatar_path,avatar_preset,play_mode,tier,position_soccer,position_futsal';
const MEMBER_COLUMNS_AGE = `${MEMBER_COLUMNS},birth_year,age`;
const MEMBER_AGE_SCHEMA_KEY = 'jokbal.schema.memberAge';
const MEMBER_AGE_SCHEMA_TTL = 30 * 60_000;
let memberAgeColumn = true;

function memberAgeRecentlyMissing() {
  try {
    const at = Number(globalThis.localStorage?.getItem(MEMBER_AGE_SCHEMA_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < MEMBER_AGE_SCHEMA_TTL;
  } catch {
    return false;
  }
}

function noteMemberAgeMissing() {
  try {
    globalThis.localStorage?.setItem(MEMBER_AGE_SCHEMA_KEY, String(Date.now()));
  } catch {
    /* 저장 실패는 무시 */
  }
}

function clearMemberAgeFlag() {
  try {
    globalThis.localStorage?.removeItem(MEMBER_AGE_SCHEMA_KEY);
  } catch {
    /* 위와 같음 */
  }
}

export const teams = {
  list() {
    return request(
      `/teams${qs({
        select: 'id,name,invite_code,mode,plan,crest_initials,crest_color,logo_url,speed_preset,created_at',
        order: 'created_at.asc',
      })}`,
    );
  },

  create(name, mode) {
    return request('/rpc/create_team_with_owner', {
      method: 'POST',
      body: { p_name: name, p_mode: mode },
    });
  },

  join(code) {
    return request('/rpc/join_team_with_code', {
      method: 'POST',
      body: { p_code: code },
    });
  },

  /** 참여 전에 초대코드로 팀 이름·종목·인원을 확인한다(0014). 잘못된 코드면 ApiError. */
  async preview(code) {
    const rows = await request('/rpc/team_join_preview', {
      method: 'POST',
      body: { p_code: code },
    });
    return Array.isArray(rows) ? rows[0] || null : rows || null;
  },

  /**
   * 초대코드로 참여하면서 본인 포지션을 함께 저장한다(0014).
   * 포지션은 선택 사항 — null이면 나중에 팀 화면에서 정할 수 있다.
   */
  joinWithPosition(code, { soccer = null, futsal = null } = {}) {
    return request('/rpc/join_team_with_code_position', {
      method: 'POST',
      body: { p_code: code, p_position_soccer: soccer, p_position_futsal: futsal },
    });
  },

  /** 로그인한 사람이 자기 포지션만 바꾼다(0014). 티어는 여전히 운영진만. */
  setMyPosition(teamId, { soccer = null, futsal = null } = {}) {
    return request('/rpc/set_my_position', {
      method: 'POST',
      body: { p_team: teamId, p_position_soccer: soccer, p_position_futsal: futsal },
    });
  },

  /**
   * 가입 직후 본인 티어를 한 번만 저장한다(0039 · set_my_initial_tier).
   * 서버가 이미 정한 티어(tier is not null)는 덮어쓰지 않는다 — 초기 미지정일 때만
   * 본인 행에 '1'..'6'을 넣는다. 0039 전 서버에서는 PGRST202(함수 없음)로 실패한다.
   */
  setMyInitialTier(teamId, tier) {
    return request('/rpc/set_my_initial_tier', {
      method: 'POST',
      body: { p_team: teamId, p_tier: tier },
    });
  },

  members(teamId) {
    const load = (select) =>
      request(
        `/team_member_directory${qs({
          team_id: `eq.${teamId}`,
          select,
          order: 'role.asc,display_name.asc',
        })}`,
      );
    // 0025(팀원 나이)의 두 칸. 아직 없는 서버에서는 그 두 칸만 빼고 다시 읽는다
    // — 팀원 목록은 지금처럼 보이고 나이만 빠진다.
    if (!memberAgeColumn || memberAgeRecentlyMissing()) return load(MEMBER_COLUMNS);
    return load(MEMBER_COLUMNS_AGE)
      .then((rows) => {
        memberAgeColumn = true;
        clearMemberAgeFlag();
        return rows;
      })
      .catch((error) => {
        if (!isMissingColumn(error, 'birth_year') && !isMissingColumn(error, 'age')) throw error;
        memberAgeColumn = false;
        noteMemberAgeMissing();
        return load(MEMBER_COLUMNS);
      });
  },

  setPosition(teamId, userId, position) {
    return request('/rpc/set_member_position', {
      method: 'POST',
      body: { p_team: teamId, p_user: userId, p_position: position },
    });
  },

  /**
   * 팀원 티어 + 축구/풋살 포지션 저장 (0013). 운영진만 — RPC가 판단한다.
   * 넓은 position(GK/DF/MF/FW)은 서버가 상세 포지션에서 파생해 함께 갱신한다.
   */
  setProfile(teamId, userId, { tier = null, soccer = null, futsal = null } = {}) {
    return request('/rpc/set_member_profile', {
      method: 'POST',
      body: {
        p_team: teamId,
        p_user: userId,
        p_tier: tier,
        p_position_soccer: soccer,
        p_position_futsal: futsal,
      },
    });
  },

  /** 팀 이름·종목·엠블럼 색 수정(0018). 회장·부회장만 — RPC가 판단한다. */
  update(teamId, { name, mode, crestColor = null } = {}) {
    return request('/rpc/update_team', {
      method: 'POST',
      body: {
        p_team: teamId,
        p_name: name,
        p_mode: mode || null,
        p_crest_color: crestColor || null,
      },
    });
  },

  /** 팀원 직책 변경(0018). 운영진이 부르고, 임명 범위는 RPC가 판단한다. */
  setRole(teamId, userId, role) {
    return request('/rpc/set_member_role', {
      method: 'POST',
      body: { p_team: teamId, p_user: userId, p_role: role },
    });
  },

  leave(teamId) {
    return request('/rpc/leave_team', { method: 'POST', body: { p_team: teamId } });
  },

  removeMember(teamId, userId) {
    return request('/rpc/remove_team_member', {
      method: 'POST',
      body: { p_team: teamId, p_user: userId },
    });
  },
};

// 0020 전 서버에는 matches.venue_id가 없다. select에 그 열이 들어가면 목록 자체가
// 400(column does not exist)으로 실패하므로, 한 번 실패하면 이 탭에서는 venue_id를
// 빼고 읽는다 — 구장 연결만 빠질 뿐 경기 목록·투표·기록은 그대로 동작해야 한다.
const MATCH_COLUMNS_BASE =
  'id,team_id,title,kind,match_type,kickoff_at,quarter_count,quarter_minutes,mode,is_indoor,status,rsvp_deadline_at,opponent_name,pitch_name,pitch_id,scrimmage_teams';
const MATCH_COLUMNS = `${MATCH_COLUMNS_BASE},venue_id`;
// 0022(라인업 10분 전 공개)가 더하는 두 열. 없으면 서버가 판정하지 않고 화면만
// 잠그면 되므로, 이 열이 없는 서버에서는 빼고 다시 읽는다(경기 목록은 계속 보인다).
const LINEUP_REVEAL_COLUMNS = ',lineup_reveal_mode,lineup_revealed_at';

// 0020이 아직 없다는 사실은 이 기기에 30분 기억한다 — 다음 방문에서 곧바로 실패하는
// 요청(400)을 다시 보내지 않도록. 카탈로그 읽기가 성공하면 바로 지운다.
const VENUE_SCHEMA_KEY = 'jokbal.schema.venue';
const VENUE_SCHEMA_TTL = 30 * 60_000;

function venueSchemaRecentlyMissing() {
  try {
    const at = Number(globalThis.localStorage?.getItem(VENUE_SCHEMA_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < VENUE_SCHEMA_TTL;
  } catch {
    return false;
  }
}

function noteVenueSchemaMissing() {
  try {
    globalThis.localStorage?.setItem(VENUE_SCHEMA_KEY, String(Date.now()));
  } catch {
    /* 저장 실패는 무시 */
  }
}

function clearVenueSchemaFlag() {
  try {
    globalThis.localStorage?.removeItem(VENUE_SCHEMA_KEY);
  } catch {
    /* 무시 */
  }
}

let matchVenueColumn = !venueSchemaRecentlyMissing();
let pitchVenueColumn = matchVenueColumn;

// 0022 미적용도 같은 방식으로 30분 기억한다(첫 방문의 400 한 번만).
const LINEUP_REVEAL_SCHEMA_KEY = 'jokbal.schema.lineupReveal';

function lineupRevealSchemaRecentlyMissing() {
  try {
    const at = Number(globalThis.localStorage?.getItem(LINEUP_REVEAL_SCHEMA_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < VENUE_SCHEMA_TTL;
  } catch {
    return false;
  }
}

function noteLineupRevealSchemaMissing() {
  try {
    globalThis.localStorage?.setItem(LINEUP_REVEAL_SCHEMA_KEY, String(Date.now()));
  } catch {
    /* 저장 실패는 무시 */
  }
}

function clearLineupRevealSchemaFlag() {
  try {
    globalThis.localStorage?.removeItem(LINEUP_REVEAL_SCHEMA_KEY);
  } catch {
    /* 무시 */
  }
}

let matchLineupRevealColumn = !lineupRevealSchemaRecentlyMissing();

// 0020(구장 카탈로그)이 적용되지 않은 서버에서 10인자 create_match를 한 번 두드려
// 보고, 실패하면 이 값을 내려 9인자로만 보낸다(탭을 닫기 전까지 유지).
let createMatchVenueArg = true;

// 0040(scrimmage_team_summary)이 아직 없는 서버에서는 한 번 실패한 뒤로는 부르지 않는다.
let scrimmageSummaryMissing = false;

export const matches = {
  list(teamId) {
    const columns = () =>
      `${MATCH_COLUMNS_BASE}${matchVenueColumn ? ',venue_id' : ''}${matchLineupRevealColumn ? LINEUP_REVEAL_COLUMNS : ''}`;
    const load = () =>
      request(
        `/matches${qs({
          team_id: `eq.${teamId}`,
          select: columns(),
          order: 'kickoff_at.desc',
          limit: 60,
        })}`,
      ).then((data) => {
        // 0022가 올라간 뒤에는 첫 성공에서 기억을 지워 바로 새 열을 쓴다.
        if (matchLineupRevealColumn) clearLineupRevealSchemaFlag();
        return data;
      });
    return load().catch((error) => {
      if (matchVenueColumn && isMissingColumn(error, 'venue_id')) {
        matchVenueColumn = false;
        noteVenueSchemaMissing();
        return load();
      }
      if (matchLineupRevealColumn && isMissingColumn(error, 'lineup_reveal')) {
        matchLineupRevealColumn = false;
        noteLineupRevealSchemaMissing();
        return load();
      }
      throw error;
    });
  },

  /**
   * 경기 만들기. 0020이 적용된 서버에는 p_venue까지 10인자로 보내고, 마이그레이션이
   * 아직 안 올라간 서버(PGRST202: 10인자 signature 없음)에서는 p_venue를 빼고 예전
   * 9인자 호출로 다시 보낸다 — 구장 카탈로그 준비 전에도 경기 생성은 절대 막히지 않는다.
   * 한 번 실패하면 이 탭에서는 계속 9인자로 보낸다(같은 실패를 반복하지 않도록).
   */
  async create(payload) {
    const send = (withVenue) =>
      request('/rpc/create_match', { method: 'POST', body: createMatchBody(payload, { withVenue }) });
    if (!createMatchVenueArg) return send(false);
    try {
      return await send(true);
    } catch (error) {
      if (!isMissingFunction(error, 'create_match')) throw error;
      createMatchVenueArg = false;
      return send(false);
    }
  },

  /**
   * 기존 경기 수정. 팀 운영진(president/vice_president/captain/coach/secretary)만 — `matches_update` RLS가 판단한다
   * (0001_init.sql). 허용된 열만 넘기고 team_id·created_by·status는 보내지 않는다.
   * 패치가 비어 있으면 아무 요청도 나가지 않는다.
   */
  update(matchId, patch) {
    const columns = Object.keys(patch || {});
    if (!columns.length) return Promise.resolve([]);
    return request(`/matches${qs({ id: `eq.${matchId}`, select: MATCH_COLUMNS })}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=representation',
    }).catch((error) => {
      // 0020 전 서버에는 matches.venue_id가 없다. 구장 연결만 안 되는 것이므로
      // 나머지 수정(시간·인원 등)과 구분되는 메시지를 준다.
      if ('venue_id' in patch && isMissingColumn(error, 'venue_id')) {
        warnSchema('구장 연결 저장 실패(0020 이전 서버)', error);
        throw new ApiError('지금은 구장 연결을 저장할 수 없어요. 경기의 다른 내용은 저장되었습니다.', {
          status: 409,
          code: 'venue_catalog_unavailable',
          body: error.body,
        });
      }
      throw error;
    });
  },

  /** 경기 후 추가 쿼터(경기 상세·기록 화면). 운영진만 — RPC가 판단한다. */
  setQuarters(matchId, quarterCount) {
    return request('/rpc/set_match_quarters', {
      method: 'POST',
      body: { p_match: matchId, p_quarter_count: Number(quarterCount) },
    });
  },

  /** 자체전 자동 팀 짜기 결과 저장(0017). null을 보내면 편성을 비운다. */
  saveScrimmageTeams(matchId, payload) {
    return request('/rpc/save_scrimmage_teams', {
      method: 'POST',
      body: { p_match: matchId, p_payload: payload },
    });
  },

  /**
   * 자체전 팀별 티어 집계(0040 · scrimmage_team_summary) — 일반 팀원 카드용.
   * 남의 개인 티어는 team_member_directory에서 NULL로 내려오므로, 팀 비율 막대·평균·밸런스는
   * 이 집계(티어별 인원수·점수 합·평균)로 그린다. 개인별 티어는 돌려주지 않는다.
   * 0040 이전 서버(PGRST202)면 null을 돌려주고, 화면은 지금처럼 팀원 값으로 계산한다.
   */
  scrimmageSummary(matchId) {
    if (scrimmageSummaryMissing) return Promise.resolve(null);
    return request('/rpc/scrimmage_team_summary', {
      method: 'POST',
      body: { p_match: matchId },
    })
      .then((data) => data || null)
      .catch((error) => {
        if (isMissingFunction(error, 'scrimmage_team_summary')) {
          scrimmageSummaryMissing = true;
          return null;
        }
        throw error;
      });
  },

  rsvps(matchId) {
    return request(
      `/match_rsvp_directory${qs({
        match_id: `eq.${matchId}`,
        select:
          'match_id,user_id,status,late_eta_min,responded_at,display_name,role,jersey_number,position,avatar_path,avatar_preset',
        order: 'role.asc,display_name.asc',
      })}`,
    );
  },

  setRsvp(matchId, status, etaMinutes) {
    const body = { p_match: matchId, p_status: status };
    if (status === 'late') body.p_eta_min = Number(etaMinutes) || 0;
    return request('/rpc/upsert_rsvp', { method: 'POST', body });
  },

  finalize(matchId) {
    return request('/rpc/finalize_rsvp', { method: 'POST', body: { p_match: matchId } });
  },

  lineups(matchId) {
    return request(
      `/match_lineups${qs({
        match_id: `eq.${matchId}`,
        select: 'user_id,quarter,position,is_starter',
        order: 'quarter.asc',
      })}`,
    );
  },

  saveLineup(matchId, rows) {
    return request('/rpc/replace_lineup', {
      method: 'POST',
      body: {
        p_match: matchId,
        p_rows: rows.map((row) => ({
          user_id: row.user_id,
          quarter: row.quarter,
          position: row.position || null,
          is_starter: Boolean(row.is_starter),
        })),
      },
    });
  },

  /**
   * 라인업 즉시 공개 / 자동 공개 되돌리기(0022). 운영진만 — 서버(reveal_lineup)가 판단한다.
   * 0022가 아직 없는 서버(PGRST202)에서는 이유를 알려 주는 오류로 바꿔, 화면이
   * "경기 10분 전 자동 공개"로 계속 동작하게 둔다.
   */
  revealLineup(matchId, mode = 'now') {
    return request('/rpc/reveal_lineup', {
      method: 'POST',
      body: { p_match: matchId, p_mode: mode === 'auto' ? 'auto' : 'now' },
    }).catch((error) => {
      if (isMissingFunction(error, 'reveal_lineup')) {
        warnSchema('라인업 지금 공개 실패(0022 이전 서버)', error);
        throw new ApiError(
          '지금 공개는 아직 준비 중이에요. 팀원에게는 경기 10분 전에 자동으로 공개됩니다.',
          { status: 409, code: 'lineup_reveal_unavailable', body: error.body },
        );
      }
      throw error;
    });
  },
};

// ---------------------------------------------------------------------------
// 경기 리뷰 · 칭찬 카드 (0031 match_reviews · match_praises)
// ---------------------------------------------------------------------------
// 0031이 아직 운영 서버에 없으면 아래가 PGRST205(테이블·뷰 없음) / PGRST202(함수
// 없음)를 돌려준다. 화면은 그 오류를 `reviews_unavailable` / `praises_unavailable`로
// 바꿔 "서버 준비(0031) 후" 안내만 그리고 나머지 화면은 그대로 쓴다.

const REVIEW_FEED_COLUMNS =
  'id,match_id,user_id,display_name,avatar_path,avatar_preset,rating,comment,staff_only,is_mine,created_at,updated_at';
const REVIEW_TABLE_COLUMNS = 'id,match_id,user_id,rating,comment,staff_only,created_at,updated_at';
let reviewSchemaMissing = false;
let praiseSchemaMissing = false;

function reviewsUnavailable(error) {
  warnSchema('경기 리뷰 실패(0031 이전 서버)', error);
  return new ApiError('경기 리뷰는 지금은 쓸 수 없어요. 잠시 후 다시 시도해 주세요.', {
    status: 409,
    code: 'reviews_unavailable',
    body: error?.body || null,
  });
}

function praisesUnavailable(error) {
  warnSchema('칭찬 카드 실패(0031 이전 서버)', error);
  return new ApiError('칭찬 카드는 지금은 쓸 수 없어요. 잠시 후 다시 시도해 주세요.', {
    status: 409,
    code: 'praises_unavailable',
    body: error?.body || null,
  });
}

function mapReviewError(error) {
  if (isMissingRelation(error, 'match_review') || isMissingColumn(error, 'staff_only')) {
    reviewSchemaMissing = true;
    throw reviewsUnavailable(error);
  }
  throw error;
}

function mapPraiseError(error, fnName) {
  if (isMissingFunction(error, fnName) || isMissingRelation(error, 'match_praises')) {
    praiseSchemaMissing = true;
    throw praisesUnavailable(error);
  }
  throw error;
}

export const matchReviews = {
  /** 경기 리뷰 목록 — RLS가 운영진 전용 행을 본인·운영진 외에는 이미 빼 준다. */
  list(matchId) {
    if (reviewSchemaMissing) return Promise.reject(reviewsUnavailable());
    return request(
      `/match_review_feed${qs({
        select: REVIEW_FEED_COLUMNS,
        match_id: `eq.${matchId}`,
        order: 'updated_at.desc',
      })}`,
    ).catch(mapReviewError);
  },

  /**
   * 내 리뷰 저장(없으면 새로, 있으면 수정). match_id·user_id 유니크에 upsert한다.
   * RLS가 본인 이름(user_id = auth.uid())과 팀원 여부를 확인한다.
   */
  async save(matchId, { userId, rating, comment = '', staffOnly = true }) {
    const body = {
      match_id: matchId,
      user_id: userId,
      rating: Number(rating),
      comment: String(comment ?? '').slice(0, 200),
      staff_only: Boolean(staffOnly),
    };
    const rows = await request(`/match_reviews${qs({ on_conflict: 'match_id,user_id', select: REVIEW_TABLE_COLUMNS })}`, {
      method: 'POST',
      body,
      prefer: 'resolution=merge-duplicates,return=representation',
    }).catch(mapReviewError);
    return Array.isArray(rows) ? rows[0] || null : rows || null;
  },

  /** 내 리뷰 삭제. */
  remove(matchId, userId) {
    return request(`/match_reviews${qs({ match_id: `eq.${matchId}`, user_id: `eq.${userId}` })}`, {
      method: 'DELETE',
      prefer: 'return=minimal',
    }).catch(mapReviewError);
  },
};

// 칭찬 카드는 테이블에 직접 붙지 않는다 — 전부 SECURITY DEFINER RPC다.
// 그래야 받는 사람이 어느 쿼리로도 보낸 사람(from_user_id)을 알 수 없다.
export const matchPraises = {
  /** 칭찬 카드 보내기(익명). 같은 경기·같은 사람·같은 배지는 한 번, 다시 부르면 한마디만 바뀐다. */
  send(matchId, { toUserId, badge, note = '' }) {
    if (praiseSchemaMissing) return Promise.reject(praisesUnavailable());
    return request('/rpc/send_praise', {
      method: 'POST',
      body: { p_match: matchId, p_to: toUserId, p_badge: badge, p_note: note },
    }).catch((error) => mapPraiseError(error, 'send_praise'));
  },

  /** 보낸 카드 거두기. */
  remove(matchId, { toUserId, badge }) {
    return request('/rpc/remove_praise', {
      method: 'POST',
      body: { p_match: matchId, p_to: toUserId, p_badge: badge },
    }).catch((error) => mapPraiseError(error, 'remove_praise'));
  },

  /** 이 경기에서 내가 보낸 카드 — '보냄' 표시용. */
  sent(matchId) {
    if (praiseSchemaMissing) return Promise.reject(praisesUnavailable());
    return request('/rpc/my_sent_praises', { method: 'POST', body: { p_match: matchId } }).catch((error) =>
      mapPraiseError(error, 'my_sent_praises'),
    );
  },

  /** 이 경기에서 내가 받은 칭찬 — 배지별 횟수 + 최근 한마디(보낸 사람 없음). */
  receivedForMatch(matchId) {
    if (praiseSchemaMissing) return Promise.reject(praisesUnavailable());
    return request('/rpc/my_match_praises', { method: 'POST', body: { p_match: matchId } }).catch((error) =>
      mapPraiseError(error, 'my_match_praises'),
    );
  },

  /** 내가 지금까지 받은 칭찬 누적 — 마이 화면 보드용. */
  receivedSummary() {
    if (praiseSchemaMissing) return Promise.reject(praisesUnavailable());
    return request('/rpc/my_praise_summary', { method: 'POST', body: {} }).catch((error) =>
      mapPraiseError(error, 'my_praise_summary'),
    );
  },
};

// ---------------------------------------------------------------------------
// 가입 전 팀원 명단 (0032 team_pre_members · 상세정보 0034)
// ---------------------------------------------------------------------------
// 아직 앱에 가입하지 않은 팀원은 계정(user_id)이 없다. 가짜 계정을 만들지 않고
// 이름 + 출생연도(birth_year)로 명단에 둔다. 보기는 같은 팀 팀원 전체,
// 추가·수정·삭제는 운영진만(RLS), 연결은 운영진이 고른 계정으로만 수동 연결(RPC).
// 0034부터는 직책·티어·포지션·등번호(position_soccer·position_futsal·position·tier·role·jersey_number)도
// 함께 읽고 쓴다.
//
// 0032가 아직 운영 서버에 없으면 PGRST205(테이블 없음) / PGRST202(함수 없음)가
// 돌아온다. 화면은 그 오류를 `pre_members_unavailable`로 바꿔 "서버 준비(0032)
// 후" 안내만 그리고 나머지 팀 화면은 그대로 쓴다.
// 0034 컬럼만 아직 없으면(PGRST204) 0032 컬럼만으로 다시 읽고, 화면은 상세 입력칸을
// "서버 준비(0034) 후" 안내로 바꾼다(한 번 받은 사실은 30분 기억한다).

const PRE_MEMBER_COLUMNS_BASE = 'id,team_id,name,birth_year,linked_user_id,created_at,updated_at';
const PRE_MEMBER_COLUMNS_DETAILS = 'role,tier,position,position_soccer,position_futsal,jersey_number';
const PRE_MEMBER_COLUMNS = `${PRE_MEMBER_COLUMNS_BASE},${PRE_MEMBER_COLUMNS_DETAILS}`;
// 0040: 팀원 전체가 읽는 명단은 masked 뷰(team_pre_member_directory)로 읽는다. team_pre_members
// 테이블을 직접 읽는 것은 운영진만 허용된다(0040). 0040 이전 서버에서는
// 뷰가 없어(PGRST205) 테이블로 돌아간다.
const PRE_MEMBER_VIEW = 'team_pre_member_directory';
let preMemberViewMissing = false;
const PRE_MEMBER_DETAIL_SCHEMA_KEY = 'jokbal.schema.preMemberDetails';
const PRE_MEMBER_DETAIL_TTL = 30 * 60_000;
let preMemberSchemaMissing = false;
let preMemberDetailsColumns = true;

function preMemberDetailsRecentlyMissing() {
  try {
    const at = Number(globalThis.localStorage?.getItem(PRE_MEMBER_DETAIL_SCHEMA_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < PRE_MEMBER_DETAIL_TTL;
  } catch {
    return false;
  }
}

function notePreMemberDetailsMissing() {
  try {
    globalThis.localStorage?.setItem(PRE_MEMBER_DETAIL_SCHEMA_KEY, String(Date.now()));
  } catch {
    /* 저장 실패는 무시 */
  }
}

function clearPreMemberDetailsFlag() {
  try {
    globalThis.localStorage?.removeItem(PRE_MEMBER_DETAIL_SCHEMA_KEY);
  } catch {
    /* 위와 같음 */
  }
}

function preMembersUnavailable(error) {
  warnSchema('가입 전 명단 실패(0032 이전 서버)', error);
  return new ApiError('가입 전 명단은 지금은 쓸 수 없어요. 잠시 후 다시 시도해 주세요.', {
    status: 409,
    code: 'pre_members_unavailable',
    body: error?.body || null,
  });
}

function preMemberDetailsUnavailable(error) {
  warnSchema('가입 전 명단 상세 저장 실패(0034 이전 서버)', error);
  return new ApiError('티어·포지션·직책은 지금은 저장할 수 없어요. 잠시 후 다시 시도해 주세요.', {
    status: 409,
    code: 'pre_member_details_unavailable',
    body: error?.body || null,
  });
}

function mapPreMemberError(error, fnName = null) {
  if (isMissingRelation(error, 'team_pre_members') || (fnName && isMissingFunction(error, fnName))) {
    preMemberSchemaMissing = true;
    throw preMembersUnavailable(error);
  }
  const message = String(error?.body?.message || error?.message || '');
  if (error?.code === '23505' || (error?.status === 409 && /duplicate key|unique/i.test(message))) {
    if (/linked/i.test(message)) {
      throw new ApiError('이 계정은 이미 다른 가입 전 명단 항목에 연결되어 있습니다.', {
        status: 409,
        code: 'pre_member_already_linked',
        body: error.body || null,
      });
    }
    throw new ApiError('이미 같은 이름·출생연도의 팀원이 명단에 있습니다.', {
      status: 409,
      code: 'pre_member_duplicate',
      body: error.body || null,
    });
  }
  throw error;
}

/** 상세정보 컬럼을 쓸 수 있는가 — 화면의 상세 입력칸 노출을 정한다. */
function preMemberDetailsAvailable() {
  return preMemberDetailsColumns && !preMemberDetailsRecentlyMissing();
}

/** 0034 필드를 포함한 추가·수정 본문. withDetails=false면 0032의 이름·출생연도만 보낸다. */
function preMemberWriteBody(
  { name, birthYear, tier = null, role = 'player', positionSoccer = null, positionFutsal = null, jerseyNumber },
  { withDetails = true } = {},
) {
  const body = { name, birth_year: Number(birthYear) };
  if (withDetails) {
    body.role = role || 'player';
    body.tier = tier || null;
    body.position_soccer = positionSoccer || null;
    body.position_futsal = positionFutsal || null;
    // 등번호는 화면에서 뺐다(2026-12-23). 명시적으로 넘길 때만 보내고, 없으면 기존 값을 둔다.
    if (jerseyNumber !== undefined) {
      body.jersey_number = jerseyNumber === null || jerseyNumber === '' ? null : Number(jerseyNumber);
    }
  }
  return body;
}

export const teamPreMembers = {
  /** 0034 상세 컬럼을 지금 쓸 수 있는지(서버에 0034가 없으면 false). */
  supportsDetails() {
    return preMemberDetailsAvailable();
  },

  /** 가입 전 명단 — 0040 masked 뷰(같은 팀 팀원) · 0040 이전엔 테이블(RLS가 같은 팀 팀원에게만). */
  list(teamId) {
    if (preMemberSchemaMissing) return Promise.reject(preMembersUnavailable());
    const fetchList = (relation, select) =>
      request(
        `/${relation}${qs({
          team_id: `eq.${teamId}`,
          select,
          order: 'name.asc,birth_year.asc',
        })}`,
      );
    const loadFromTable = (select) => fetchList('team_pre_members', select).catch((error) => mapPreMemberError(error));
    const load = (select) => {
      if (preMemberViewMissing) return loadFromTable(select);
      return fetchList(PRE_MEMBER_VIEW, select).catch((error) => {
        if (isMissingRelation(error, PRE_MEMBER_VIEW)) {
          preMemberViewMissing = true;
          return loadFromTable(select);
        }
        return mapPreMemberError(error);
      });
    };
    if (!preMemberDetailsAvailable()) return load(PRE_MEMBER_COLUMNS_BASE);
    return load(PRE_MEMBER_COLUMNS)
      .then((rows) => {
        preMemberDetailsColumns = true;
        clearPreMemberDetailsFlag();
        return rows;
      })
      .catch((error) => {
        if (isMissingColumn(error)) {
          preMemberDetailsColumns = false;
          notePreMemberDetailsMissing();
          return load(PRE_MEMBER_COLUMNS_BASE);
        }
        throw error;
      });
  },

  /** 운영진만 — 한 명 추가(이름·출생연도 + 0034 상세정보). */
  add(teamId, details) {
    if (preMemberSchemaMissing) return Promise.reject(preMembersUnavailable());
    const withDetails = preMemberDetailsAvailable();
    const select = withDetails ? PRE_MEMBER_COLUMNS : PRE_MEMBER_COLUMNS_BASE;
    return request(`/team_pre_members${qs({ select })}`, {
      method: 'POST',
      body: { team_id: teamId, ...preMemberWriteBody(details, { withDetails }) },
      prefer: 'return=representation',
    })
      .then((rows) => (Array.isArray(rows) ? rows[0] || null : rows || null))
      .catch((error) => {
        if (withDetails && isMissingColumn(error)) {
          preMemberDetailsColumns = false;
          notePreMemberDetailsMissing();
          throw preMemberDetailsUnavailable(error);
        }
        mapPreMemberError(error);
      });
  },

  /** 운영진만 — 이름·출생연도(+ 0034 상세정보) 수정. */
  update(id, details) {
    if (preMemberSchemaMissing) return Promise.reject(preMembersUnavailable());
    const withDetails = preMemberDetailsAvailable();
    const select = withDetails ? PRE_MEMBER_COLUMNS : PRE_MEMBER_COLUMNS_BASE;
    return request(`/team_pre_members${qs({ id: `eq.${id}`, select })}`, {
      method: 'PATCH',
      body: preMemberWriteBody(details, { withDetails }),
      prefer: 'return=representation',
    })
      .then((rows) => (Array.isArray(rows) ? rows[0] || null : rows || null))
      .catch((error) => {
        if (withDetails && isMissingColumn(error)) {
          preMemberDetailsColumns = false;
          notePreMemberDetailsMissing();
          throw preMemberDetailsUnavailable(error);
        }
        mapPreMemberError(error);
      });
  },

  /** 운영진만 — 명단에서 삭제. */
  remove(id) {
    if (preMemberSchemaMissing) return Promise.reject(preMembersUnavailable());
    return request(`/team_pre_members${qs({ id: `eq.${id}` })}`, {
      method: 'DELETE',
      prefer: 'return=minimal',
    }).catch((error) => mapPreMemberError(error));
  },

  /** 운영진만 — 고른 팀원 계정과 수동 연결(이름으로 자동 연결하지 않는다). */
  link(id, userId) {
    if (preMemberSchemaMissing) return Promise.reject(preMembersUnavailable());
    return request('/rpc/link_pre_member', {
      method: 'POST',
      body: { p_pre_member: id, p_user: userId },
    }).catch((error) => mapPreMemberError(error, 'link_pre_member'));
  },

  /** 운영진만 — 계정 연결 해제. */
  unlink(id) {
    if (preMemberSchemaMissing) return Promise.reject(preMembersUnavailable());
    return request('/rpc/unlink_pre_member', {
      method: 'POST',
      body: { p_pre_member: id },
    }).catch((error) => mapPreMemberError(error, 'unlink_pre_member'));
  },
};

// ---------------------------------------------------------------------------
// 가입 전 팀원 경기 참석 투표 (0043 match_pre_member_rsvps)
// ---------------------------------------------------------------------------
// 계정이 없는 가입 전 팀원(team_pre_members)의 참석을 운영진이 대신 체크한다.
// 읽기는 0040 규칙대로 tier 가 마스킹된 뷰(match_pre_member_rsvp_directory)로,
// 쓰기는 운영진만 — RLS(같은 경기 운영진)와 guard 트리거(같은 팀 확인)가 판단한다.
//
// 0043이 아직 운영 서버에 없으면(PGRST205 — 뷰·테이블 없음) 조회는 빈 배열로
// 돌려주고, 저장은 `pre_member_rsvps_unavailable` 오류로 바꾼다. 화면은 가입한
// 팀원 투표만 그대로 보여 주고 가입 전 팀원 칸을 숨긴다(앱이 깨지지 않는다).

const PRE_RSVP_VIEW = 'match_pre_member_rsvp_directory';
const PRE_RSVP_COLUMNS =
  'match_id,pre_member_id,status,note,responded_at,updated_by,team_id,name,linked_user_id,role,tier,position,position_soccer,position_futsal,jersey_number';
const PRE_RSVP_TABLE_COLUMNS = 'match_id,pre_member_id,status,note,responded_at,updated_by';
const PRE_RSVP_STATUSES = ['going', 'late', 'maybe', 'declined'];
let preRsvpSchemaMissing = false;

function preRsvpUnavailable(error) {
  warnSchema('가입 전 팀원 투표 실패(0043 이전 서버)', error);
  return new ApiError('가입 전 팀원 투표는 지금은 저장할 수 없어요. 잠시 후 다시 시도해 주세요.', {
    status: 409,
    code: 'pre_member_rsvps_unavailable',
    body: error?.body || null,
  });
}

function isPreRsvpSchemaMissing(error) {
  return (
    isMissingRelation(error, PRE_RSVP_VIEW) ||
    isMissingRelation(error, 'match_pre_member_rsvps') ||
    isMissingColumn(error)
  );
}

function cleanPreRsvpStatus(value) {
  const status = String(value ?? '').trim().toLowerCase();
  return PRE_RSVP_STATUSES.includes(status) ? status : null;
}

export const matchPreMemberRsvps = {
  /** 0043 서버인가 — 첫 조회가 서버 없음(PGRST205)을 확인하면 false가 된다. */
  available() {
    return !preRsvpSchemaMissing;
  },

  /** 경기 한 건의 가입 전 팀원 투표 목록(같은 경기 팀원 전체, tier는 0040 마스킹). 0043 이전 서버면 []. */
  list(matchId) {
    if (preRsvpSchemaMissing) return Promise.resolve([]);
    return request(
      `/${PRE_RSVP_VIEW}${qs({
        match_id: `eq.${matchId}`,
        select: PRE_RSVP_COLUMNS,
        order: 'name.asc',
      })}`,
    )
      .then((rows) => (Array.isArray(rows) ? rows : []))
      .catch((error) => {
        if (isPreRsvpSchemaMissing(error)) {
          preRsvpSchemaMissing = true;
          warnSchema('가입 전 팀원 투표 조회(0043 이전 서버)', error);
          return [];
        }
        throw error;
      });
  },

  /** 운영진만 — 한 명의 참석 상태를 저장(없으면 새로, 있으면 바꾼다). */
  save(matchId, preMemberId, status) {
    if (preRsvpSchemaMissing) return Promise.reject(preRsvpUnavailable());
    const clean = cleanPreRsvpStatus(status);
    if (!clean) return Promise.reject(new ApiError('참석 상태를 확인해 주세요.', { status: 400, code: 'invalid_status' }));
    return request(
      `/match_pre_member_rsvps${qs({
        on_conflict: 'match_id,pre_member_id',
        select: PRE_RSVP_TABLE_COLUMNS,
      })}`,
      {
        method: 'POST',
        body: { match_id: matchId, pre_member_id: preMemberId, status: clean },
        prefer: 'resolution=merge-duplicates,return=representation',
      },
    )
      .then((rows) => (Array.isArray(rows) ? rows[0] || null : rows || null))
      .catch((error) => {
        if (isPreRsvpSchemaMissing(error)) {
          preRsvpSchemaMissing = true;
          throw preRsvpUnavailable(error);
        }
        throw error;
      });
  },

  /**
   * 운영진만 — 여러 명의 참석 상태를 한 번에 저장(일괄 반영).
   * @param {Array<{preMemberId:string,status:string,note?:string}>} entries
   */
  saveMany(matchId, entries = []) {
    if (preRsvpSchemaMissing) return Promise.reject(preRsvpUnavailable());
    const rows = (entries || [])
      .map((entry) => ({
        match_id: matchId,
        pre_member_id: entry?.preMemberId || null,
        status: cleanPreRsvpStatus(entry?.status),
        note: entry?.note ?? null,
      }))
      .filter((row) => row.pre_member_id && row.status);
    if (!rows.length) return Promise.resolve([]);
    return request(
      `/match_pre_member_rsvps${qs({
        on_conflict: 'match_id,pre_member_id',
        select: PRE_RSVP_TABLE_COLUMNS,
      })}`,
      {
        method: 'POST',
        body: rows,
        prefer: 'resolution=merge-duplicates,return=representation',
      },
    )
      .then((data) => (Array.isArray(data) ? data : []))
      .catch((error) => {
        if (isPreRsvpSchemaMissing(error)) {
          preRsvpSchemaMissing = true;
          throw preRsvpUnavailable(error);
        }
        throw error;
      });
  },

  /** 운영진만 — 체크를 지워 다시 미응답으로 돌린다. */
  clear(matchId, preMemberId) {
    if (preRsvpSchemaMissing) return Promise.reject(preRsvpUnavailable());
    return request(
      `/match_pre_member_rsvps${qs({ match_id: `eq.${matchId}`, pre_member_id: `eq.${preMemberId}` })}`,
      { method: 'DELETE', prefer: 'return=minimal' },
    ).catch((error) => {
      if (isPreRsvpSchemaMissing(error)) {
        preRsvpSchemaMissing = true;
        throw preRsvpUnavailable(error);
      }
      throw error;
    });
  },
};

const BOARD_COLUMNS =
  'id,author_id,author_name,author_avatar,author_preset,category,sport,region_sido,region_sigungu,match_date,start_time,venue_name,venue_address,price,title,body,contact_info,status,created_at,updated_at';

export const board = {
  /** 게시판 목록. filters는 lib/board.js의 EMPTY_FILTERS와 같은 모양. */
  list(filters = {}, { limit = 60 } = {}) {
    return request(
      `/board_post_feed${qs({
        select: BOARD_COLUMNS,
        order: 'created_at.desc',
        limit,
        ...filtersToQuery(filters),
      })}`,
    );
  },

  /** 글 작성. author_id는 RLS가 본인인지 확인하므로 넘긴 값이 그대로 쓰인다. */
  async create(payload) {
    const rows = await request('/board_posts', {
      method: 'POST',
      body: payload,
      prefer: 'return=representation',
    });
    return Array.isArray(rows) ? rows[0] || null : rows || null;
  },

  update(id, patch) {
    return request(`/board_posts?id=eq.${id}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=minimal',
    });
  },

  remove(id) {
    return request(`/board_posts?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' });
  },
};

// ---------------------------------------------------------------------------
// 인원 모집 (0021 recruit_posts · recruit_applications)
// ---------------------------------------------------------------------------
//
// 0021이 아직 적용되지 않은 서버에서는 `/recruit_feed`가 PGRST205로 실패한다.
// 화면은 이 오류를 "아직 준비 안 됨"으로 다루고 나머지 탭은 그대로 쓴다.

const RECRUIT_COLUMNS =
  'id,author_id,author_name,author_avatar,author_preset,sport,region_sido,region_sigungu,match_date,start_time,venue_name,venue_address,title,note,need_count,positions,level,fee,contact_info,status,deadline,joined_count,joined_by_me,created_at,updated_at';

export const recruit = {
  /** 모집 글 목록. 상태·포지션 필터는 화면에서 건다(마감·정원은 계산 값). */
  list({ limit = 80 } = {}) {
    return request(
      `/recruit_feed${qs({
        select: RECRUIT_COLUMNS,
        order: 'match_date.asc,start_time.asc',
        limit,
      })}`,
    );
  },

  async create(payload) {
    const rows = await request('/recruit_posts', {
      method: 'POST',
      body: payload,
      prefer: 'return=representation',
    });
    return Array.isArray(rows) ? rows[0] || null : rows || null;
  },

  update(id, patch) {
    return request(`/recruit_posts?id=eq.${id}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=minimal',
    });
  },

  remove(id) {
    return request(`/recruit_posts?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' });
  },

  /** 신청자 명단(신청한 사람 이름·포지션·한마디). */
  applicants(postId) {
    return request(
      `/recruit_applicant_feed${qs({
        select: 'post_id,user_id,display_name,avatar_path,avatar_preset,position,message,status,created_at',
        post_id: `eq.${postId}`,
        status: 'eq.joined',
        order: 'created_at.asc',
      })}`,
    );
  },

  /** 참여 신청 — 정원·마감을 서버(RPC)가 다시 확인한다. */
  apply(postId, { position = 'ANY', message = '' } = {}) {
    return request('/rpc/recruit_apply', {
      method: 'POST',
      body: { p_post: postId, p_position: position, p_message: message },
    });
  },

  /** 신청 취소. */
  cancel(postId) {
    return request('/rpc/recruit_cancel', { method: 'POST', body: { p_post: postId } });
  },
};

// ---------------------------------------------------------------------------
// 자유 게시판 댓글 (0021 board_comments)
// ---------------------------------------------------------------------------

export const boardComments = {
  list(postId) {
    return request(
      `/board_comment_feed${qs({
        select: 'id,post_id,author_id,author_name,author_avatar,author_preset,body,created_at',
        post_id: `eq.${postId}`,
        order: 'created_at.asc',
      })}`,
    );
  },

  async add(postId, body, { authorId = null } = {}) {
    const rows = await request('/board_comments', {
      method: 'POST',
      body: { post_id: postId, body, ...(authorId ? { author_id: authorId } : {}) },
      prefer: 'return=representation',
    });
    return Array.isArray(rows) ? rows[0] || null : rows || null;
  },

  remove(id) {
    return request(`/board_comments?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' });
  },
};

const PITCH_BASE_COLUMNS =
  'id,name,mode,width_m,height_m,corner_near_left_lat,corner_near_left_lon,corner_near_right_lat,corner_near_right_lon,corner_far_right_lat,corner_far_right_lon,corner_far_left_lat,corner_far_left_lon,is_indoor,created_at';

// 공유 4점(0023)은 같은 구장의 다른 팀 행이라 어느 구장 것인지·언제 잰 것인지가 함께 필요하다.
const PITCH_SHARED_COLUMNS = `${PITCH_BASE_COLUMNS},venue_id,team_id,updated_at`;

export const pitches = {
  list(teamId) {
    const base = PITCH_BASE_COLUMNS;
    const load = (columns) =>
      request(
        `/pitches${qs({
          team_id: `eq.${teamId}`,
          select: columns,
          order: 'created_at.desc',
          limit: 50,
        })}`,
      );
    if (!pitchVenueColumn) return load(base);
    return load(`${base},venue_id`).catch((error) => {
      if (!isMissingColumn(error, 'venue_id')) throw error;
      pitchVenueColumn = false;
      noteVenueSchemaMissing();
      return load(base);

    });
  },

  create(row) {
    return request(`/pitches${qs({ select: 'id,name' })}`, {
      method: 'POST',
      body: row,
      prefer: 'return=representation',
    });
  },

  /**
   * 같은 구장(venue_id)에 누가 등록해 둔 4점(0023으로 읽기가 열린 행).
   * 0023이 아직 없는 서버에서는 RLS가 행을 걸러 빈 배열이 되고, 0020도 없으면
   * `venue_id` 컬럼 오류를 받아 빈 배열로 넘긴다 — 화면은 늘 지금처럼 동작한다.
   */
  sharedForVenues(venueIds, { limit = 50 } = {}) {
    const list = (venueIds || []).filter(Boolean).slice(0, limit);
    if (!list.length) return Promise.resolve([]);
    return request(
      `/pitches${qs({
        venue_id: `in.(${list.join(',')})`,
        select: PITCH_SHARED_COLUMNS,
        order: 'updated_at.desc',
        limit,
      })}`,
    ).catch((error) => {
      if (isMissingColumn(error, 'venue_id') || isMissingRelation(error, 'pitches')) return [];
      throw error;
    });
  },
};

// ---------------------------------------------------------------------------
// 구장 카탈로그 (0020 venues · venue_photos · venue_notes · venue_cards)
// ---------------------------------------------------------------------------
//
// 검색은 카탈로그(이미 저장된 구장)만 읽는다. 카카오 검색은 `lookup`이 서버에서 대신
// 호출하고 아무것도 저장하지 않는다 — 사용자가 고른 뒤 `findOrCreate`로만 저장된다.
//
// 사진 업로드 경로: venue-photos/{내 id}/{venue id}-{시각}.jpg (본인 폴더만 쓰기)

const VENUE_COLUMNS =
  'id,name,mode,is_indoor,surface,address_road,address_jibun,lat,lng,phone,access_note,source,place_id,place_url,primary_photo,note_count,photo_count,created_at';
// 0023(사진 수·공유 4점)이 아직 올라가지 않은 서버를 위해 한 번은 컬럼 없이 다시 읽는다.
const VENUE_COLUMNS_BASE = VENUE_COLUMNS.replace(',photo_count', '');
let venuePhotoCountColumn = true;

/** `venue_cards` 읽기. photo_count 컬럼이 없으면(0023 미적용) 그 칸만 빼고 다시 읽는다. */
function venueCards(params) {
  const load = (select) => request(`/venue_cards${qs({ ...params, select })}`);
  if (!venuePhotoCountColumn) return load(VENUE_COLUMNS_BASE);
  return load(VENUE_COLUMNS).catch((error) => {
    if (!isMissingColumn(error, 'photo_count')) throw error;
    venuePhotoCountColumn = false;
    return load(VENUE_COLUMNS_BASE);
  });
}

// 0020(구장 카탈로그)이 아직 없는 서버: 읽기는 빈 결과로 조용히 넘기고(화면은
// "직접 입력"으로 계속 동작), 사용자가 고른 것을 저장해야 하는 순간에는 이유를
// 알려 주는 오류를 던진다.
function venueReadFallback(fallback) {
  return (error) => {
    if (isVenueSchemaMissing(error)) return fallback;
    throw error;
  };
}

function venueUnavailable(error = null) {
  if (error) warnSchema('구장 카탈로그 실패(0020 이전 서버)', error);
  return new ApiError(
    '전국 구장 목록을 지금은 불러올 수 없어요. 팀 구장이나 직접 입력으로 계속할 수 있습니다.',
    { status: 409, code: 'venue_catalog_unavailable' },
  );
}

export const venues = {
  /**
   * 카탈로그 검색. 서버에는 가장 긴 토큰 하나로 ilike를 걸고(회수율), 토큰 전부 일치는
   * 화면에서 `lib/venueSearch.filterCatalog`가 판정한다.
   */
  search(query, { limit = 40 } = {}) {
    const tokens = String(query ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const token = (tokens[0] || '').replace(/[%,()*]/g, '').slice(0, 30);
    if (token.length < 1) return Promise.resolve([]);
    const pattern = `*${token}*`;
    return venueCards({
      or: `(name.ilike.${pattern},address_road.ilike.${pattern})`,
      order: 'name.asc',
      limit,
    }).catch(venueReadFallback([]));
  },

  /** id 목록으로 카드 읽기(경기 상세·팀 최근 구장). 최대 50개. */
  cards(ids) {
    const list = (ids || []).filter(Boolean).slice(0, 50);
    if (!list.length) return Promise.resolve([]);
    return venueCards({
      id: `in.(${list.join(',')})`,
      limit: list.length,
    }).catch(venueReadFallback([]));
  },

  async get(id) {
    if (!id) return null;
    try {
      const rows = await venueCards({ id: `eq.${id}`, limit: 1 });
      clearVenueSchemaFlag();
      return Array.isArray(rows) ? rows[0] || null : null;
    } catch (error) {
      if (isVenueSchemaMissing(error)) return null;
      throw error;
    }
  },

  /** 카카오 로컬 키워드 검색(Edge Function). 응답은 저장하지 않는다. */
  async lookup(query, { x = null, y = null } = {}) {
    const body = { query: String(query ?? '').trim().slice(0, 50) };
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y))) {
      body.x = String(x);
      body.y = String(y);
    }
    try {
      const data = await request('/venue-lookup', { method: 'POST', body, base: 'functions' });
      return Array.isArray(data?.candidates) ? data.candidates : [];
    } catch (error) {
      if (error?.status === 404 || error?.status === 501) {
        warnSchema('구장 검색 실패(venue-lookup 미배포?)', error);
        throw new ApiError('전국 구장 검색을 지금은 이용할 수 없어요. 직접 입력으로 구장을 넣을 수 있습니다.', {
          status: 404,
          code: 'venue_lookup_unavailable',
          body: error.body,
        });
      }
      throw error;
    }
  },

  /** 사용자가 고른 구장을 카탈로그에 한 번만 만든다(0020). 이름+좌표 100m로 중복 판정. */
  async findOrCreate(payload) {
    try {
      return await request('/rpc/find_or_create_venue', { method: 'POST', body: payload });
    } catch (error) {
      if (isVenueSchemaMissing(error)) throw venueUnavailable(error);
      throw error;
    }
  },

  notes(venueId) {
    return request(
      `/venue_notes${qs({
        venue_id: `eq.${venueId}`,
        select: 'id,venue_id,body,created_by,created_at',
        order: 'created_at.desc',
        limit: 30,
      })}`,
    ).catch(venueReadFallback([]));
  },

  async addNote(venueId, body) {
    const uid = currentUser()?.id;
    if (!uid) throw new ApiError('로그인이 필요합니다.', { status: 401 });
    try {
      return await request('/venue_notes', {
        method: 'POST',
        body: { venue_id: venueId, body: String(body ?? '').trim().slice(0, 300), created_by: uid },
        prefer: 'return=representation',
      });
    } catch (error) {
      if (isVenueSchemaMissing(error)) throw venueUnavailable(error);
      throw error;
    }
  },

  async removeNote(noteId) {
    try {
      return await request(`/venue_notes?id=eq.${noteId}`, { method: 'DELETE', prefer: 'return=minimal' });
    } catch (error) {
      if (isVenueSchemaMissing(error)) throw venueUnavailable(error);
      throw error;
    }
  },

  photos(venueId) {
    return request(
      `/venue_photos${qs({
        venue_id: `eq.${venueId}`,
        select: 'id,venue_id,storage_path,license,credit,is_primary,uploaded_by,created_at',
        order: 'is_primary.desc,created_at.desc',
        limit: 12,
      })}`,
    ).catch(venueReadFallback([]));
  },

  /** 사진 한 장을 venue-photos/{내 id}/ 에 올리고 venue_photos 행을 만든다. */
  async uploadPhoto(venueId, blob, { width = null, height = null, license = 'self', credit = null } = {}) {
    const uid = currentUser()?.id;
    if (!uid) throw new ApiError('로그인이 필요합니다.', { status: 401, code: 'session_expired' });
    if (!(blob instanceof Blob) || !blob.size) {
      throw new ApiError('사진을 읽지 못했습니다. 다른 사진으로 다시 시도해 주세요.', { status: 400 });
    }
    const path = `${uid}/venue-${venueId}-${Date.now()}.jpg`;
    const token = await authorize();
    const { ok, status, data } = await send(
      `${SUPABASE_URL}/storage/v1/object/venue-photos/${encodeURI(path)}`,
      {
        method: 'POST',
        body: blob,
        token,
        headers: { 'Content-Type': 'image/jpeg', 'cache-control': 'max-age=31536000' },
      },
    );
    if (!ok) {
      if (status === 404) {
        warnSchema('구장 사진 저장소 없음', { status, message: 'venue-photos bucket 404' });
        throw new ApiError('지금은 구장 사진을 올릴 수 없어요. 잠시 후 다시 시도해 주세요.', { status: 404, code: 'venue_catalog_unavailable' });
      }
      throw toError(status, data);
    }

    let rows;
    try {
      rows = await request('/venue_photos', {
        method: 'POST',
        body: { venue_id: venueId, storage_path: path, width, height, license, credit, uploaded_by: uid },
        prefer: 'return=representation',
      });
    } catch (error) {
      if (isVenueSchemaMissing(error)) throw venueUnavailable(error);
      throw error;
    }
    return Array.isArray(rows) ? rows[0] || null : null;
  },

  /**
   * 구장 대표 사진 바꾸기(0023 RPC). 같은 구장 사진은 누가 올렸든 모두가 보므로,
   * 대표만 한 장으로 맞춘다 — 남의 사진이 대표여도 내리도록 서버가 처리한다.
   * 사진 소유·삭제 권한은 그대로다(삭제 RLS는 올린 사람만).
   */
  async setPrimaryPhoto(photoId) {
    try {
      return await request('/rpc/set_venue_primary_photo', {
        method: 'POST',
        body: { p_photo_id: photoId },
      });
    } catch (error) {
      if (isMissingFunction(error, 'set_venue_primary_photo')) {
        warnSchema('대표 사진 바꾸기 실패(0023 이전 서버)', error);
        throw new ApiError('대표 사진 바꾸기는 지금은 할 수 없어요. 잠시 후 다시 시도해 주세요.', {
          status: 409,
          code: 'venue_catalog_unavailable',
          body: error.body,
        });
      }
      throw error;
    }
  },

  removePhoto(photoId) {
    return request(`/venue_photos?id=eq.${photoId}`, { method: 'DELETE', prefer: 'return=minimal' });
  },

  /** 공개 버킷 URL. 사진 경로를 그대로 img src로 쓴다. */
  photoUrl(storagePath) {
    if (!storagePath) return null;
    return `${SUPABASE_URL}/storage/v1/object/public/venue-photos/${encodeURI(storagePath)}`;
  },
};

const SESSION_COLUMNS_BASE =
  'id,match_id,user_id,client_session_uuid,is_indoor,started_at,ended_at,point_count,record_source,sync_policy,platform,device_model';
// 0026(등록되지 않은 경기의 이름표)이 더하는 한 칸. 플랩·용병·직접 입력으로 남긴
// 기록을 경기 대신 이름표로 묶는 데 쓴다. 아직 없는 서버(PGRST204)에서는 이 칸만
// 빼고 다시 읽는다 — 기록 목록은 지금처럼 보이고 이름표만 빠진다(30분 기억).
const SESSION_LABEL_SCHEMA_KEY = 'jokbal.schema.sessionLabel';
const SESSION_LABEL_TTL = 30 * 60_000;
let sessionLabelColumn = true;

function sessionLabelRecentlyMissing() {
  try {
    const at = Number(globalThis.localStorage?.getItem(SESSION_LABEL_SCHEMA_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < SESSION_LABEL_TTL;
  } catch {
    return false;
  }
}

function noteSessionLabelMissing() {
  try {
    globalThis.localStorage?.setItem(SESSION_LABEL_SCHEMA_KEY, String(Date.now()));
  } catch {
    /* 저장 실패는 무시 */
  }
}

function clearSessionLabelFlag() {
  try {
    globalThis.localStorage?.removeItem(SESSION_LABEL_SCHEMA_KEY);
  } catch {
    /* 무시 */
  }
}

if (sessionLabelRecentlyMissing()) sessionLabelColumn = false;

/** player_sessions 읽기 — match_label 칸이 없으면 그 칸만 빼고 다시 읽는다. */
function readSessions(params) {
  const load = (select) => request(`/player_sessions${qs({ ...params, select })}`);
  if (!sessionLabelColumn) return load(SESSION_COLUMNS_BASE);
  return load(`${SESSION_COLUMNS_BASE},match_label`)
    .then((rows) => {
      clearSessionLabelFlag();
      return rows;
    })
    .catch((error) => {
      if (!isMissingColumn(error, 'match_label')) throw error;
      sessionLabelColumn = false;
      noteSessionLabelMissing();
      return load(SESSION_COLUMNS_BASE);
    });
}

// heatmap: 칸별 점유 밀도 0..100 그리드 `{cols,rows,cells}`. 좌표를 저장하지 않고
// 그리드만 남기는 `summary_only` 정책과 맞물린다(원본 GPS는 기기 안에만).
const QUARTER_COLUMNS =
  'quarter,is_rest,active_seconds,distance_m,distance_per_min,top_speed_kmh,sprint_count,high_accel_count,high_decel_count,avg_heart_rate,max_heart_rate,grid_cols,grid_rows,flipped,heatmap';

/**
 * 쿼터 번호를 이어 붙일 묶음: 경기가 있으면 그 경기의 내 기록 전부,
 * 없으면 같은 날(한국 시각)의 개인 연습 기록 전부.
 * 쿼터 행이 없는 세션은 번호를 차지하지 않으므로 뺀다.
 *
 * @returns {Promise<{sessions: Array<{id:string, startedAt:string, quarterCount:number}>,
 *                    quarters: Array<{id:string, session_id:string, quarter:number}>}>}
 */
async function loadQuarterGroup(userId, matchId, startedAtIso) {
  const day = kstDayRange(startedAtIso);
  const sessionRows =
    (await request(
      `/player_sessions${qs({
        user_id: `eq.${userId}`,
        ...(matchId
          ? { match_id: `eq.${matchId}` }
          : { match_id: 'is.null', and: `(started_at.gte.${day.start},started_at.lt.${day.end})` }),
        select: 'id,started_at',
        order: 'started_at.asc',
        limit: 200,
      })}`,
    )) || [];
  if (!sessionRows.length) return { sessions: [], quarters: [] };

  const quarterRows =
    (await request(
      `/quarter_stats${qs({
        session_id: `in.(${sessionRows.map((row) => row.id).join(',')})`,
        select: 'id,session_id,quarter',
        order: 'quarter.asc',
      })}`,
    )) || [];

  const counts = new Map();
  for (const row of quarterRows) counts.set(row.session_id, (counts.get(row.session_id) || 0) + 1);
  return {
    sessions: sessionRows
      .filter((row) => counts.has(row.id))
      .map((row) => ({ id: row.id, startedAt: row.started_at, quarterCount: counts.get(row.id) })),
    quarters: quarterRows,
  };
}

export const sessions = {
  mine(userId) {
    return readSessions({
      user_id: `eq.${userId}`,
      order: 'started_at.desc',
      limit: 60,
    });
  },

  quarters(sessionId) {
    return request(
      `/quarter_stats${qs({
        session_id: `eq.${sessionId}`,
        select: QUARTER_COLUMNS,
        order: 'quarter.asc',
      })}`,
    );
  },

  /** All quarter rows of several sessions in one request (PostgREST `in.(…)`). */
  quartersFor(sessionIds) {
    if (!sessionIds?.length) return Promise.resolve([]);
    return request(
      `/quarter_stats${qs({
        session_id: `in.(${sessionIds.join(',')})`,
        select: `session_id,${QUARTER_COLUMNS}`,
        order: 'quarter.asc',
      })}`,
    );
  },

  /**
   * 애플워치·건강 앱에서 내보낸 GPX를 요약해 세션 1행 + 쿼터 N행으로 저장한다.
   * (RLS: player_sessions.user_id / quarter_stats.user_id = auth.uid())
   *
   * 쿼터 번호는 같은 묶음(경기가 있으면 그 경기, 없으면 같은 날 개인 연습)의 앞 기록에
   * 이어 붙인다 — 시간 순서대로 1, 2, 3… (`lib/quarterNumbering.js`).
   * 100 m 미만 기록은 저장하지 않는다(`isRecordTooShort`).
   *
   * @param {{matchId?: string|null, matchLabel?: string|null, analysis: object, deviceModel?: string,
   *          clientSessionUuid?: string}} input
   *        matchLabel은 등록된 경기가 아닌 기록(플랩·용병·기타)의 이름표다(0026).
   */
  async uploadWatch({
    matchId = null,
    matchLabel = null,
    analysis,
    deviceModel = 'Apple Watch',
    clientSessionUuid = null,
  }) {
    const uid = currentUser()?.id;
    if (!uid) throw new ApiError('로그인이 필요합니다.', { status: 401 });
    if (!analysis?.quarters?.length) throw new ApiError('분석할 기록이 없습니다.', { status: 400 });
    if (isRecordTooShort(analysis.distanceM)) {
      throw new ApiError('100 m 미만 기록은 저장하지 않습니다.', { status: 400, code: 'too_short' });
    }

    const startedAt = new Date(analysis.startedAt).toISOString();
    const endedAt = new Date(analysis.endedAt).toISOString();
    const seconds = Math.max(1, (analysis.endedAt - analysis.startedAt) / 1000);
    // sample_rate_hz는 numeric(3,2) 0.2~10: 워치는 보통 1Hz, 3초 간격 파일이면 0.33Hz.
    const sampleRate = Math.min(10, Math.max(0.2, Math.round((analysis.pointCount / seconds) * 100) / 100));

    // 앞선 기록과 쿼터 번호를 잇기 위해, 세션을 넣기 전에 같은 묶음을 읽어 둔다.
    const group = await loadQuarterGroup(uid, matchId, startedAt);

    const label = matchId ? null : String(matchLabel ?? '').trim().slice(0, 24) || null;
    const baseBody = {
        match_id: matchId || null,
        user_id: uid,
        client_session_uuid: clientSessionUuid || crypto.randomUUID(),
        platform: 'apple',
        device_model: String(deviceModel || 'Apple Watch').slice(0, 80),
        is_indoor: false,
        sample_rate_hz: sampleRate,
        started_at: startedAt,
        ended_at: endedAt,
        point_count: analysis.pointCount,
        record_source: 'watch',
        // 좌표 원본은 서버로 보내지 않고, 칸 밀도 그리드(heatmap)만 요약에 담는다.
        // 그래서 여전히 summary_only가 맞다(`full`은 raw JSONL 경로가 필요하다).
        sync_policy: 'summary_only',
        engine_version: 'web-gpx-1.2.0',
    };
    // 0026이 아직 없는 서버에서는 이름표 없이 저장한다(경기 없음 = 개인 연습).
    const insert = async (withLabel) =>
      request(`/player_sessions${qs({ select: 'id' })}`, {
        method: 'POST',
        prefer: 'return=representation',
        body: withLabel && label && sessionLabelColumn ? { ...baseBody, match_label: label } : baseBody,
      });
    let inserted;
    try {
      inserted = await insert(true);
    } catch (error) {
      if (!label || !isMissingColumn(error, 'match_label')) throw error;
      sessionLabelColumn = false;
      noteSessionLabelMissing();
      inserted = await insert(false);
    }
    const sessionId = inserted?.[0]?.id;
    if (!sessionId) throw new ApiError('세션을 저장하지 못했습니다.', { status: 500 });

    try {
      const plan = planQuarterNumbers([
        ...group.sessions,
        { id: sessionId, startedAt, quarterCount: analysis.quarters.length },
      ]);
      // 늦게 올린 앞 기록 때문에 이미 저장된 행의 번호가 달라지면 먼저 맞춘다.
      for (const change of renumberRows(group.quarters, plan.assignments)) {
        await request(`/quarter_stats${qs({ id: `eq.${change.id}` })}`, {
          method: 'PATCH',
          body: { quarter: change.to },
          prefer: 'return=minimal',
        });
      }
      const mine = assignmentFor(plan.assignments, sessionId);
      const first = mine ? mine.first : 1;

      const rows = analysis.quarters.map((quarter, index) => {
        const heatmap = heatmapToStored(quarter.heatmap);
        return {
          session_id: sessionId,
          match_id: matchId || null,
          user_id: uid,
          quarter: first + index,
          is_rest: Boolean(quarter.isRest),
          active_seconds: quarter.activeSeconds,
          distance_m: quarter.distanceM,
          distance_per_min: quarter.distancePerMin,
          top_speed_kmh: quarter.topSpeedKmh,
          sprint_count: quarter.sprintCount,
          avg_heart_rate: quarter.avgHeartRate,
          max_heart_rate: quarter.maxHeartRate,
          grid_cols: heatmap?.cols || 28,
          grid_rows: heatmap?.rows || 18,
          flipped: false,
          heatmap,
          engine_version: 'web-gpx-1.2.0',
        };
      });
      await request('/quarter_stats', { method: 'POST', prefer: 'return=minimal', body: rows });

      return {
        sessionId,
        quarterCount: rows.length,
        firstQuarter: first,
        lastQuarter: first + rows.length - 1,
        // 경기 상세에 반영할 쿼터 수: 이 경기(또는 이 날 연습)에서 쓴 마지막 번호.
        groupQuarterTotal: plan.total,
        overflow: plan.overflow,
      };
    } catch (error) {
      // 쿼터 행을 남기지 못한 세션은 지운다(고아 세션이 목록에 0쿼터로 남지 않게).
      await request(`/player_sessions${qs({ id: `eq.${sessionId}` })}`, {
        method: 'DELETE',
        prefer: 'return=minimal',
      }).catch(() => undefined);
      throw error;
    }
  },
};

export const support = {
  create({ category, body, deviceInfo, appVersion, clientUuid }) {
    return request('/support_tickets', {
      method: 'POST',
      body: {
        client_ticket_uuid: clientUuid,
        category,
        body,
        device_info: deviceInfo || '',
        app_version: appVersion || '',
      },
      prefer: 'return=representation',
    });
  },

  list() {
    return request(
      `/support_tickets${qs({
        select: 'id,category,body,status,created_at,updated_at',
        order: 'created_at.desc',
        limit: 20,
      })}`,
    );
  },
};

/** 신고 · 제재(0033). 표에는 직접 닿지 못하고 RPC로만 읽고 쓴다. */
export const reports = {
  create({ type, targetId, contextId = null, reason, detail = '' }) {
    return request('/rpc/report_content', {
      method: 'POST',
      body: { p_type: type, p_target: targetId, p_context: contextId, p_reason: reason, p_detail: detail },
    });
  },

  mySanctions() {
    return request('/rpc/my_sanctions', { method: 'POST', body: {} });
  },

  isAdmin() {
    return request('/rpc/is_platform_admin', { method: 'POST', body: {} });
  },

  adminList(status) {
    return request('/rpc/admin_list_reports', { method: 'POST', body: { p_status: status } });
  },

  resolve(body) {
    return request('/rpc/admin_resolve_report', { method: 'POST', body });
  },

  lift(sanctionId) {
    return request('/rpc/admin_lift_sanction', { method: 'POST', body: { p_sanction: sanctionId } });
  },
};

export const ops = {
  config() {
    return request(
      `/app_config${qs({
        id: 'eq.default',
        select: 'maintenance_mode,maintenance_message,maintenance_until,feature_flags',
        limit: 1,
      })}`,
    ).then((rows) => (Array.isArray(rows) ? rows[0] : rows));
  },
};

// ---------------------------------------------------------------------------
// 회비(0027) — 팀 모임통장 입출금·월 회비
// ---------------------------------------------------------------------------
//
// 0027이 아직 운영 서버에 없으면 teams.monthly_dues_amount 열과 team_dues_entries
// 테이블이 없다. 그때는 화면이 "서버 준비(0027) 후" 안내 카드를 그리도록
// `code: 'dues_unavailable'`인 ApiError로 바꿔 던진다(앱은 죽지 않는다).

const DUES_COLUMNS =
  'id,team_id,entry_date,entry_time,kind,amount,balance_after,counterparty_name,memo,matched_user_id,billing_month,source,external_key,created_at';
let duesSettingsColumn = true;

function duesUnavailable(error) {
  warnSchema('회비 실패(0027 이전 서버)', error);
  return new ApiError('회비 기능은 지금은 쓸 수 없어요. 잠시 후 다시 시도해 주세요.', {
    status: 409,
    code: 'dues_unavailable',
    body: error?.body || null,
  });
}

export const dues = {
  /** 팀 월 회비 금액. 열이 없으면(0027 전) available: false. */
  settings(teamId) {
    const load = () =>
      request(`/teams${qs({ id: `eq.${teamId}`, select: 'id,monthly_dues_amount', limit: 1 })}`).then((rows) => {
        const value = Array.isArray(rows) ? rows[0]?.monthly_dues_amount : null;
        return { available: true, monthlyAmount: Number.isFinite(value) ? value : null };
      });
    if (!duesSettingsColumn) return Promise.resolve({ available: false, monthlyAmount: null });
    return load().catch((error) => {
      if (isMissingColumn(error, 'monthly_dues_amount')) {
        duesSettingsColumn = false;
        return { available: false, monthlyAmount: null };
      }
      throw error;
    });
  },

  /** 입출금 내역. 테이블이 없으면 dues_unavailable. */
  list(teamId, { limit = 300 } = {}) {
    return request(
      `/team_dues_entries${qs({
        team_id: `eq.${teamId}`,
        select: DUES_COLUMNS,
        order: 'entry_date.desc,entry_time.desc,created_at.desc',
        limit,
      })}`,
    ).catch((error) => {
      if (isMissingRelation(error, 'team_dues_entries')) throw duesUnavailable(error);
      throw error;
    });
  },

  insertMany(rows) {
    if (!rows?.length) return Promise.resolve([]);
    const send = (body) =>
      request(`/team_dues_entries${qs({ select: DUES_COLUMNS })}`, {
        method: 'POST',
        body,
        prefer: 'return=representation',
      });
    // 한 묶음으로 보내되, 같은 거래 키가 이미 있으면(23505) 한 줄씩 다시 보내
    // 나머지 줄까지 통째로 실패하지 않게 한다.
    return send(rows).catch(async (error) => {
      if (isMissingRelation(error, 'team_dues_entries')) throw duesUnavailable(error);
      if (error?.status !== 409 || !/duplicate key|unique/i.test(String(error?.body?.message || error?.message || ''))) throw error;
      const saved = [];
      for (const row of rows) {
        try {
          const result = await send([row]);
          if (Array.isArray(result)) saved.push(...result);
        } catch (rowError) {
          if (rowError?.status !== 409) throw rowError;
        }
      }
      return saved;
    });
  },

  update(id, patch) {
    return request(`/team_dues_entries${qs({ id: `eq.${id}`, select: DUES_COLUMNS })}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=representation',
    }).catch((error) => {
      if (isMissingRelation(error, 'team_dues_entries')) throw duesUnavailable(error);
      throw error;
    });
  },

  remove(id) {
    return request(`/team_dues_entries${qs({ id: `eq.${id}` })}`, { method: 'DELETE' }).catch((error) => {
      if (isMissingRelation(error, 'team_dues_entries')) throw duesUnavailable(error);
      throw error;
    });
  },

  /** 월 회비 금액 저장(운영진만 — RPC가 판정). */
  setMonthly(teamId, amount) {
    return request('/rpc/set_team_monthly_dues', {
      method: 'POST',
      body: { p_team: teamId, p_amount: amount },
    }).catch((error) => {
      if (isMissingFunction(error, 'set_team_monthly_dues')) throw duesUnavailable(error);
      throw error;
    });
  },
};

export const account = {
  async remove() {
    let data;
    try {
      data = await request('/delete-account', { method: 'POST', base: 'functions', body: {} });
    } catch (error) {
      // The edge function now answers the browser preflight and sends CORS headers,
      // so it is the normal path: it also removes the storage objects. This
      // fallback stays for the cases it cannot cover — the function not deployed yet,
      // a network/proxy block, or a 0/network error — where the SECURITY DEFINER RPC
      // still removes the same rows (profile → teams → matches → auth user) through
      // PostgREST, which allows this origin.
      if (!(error instanceof ApiError) || (error.code !== 'network' && error.status !== 0)) {
        throw error;
      }
      await request('/rpc/delete_my_account', { method: 'POST', body: {} });
      data = { deleted: true, via: 'rpc' };
    }
    clearSession();
    return data;
  },
};

export { accessToken };

// 다른 탭/홈 화면 앱이 세션을 갱신하거나 로그아웃하면 메모리에 바로 반영한다.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key !== SESSION_KEY) return;
    const next = parseSession(event.newValue);
    session = next;
    scheduleRefresh(next);
  });
  // 이 탭이 잠들어 있는 동안 만료가 지나면, 열려 있는 채로 시간이 흘러도 끊기지 않게.
  if (storedSession()) scheduleRefresh(getSession());
}
