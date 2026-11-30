// 쿼터 종료 알람 — 실제 심판 경기 종료 휘슬 소리 + 진동 + (권한이 있으면) 알림.
// `web/tests/quarterAlarm.test.js`에서 가짜 AudioContext로 단위 테스트.
//
// 휘슬은 오디오 파일 없이 Web Audio로 합성한다(경량·오프라인 동작).
//  - 음높이: 호루라기 콩알(pea) 소리처럼 2750Hz + 3050Hz 두 톤을 겹친다.
//  - 트릴: 40Hz LFO가 진폭(콩알 떨림)과 음높이(±센트)를 함께 흔든다.
//  - 호흡감: 밴드패스(≈2.9kHz)로 거른 화이트 노이즈를 아주 작게 섞는다.
//  - 패턴: 공식 경기 종료 휘슬처럼 짧게 2번(0.22s) + 길게 1번(0.85s).
//
// 아이폰 사파리는 제스처 없이 만든 AudioContext에서 소리를 내지 않는다. 그래서
// "쿼터 시작"을 누르는 순간(제스처) `prime()`으로 컨텍스트를 깨워 두고, 목표
// 시간이 다 됐을 때(타이머 콜백) 그 컨텍스트로 휘슬을 분다.
//
// 이 파일의 모든 함수는 실패해도 던지지 않는다. 알람은 기록을 막지 않는다.

export const ALARM_VIBRATE_PATTERN = [300, 150, 300, 150, 500];

/** 경기 종료 휘슬 패턴: 짧게 2번 + 길게 1번(초). */
export const WHISTLE_PATTERN = [
  { duration: 0.22, gap: 0.12 },
  { duration: 0.22, gap: 0.12 },
  { duration: 0.85, gap: 0 },
];
/** 호루라기 두 톤(Hz). */
export const WHISTLE_TONES = [2750, 3050];
/** 콩알 떨림(트릴) 주기와 깊이. */
export const WHISTLE_TRILL_HZ = 40;
export const WHISTLE_TRILL_DEPTH = 0.16;
const WHISTLE_VIBRATO_CENTS = 28;
const WHISTLE_PEAK_GAIN = 0.26;
const WHISTLE_NOISE_LEVEL = 0.05;
const WHISTLE_NOISE_CENTER_HZ = 2900;

function noiseBuffer(context, seconds) {
  try {
    if (typeof context.createBuffer !== 'function') return null;
    const sampleRate = Number(context.sampleRate) || 44_100;
    const buffer = context.createBuffer(1, Math.max(1, Math.ceil(sampleRate * seconds)), sampleRate);
    const data = typeof buffer.getChannelData === 'function' ? buffer.getChannelData(0) : null;
    if (data) for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
    return buffer;
  } catch {
    return null;
  }
}

/**
 * 휘슬 한 번. `at`(초)에 시작해 `duration`초 분다.
 * @param {AudioContext} context
 * @param {number} at
 * @param {number} duration
 */
function whistleBlow(context, at, duration) {
  const master = context.createGain();
  master.connect(context.destination);

  // 어택 → 유지 → 릴리즈 (짧은 휘슬은 앞부분이 살짝 세게 시작한다)
  master.gain.setValueAtTime(0.0001, at);
  master.gain.exponentialRampToValueAtTime(WHISTLE_PEAK_GAIN, at + 0.018);
  master.gain.setValueAtTime(WHISTLE_PEAK_GAIN, at + Math.max(0.04, duration * 0.7));
  master.gain.exponentialRampToValueAtTime(0.0001, at + duration);

  // 진폭 트릴(콩알 떨림)을 거는 게인
  const trill = context.createGain();
  trill.gain.setValueAtTime(1 - WHISTLE_TRILL_DEPTH, at);
  trill.connect(master);

  const lfo = context.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(WHISTLE_TRILL_HZ, at);
  const trillDepth = context.createGain();
  trillDepth.gain.setValueAtTime(WHISTLE_TRILL_DEPTH, at);
  lfo.connect(trillDepth);
  trillDepth.connect(trill.gain);

  // 음높이도 같이 흔들어야 '삐이익~' 느낌이 난다.
  const vibrato = context.createGain();
  vibrato.gain.setValueAtTime(WHISTLE_VIBRATO_CENTS, at);
  lfo.connect(vibrato);
  lfo.start(at);
  lfo.stop(at + duration + 0.05);

  for (const hz of WHISTLE_TONES) {
    const oscillator = context.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(hz, at);
    try {
      if (oscillator.detune) vibrato.connect(oscillator.detune);
    } catch {
      /* detune을 못 받는 구현이면 음높이 트릴 없이 진폭 트릴만 */
    }
    oscillator.connect(trill);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.03);
  }

  // 호흡감: 밴드패스 노이즈를 아주 작게 깐다.
  const buffer = noiseBuffer(context, duration + 0.05);
  if (buffer && typeof context.createBufferSource === 'function') {
    try {
      const noise = context.createBufferSource();
      noise.buffer = buffer;
      const band = context.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.setValueAtTime(WHISTLE_NOISE_CENTER_HZ, at);
      band.Q.setValueAtTime(1.4, at);
      const noiseGain = context.createGain();
      noiseGain.gain.setValueAtTime(0.0001, at);
      noiseGain.gain.exponentialRampToValueAtTime(WHISTLE_NOISE_LEVEL, at + 0.03);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      noise.connect(band);
      band.connect(noiseGain);
      noiseGain.connect(master);
      noise.start(at);
      noise.stop(at + duration + 0.01);
    } catch {
      /* 노이즈를 못 만들면 톤만으로 분다 */
    }
  }
}

