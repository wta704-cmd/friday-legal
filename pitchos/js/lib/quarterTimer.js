// 쿼터 타이머 상태 — 순수 함수. `web/tests/quarterTimer.test.js`에서 단위 테스트.
//
// 경기 중 폰 웹에서 "1쿼터 시작 → 1쿼터 종료"를 누르면 그 시각을 그대로 남긴다.
// 나중에 애플워치 GPX를 한 파일로 통째로 올려도, 이 시간표로 실제 쿼터 구간만
// 잘라 거리·속도·스프린트·심박을 계산할 수 있다(휴식 시간은 자동으로 빠진다).
//
// 목표 시간(예: 12분)을 정해 두면 그 시각에 쿼터를 **정확히** 자동 종료한다
// (`endedAtMs = startedAtMs + targetMinutes × 60,000`). 화면이 꺼져 있어 타이머가
// 멈춰 있었어도 다음에 열 때 지난 시간을 보고 같은 계산으로 마감하므로, 기록되는
// 쿼터 길이는 언제나 목표 시간 그대로다.
//
// 시간은 모두 epoch ms(숫자)로만 다룬다. 저장(JSON) 후에도 타임존에 흔들리지 않고,
// 아이폰에서 앱을 껐다 켜도 Date.now()로 경과 시간을 그대로 이어 셀 수 있다.

export const TIMER_VERSION = 1;
export const MAX_TIMER_QUARTERS = 20;
/** 목표 시간 프리셋(분). 0은 "자동 종료 없음(수동)". */
export const TARGET_PRESETS = [0, 10, 15, 20, 25];
export const TARGET_MINUTES = { min: 0, max: 60, default: 0 };
/** 저장 키 앞부분. 뒤에 사용자 id를 붙여 계정끼리 섞이지 않게 한다. */
export const TIMER_STORAGE_PREFIX = 'jokbal.quarterTimer.v1';
/** 시작 직후 바로 끝을 눌러도 최소 1초짜리 쿼터로 남긴다(0초 구간은 분석에서 버려진다). */
export const MIN_QUARTER_MS = 1000;

const MS_PER_MINUTE = 60_000;

function finiteMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) && value.getTime() > 0 ? value.getTime() : null;
  if (typeof value === 'string' && !/^\s*-?\d+(\.\d+)?\s*$/.test(value)) {
    const parsed = Date.parse(value.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** 목표 시간(분)을 0~60 정수로 맞춘다. 0이면 자동 종료 없음. */
export function normalizeTarget(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return TARGET_MINUTES.default;
  return Math.min(TARGET_MINUTES.max, Math.max(TARGET_MINUTES.min, Math.round(number)));
}

/** 빈 타이머 상태. */
export function createTimerState() {
  return { version: TIMER_VERSION, matchId: null, targetMinutes: TARGET_MINUTES.default, quarters: [], running: null };
}

/**
 * 저장값(JSON)을 안전한 상태로 되돌린다. 깨진 값·옛 값이면 null.
 * 쿼터는 시작 순서대로 다시 번호를 매기고, 끝이 시작보다 앞서는 구간은 버린다.
 */
export function normalizeTimerState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const quarters = [];
  for (const row of Array.isArray(raw.quarters) ? raw.quarters : []) {
    const startedAtMs = finiteMs(row?.startedAtMs ?? row?.startedAt);
    const endedAtMs = finiteMs(row?.endedAtMs ?? row?.endedAt);
    if (startedAtMs === null || endedAtMs === null || endedAtMs <= startedAtMs) continue;
    quarters.push({ quarter: quarters.length + 1, startedAtMs, endedAtMs, isRest: Boolean(row?.isRest) });
    if (quarters.length >= MAX_TIMER_QUARTERS) break;
  }

  let running = null;
  const runningStartedAt = finiteMs(raw.running?.startedAtMs ?? raw.running?.startedAt);
  if (runningStartedAt !== null && quarters.length < MAX_TIMER_QUARTERS) {
    running = {
      quarter: quarters.length + 1,
      startedAtMs: runningStartedAt,
      targetMinutes: normalizeTarget(raw.running?.targetMinutes),
    };
  }

  const matchId = typeof raw.matchId === 'string' && raw.matchId.trim() ? raw.matchId.trim() : null;
  return {
    version: TIMER_VERSION,
    matchId,
    targetMinutes: normalizeTarget(raw.targetMinutes),
    quarters,
    running,
  };
}

/** 다음에 시작할 쿼터 번호. */
export function nextQuarterNumber(state) {
  const count = state?.running ? state.quarters.length + 2 : (state?.quarters.length || 0) + 1;
  return Math.min(MAX_TIMER_QUARTERS, count);
}

/** 진행 중인 쿼터의 자동 종료 시각(epoch ms). 목표 시간이 없으면 null. */
export function deadlineOf(state) {
  const running = state?.running;
  if (!running) return null;
  const target = normalizeTarget(running.targetMinutes);
  return target > 0 ? running.startedAtMs + target * MS_PER_MINUTE : null;
}

/** 진행 중인 쿼터의 경과 시간(ms). 목표 시간이 있으면 그 시각에서 멈춘다. */
export function elapsedMs(state, nowMs) {
  const running = state?.running;
  if (!running) return 0;
  const now = finiteMs(nowMs) ?? running.startedAtMs;
  const deadline = deadlineOf(state);
  const capped = deadline === null ? now : Math.min(now, deadline);
  return Math.max(0, capped - running.startedAtMs);
}

/** 남은 시간(ms). 목표 시간이 없으면 null. */
export function remainingMs(state, nowMs) {
  const running = state?.running;
  if (!running) return null;
  const deadline = deadlineOf(state);
  if (deadline === null) return null;
  const now = finiteMs(nowMs) ?? running.startedAtMs;
  return Math.max(0, deadline - now);
}

function pushQuarter(state, startedAtMs, endedAtMs) {
  const ended = Math.max(startedAtMs + MIN_QUARTER_MS, endedAtMs);
  return {
    ...state,
    quarters: [
      ...state.quarters,
      { quarter: state.quarters.length + 1, startedAtMs, endedAtMs: ended, isRest: false },
    ],
    running: null,
  };
}

/**
 * N쿼터 시작. 이미 진행 중이거나 20쿼터를 채웠으면 상태를 그대로 돌려준다.
 * @returns {{state:object, started:boolean, quarter?:number, reason?:string}}
 */
export function startQuarter(state, nowMs) {
  const base = state || createTimerState();
  if (base.running) return { state: base, started: false, reason: 'running' };
  if (base.quarters.length >= MAX_TIMER_QUARTERS) return { state: base, started: false, reason: 'full' };
  const startedAtMs = finiteMs(nowMs) ?? finiteMs(Date.now());
  if (startedAtMs === null) return { state: base, started: false, reason: 'no_time' };
  return {
    state: {
      ...base,
      running: {
        quarter: base.quarters.length + 1,
        startedAtMs,
        targetMinutes: normalizeTarget(base.targetMinutes),
      },
    },
    started: true,
    quarter: base.quarters.length + 1,
  };
}

/** 수동 종료. 목표 시간을 지났다면 그 시각에서 끊는다(자동 종료와 같은 결과). */
export function stopQuarter(state, nowMs) {
  const base = state || createTimerState();
  const running = base.running;
  if (!running) return { state: base, ended: false };
  const now = finiteMs(nowMs) ?? running.startedAtMs;
  const deadline = deadlineOf(base);
  const endedAtMs = deadline === null ? now : Math.min(now, deadline);
  return { state: pushQuarter(base, running.startedAtMs, endedAtMs), ended: true, quarter: running.quarter };
}

/**
 * 목표 시간에 도달했으면 정확히 그 시각으로 자동 종료한다(아이폰 화면이 꺼져
 * 있었어도 복귀 즉시 같은 결과). 아직이면 상태를 그대로 돌려준다.
 * @returns {{state:object, ended:boolean, quarter?:number, deadlineMs?:number}}
 */
export function endDueQuarter(state, nowMs) {
  const base = state || createTimerState();
  const running = base.running;
  if (!running) return { state: base, ended: false };
  const deadline = deadlineOf(base);
  if (deadline === null) return { state: base, ended: false };
  const now = finiteMs(nowMs) ?? 0;
  if (now < deadline) return { state: base, ended: false };
  return { state: pushQuarter(base, running.startedAtMs, deadline), ended: true, quarter: running.quarter, deadlineMs: deadline };
}

/** 목표 시간 선택. 진행 중인 쿼터에도 바로 적용한다(남은 시간이 다시 계산된다). */
export function setTargetMinutes(state, minutes) {
  const base = state || createTimerState();
  const target = normalizeTarget(minutes);
  return {
    ...base,
    targetMinutes: target,
    running: base.running ? { ...base.running, targetMinutes: target } : null,
  };
}

export function setMatchId(state, matchId) {
  const base = state || createTimerState();
  const value = typeof matchId === 'string' && matchId.trim() ? matchId.trim() : null;
  return { ...base, matchId: value };
}

/** 완료된 쿼터의 휴식 표시를 켜고 끈다. */
export function toggleRest(state, quarter) {
  const base = state || createTimerState();
  return {
    ...base,
    quarters: base.quarters.map((row) => (row.quarter === quarter ? { ...row, isRest: !row.isRest } : row)),
  };
}

/** 완료된 쿼터 하나를 지우고 뒤 번호를 당긴다. */
export function removeQuarter(state, quarter) {
  const base = state || createTimerState();
  const kept = base.quarters.filter((row) => row.quarter !== quarter);
  return {
    ...base,
    quarters: kept.map((row, index) => ({ ...row, quarter: index + 1 })),
  };
}

/** 시간표만 비운다(경기 선택·목표 시간은 그대로). */
export function clearQuarters(state) {
  const base = state || createTimerState();
  return { ...base, quarters: [], running: null };
}

/**
 * GPX 분석에 넘길 쿼터 구간. 진행 중인(끝나지 않은) 쿼터는 빠진다.
 * @returns {Array<{quarter:number, startedAtMs:number, endedAtMs:number, isRest:boolean}>}
 */
export function quarterRanges(state) {
  return (state?.quarters || []).map((row) => ({
    quarter: row.quarter,
    startedAtMs: row.startedAtMs,
    endedAtMs: row.endedAtMs,
    isRest: Boolean(row.isRest),
  }));
}

/** 요약: 완료 쿼터 수, 실제 플레이 합계, 휴식 수. */
export function timerSummary(state) {
  const rows = state?.quarters || [];
  const playMs = rows.reduce((sum, row) => sum + (row.isRest ? 0 : row.endedAtMs - row.startedAtMs), 0);
  const totalMs = rows.reduce((sum, row) => sum + (row.endedAtMs - row.startedAtMs), 0);
  return {
    count: rows.length,
    restCount: rows.filter((row) => row.isRest).length,
    playMs,
    totalMs,
  };
}

/** "12:34" / "1:02:03" — 스톱워치 표시. */
export function formatStopwatch(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** "14:02:11" — 한국 시간 기준 시:분:초. */
export function formatClockSeconds(value) {
  const date = value instanceof Date ? value : new Date(Number(value));
  if (Number.isNaN(date.getTime())) return '-';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toTimeString().slice(0, 8);
  }
}

// ---------------------------------------------------------------------------
// localStorage 저장 — 사용자별 키. storage를 넣어 주면 node 테스트에서도 돌린다.
// ---------------------------------------------------------------------------

export function timerStorageKey(userId) {
  return `${TIMER_STORAGE_PREFIX}:${userId || 'guest'}`;
}

/** @returns {object|null} 저장된 상태(정리된 값) 또는 읽지 못했으면 null */
export function readTimerState(storage, userId) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(timerStorageKey(userId));
    if (!raw) return null;
    return normalizeTimerState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeTimerState(storage, userId, state) {
  if (!storage) return false;
  try {
    storage.setItem(timerStorageKey(userId), JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearTimerState(storage, userId) {
  if (!storage) return;
  try {
    storage.removeItem(timerStorageKey(userId));
  } catch {
    /* 저장소를 못 쓰는 브라우저(사생활 보호 모드)는 조용히 넘어간다 */
  }
}
