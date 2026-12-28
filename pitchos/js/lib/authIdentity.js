// 아이디 + 비밀번호 간편 가입·로그인 — Supabase Auth는 이메일만 받으므로
// 아이디를 결정론적 가상 이메일 `<아이디>@id.jokbal.local`로 바꿔 signUp/signIn에 넘긴다.
// 입력에 `@`가 있으면 기존 이메일 로그인·가입 그대로다.
//
// 규칙: 앞뒤 공백 제거 + 소문자, 영문/숫자/밑줄(_)/마침표(.) 4~20자.
// 운영 DB 트리거 0045_auto_confirm_id_signup.sql이 이 도메인 주소만 BEFORE INSERT에서
// email_confirmed_at을 채워, Confirm email을 켜 둔 채로도 아이디 가입이 바로 세션을 받는다.
// 테스트: web/tests/authIdentity.test.js

export const ID_EMAIL_DOMAIN = 'id.jokbal.local';
export const USERNAME_MIN = 4;
export const USERNAME_MAX = 20;

const USERNAME_PATTERN = /^[a-z0-9_.]+$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmailInput(value) {
  return String(value ?? '').includes('@');
}

export function normalizeUsername(value) {
  return String(value ?? '').trim().toLowerCase();
}

/** 아이디 검증 — 통과하면 소문자로 정규화한 값을 돌려준다. */
export function validateUsername(value) {
  const normalized = normalizeUsername(value);
  if (!normalized) return { ok: false, message: '아이디를 입력해 주세요.' };
  if (normalized.length < USERNAME_MIN || normalized.length > USERNAME_MAX) {
    return { ok: false, message: `아이디는 ${USERNAME_MIN}~${USERNAME_MAX}자로 입력해 주세요.` };
  }
  if (!USERNAME_PATTERN.test(normalized)) {
    return { ok: false, message: '아이디는 영문, 숫자, 밑줄(_), 마침표(.)만 쓸 수 있어요.' };
  }
  if (normalized.startsWith('.') || normalized.endsWith('.') || normalized.includes('..')) {
    return { ok: false, message: '아이디의 마침표는 글자 사이에만 넣어 주세요.' };
  }
  return { ok: true, value: normalized };
}

/** 아이디 → Supabase Auth에 넘길 결정론적 가상 이메일. */
export function usernameEmail(username) {
  return `${normalizeUsername(username)}@${ID_EMAIL_DOMAIN}`;
}

/** 가상 이메일인가(아이디 가입 계정인가) — 실제 확인 메일을 받을 수 없는 주소다. */
export function isVirtualIdEmail(email) {
  return String(email ?? '')
    .trim()
    .toLowerCase()
    .endsWith(`@${ID_EMAIL_DOMAIN}`);
}

/**
 * 로그인 칸 해석: `@`가 있으면 이메일 그대로, 없으면 아이디로 보고 가상 이메일로 바꾼다.
 * @returns {{ok:true, kind:'email'|'username', identifier:string, email:string} | {ok:false, message:string}}
 */
export function resolveLoginIdentifier(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, message: '아이디 또는 이메일을 입력해 주세요.' };
  if (isEmailInput(value)) {
    return { ok: true, kind: 'email', identifier: value, email: value };
  }
  const checked = validateUsername(value);
  if (!checked.ok) return checked;
  return { ok: true, kind: 'username', identifier: checked.value, email: usernameEmail(checked.value) };
}

/**
 * 가입 칸(이름·아이디·비밀번호) 해석: 아이디 칸에 `@`가 들어 있으면 기존 이메일 가입,
 * 아니면 아이디 → 가상 이메일 가입.
 */
export function resolveSignUpIdentifier(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, message: '아이디를 입력해 주세요.' };
  if (isEmailInput(value)) {
    if (!EMAIL_PATTERN.test(value)) return { ok: false, message: '이메일 주소를 확인해 주세요.' };
    return { ok: true, kind: 'email', identifier: value, email: value };
  }
  const checked = validateUsername(value);
  if (!checked.ok) return checked;
  return { ok: true, kind: 'username', identifier: checked.value, email: usernameEmail(checked.value) };
}

/** 로그인 실패 문구 — 아이디 계정에 맞게 다듬는다. */
export function signInErrorMessage(message, identity) {
  const text = String(message ?? '');
  if (identity?.kind === 'username' && /인증|확인 메일|email_not_confirmed/i.test(text)) {
    return '아이디 가입이 아직 마무리되지 않았어요. 이메일로 가입하거나 잠시 후 다시 시도해 주세요.';
  }
  return text || '로그인하지 못했습니다. 다시 시도해 주세요.';
}

/** 가입 실패 문구 — 아이디 계정이면 '이메일' 표현을 '아이디'로 바꾼다. */
export function signUpErrorMessage(message, identity) {
  const text = String(message ?? '');
  if (identity?.kind === 'username') {
    if (/이미 가입된 이메일/.test(text)) return '이미 가입된 아이디예요. 로그인해 주세요.';
  }
  return text || '가입하지 못했습니다. 다시 시도해 주세요.';
}

/**
 * 아이디 가입 직후 서버가 세션을 주지 않았을 때(예: 0045 auto_confirm_id_signup 트리거가
 * 없는 환경) 안내. 가상 이메일은 확인 메일을 받을 수 없어 로그인이 막히므로 이메일 가입으로 돌린다.
 */
export function idConfirmBlockedMessage() {
  return '지금은 아이디 가입을 바로 시작할 수 없어요. 아이디 칸에 이메일을 넣어 다시 시도해 주세요.';
}
