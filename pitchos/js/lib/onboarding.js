// 온보딩·가입 단계의 순수 상태 — 화면(DOM)·네트워크 없이 판정만 한다.
//
// 1) 본인 정보 설정(첫 로그인 전체 화면)
//    · 새 계정이 이 기기에서 처음 시작할 때, 또는 이름(닉네임)이 비어 있을 때 한 번 띄운다.
//    · 완료하면 이 기기 prefs에 `profileSetupFor: <내 id>`를 남긴다.
//    · 이미 팀이 하나라도 있으면(다른 기기에서 이미 쓴 계정) 띄우지 않는다 — DB 변경 없이
//      기존 컬럼·팀 목록만으로 판정한다.
//
// 2) 팀 가입 2단계 마법사(Step 1 포지션 → Step 2 티어)
//    · 한 페이지에 한 단계만, 상단 진행 표시 1/2 · 2/2.
//    · 건너뛰기(나중에 설정)면 그 단계 값은 null로 남는다.
//
// 테스트: web/tests/onboarding.test.js

export const PROFILE_SETUP_PREF = 'profileSetupFor';

/** 이름이 비어 있거나 24자를 넘으면 저장할 수 없다. */
export function validateDisplayName(value) {
  const name = String(value ?? '').trim();
  if (!name) return { ok: false, message: '이름(닉네임)을 입력해 주세요.' };
  if (name.length > 24) return { ok: false, message: '이름은 1~24자로 입력해 주세요.' };
  return { ok: true, value: name };
}

/**
 * 첫 로그인 본인 정보 설정이 필요한가.
 *   · 프로필이 없으면 false(로그인 전)
 *   · display_name이 비어 있으면 항상 true
 *   · 초대 링크(#/join/CODE)로 온 가입자(invitePending)는 이름을 가입 때 이미 받았으므로
 *     추가 설정을 건너뛰고 바로 팀으로 들어간다 — false
 *   · 이 기기에서 이미 완료(prefs[profileSetupFor] === 내 id)면 false
 *   · 이미 팀에 들어가 있으면 false(계정을 이미 쓴 적 있음)
 *   · 그 밖의 새 계정이면 true
 */
export function needsProfileSetup(profile, { teams = [], prefs = {}, invitePending = false } = {}) {
  if (!profile?.id) return false;
  const name = String(profile.display_name ?? '').trim();
  if (!name) return true;
  if (invitePending) return false;
  if (prefs && prefs[PROFILE_SETUP_PREF] === profile.id) return false;
  if (Array.isArray(teams) && teams.length > 0) return false;
  return true;
}

/** prefs에 기록할 완료 표시 — 지금 로그인한 계정을 기억한다. */
export function markProfileSetupDone(uid) {
  return { [PROFILE_SETUP_PREF]: String(uid || '') };
}

/** 본인 정보 설정에서 저장할 profiles 패치 — 이름과 (고른) 아바타 프리셋. */
export function profileSetupPatch({ name, avatarPreset = null } = {}) {
  const checked = validateDisplayName(name);
  if (!checked.ok) return checked;
  const patch = { display_name: checked.value };
  const preset = String(avatarPreset ?? '').trim();
  if (preset) patch.avatar_preset = preset;
  return { ok: true, patch, value: checked.value };
}

// ---------------------------------------------------------------------------
// 팀 가입 2단계 마법사
// ---------------------------------------------------------------------------

export const JOIN_STEPS = [
  { key: 'position', index: 1, progress: '1/2', title: '내 포지션 선택', cta: '다음' },
  { key: 'tier', index: 2, progress: '2/2', title: '내 티어 선택', cta: '완료' },
];

/** 넓은 포지션 4종 — 마법사 Step 1의 큰 카드. */
export const BROAD_GROUPS = [
  {
    key: 'GK',
    label: '골키퍼',
    code: 'GK',
    desc: '골대를 지키고 수비를 이끌어요.',
  },
  {
    key: 'DF',
    label: '수비',
    code: 'DF',
    desc: '상대 공격을 막고 빌드업을 시작해요.',
  },
  {
    key: 'MF',
    label: '중원',
    code: 'MF',
    desc: '공수를 연결하며 경기 흐름을 만들어요.',
  },
  {
    key: 'FW',
    label: '공격',
    code: 'FW',
    desc: '최전방에서 골을 노려요.',
  },
];

export function joinStepMeta(step) {
  return JOIN_STEPS.find((item) => item.key === step) || JOIN_STEPS[0];
}

export function stepProgress(step) {
  return joinStepMeta(step).progress;
}

export function createJoinWizard({ code = '', team = null, mode = 'futsal' } = {}) {
  return {
    step: 'position',
    code: String(code || '')
      .trim()
      .toUpperCase(),
    team,
    mode: mode === 'soccer' ? 'soccer' : 'futsal',
    group: null,
    detail: null,
    tier: null,
  };
}

/** 넓은 포지션 카드 선택 — 다른 카드를 고르면 세부 포지션은 비운다. */
export function chooseGroup(state, group) {
  const key = String(group || '').toUpperCase();
  if (!BROAD_GROUPS.some((item) => item.key === key)) return { ...state, group: null, detail: null };
  if (state.group === key) return state;
  return { ...state, group: key, detail: null };
}

/** 세부 포지션 코드 선택. 같은 코드를 다시 누르면 선택 해제(null). */
export function chooseDetail(state, code) {
  const next = code ? String(code).trim().toUpperCase() : null;
  return { ...state, detail: state.detail === next ? null : next };
}

/** 다음 단계로 넘어갈 수 있는가 — Step 1은 세부 포지션을 골라야 한다. */
export function canAdvance(state) {
  if (!state) return false;
  if (state.step === 'position') return Boolean(state.detail);
  return Boolean(state.tier);
}

/** 다음 단계로. skip=true면(건너뛰기) 지금 단계의 선택을 비운다. */
export function nextJoinStep(state, { skip = false } = {}) {
  if (state.step === 'position') {
    return skip ? { ...state, step: 'tier', group: null, detail: null } : { ...state, step: 'tier' };
  }
  return skip ? { ...state, tier: null } : state;
}

/** 이전 단계로. Step 2에서만 거꾸로 간다. */
export function prevJoinStep(state) {
  if (state.step === 'tier') return { ...state, step: 'position' };
  return state;
}

/** 티어 선택(같은 티어를 다시 누르면 해제). */
export function chooseTier(state, tier) {
  const next = tier == null ? null : String(tier).trim();
  return { ...state, tier: state.tier === next ? null : next };
}

/** 완료 시 서버로 보낼 값 — join_team_with_code_position + set_my_initial_tier. */
export function buildJoinRequest(state) {
  const detail = state.detail || null;
  return {
    code: state.code,
    teamId: state.team?.team_id || null,
    position: {
      soccer: state.mode === 'soccer' ? detail : null,
      futsal: state.mode === 'futsal' ? detail : null,
    },
    tier: state.tier || null,
  };
}
