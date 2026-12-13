// JOKBAL.L 인트로 — "03 Night Stadium Floodlight" (2.05초).
//
// 캐릭터 스플래시를 걷어내고 확정 로고 02C(`js/lib/mark.js`)만으로 만든 모션그래픽입니다.
// 비트: ① 플러드라이트 두 줄이 켜지며 스윙 ② 02C 볼이 빠르게 낙하해 착지(충격 링 2겹 +
// 스파크 14개 + 조명 순간 증광) ③ J가 스냅으로 들어오고 스페큘러가 훑고 ④ JOKBAL.L
// 워드마크가 20ms 스태거로 박히고 네온 도트가 번쩍 ⑤ 락업이 빠지며 앱 바탕색으로 마감.
//
// 모든 상태는 시간의 순수 함수(render(t))입니다. 프레임을 건너뛰거나 되감아도 같은 그림이
// 나오고, 그래서 스크린샷 검증(render.py 계열)과 t=고정 스틸이 그대로 통합니다.
// 시안 원본: research/jokbal/intros/concept-03-floodlight.html

import { buildMark, MARK, BALL } from './lib/mark.js';

/** 전체 길이(ms). 마지막 앱 바탕색 프레임은 2005ms에 도달한다. */
const DURATION = 2050;

/** prefers-reduced-motion에서 보여 줄 정지 락업 시각 — 로고·워드마크가 다 앉은 뒤. */
const STILL_MS = 1180;

// 설계 좌표: 390×844. 무대(.intro-lock)가 --sl-k로 통째로 확대/축소된다.
const DESIGN_W = 390;
const MARK_H = 288;
const S = MARK_H / MARK.viewBox[3];
const MARK_W = MARK.viewBox[2] * S;
const LEFT = (DESIGN_W - MARK_W) / 2;
const TOP = 0;
/** 착지점 = 02C 볼의 중심(마크 좌표) — 정지 로고와 정확히 같은 자리. */
const AX = LEFT + (BALL.cx - MARK.viewBox[0]) * S;
const AY = TOP + (BALL.cy - MARK.viewBox[1]) * S;
/** 화면 px → 마크 사용자 단위 */
const u = (px) => px / S;

// ---------------------------------------------------------------- easing ----
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, p) => a + (b - a) * p;
const linear = (p) => p;
const easeInQuad = (p) => p * p;
const easeOutQuad = (p) => 1 - (1 - p) * (1 - p);
const easeInCubic = (p) => p * p * p;
const easeOutCubic = (p) => 1 - Math.pow(1 - p, 3);
const easeInOutCubic = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const easeOutQuint = (p) => 1 - Math.pow(1 - p, 5);
const easeOutExpo = (p) => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * p));
const easeOutBack = (p, s = 1.4) => 1 + (s + 1) * Math.pow(p - 1, 3) + s * Math.pow(p - 1, 2);

/** CSS cubic-bezier를 브라우저처럼 푼다(뉴턴 + 이분 폴백). */
function bezier(x1, y1, x2, y2) {
  const A = (a, b) => 1 - 3 * b + 3 * a;
  const B = (a, b) => 3 * b - 6 * a;
  const C = (a) => 3 * a;
  const calc = (t, a, b) => ((A(a, b) * t + B(a, b)) * t + C(a)) * t;
  const slope = (t, a, b) => 3 * A(a, b) * t * t + 2 * B(a, b) * t + C(a);
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const s = slope(t, x1, x2);
      if (Math.abs(s) < 1e-6) break;
      t -= (calc(t, x1, x2) - x) / s;
    }
    if (t < 0 || t > 1) {
      let lo = 0;
      let hi = 1;
      t = x;
      for (let i = 0; i < 24; i++) {
        const m = (lo + hi) / 2;
        if (calc(m, x1, x2) < x) lo = m;
        else hi = m;
        t = m;
      }
    }
    return calc(t, y1, y2);
  };
}

