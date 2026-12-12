// App shell: session boot, hash router, tab bar, maintenance banner.

import './diag.js';
import { auth, getSession, ops, ApiError, clearSession, ensureFreshSession } from './api.js';
import { state, reset, loadProfile, loadTeams } from './store.js';
import { renderAuth } from './views/auth.js';
import { renderHome } from './views/home.js';
import { renderTeam } from './views/team.js';
import { renderRecords } from './views/records.js';
import { renderBoard } from './views/board.js';
import { renderMy } from './views/my.js';
import { getQuarterTimer, destroyQuarterTimer } from './quarterTimerStore.js';
import { h, mount, icon, toast, readPrefs, writePrefs, errorState, installPullToRefresh } from './ui.js';
import { TABS, parseRoute, routeHash } from './lib/tabs.js';
import { initTheme } from './lib/theme.js';

const RENDERERS = {
  home: renderHome,
  records: renderRecords,
  board: renderBoard,
  team: renderTeam,
  my: renderMy,
};

// 하단 5탭 — 경기 · 기록 · 게시판 · 팀 · 마이. 게시판은 인원 모집·매칭·양도·자유.
const TAB_VIEWS = TABS.map((tab) => ({ ...tab, render: RENDERERS[tab.id] }));

// 테마는 첫 페인트 전(index.html 인라인)에 한 번 칠해지고, 여기서 시스템 변경을
// 따라가며 사용자가 고른 값을 저장한다. '마이' 탭이 이 컨트롤러로 바꾼다.
const theme = initTheme();

const root = document.getElementById('app');
const tabbar = document.getElementById('tabbar');

let booted = false;
let rendering = false;
let lastTabId = null;

function currentRoute() {
  return parseRoute(window.location.hash);
}

function currentTabId() {
  return currentRoute().tab;
}

function buildTabbar() {
  mount(
    tabbar,
    ...TAB_VIEWS.map((tab) =>
      h(
        'button',
        {
          class: 'tab-item',
          type: 'button',
          dataset: { tab: tab.id },
          'aria-label': tab.label,
          onclick: () => {
            const route = currentRoute();
            if (route.tab === tab.id && !route.seg) render();
            else window.location.hash = routeHash(tab.id);
          },
        },
        icon(tab.icon, { size: 23, strokeWidth: 1.7 }),
        h('span', { class: 'tab-label' }, tab.label),
      ),
    ),
  );
}

function markTab(id) {
  for (const button of tabbar.querySelectorAll('.tab-item')) {
    button.classList.toggle('is-active', button.dataset.tab === id);
  }
}

const ctx = {
  render,
  // 화면은 현재 해시의 { tab, seg }를 본다(팀 탭의 팀원/매칭·양도/구장, 기록 탭의
  // 대시보드/쿼터별/히트맵은 이 seg로 바로 열린다).
  route: { tab: 'home', seg: null },
  theme,
  onSignedOut: () => {
    reset();
    destroyQuarterTimer();
    tabbar.hidden = true;
    window.location.hash = '';
    void boot();
  },
};

// 당겨서 새로고침: 최상단에서 아래로 당기면 활성 탭을 다시 읽는다.
installPullToRefresh({
  isEnabled: () => Boolean(getSession()),
  onRefresh: async () => {
    // 목록을 들고 있는 화면(게시판)은 이 신호로 캐시를 버리고 다시 받는다.
    window.dispatchEvent(new Event('jokbal:pullrefresh'));
    await render();
  },
});