/**
 * 알람 채널 하나. 만든 뒤 `prime()`은 사용자 제스처 안에서, `play()`는 아무 때나.
 */
export function createAlarmChannel({ scope = globalThis } = {}) {
  const Ctx = scope?.AudioContext || scope?.webkitAudioContext || null;
  let context = null;

  function ensureContext() {
    if (context || !Ctx) return context;
    try {
      context = new Ctx();
    } catch {
      context = null;
    }
    return context;
  }

  /** 제스처 안에서 불러 컨텍스트를 깨우고 무음을 한 번 재생한다(iOS 잠금 해제). */
  function prime() {
    const ctx = ensureContext();
    if (!ctx) return null;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume();
      if (typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function') {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
      }
    } catch {
      /* 잠금 해제 실패 — 그래도 ctx는 돌려준다 */
    }
    return ctx;
  }

  /** 경기 종료 휘슬(짧게 2번 + 길게 1번). 소리를 낼 수 없으면 false. */
  function play({ pattern = WHISTLE_PATTERN } = {}) {
    const ctx = prime();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume();
      let at = ctx.currentTime + 0.03;
      for (const blow of pattern) {
        whistleBlow(ctx, at, blow.duration);
        at += blow.duration + (blow.gap || 0);
      }
      return true;
    } catch {
      return false;
    }
  }

  function vibrate(pattern = ALARM_VIBRATE_PATTERN) {
    return vibrateDevice(pattern, scope);
  }

  function close() {
    try {
      if (context && typeof context.close === 'function') context.close();
    } catch {
      /* 이미 닫혔거나 닫을 수 없는 컨텍스트 */
    }
    context = null;
  }

  return {
    prime,
    play,
    vibrate,
    close,
    get context() {
      return context;
    },
  };
}

/** 진동(안드로이드·지원 기기만). */
export function vibrateDevice(pattern = ALARM_VIBRATE_PATTERN, scope = globalThis) {
  try {
    const vibrate = scope?.navigator?.vibrate;
    if (typeof vibrate !== 'function') return false;
    return Boolean(vibrate.call(scope.navigator, pattern));
  } catch {
    return false;
  }
}

export function canNotify(scope = globalThis) {
  return typeof scope?.Notification === 'function';
}

/**
 * 알림 권한 요청. 반환값은 'granted' | 'denied' | 'default' | 'unsupported'.
 * 거부·미지원이어도 오류를 던지지 않는다(iOS 사파리 일반 탭은 미지원).
 */
export function requestNotifyPermission(scope = globalThis) {
  try {
    if (!canNotify(scope)) return Promise.resolve('unsupported');
    const current = scope.Notification.permission;
    if (current === 'granted' || current === 'denied') return Promise.resolve(current);
    const request = scope.Notification.requestPermission?.();
    if (!request || typeof request.then !== 'function') return Promise.resolve(current || 'default');
    return request.then(
      (result) => result || 'default',
      () => 'default',
    );
  } catch {
    return Promise.resolve('unsupported');
  }
}

/** 허용된 경우에만 시스템 알림을 띄운다. */
export function showQuarterNotification({ title, body, tag = 'jokbal-quarter', scope = globalThis } = {}) {
  try {
    if (!canNotify(scope) || scope.Notification.permission !== 'granted') return false;
    new scope.Notification(title, { body, tag, icon: './icons/icon-192.png', badge: './icons/favicon-64.png' });
    return true;
  } catch {
    return false;
  }
}