/** 키프레임 트랙: keys = [[시각ms, 값, 이 구간 끝의 easing], ...] */
function track(t, keys) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, e] = keys[i];
    const [t0, v0] = keys[i - 1];
    if (t <= t1) {
      const p = t1 === t0 ? 1 : (t - t0) / (t1 - t0);
      return lerp(v0, v1, (e || linear)(p));
    }
  }
  return keys[keys.length - 1][1];
}

/** 구간 [start, end]의 0..1 진행도. */
const seg = (t, start, end, ease = easeOutCubic) =>
  ease(clamp(end === start ? 1 : (t - start) / (end - start)));

/** 불투명도 봉우리: [a, a+di]에 켜지고 [b, b+do]에 꺼진다. */
const env = (t, a, di, b, doDur, easeIn = easeOutCubic, easeOut = easeInCubic) =>
  Math.min(seg(t, a, a + di, easeIn), 1 - seg(t, b, b + doDur, easeOut));

/** 결정론적 난수(mulberry32) — 스파크·보케가 매번 같은 자리에 뜬다. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const eSnap = bezier(0.12, 0.9, 0.2, 1);

// ------------------------------------------------------------------ DOM ----
const NS = 'http://www.w3.org/2000/svg';

function svgNode(doc, name, attrs = {}) {
  const node = doc.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function dormant() {
  return { duration: 0, finished: Promise.resolve(), ended: true, dismiss: async () => {} };
}

/**
 * 스플래시 오버레이를 인트로 무대로 바꾼다.
 * @param {HTMLElement|null} el `#splash`
 * @param {{ onEnd?: () => void, hold?: number }} options
 *   onEnd: 인트로가 끝난 순간(오버레이를 아직 걷기 전). 앱이 아직 준비되지 않았다면
 *   이때 로딩 화면을 깔아 두면 마지막 프레임에서 끊기지 않고 넘어간다.
 *   hold: 로고가 다 앉은 뒤 이만큼(ms) 더 보여 주고 끝낸다(기본 0 — 다음 비트로 이어진다).
 */
