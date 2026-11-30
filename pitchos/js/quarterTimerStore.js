// 쿼터 타이머의 브라우저 쪽 연결: 앱 전체가 쓰는 서비스 하나 + 1초 감시 + 알람.
//
// 앱이 어느 탭을 보고 있어도(기록 탭이 아니어도) 목표 시간이 지나면 감시가
// 쿼터를 정확한 시각으로 마감하고 알람을 울린다. 기록 탭 카드는 구독해서 다시
// 그리기만 한다.

import { createQuarterTimerService } from './lib/quarterTimerService.js';
import { createAlarmChannel, requestNotifyPermission, showQuarterNotification } from './lib/quarterAlarm.js';
import { toast } from './ui.js';

/** 카드·시트가 다시 그릴 때 듣는 이벤트. `detail.auto`가 true면 목표 시간 종료. */
export const QUARTER_TIMER_EVENT = 'jokbal:quartertimer';

const alarm = createAlarmChannel();
let current = null; // { userId, service }
let ticker = null;
let askedPermission = false;

function safeStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null; // 사생활 보호 모드: 저장 없이 이번 화면에서만 동작
  }
}

function announceAutoEnd({ quarter }) {
  const played = alarm.play();
  const vibrated = alarm.vibrate();
  showQuarterNotification({
    title: `JOKBAL.L · ${quarter}쿼터 종료`,
    body: `목표 시간이 끝났습니다. 다음 쿼터를 시작하세요.`,
  });
  toast(`${quarter}쿼터 종료 — 목표 시간이 다 됐어요.`, { kind: 'ok', ms: 5200 });
  try {
    window.dispatchEvent(
      new CustomEvent(QUARTER_TIMER_EVENT, { detail: { quarter, auto: true, played, vibrated } }),
    );
  } catch {
    /* 이벤트를 못 보내도 알람은 이미 울렸다 */
  }
}

function startTicker() {
  if (ticker !== null) return;
  ticker = globalThis.setInterval(() => {
    try {
      current?.service.tick();
    } catch {
      /* 한 번의 실패로 감시를 멈추지 않는다 */
    }
  }, 1000);
  try {
    document.addEventListener('visibilitychange', onVisible);
  } catch {
    /* document 없는 환경 */
  }
}

function onVisible() {
  if (document.visibilityState !== 'visible') return;
  current?.service.reload();
  try {
    current?.service.tick();
  } catch {
    /* 무시 */
  }
}

function stopTicker() {
  if (ticker !== null) {
    globalThis.clearInterval(ticker);
    ticker = null;
  }
  try {
    document.removeEventListener('visibilitychange', onVisible);
  } catch {
    /* 무시 */
  }
}

/**
 * 로그인한 사용자의 쿼터 타이머 서비스를 준다. 사용자가 바뀌면 새로 만든다.
 * @param {string} userId
 */
export function getQuarterTimer(userId = 'guest') {
  if (current && current.userId === userId) return current.service;
  destroyQuarterTimer();
  const service = createQuarterTimerService({
    userId,
    storage: safeStorage(),
    now: () => Date.now(),
    alarm,
    onAutoEnd: announceAutoEnd,
  });
  current = { userId, service };
  startTicker();
  // 화면이 꺼져 있던 동안 목표 시간이 지났다면 열자마자 정확한 시각으로 마감한다.
  try {
    service.tick();
  } catch {
    /* 무시 */
  }
  return service;
}

/** 기록 탭을 열지 않아도 알람이 울리도록 앱 시작 시 한 번 불러 둔다. */
export function primeQuarterAlarm() {
  alarm.prime();
  if (askedPermission) return;
  askedPermission = true;
  void requestNotifyPermission();
}

/** 카드의 '휘슬 테스트': 알람과 같은 경기 종료 휘슬을 지금 분다. */
export function playQuarterWhistle() {
  const played = alarm.play();
  alarm.vibrate();
  if (!played) toast('이 브라우저에서는 알람 소리를 낼 수 없습니다.', { kind: 'error' });
  return played;
}

export function destroyQuarterTimer() {
  stopTicker();
  current = null;
  alarm.close();
}
