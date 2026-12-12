// 히트맵 기본 보기 — v3부터 3D가 기본이다(입체가 경기장을 더 잘 보여 준다).
// 사용자가 2D를 고르면 그 선택을 기억하고, 저장값이 없거나 망가졌으면 3D로 연다.
export const HEAT_VIEW_KEY = 'jokbal.heatmap.view';

export function normalizeHeatView(stored) {
  return String(stored ?? '').trim().toLowerCase() === '2d' ? '2d' : '3d';
}
