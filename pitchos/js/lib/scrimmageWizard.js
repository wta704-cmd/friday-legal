// 자체전 팀 짜기 4단계 슬라이드 위저드 — 순수 상태/내비게이션 (web-0.26.0 · 2026-12-30)
//
// 회장(president)·부회장(vice_president) 전용. 화면(home.js createScrimmageWizard)은 이 함수들로
// 단계 표시(1 / 4)와 하단 버튼([이전]/[다음], 4단계는 [다시 짜기]/[이대로 저장])을 정한다.
// DOM·네트워크 없음 — web/tests/scrimmageWizard.test.js에서 검증한다.
import { isBoard } from './roles.js';

export const WIZARD_STEP_COUNT = 4;

/** 4단계 정의 — 웹·iOS·Android 공통 구조/문구. */
export const WIZARD_STEPS = [
  { step: 1, key: 'teams', title: '팀 수 · 지각 포함', short: '팀 수' },
  { step: 2, key: 'pair', title: '묶기 (같은 팀)', short: '묶기' },
  { step: 3, key: 'separate', title: '분리 (다른 팀)', short: '분리' },
  { step: 4, key: 'result', title: '결과 확인 · 저장', short: '결과' },
];

/**
 * 자체전 팀 짜기 권한 — 회장(president)·부회장(vice_president)만(서버 0046 can_build_scrimmage_teams).
 * 주장·코치·서기(운영진)와 선수는 팀을 짜거나 저장할 수 없고 저장된 편성만 읽는다.
 */
export function canBuildScrimmageTeams(role) {
  return isBoard(role);
}

/** 1~4 밖의 값은 가장 가까운 단계로 맞춘다. */
export function clampStep(step) {
  const n = Math.round(Number(step));
  if (!Number.isFinite(n)) return 1;
  return Math.min(WIZARD_STEP_COUNT, Math.max(1, n));
}

/** 단계 표시 문자 — '1 / 4' ~ '4 / 4'. */
export function stepLabel(step) {
  return `${clampStep(step)} / ${WIZARD_STEP_COUNT}`;
}

export function stepMeta(step) {
  return WIZARD_STEPS[clampStep(step) - 1];
}

export function nextStep(step) {
  return Math.min(WIZARD_STEP_COUNT, clampStep(step) + 1);
}

export function prevStep(step) {
  return Math.max(1, clampStep(step) - 1);
}

/** 4개 점 인디케이터 상태 — 현재 단계는 active, 지난 단계는 done. */
export function stepDots(step) {
  const at = clampStep(step);
  return WIZARD_STEPS.map((meta) => ({
    step: meta.step,
    short: meta.short,
    active: meta.step === at,
    done: meta.step < at,
  }));
}

/** 다음 단계로 넘어갈 수 있는가 — 1단계는 2명 이상 있어야 팀을 짤 수 있다. */
export function canProceed(step, { playerCount = 0 } = {}) {
  const at = clampStep(step);
  if (at === 1) return Number(playerCount) >= 2;
  return true;
}

/**
 * 하단 버튼 구성.
 *   1단계: [다음] (2명 미만이면 비활성)
 *   2·3단계: [이전] [다음]
 *   4단계: [다시 짜기] [이대로 저장]  (이전은 4단계 본문의 '← 이전' 링크)
 */
export function wizardFooter(step, { playerCount = 0, saving = false, canSave = true } = {}) {
  const at = clampStep(step);
  if (at === 1) {
    return {
      prev: null,
      next: { label: '다음', disabled: !canProceed(1, { playerCount }) },
      reroll: null,
      save: null,
    };
  }
  if (at < WIZARD_STEP_COUNT) {
    return {
      prev: { label: '이전', disabled: false },
      next: { label: '다음', disabled: false },
      reroll: null,
      save: null,
    };
  }
  return {
    prev: null,
    next: null,
    reroll: { label: '다시 짜기', disabled: saving || Number(playerCount) < 2 },
    save: { label: saving ? '저장 중…' : '이대로 저장', disabled: saving || !canSave },
  };
}