async function render() {
  if (!getSession()) {
    await boot();
    return;
  }
  if (rendering) return;
  rendering = true;
  try {
    const route = currentRoute();
    ctx.route = route;
    const tab = TAB_VIEWS.find((item) => item.id === route.tab) || TAB_VIEWS[0];
    markTab(tab.id);
    tabbar.hidden = false;
    const enteredTab = lastTabId !== tab.id;
    lastTabId = tab.id;
    await tab.render(root, ctx);
    // 탭을 옮겼을 때만 콘텐츠가 아래에서 부드럽게 올라온다(투표·저장 같은 같은
    // 탭 안의 다시 그리기에는 모션을 붙이지 않는다).
    if (enteredTab) {
      const screen = root.querySelector('.screen');
      if (screen) {
        screen.classList.add('is-enter');
        window.setTimeout(() => screen.classList.remove('is-enter'), 720);
      }
    }
  } catch (error) {
    if (error instanceof ApiError && error.isAuthError) {
      toast('로그인 정보가 만료되었습니다. 다시 로그인해 주세요.', { kind: 'error', ms: 4200 });
      ctx.onSignedOut();
    } else {
      mount(
        root,
        h('div', { class: 'screen' }, h('div', { class: 'content' }, errorState(error, () => render()))),
      );
      toast(error?.message || '화면을 그리지 못했습니다.', { kind: 'error' });
    }
  } finally {
    rendering = false;
  }
}

function maintenanceBanner(config) {
  if (!config?.maintenance_mode) return null;
  const until = config.maintenance_until ? new Date(config.maintenance_until).getTime() : null;
  if (until && until < Date.now()) return null;
  return h(
    'div',
    { class: 'maintenance' },
    icon('info', { size: 18 }),
    h('span', null, config.maintenance_message || '지금은 점검 중입니다. 일부 기능이 잠시 제한될 수 있습니다.'),
  );
}

function installHint() {
  const prefs = readPrefs();
  const standalone =
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;
  if (standalone || prefs.installHintDismissed) return null;
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (!isIos) return null;
  return h(
    'div',
    { class: 'install-hint' },
    h('span', null, 'Safari 공유 → [홈 화면에 추가]를 누르면 앱처럼 전체 화면으로 열립니다.'),
    h(
      'button',
      {
        class: 'icon-btn',
        type: 'button',
        'aria-label': '설치 안내 닫기',
        onclick: (event) => {
          writePrefs({ installHintDismissed: true });
          event.currentTarget.parentElement.remove();
        },
      },
      icon('x', { size: 16 }),
    ),
  );
}

const splashEl = document.getElementById('splash');
let splashClosed = false;

/**
 * index.html의 스플래시(초록 피치 + 공 차는 캐릭터)를 그대로 쓴다. 이미 걷어 낸
 * 뒤(로그아웃 후 재부팅 등)에는 #app 안에 같은 모습의 작은 로딩 화면을 띄운다.
 */
function showBoot() {
  if (splashEl && !splashClosed) return;
  mount(
    root,
    h(
      'div',
      { class: 'boot' },
      h('img', {
        class: 'boot-char',
        src: './icons/boot-idle.webp',
        alt: '',
        width: 150,
        height: 259,
      }),
      h('p', { class: 'boot-word' }, 'JOKBAL.L'),
      h('p', { class: 'boot-note' }, '불러오는 중…'),
    ),
  );
}

// 킥 프레임(boot-kick.webp) 안에서 축구공이 차지하는 위치·크기(비율).
// 캐릭터가 공을 찬 그 지점에서 그대로 공이 출발하도록 무대의 실제 크기에 곱해 쓴다.
const KICK_BALL = { x: 0.738, y: 0.801, size: 0.478 };

/** 킥 프레임이 아직 안 받아졌으면 잠깐(최대 260ms) 기다린다 — 빈 그림으로 바뀌는 깜빡임 방지. */
function kickFrameReady(img) {
  return new Promise((resolve) => {
    if (!img) return resolve(false);
    if (img.complete && img.naturalWidth > 0) return resolve(true);
    const timer = window.setTimeout(() => resolve(false), 260);
    img.addEventListener(
      'load',
      () => {
        window.clearTimeout(timer);
        resolve(true);
      },
      { once: true },
    );
    img.addEventListener(
      'error',
      () => {
        window.clearTimeout(timer);
        resolve(false);
      },
      { once: true },
    );
  });
}