export function createIntro(el, { onEnd = null, hold = 0 } = {}) {
  if (!el) return dormant();

  const doc = el.ownerDocument || document;
  const pick = (selector) => el.querySelector(selector);
  const reduceMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const total = DURATION + Math.max(0, hold);

  // ------------------------------------------------------------- 마크 ----
  const markHost = pick('.intro-mark');
  markHost.style.cssText = `left:${LEFT}px; top:${TOP}px; width:${MARK_W}px; height:${MARK_H}px;`;
  const mark = buildMark(doc, { className: 'mark' });
  mark.removeAttribute('width');
  mark.removeAttribute('height');
  markHost.appendChild(mark);

  const jGroup = mark.querySelector('.mark-j');
  const ballGroup = mark.querySelector('.mark-ball');
  const defs = mark.querySelector('defs');

  // J 실루엣을 따라 도는 림라이트 + 빠른 스페큘러 밴드(둘 다 J 모양으로 잘린다).
  const clipShape = svgNode(doc, 'clipPath', { id: 'intro-j-shape', clipPathUnits: 'userSpaceOnUse' });
  clipShape.appendChild(svgNode(doc, 'path', { d: MARK.jPath }));
  defs.appendChild(clipShape);

  const rimStroke = svgNode(doc, 'path', {
    d: MARK.jPath,
    fill: 'none',
    stroke: '#bfffd6',
    'stroke-width': '5',
    'stroke-opacity': '0',
    'stroke-linejoin': 'round',
    'clip-path': 'url(#intro-j-shape)',
  });
  jGroup.appendChild(rimStroke);

  const sheenGradient = svgNode(doc, 'linearGradient', {
    id: 'intro-sheen',
    x1: '0',
    y1: '0',
    x2: '1',
    y2: '0',
  });
  for (const [offset, opacity] of [
    ['0', '0'],
    ['0.42', '0.55'],
    ['0.56', '0.2'],
    ['1', '0'],
  ]) {
    sheenGradient.appendChild(
      svgNode(doc, 'stop', { offset, 'stop-color': '#ffffff', 'stop-opacity': opacity }),
    );
  }
  defs.appendChild(sheenGradient);

  const sheenGroup = svgNode(doc, 'g', { 'clip-path': 'url(#intro-j-shape)', opacity: '0' });
  const sheenBand = svgNode(doc, 'rect', {
    x: '-300',
    y: '-400',
    width: '190',
    height: '1900',
    fill: 'url(#intro-sheen)',
  });
  sheenGroup.appendChild(sheenBand);
  mark.appendChild(sheenGroup);

  // --------------------------------------------------------- 워드마크 ----
  const wordEl = pick('.intro-word');
  const letters = [];
  for (const ch of 'JOKBAL') {
    const span = doc.createElement('span');
    span.className = 'ltr';
    span.textContent = ch;
    wordEl.appendChild(span);
    letters.push(span);
  }
  const dot = doc.createElement('span');
  dot.className = 'dot';
  wordEl.appendChild(dot);
  const lastL = doc.createElement('span');
  lastL.className = 'ltr';
  lastL.textContent = 'L';
  wordEl.appendChild(lastL);
  letters.push(lastL);
  wordEl.style.top = `${MARK_H + 26}px`;

  // ------------------------------------------------------- 파티클·보케 ----
  const rand = rng(20260704);
  const sparkHost = pick('.intro-sparks');
  const sparks = [];
  for (let i = 0; i < 14; i++) {
    const sparkEl = doc.createElement('div');
    sparkEl.className = 'intro-spark';
    sparkHost.appendChild(sparkEl);
    sparks.push({
      el: sparkEl,
      angle: -Math.PI * (0.06 + rand() * 0.88),
      speed: 46 + rand() * 96,
      life: 260 + rand() * 260,
      delay: rand() * 40,
      size: 1.6 + rand() * 2.4,
    });
  }

  const shockHost = pick('.intro-shocks');
  const shockA = doc.createElement('div');
  shockA.className = 'intro-shock';
  shockHost.appendChild(shockA);
  const shockB = doc.createElement('div');
  shockB.className = 'intro-shock';
  shockHost.appendChild(shockB);

  const bokehHost = pick('.intro-bokeh');
  const bokehs = [];
  for (let i = 0; i < 7; i++) {
    const bokehEl = doc.createElement('div');
    bokehEl.className = 'intro-bokeh';
    bokehHost.appendChild(bokehEl);
    bokehs.push({
      el: bokehEl,
      x: 20 + rand() * 350,
      y: 120 + rand() * 620,
      r: 3 + rand() * 7,
      phase: rand() * 6.28,
      depth: 0.5 + rand() * 0.5,
    });
  }

  // --------------------------------------------------------- 레이어 ----
  const coneL = pick('.intro-cone-l');
  const coneR = pick('.intro-cone-r');
  const lampL = pick('.intro-lamp-l');
  const lampR = pick('.intro-lamp-r');
  const pool = pick('.intro-pool');
  const beam = pick('.intro-beam');
  const rim = pick('.intro-rim');
  const grass = pick('.intro-grass');
  const appOut = pick('.intro-appout');
  const lock = pick('.intro-lock');

  // ------------------------------------------------------- render(t) ----
  function render(t) {
    const intro = seg(t, 0, 200, easeOutCubic);

    // 조명: 두 줄이 켜지며 스윙하고, 착지 순간 잠깐 증광한다.
    const impactLit = 1 + 0.55 * env(t, 596, 40, 640, 420, easeOutQuad, easeOutCubic);
    const swing = track(t, [
      [40, 30, linear],
      [430, 15, easeOutQuint],
      [760, 16.5, easeInOutCubic],
      [DURATION, 16.5, linear],
    ]);
    const dim = 1 - seg(t, 1520, 1920, easeInOutCubic) * 0.45;
    if (coneL) {
      coneL.style.opacity = String(0.9 * seg(t, 40, 560, easeOutCubic) * dim * impactLit);
      coneL.style.transform = `translateX(-42%) rotate(${swing.toFixed(2)}deg)`;
    }
    if (coneR) {
      coneR.style.opacity = String(0.9 * seg(t, 110, 650, easeOutCubic) * dim * impactLit);
      coneR.style.transform = `translateX(42%) rotate(${(-swing * 1.12).toFixed(2)}deg)`;
    }
    if (lampL) lampL.style.opacity = String(seg(t, 30, 380, easeOutCubic) * 0.9 * impactLit);
    if (lampR) lampR.style.opacity = String(seg(t, 90, 460, easeOutCubic) * 0.9 * impactLit);
    if (pool) {
      pool.style.opacity = String(
        seg(t, 380, 900, easeOutCubic) * (0.8 + 0.6 * env(t, 596, 60, 660, 600)) * dim,
      );
    }

    // 프레임 전체를 한 번 훑는 큰 스페큘러 패스.
    if (beam) {
      const beamP = seg(t, 260, 1020, easeInOutCubic);
      beam.style.transform = `translateX(${lerp(-46, 46, beamP).toFixed(2)}%)`;
      beam.style.opacity = String(env(t, 260, 240, 780, 320) * 0.9);
    }

    // 마크 뒤 림 글로우.
    if (rim) {
      rim.style.opacity = String(
        seg(t, 520, 780, easeOutCubic) * (1 - seg(t, 1560, 1900, easeInOutCubic) * 0.4),
      );
    }

    // J 스냅 인 + 스페큘러 스윕.
    const jIn = seg(t, 500, 700, easeOutExpo);
    if (jGroup) jGroup.setAttribute('opacity', String(jIn));
    rimStroke.setAttribute('stroke-opacity', String(env(t, 540, 90, 700, 320) * 0.55));
    sheenGroup.setAttribute('opacity', String(env(t, 560, 120, 800, 300) * 0.85));
    sheenBand.setAttribute(
      'transform',
      `translate(${lerp(-360, 940, seg(t, 560, 900, easeOutCubic)).toFixed(1)} 0) rotate(-12 505 498)`,
    );

    // 볼: 빠른 낙하 + 스핀, 단단한 착지, 작은 튐 한 번.
    const dropY = track(t, [
      [330, -420, linear],
      [600, 0, bezier(0.35, 0, 0.85, 0.6)],
      [648, -22, easeOutQuad],
      [688, 0, easeInQuad],
      [DURATION, 0, linear],
    ]);
    const spin = track(t, [
      [330, 0, linear],
      [600, 430, easeInQuad],
      [648, 494, easeOutQuad],
      [688, 510, easeInQuad],
      [720, 512, easeOutQuad],
      [DURATION, 512, linear],
    ]);
    if (ballGroup) {
      ballGroup.setAttribute('opacity', String(seg(t, 312, 372, easeOutCubic)));
      ballGroup.setAttribute(
        'transform',
        `translate(0 ${u(dropY).toFixed(3)}) rotate(${spin.toFixed(2)} ${BALL.cx} ${BALL.cy})`,
      );
    }

    // 착지: 충격 링 두 겹.
    const p1 = clamp((t - 600) / 560);
    const r1 = lerp(38, 168, easeOutQuint(p1));
    shockA.style.width = shockA.style.height = `${r1 * 2}px`;
    shockA.style.left = `${AX - r1}px`;
    shockA.style.top = `${AY - r1}px`;
    shockA.style.opacity = String(
      p1 <= 0 || p1 >= 1 ? 0 : 0.55 * (1 - easeOutQuad(p1)) * (p1 < 0.05 ? p1 / 0.05 : 1),
    );

    const p2 = clamp((t - 640) / 520);
    const r2 = lerp(30, 150, easeOutQuint(p2));
    shockB.style.width = shockB.style.height = `${r2 * 2}px`;
    shockB.style.left = `${AX - r2}px`;
    shockB.style.top = `${AY - r2}px`;
    shockB.style.opacity = String(
      p2 <= 0 || p2 >= 1 ? 0 : 0.3 * (1 - easeOutQuad(p2)) * (p2 < 0.06 ? p2 / 0.06 : 1),
    );

    // 스파크 14개.
    const age0 = t - 600;
    for (const spark of sparks) {
      const age = age0 - spark.delay;
      if (age < 0 || age > spark.life) {
        spark.el.style.opacity = '0';
        continue;
      }
      const p = age / spark.life;
      const distance = spark.speed * (1 - Math.pow(1 - p, 2.1));
      const x = AX + Math.cos(spark.angle) * distance;
      const y = AY + Math.sin(spark.angle) * distance + 26 * p * p;
      spark.el.style.width = `${spark.size}px`;
      spark.el.style.height = `${spark.size}px`;
      spark.el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
      spark.el.style.opacity = String((1 - p) * 0.9);
    }

    // 락업: 한 번 날카롭게 밀어 붙였다가 아주 살짝 들며 빠진다.
    const lockScale = track(t, [
      [620, 1.055, linear],
      [790, 1.0, easeOutExpo],
      [1500, 1.0, linear],
      [1730, 1.012, easeInOutCubic],
      [total, 1.012, linear],
    ]);
    lock.style.transform = `scale(${(kScale * lockScale).toFixed(4)})`;
    markHost.style.filter = `drop-shadow(0 0 22px rgba(34,197,94,${(0.3 * seg(t, 480, 780)).toFixed(3)}))`;
    markHost.style.opacity = String(1 - seg(t, 1620, 1880, easeInOutCubic));

    // 워드마크: 자간이 조여지고 스큐가 앉으며, 글자 20ms 스태거.
    const wordIn = seg(t, 640, 980, easeOutCubic);
    wordEl.style.letterSpacing = `${lerp(0.02, -0.055, wordIn).toFixed(4)}em`;
    wordEl.style.transform = `skewX(${(-9 * (0.3 + 0.7 * wordIn)).toFixed(2)}deg)`;
    wordEl.style.opacity = String(1 - seg(t, 1620, 1860, easeInOutCubic));
    letters.forEach((letterEl, i) => {
      const start = 650 + i * 20;
      const p = seg(t, start, start + 300, eSnap);
      letterEl.style.opacity = String(clamp(p * 2));
      letterEl.style.transform = `translateY(${((1 - p) * 10).toFixed(2)}px) scale(${(1.14 - 0.14 * p).toFixed(3)})`;
    });
    const dotP = seg(t, 820, 1060, easeOutBack);
    dot.style.opacity = String(seg(t, 820, 930, easeOutCubic));
    dot.style.transform = `scale(${(0.2 + 0.8 * dotP).toFixed(3)})`;
    dot.style.boxShadow = `0 0 ${(22 * seg(t, 850, 1150)).toFixed(1)}px rgba(118,253,15,${(0.8 * seg(t, 850, 1150)).toFixed(3)})`;

    // 관중석 보케 트윙클.
    for (let i = 0; i < bokehs.length; i++) {
      const bokeh = bokehs[i];
      const twinkle = 0.5 + 0.5 * Math.sin(t / 260 + bokeh.phase);
      const on = seg(t, 700 + i * 60, 1100 + i * 60, easeOutCubic);
      bokeh.el.style.width = `${bokeh.r * 2}px`;
      bokeh.el.style.height = `${bokeh.r * 2}px`;
      bokeh.el.style.left = `${((bokeh.x / DESIGN_W) * 100).toFixed(2)}%`;
      bokeh.el.style.top = `${((bokeh.y / 844) * 100).toFixed(2)}%`;
      bokeh.el.style.opacity = String(on * (0.1 + 0.3 * twinkle) * bokeh.depth);
    }

    if (grass) grass.style.opacity = String(0.9 * intro);
    // 마지막 0.2초: 앱 바탕색으로 마감 — 오버레이를 걷어도 이음새가 없다.
    if (appOut) appOut.style.opacity = String(seg(t, 1850, 2005, easeInOutCubic));
  }

  // --------------------------------------------------------------- 시계 ----
  let raf = 0;
  let startedAt = 0;
  let kScale = 1;
  let ended = false;
  let closed = false;
  let stopped = false;
  let resolveFinished;
  const finished = new Promise((resolve) => {
    resolveFinished = resolve;
  });

  function finish() {
    if (ended) return;
    ended = true;
    stop();
    resolveFinished();
    if (typeof onEnd === 'function') {
      try {
        onEnd();
      } catch {
        /* 인트로는 앱을 막지 않는다 */
      }
    }
  }

  function stop() {
    stopped = true;
    if (raf) window.cancelAnimationFrame(raf);
    raf = 0;
  }

  function frame(now) {
    if (stopped) return;
    if (!startedAt) startedAt = now;
    const t = Math.min(total, now - startedAt);
    render(t);
    if (t >= total) {
      finish();
      return;
    }
    raf = window.requestAnimationFrame(frame);
  }

  function layout() {
    // 넓은 화면(데스크톱)에서는 앱 프레임과 같은 430px까지만 키운다.
    const width = Math.min(window.innerWidth || DESIGN_W, 430);
    kScale = width / DESIGN_W;
    el.style.setProperty('--sl-k', kScale.toFixed(4));
  }

  function start() {
    // 걷기(dismiss)가 시작돼도 시계는 계속 간다 — 걷기는 인트로의 끝을 기다리기 때문이다.
    if (stopped) return;
    layout();
    if (reduceMotion) {
      // 정지 락업 1프레임만 — 움직임 없이 로고를 보여 주고 넘어간다.
      render(STILL_MS);
      window.setTimeout(finish, 650);
      return;
    }
    raf = window.requestAnimationFrame(frame);
  }

  /**
   * 오버레이를 걷는다. 기본은 인트로가 끝날 때까지 기다렸다가 220ms 페이드로 빠진다
   * (마지막 프레임이 이미 앱 바탕색이라 이음새가 보이지 않는다).
   * `now: true`는 기다리지 않고 바로 걷는다(로그인 실패처럼 인트로를 기다릴 이유가 없을 때).
   */
  async function dismiss({ now = false, fade = 220 } = {}) {
    if (closed) return;
    closed = true;
    if (!now && !ended) {
      try {
        await finished;
      } catch {
        /* 무시 */
      }
    }
    stop();
    if (!el.isConnected) return;
    el.classList.add('is-leaving');
    const ms = reduceMotion ? 120 : fade;
    if (typeof el.animate === 'function') {
      const anim = el.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: ms,
        easing: 'ease-out',
        fill: 'forwards',
      });
      await anim.finished.catch(() => undefined);
    } else {
      await new Promise((resolve) => window.setTimeout(resolve, ms));
    }
    el.remove();
  }

  // 첫 페인트는 어두운 아레나 — JS가 늦어도 하얀 화면이 번쩍이지 않는다.
  layout();
  render(0);
  window.addEventListener('resize', layout, { passive: true });

  // 검증용: `?capture=1`로 열었을 때만 프레임을 시간으로 직접 옮겨 찍을 수 있게 한다.
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('capture')) {
    window.__introSeek = (ms) => {
      stop();
      render(clamp(ms, 0, total));
    };
  }

  // 워드마크(Pretendard)가 준비된 뒤에 시계를 출발시킨다. 최대 450ms만 기다린다 —
  // 폰트가 늦어도 인트로를 붙잡아 두지 않는다.
  let kicked = false;
  const kick = () => {
    if (kicked) return;
    kicked = true;
    start();
  };
  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    document.fonts.ready.then(kick, kick);
  }
  window.setTimeout(kick, 450);

  return {
    duration: total,
    finished,
    get ended() {
      return ended;
    },
    dismiss,
  };
}
