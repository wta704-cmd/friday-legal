// 플랩풋볼식 티어 메타 — 0036의 1티어~6티어와 100% 호환되는 단일 출처.
//
// DB(team_members.tier / team_pre_members.tier)에는 '1'..'6' 또는 NULL만 저장된다(0036).
//   1티어 = 6점(최상) · 2티어 = 5점 · 3티어 = 4점 · 4티어 = 3점 · 5티어 = 2점 · 6티어 = 1점
//   NULL(미지정) = 3점 (scrimmage.js의 기존 규칙 그대로)
//
// 화면(팀원·가입 마법사·자체전 팀 배정)은 모두 이 파일 하나만 읽는다.
// 예전 값(SS·S·A·B·C·rookie)은 0036이 '1'..'6'으로 옮겼으므로 여기서는 다루지 않는다.

export const TIER_SCORE = { 1: 6, 2: 5, 3: 4, 4: 3, 5: 2, 6: 1 };
export const UNKNOWN_TIER_SCORE = 3;

// 배지 색(라이트 refine.css의 .tier-badge.t-N)과 비율 막대 색(.tier-mix-seg.t-N)의 근거.
export const TIERS = [
  {
    value: '1',
    label: '1티어',
    name: '최상위',
    grade: '프로·선출급',
    desc: '경기 결과를 직접 지배하는 최상위 기량이에요.',
    standard: '속도·판단·기술 모두 최상위. 경기 흐름을 혼자 바꾸고 동료를 살려요.',
    score: 6,
    color: '#f5a623',
    ink: '#3d2600',
  },
  {
    value: '2',
    label: '2티어',
    name: '에이스',
    grade: '세미프로·에이스급',
    desc: '경기 흐름을 바꾸는 팀의 에이스 기량이에요.',
    standard: '공격을 이끄는 결정력과 패스가 있어요. 팀의 에이스 역할을 맡아요.',
    score: 5,
    color: '#f6c343',
    ink: '#5c3a00',
  },
  {
    value: '3',
    label: '3티어',
    name: '주전',
    grade: '상급·주전급',
    desc: '안정적인 기량과 판단으로 팀을 이끌어요.',
    standard: '기본기가 탄탄하고 전술을 이해해요. 공수 전환에서 실수가 적어요.',
    score: 4,
    color: '#15a34a',
    ink: '#ffffff',
  },
  {
    value: '4',
    label: '4티어',
    name: '평균',
    grade: '중급·평균급',
    desc: '기본기가 탄탄하고 경기 운영이 됩니다.',
    standard: '패스·볼 컨트롤이 안정적이에요. 자주 뛰면 경기 흐름을 따라가요.',
    score: 3,
    color: '#3b82f6',
    ink: '#ffffff',
  },
  {
    value: '5',
    label: '5티어',
    name: '성장 중',
    grade: '초급·성장급',
    desc: '기본기는 갖췄고 실전 경험을 쌓는 단계예요.',
    standard: '기본 동작은 되고, 자리 잡기와 첫 터치를 다듬는 단계예요.',
    score: 2,
    color: '#8b5cf6',
    ink: '#ffffff',
  },
  {
    value: '6',
    label: '6티어',
    name: '루키',
    grade: '입문·루키급',
    desc: '규칙과 기본 동작부터 익히는 단계예요.',
    standard: '풋살·축구를 막 시작했어요. 규칙과 기본 동작을 함께 배워요.',
    score: 1,
    color: '#94a3b8',
    ink: '#ffffff',
  },
];

/** 티어가 비어 있는 선수(미지정) 표시용 메타 — 점수는 3점으로 계산된다. */
export const UNKNOWN_TIER = {
  value: 'none',
  label: '미지정',
  name: '미지정',
  grade: '미지정',
  desc: '아직 티어를 정하지 않았어요. 밸런스 계산은 3점(평균)으로 씁니다.',
  standard: '티어를 정하면 팀 밸런스가 더 정확해져요.',
  score: UNKNOWN_TIER_SCORE,
  color: '#cbd5e1',
  ink: '#334155',
};

export function tierOf(value) {
  if (value == null) return null;
  const key = String(value).trim();
  if (!key) return null;
  return TIERS.find((tier) => tier.value === key) || null;
}

export function tierMeta(value) {
  return tierOf(value);
}

export function tierLabel(value) {
  return tierOf(value)?.label || null;
}

/** 티어 문자열('1'..'6'/null) → 점수. 모르는 값은 미지정과 같이 3. */
export function tierScore(value) {
  if (value == null) return UNKNOWN_TIER_SCORE;
  const key = String(value).trim();
  return Object.prototype.hasOwnProperty.call(TIER_SCORE, key) ? TIER_SCORE[key] : UNKNOWN_TIER_SCORE;
}

/** 비율 막대·요약에서 쓰는 키 — 티어 값('1'..'6') 또는 'none'. */
export function tierKeyOf(value) {
  return tierOf(value)?.value || 'none';
}

/**
 * 이 팀원의 개인 티어를 지금 화면에 보여도 되는가 (0040 타인 티어 비공개).
 *   · 운영진(canManage — 회장·부회장·주장·코치·서기) → 팀원 전원
 *   · 본인(myUserId)                              → 자기 티어만
 *   · 그 밖의 일반 팀원                           → 남의 티어는 숨긴다
 * 서버(team_member_directory · team_pre_member_directory)도 같은 규칙으로
 * 남의 tier를 NULL로 내려준다 — 화면은 이 함수로 한 번 더 가린다.
 * 팀원 행은 user_id, 가입 전 명단 행은 linked_user_id를 쓴다. 0043의 자체전 가입 전
 * 선수는 선수 id 자리에 pre_member_id(user_id)를 두고 linked_user_id도 함께 단다 —
 * 둘 중 하나라도 내 계정(myUserId)과 같으면 본인이다.
 */
export function canSeeTier(member, { canManage = false, myUserId = null } = {}) {
  if (canManage) return true;
  if (myUserId === null || myUserId === undefined || myUserId === '') return false;
  if (!member) return false;
  const ids = [member.user_id, member.linked_user_id].filter(
    (id) => id !== null && id !== undefined && id !== '',
  );
  return ids.some((id) => String(id) === String(myUserId));
}