/**
 * 로딩이 끝났을 때의 전환:
 *   ① 캐릭터가 살짝 뒤로 젖힌다(윈드업) ② 앞으로 스윙하는 순간 그림이 대기 → 킥 자세로
 *   바뀌고 ③ 발앞에서 튀어나온 공이 회전하며 화면을 가득 채운 뒤 페이드아웃하며 메인 화면이
 *   드러난다. prefers-reduced-motion에서는 모션 없이 부드럽게 사라진다.
 */
async function finishSplash({ kick = true } = {}) {
  if (splashClosed) return;
  splashClosed = true;
  const el = splashEl;
  if (!el || !el.isConnected) return;

  const done = () => el.remove();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stage = el.querySelector('.splash-stage');
  const kickFrame = el.querySelector('.splash-char-kick');
  const ball = el.querySelector('.splash-ball');

  const ready = kick ? await kickFrameReady(kickFrame) : false;
  if (!kick || reduce || !ready || !stage || !ball || typeof ball.animate !== 'function') {
    const fade = el.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: reduce ? 180 : 260,
      easing: 'ease-out',
      fill: 'forwards',
    });
    fade.finished.then(done, done);
    return;
  }

  // 발밑을 축으로 젖혔다 차는 회전. 공의 출발점을 재려면 변형 전 상자를 먼저 잰다.
  const rect = stage.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const d0 = Math.max(24, rect.width * KICK_BALL.size);
  const x0 = rect.left + rect.width * KICK_BALL.x;
  const y0 = rect.top + rect.height * KICK_BALL.y;
  const shift = `translate(${x0 - d0 / 2}px, ${y0 - d0 / 2}px)`;
  const scale = (Math.hypot(vw, vh) * 1.05) / d0;

  ball.style.width = `${d0}px`;
  ball.style.height = `${d0}px`;

  stage.animate(
    [
      { transform: 'rotate(0deg) translateY(0) scale(1)', offset: 0 },
      { transform: 'rotate(-7deg) translateY(1.6%) scale(0.972)', offset: 0.6, easing: 'cubic-bezier(.45,0,.7,1)' },
      { transform: 'rotate(-4deg) translateY(1%) scale(0.978)', offset: 0.72 },
      { transform: 'rotate(3.5deg) translateY(-1.6%) scale(1.03)', offset: 1, easing: 'cubic-bezier(.2,.75,.3,1)' },
    ],
    { duration: 260, fill: 'forwards' },
  );

  // 스윙이 앞으로 넘어가는 순간 자세를 바꾼다(다리 들어 차는 프레임).
  window.setTimeout(() => el.classList.add('is-kick'), 120);

  // 킥 임팩트 타이밍에 발앞 공이 출발해 화면을 덮는다.
  const launch = ball.animate(
    [
      { transform: `${shift} scale(0.9) rotate(0deg)`, opacity: 0, offset: 0 },
      { transform: `${shift} scale(1) rotate(40deg)`, opacity: 1, offset: 0.12 },
      {
        transform: `translate(${vw / 2 - d0 / 2}px, ${vh / 2 - d0 / 2}px) scale(${scale}) rotate(320deg)`,
        opacity: 1,
        offset: 1,
      },
    ],
    { duration: 540, delay: 205, easing: 'cubic-bezier(.42,.02,.24,1)', fill: 'forwards' },
  );

  launch.finished
    .catch(() => undefined)
    .then(() => {
      // 공이 화면을 다 덮은 시점: 뒤의 초록 배경·캐릭터는 조용히 치우고 공만 남긴다.
      el.classList.add('is-covered');
      return ball.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 280,
        easing: 'ease-out',
        fill: 'forwards',
      }).finished;
    })
    .then(done, done);
}

