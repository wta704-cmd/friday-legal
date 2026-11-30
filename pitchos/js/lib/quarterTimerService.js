// 쿼터 타이머 서비스 — 상태 보관(localStorage)·자동 종료 판정·구독.
// `web/tests/quarterTimerService.test.js`에서 가짜 저장소·시계로 단위 테스트.
//
// 기록 탭 카드·워치 기록 시트·앱 전역 감시(다른 탭에 있어도 목표 시간에 마감)가
// 모두 이 하나의 서비스를 본다. 그래서 알람이 두 번 울리거나, 화면마다 시간표가
// 달라지는 일이 없다.

import {
  createTimerState,
  readTimerState,
  writeTimerState,
  clearTimerState,
  startQuarter as startQuarterPure,
  stopQuarter as stopQuarterPure,
  endDueQuarter,
  setTargetMinutes as setTargetPure,
  setMatchId as setMatchPure,
  toggleRest as toggleRestPure,
  removeQuarter as removeQuarterPure,
  clearQuarters as clearPure,
  quarterRanges,
  timerSummary,
  deadlineOf,
  elapsedMs,
  remainingMs,
  nextQuarterNumber,
} from './quarterTimer.js';

/**
 * @param {object} options
 * @param {string} options.userId 저장 키를 나누는 사용자 id
 * @param {Storage|null} options.storage localStorage 같은 저장소(없으면 메모리만)
 * @param {() => number} options.now 현재 시각(epoch ms)
 * @param {{prime?:Function, play?:Function, vibrate?:Function}|null} options.alarm 시작 시 잠금 해제용 알람 채널
 * @param {(info:{quarter:number, deadlineMs:number, state:object}) => void} [options.onAutoEnd]
 * @param {(state:object, meta:object) => void} [options.onChange]
 */
export function createQuarterTimerService({
  userId = 'guest',
  storage = null,
  now = () => Date.now(),
  alarm = null,
  onAutoEnd = null,
  onChange = null,
} = {}) {
  let state = readTimerState(storage, userId) || createTimerState();
  const listeners = new Set();

  function notify(meta) {
    for (const listener of [...listeners]) {
      try {
        listener(state, meta);
      } catch {
        /* 구독자 오류가 타이머를 멈추면 안 된다 */
      }
    }
    try {
      onChange?.(state, meta);
    } catch {
      /* 저장 실패 등은 삼킨다 */
    }
  }

  function commit(next, meta = {}) {
    state = next;
    writeTimerState(storage, userId, state);
    notify(meta);
    return state;
  }

  return {
    userId,
    get state() {
      return state;
    },
    get ranges() {
      return quarterRanges(state);
    },
    get summary() {
      return timerSummary(state);
    },
    deadline() {
      return deadlineOf(state);
    },
    elapsed(nowMs = now()) {
      return elapsedMs(state, nowMs);
    },
    remaining(nowMs = now()) {
      return remainingMs(state, nowMs);
    },
    nextQuarter() {
      return nextQuarterNumber(state);
    },
    setMatch(matchId) {
      return commit(setMatchPure(state, matchId));
    },
    setTarget(minutes) {
      return commit(setTargetPure(state, minutes), { type: 'target' });
    },
    /** N쿼터 시작. 시작 버튼의 제스처 안에서 알람 컨텍스트를 미리 깨운다. */
    start() {
      const result = startQuarterPure(state, now());
      if (!result.started) return result;
      commit(result.state, { type: 'start', quarter: result.quarter });
      try {
        alarm?.prime?.();
      } catch {
        /* 소리를 못 내도 기록은 계속된다 */
      }
      return result;
    },
    stop() {
      const result = stopQuarterPure(state, now());
      if (result.ended) commit(result.state, { type: 'stop', quarter: result.quarter });
      return result;
    },
    toggleRest(quarter) {
      return commit(toggleRestPure(state, quarter), { type: 'rest', quarter });
    },
    removeQuarter(quarter) {
      return commit(removeQuarterPure(state, quarter), { type: 'remove', quarter });
    },
    clear() {
      return commit(clearPure(state), { type: 'clear' });
    },
    /** 저장된 타이머 자체를 지운다(로그아웃·초기화). */
    reset() {
      clearTimerState(storage, userId);
      state = createTimerState();
      notify({ type: 'reset' });
      return state;
    },
    /** 목표 시간이 지났으면 정확히 그 시각으로 자동 종료. 끝냈으면 true. */
    tick() {
      // 다른 탭(창)이 먼저 마감했으면 그 값을 받아들여 알람이 두 번 울리지 않게 한다.
      const stored = readTimerState(storage, userId);
      if (stored && stored.quarters.length > state.quarters.length) {
        state = stored;
        notify({ type: 'reload' });
      }
      const result = endDueQuarter(state, now());
      if (!result.ended) return false;
      commit(result.state, { type: 'auto-end', quarter: result.quarter, deadlineMs: result.deadlineMs });
      try {
        onAutoEnd?.({ quarter: result.quarter, deadlineMs: result.deadlineMs, state });
      } catch {
        /* 알람 실패는 기록과 무관하다 */
      }
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** 다른 탭/기기 창에서 바뀐 저장값을 다시 읽는다. */
    reload() {
      state = readTimerState(storage, userId) || createTimerState();
      notify({ type: 'reload' });
      return state;
    },
  };
}
