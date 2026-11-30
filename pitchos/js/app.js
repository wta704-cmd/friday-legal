// App shell: session boot, hash router, tab bar, maintenance banner.

import './diag.js';
import { auth, getSession, ops, ApiError, clearSession, ensureFreshSession } from './api.js';
import { state, reset, loadProfile, loadTeams } from './store.js';
import { renderAuth } from './views/auth.js';
import { renderHome } from './views/home.js';
import { renderTeam } from './views/team.js';
import { renderBoard } from './views/board.js';
import { renderRecords } from './views/records.js';
import { renderMy } from './views/my.js';
import { h, mount, icon, toast, readPrefs, writePrefs, errorState, installPullToRefresh } from './ui.js';

const TABS = [
  { id: 'home', label: '경기', icon: 'ball', render: renderHome },
  { id: 'team', label: '팀', icon: 'team', render: renderTeam },
  { id: 'board', label: '게시판', icon: 'board', render: renderBoard },
  { id: 'records', label: '기록', icon: 'chart', render: renderRecords },
  { id: 'my', label: '마이', icon: 'user', render: renderMy },
];

const root = document.getElementById('app');
const tabbar = document.getElementById('tabbar');

let booted = false;
let rendering = false;

function currentTabId() {
  const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return TABS.some((tab) => tab.id === hash) ? hash : 'home';
}

function buildTabbar() {
  mount(
    tabbar,
    ...TABS.map((tab) =>
      h(
        'button',
        {
          class: 'tab-item',
          type: 'button',
          dataset: { tab: tab.id },
          onclick: () => {
            if (currentTabId() === tab.id) render();
            else window.location.hash = `#/${tab.id}`;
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
  onSignedOut: () => {
    reset();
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
    const tab = TABS.find((item) => item.id === currentTabId()) || TABS[0];
    markTab(tab.id);
    tabbar.hidden = false;
    await tab.render(root, ctx);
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
        src: './icons/boot-character.webp',
        alt: '',
        width: 150,
        height: 227,
      }),
      h('p', { class: 'boot-word' }, 'JOKBAL.L'),
      h('p', { class: 'boot-note' }, '불러오는 중…'),
    ),
  );
}

// 캐릭터 이미지 안에서 공이 차지하는 위치·크기(비율). 캐릭터가 공을 찬 지점에서
// 그대로 축구공이 출발하도록 스플래시 캐릭터의 실제 크기에 곱해 쓴다.
const KICK_BALL = { x: 0.688, y: 0.849, size: 0.468 };

/**
 * 로딩이 끝났을 때: 캐릭터가 공을 차고, 그 공이 화면을 가득 채운 뒤 페이드아웃하며
 * 뒤의 메인 화면이 드러난다. prefers-reduced-motion에서는 확대 없이 부드럽게 사라진다.
 */
function finishSplash({ kick = true } = {}) {
  if (splashClosed) return;
  splashClosed = true;
  const el = splashEl;
  if (!el || !el.isConnected) return;

  const done = () => el.remove();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const char = el.querySelector('.splash-char');
  const ball = el.querySelector('.splash-ball');

  if (!kick || reduce || !char || !ball || typeof ball.animate !== 'function') {
    const fade = el.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: reduce ? 180 : 260,
      easing: 'ease-out',
      fill: 'forwards',
    });
    fade.finished.then(done, done);
    return;
  }

  // 반동 애니메이션을 끄고 제자리 좌표로 캐릭터의 자리를 잰다.
  el.classList.add('is-kick');
  const rect = char.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const d0 = Math.max(24, rect.width * KICK_BALL.size);
  const x0 = rect.left + rect.width * KICK_BALL.x;
  const y0 = rect.top + rect.height * KICK_BALL.y;
  const shift = `translate(${x0 - d0 / 2}px, ${y0 - d0 / 2}px)`;
  const scale = (Math.hypot(vw, vh) * 1.05) / d0;

  ball.style.width = `${d0}px`;
  ball.style.height = `${d0}px`;

  // 찬 듯한 캐릭터 반동: 살짝 젖혔다가 앞으로.
  char.animate(
    [
      { transform: 'rotate(0deg) scale(1)', offset: 0 },
      { transform: 'rotate(-3.5deg) scale(0.985) translateY(1.5%)', offset: 0.4 },
      { transform: 'rotate(1.5deg) scale(1.01) translateY(-1%)', offset: 1 },
    ],
    { duration: 240, easing: 'cubic-bezier(.3,.9,.4,1)', fill: 'forwards' },
  );
  const charFade = char.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 260,
    delay: 150,
    easing: 'ease-in',
    fill: 'forwards',
  });

  // 공은 캐릭터가 찬 공 자리에서 살짝 작게 숨어 있다가 화면 밖까지 커진다.
  const launch = ball.animate(
    [
      { transform: `${shift} scale(0.84) rotate(0deg)`, opacity: 0, offset: 0 },
      { transform: `${shift} scale(1) rotate(45deg)`, opacity: 1, offset: 0.12 },
      {
        transform: `translate(${vw / 2 - d0 / 2}px, ${vh / 2 - d0 / 2}px) scale(${scale}) rotate(310deg)`,
        opacity: 1,
        offset: 1,
      },
    ],
    { duration: 520, delay: 110, easing: 'cubic-bezier(.42,.02,.24,1)', fill: 'forwards' },
  );

  launch.finished
    .catch(() => undefined)
    .then(() => {
      // 공이 화면을 다 덮은 시점: 뒤의 초록 배경·캐릭터는 조용히 치우고 공만 남긴다.
      charFade.cancel();
      el.classList.add('is-covered');
      return ball.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 300,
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
