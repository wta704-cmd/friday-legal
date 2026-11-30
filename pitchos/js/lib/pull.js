// 당겨서 새로고침(Pull-to-Refresh)의 순수 계산.
//
// 손가락 이동 거리(dy)를 그대로 쓰지 않고 감쇠를 준다: 화면이 고무줄처럼 늘어나지
// 않으면서 "당긴 만큼 조금 내려오는" 느낌을 준다. 임계치를 넘으면 놓는 순간
// 새로고침하고, 넘지 못하면 제자리로 돌아간다.

/** 새로고침이 걸리는 인디케이터 위치(px). */
export const PULL_THRESHOLD = 72;

/** 인디케이터가 내려올 수 있는 최대 위치(px). */
export const PULL_MAX = 96;

/** 손가락 이동량 -> 인디케이터 이동량(감쇠·상한). */
export function pullDistance(dy) {
  const value = Number(dy);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(PULL_MAX, value * 0.55);
}

/** 임계치를 넘었는지(= 놓으면 새로고침). */
export function isArmed(distance) {
  return Number(distance) >= PULL_THRESHOLD;
}

/** 인디케이터 문구. */
export function pullLabel(distance, { refreshing = false, armed = null } = {}) {
  if (refreshing) return '새로고침 중…';
  const ready = armed === null ? isArmed(distance) : Boolean(armed);
  return ready ? '놓으면 새로고침' : '당겨서 새로고침';
}

/**
 * 이 제스처로 당겨서 새로고침을 시작해도 되는지.
 * - 최상단에서만(스크롤 중이면 제스처를 가로채지 않는다)
 * - 시트·모달이 열려 있으면 안 된다(그 안의 스크롤과 충돌)
 * - 로그인 전 화면에서는 쓰지 않는다
 */
export function canStartPull({ scrollY = 0, sheetOpen = false, enabled = true } = {}) {
  return Boolean(enabled) && !sheetOpen && Number(scrollY) <= 0;
}

/** 아래로 당기는 중인지(위로 스크롤하려는 제스처는 건드리지 않는다). */
export function isPullGesture({ scrollY = 0, dy = 0 } = {}) {
  return Number(dy) > 0 && Number(scrollY) <= 0;
}