async function boot() {
  booted = true;
  tabbar.hidden = true;
  showBoot();

  // 소셜 로그인으로 돌아온 페이지라면 URL의 코드를 먼저 세션으로 바꾼다.
  let socialNotice = null;
  try {
    await auth.finishSocial();
  } catch (error) {
    socialNotice = error?.message || '소셜 로그인에 실패했습니다. 다시 시도해 주세요.';
  }

  const session = getSession();
  if (!session) {
    renderAuth(root, { onSignedIn: onSignedIn, notice: socialNotice });
    finishSplash();
    return;
  }

  try {
    await auth.me();
    state.profile = await loadProfile();
    await loadTeams();
    // 기록 탭을 열지 않아도 목표 시간에 쿼터가 마감되도록 감시를 시작한다.
    getQuarterTimer(state.profile.id);
    buildTabbar();
    const config = await ops.config().catch(() => null);
    state.config = config;
    const banner = maintenanceBanner(config);
    if (banner) document.body.prepend(banner);
    const hint = installHint();
    if (hint) document.body.append(hint);
    if (!window.location.hash) window.location.hash = '#/home';
    await render();
    finishSplash();
    setupServiceWorker();
  } catch (error) {
    if (error instanceof ApiError && (error.isAuthError || error.status === 403)) {
      clearSession();
      destroyQuarterTimer();
      renderAuth(root, { onSignedIn: onSignedIn });
      finishSplash({ kick: false });
      return;
    }
    finishSplash({ kick: false });
    mount(
      root,
      h(
        'div',
        { class: 'boot' },
        h('div', { class: 'boot-logo', role: 'img', 'aria-label': 'JOKBAL.L' }),
        h('p', null, '서버에 연결하지 못했습니다.'),
        h('p', { class: 'muted small' }, error?.message || ''),
        h(
          'button',
          { class: 'btn btn-primary', type: 'button', onclick: () => boot() },
          '다시 시도',
        ),
      ),
    );
  }
}

async function onSignedIn() {
  try {
    state.profile = await loadProfile();
    await loadTeams();
    getQuarterTimer(state.profile.id);
    buildTabbar();
    window.location.hash = '#/home';
    await render();
    setupServiceWorker();
  } catch (error) {
    toast(error?.message || '로그인 후 정보를 불러오지 못했습니다.', { kind: 'error', ms: 4200 });
    renderAuth(root, { onSignedIn });
  }
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:') return;
  navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { scope: './' }).catch(() => {
    /* offline shell is a bonus, never a blocker */
  });
}

let resuming = false;

/**
 * 화면이 다시 살아났을 때(탭 전환·홈 화면 복귀·bfcache·네트워크 재연결): 만료가
 * 가까우면 토큰을 먼저 갱신하고, 그 다음 현재 탭을 다시 그린다. 오프라인처럼
 * 갱신에 실패해도 로그인을 풀지 않고 있던 화면을 그대로 둔다.
 */
async function resume() {
  if (!booted || resuming || !getSession()) return;
  resuming = true;
  try {
    theme.refresh();
    await ensureFreshSession();
    await render();
  } catch (error) {
    if (error instanceof ApiError && error.isAuthError) {
      toast('로그인 정보가 만료되었습니다. 다시 로그인해 주세요.', { kind: 'error', ms: 4200 });
      ctx.onSignedOut();
    }
  } finally {
    resuming = false;
  }
}

window.addEventListener('hashchange', () => {
  if (!booted) return;
  if (!getSession()) {
    void boot();
    return;
  }
  void render();
});

document.addEventListener('visibilitychange', () => {
  // A phone tab can sit for hours: refresh the token and redraw on return so a
  // stale access token never shows up as an empty list.
  if (document.visibilityState === 'visible') void resume();
});

// iOS는 홈 화면 앱을 다시 열 때 페이지를 bfcache에서 꺼내오기도 하고, 잠자기에서
// 깨어나면 네트워크가 먼저 끊겼다 붙는다. 두 경우 모두 세션을 먼저 확인한다.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) void resume();
});

window.addEventListener('online', () => void resume());

void boot();
