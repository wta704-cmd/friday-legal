// 신고 · 제재 화면의 계산 로직(0033). DOM을 만지지 않는다.

const REASONS = [
  { value: 'no_show', label: '노쇼·무단 불참', only: ['recruit_post', 'recruit_applicant', 'member'] },
  { value: 'abuse', label: '욕설·비방·위협' },
  { value: 'fraud', label: '회비·양도 사기' },
  { value: 'spam', label: '광고·도배' },
  { value: 'sexual', label: '음란물·불쾌한 사진' },
  { value: 'privacy', label: '사칭·개인정보 노출' },
  { value: 'etc', label: '기타' },
];

export const TARGET_LABEL = {
  recruit_post: '모집 글',
  recruit_applicant: '모집 신청자',
  board_post: '게시글',
  board_comment: '댓글',
  team: '팀 이름·로고',
  member: '팀원',
};

export function reasonsFor(type) {
  return REASONS.filter((r) => !r.only || r.only.includes(type));
}

export function reasonLabel(value) {
  return REASONS.find((r) => r.value === value)?.label || '기타';
}

export function validateReport({ reason, detail }) {
  if (!REASONS.some((r) => r.value === reason)) return '신고 사유를 골라 주세요.';
  if (reason === 'etc' && String(detail || '').trim().length < 5) return '어떤 일인지 5자 이상 적어 주세요.';
  return null;
}

function koreanDate(value) {
  return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long' }).format(new Date(value));
}

export function untilLabel(endsAt) {
  return endsAt ? `${koreanDate(endsAt)}까지` : '해제할 때까지';
}

/** my_sanctions() 결과 → 게시판 위 안내. 이용 제한을 경고보다 먼저 보여 준다. */
export function sanctionNotice(rows = []) {
  const restrict = rows.find((row) => row.kind === 'restrict');
  if (restrict) {
    return {
      kind: 'restrict',
      title: '이용이 제한된 계정이에요',
      body: `${reasonLabel(restrict.reason)} 사유로 ${untilLabel(restrict.ends_at)} 글쓰기·댓글·참여 신청을 할 수 없어요. 사실과 다르면 1:1 문의로 알려 주세요.`,
    };
  }
  const warning = rows.find((row) => row.kind === 'warning');
  if (!warning) return null;
  return {
    kind: 'warning',
    title: '운영자 경고를 받았어요',
    body: `${reasonLabel(warning.reason)} 사유예요. 반복되면 이용이 제한될 수 있어요.`,
  };
}

const DECISIONS = {
  dismiss: { label: '문제 없음', p_action: 'dismiss' },
  remove: { label: '글만 삭제', p_action: 'none' },
  warn: { label: '경고', p_action: 'warn' },
  restrict7: { label: '7일 제한', p_action: 'restrict', days: 7 },
  restrict30: { label: '30일 제한', p_action: 'restrict', days: 30 },
  restrict: { label: '계속 제한', p_action: 'restrict' },
};

export function canRemoveTarget(type) {
  return type !== 'member';
}

/** 관리자가 고를 수 있는 처리. */
export function decisionsFor(type, { hasUser = true } = {}) {
  return Object.entries(DECISIONS)
    .filter(([value]) => (value === 'remove' ? canRemoveTarget(type) : value === 'dismiss' || hasUser))
    .map(([value, d]) => ({
      value,
      label: value === 'remove' && type === 'team' ? '로고만 내리기' : value === 'remove' && type === 'recruit_applicant' ? '신청만 삭제' : d.label,
    }));
}

/** 고른 처리 → admin_resolve_report 인자. */
export function resolveBody(reportId, decision, { remove = false, note = '' } = {}) {
  const d = DECISIONS[decision];
  if (!d) throw new Error('처리 방법을 골라 주세요.');
  return {
    p_report: reportId,
    p_action: d.p_action,
    p_days: d.days ?? null,
    p_remove: decision === 'remove' || (decision !== 'dismiss' && Boolean(remove)),
    p_note: String(note || '').trim(),
  };
}
