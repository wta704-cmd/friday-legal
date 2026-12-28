// App shell: session boot, hash router, tab bar, maintenance banner.

import './diag.js';
import { auth, getSession, ops, ApiError, clearSession, ensureFreshSession, teams as teamsApi } from './api.js';
import { state, reset, loadProfile, loadTeams, selectTeam } from './store.js';
import { renderAuth } from './views/auth.js';
import { renderProfileSetup } from './views/onboarding.js';
import { renderHome, openMatchById } from './views/home.js';
import { renderTeam } from './views/team.js';
import { renderRecords } from './views/records.js';
import { renderBoard } from './views/board.js';
import { renderMy } from './views/my.js';
import { setupMatchBar, refreshMatchBar, resetMatchBar } from './views/matchBar.js';
import { h, mount, icon, toast, readPrefs, writePrefs, errorState, installPullToRefresh, replaceRoute } from './ui.js';
import { needsProfileSetup, markProfileSetupDone, PROFILE_SETUP_PREF } from './lib/onboarding.js';
import {
  clearPendingInvite,
  findTeamByCode,
  isInviteCode,
  normalizeInviteCode,
  pendingInviteCode,
  rememberPendingInvite,
  runInviteJoin,
  teamDetailHash,
} from './lib/inviteJoin.js';
import { buildMark } from './lib/mark.js';
import { createIntro } from './intro.js';
import { TABS, parseRoute, routeHash } from './lib/tabs.js';
import { initTheme } from './lib/theme.js';
import { matchIdFromSearch } from './lib/share.js';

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
let pendingRender = false;
let lastTabId = null;
// 첫 로그인 본인 정보 설정이 화면에 떠 있는 동안 hashchange·가시성 복귀가 입력을 지우지 않게 한다.
let profileSetupShowing = false;

/** 히스토리를 쌓지 않고 주소만 바꾼다(첫 진입 해시·같은 탭 재탭·로그인 후 첫 해시). */
function replaceLocationHash(hash) {
  try {
    window.history.replaceState(window.history.state ?? null, '', hash);
  } catch {
    window.location.hash = hash;
  }
}

/**
 * 부팅 직후 주소 정리: 공유 딥링크 `?match=`는 이미 세션 저장소에 옮겼으니 주소에서
 * 지우고, 해시가 없으면 `#/home`으로 맞춘다. 어느 쪽도 히스토리에 쌓지 않는다 —
 * 첫 화면에서 뒤로 1회가 곧 이전 페이지(웹)/앱 종료(PWA)여야 한다.
 */
function normalizeBootUrl() {
  try {
    const url = new URL(window.location.href);
    const hadMatch = url.searchParams.has('match');
    if (hadMatch) url.searchParams.delete('match');
    if (hadMatch || !window.location.hash) {
      window.history.replaceState(null, '', `${url.pathname}${url.search}${window.location.hash || '#/home'}`);
    }
  } catch {
    if (!window.location.hash) window.location.hash = '#/home';
  }
}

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
            const base = routeHash(tab.id);
            if (route.tab === tab.id) {
              // 같은 탭을 다시 누름: 하위 구역·경기 선택을 접고 기본 화면으로 돌아간다.
              // 히스토리는 쌓지 않는다(replaceState) — 뒤로가기가 탭을 핑퐁하지 않게.
              if (window.location.hash !== base) replaceLocationHash(base);
              render();
            } else {
              window.location.hash = base;
            }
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
    resetMatchBar();
    profileSetupShowing = false;
    root.classList.remove('setup-screen');
    tabbar.hidden = true;
    window.location.hash = '';
    void boot();
  },
};

// 활성 매치(킥오프 10분 전 ~ 2시간 뒤)의 '현재 매치 보기' 플로팅 바·'오늘의 팀' 자동 팝업.
// ctx가 만들어진 뒤 한 번 세트업하고, 화면을 그릴 때마다 다시 계산한다.
setupMatchBar(ctx);

// ---------------------------------------------------------------------------
// 공유 딥링크 — 카톡 공유 카드의 [참석 투표]는 `?match={id}`로 들어온다
// ---------------------------------------------------------------------------
// 주소에 있으면 세션 저장소에도 남긴다: 소셜 로그인은 페이지를 한 번 떠났다 돌아오고
// (리다이렉트 주소에 쿼리가 붙지 않을 수 있다), 신규 가입자는 로그인 화면을 거친다.
// 경기 상세를 실제로 열면 주소에서 `match`를 지우고 저장도 비운다(새로고침에 다시
// 열리지 않게). 비로그인 상태에서는 아무것도 하지 않는다.
const DEEP_LINK_KEY = 'jokbal.deeplink.match.v1';

function savedDeepLinkMatch() {
  try {
    return sessionStorage.getItem(DEEP_LINK_KEY) || null;
  } catch {
    return null;
  }
}

function rememberDeepLinkMatch() {
  try {
    const fromUrl = matchIdFromSearch(window.location.search);
    if (fromUrl) sessionStorage.setItem(DEEP_LINK_KEY, fromUrl);
    return fromUrl || savedDeepLinkMatch();
  } catch {
    return null;
  }
}

function clearDeepLinkMatch() {
  try {
    sessionStorage.removeItem(DEEP_LINK_KEY);
  } catch {
    /* 저장소를 못 쓰는 브라우저 — 주소만 정리한다 */
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('match')) {
      url.searchParams.delete('match');
      // 지금 항목에 시트 토큰(jokbalSheet)이 있으면 그대로 둔다.
      window.history.replaceState(window.history.state ?? null, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    /* replaceState를 막는 환경이면 그냥 둔다 */
  }
}

/** 로그인된 뒤 부른다. 공유된 경기를 찾지 못하면 안내만 하고 저장은 남긴다. */
async function openSharedMatch() {
  const id = savedDeepLinkMatch();
  if (!id) return;
  let opened = false;
  try {
    opened = await openMatchById(ctx, id);
  } catch {
    opened = false;
  }
  if (opened) clearDeepLinkMatch();
}

rememberDeepLinkMatch();

// 당겨서 새로고침: 최상단에서 아래로 당기면 활성 탭을 다시 읽는다.
installPullToRefresh({
  isEnabled: () => Boolean(getSession()),
  onRefresh: async () => {
    // 목록을 들고 있는 화면(게시판)은 이 신호로 캐시를 버리고 다시 받는다.
    window.dispatchEvent(new Event('jokbal:pullrefresh'));
    await render();
  },
});

// ---------------------------------------------------------------------------
// 초대 링크(#/join/CODE) 자동 입장 — 로그인·가입(및 온보딩 완료) 직후 별도 '팀 가입'
// 버튼 없이 join_team_with_code(CODE)를 자동 호출하고 그 팀 상세 화면으로 직행한다.
//   · 이미 그 팀의 팀원이면 RPC 없이 그 팀으로 이동 + "이미 참여 중인 팀이에요" 토스트.
//   · 잘못된/만료된 코드는 팀 탭의 코드가 채워진 가입 시트로 안전하게 폴백한다.
//   · 같은 사용자·코드는 sessionStorage 기록과 in-flight 잠금으로 한 번만 호출한다.
//   · 소셜 로그인 리다이렉트에서도 잃지 않게 이 탭의 sessionStorage에도 코드를 남긴다.
// ---------------------------------------------------------------------------
function inviteStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** 지금 화면에 유효한 초대코드 — 주소(#/join/CODE)가 우선, 없으면 이 탭에 남은 초대코드. */
function activeInviteCode() {
  const fromRoute = normalizeInviteCode(currentRoute().code);
  if (isInviteCode(fromRoute)) return fromRoute;
  const pending = pendingInviteCode(inviteStorage());
  return isInviteCode(pending) ? pending : null;
}

let inviteSettling = null;

/**
 * 초대코드 자동 입장. render()가 탭을 그리기 전에 부른다 — 성공하면 해시를 그 팀
 * 상세(#/team?team=…&seg=members)로 바꿔 두므로, 바로 다음의 currentRoute()가
 * 그 팀 상세가 돼 화면이 곧장 그려진다.
 */
async function settleInviteJoin() {
  if (inviteSettling) return inviteSettling;
  const storage = inviteStorage();
  const routeCode = normalizeInviteCode(currentRoute().code);
  if (isInviteCode(routeCode)) rememberPendingInvite(storage, routeCode);
  const code = isInviteCode(routeCode) ? routeCode : activeInviteCode();
  if (!code) return;

  const uid = state.profile?.id || getSession()?.user?.id || null;
  if (!uid) return; // 로그인 전 — 초대코드가 든 주소는 로그인 화면이 그대로 들고 간다

  inviteSettling = (async () => {
    let outcome;
    try {
      outcome = await runInviteJoin({
        code,
        uid,
        teams: state.teams,
        storage,
        join: (target) => teamsApi.join(target),
      });
    } catch (error) {
      outcome = { status: 'failed', error };
    }

    if (outcome.status === 'skipped') {
      // 자동 입장이 실패한 코드여도 그 뒤에 수동으로 가입에 성공했으면 이제는 바로 그 팀으로 간다.
      if (outcome.reason === 'already-failed') {
        const member = findTeamByCode(state.teams, code);
        if (member) {
          selectTeam(member.id);
          clearPendingInvite(storage);
          const target = teamDetailHash(member.id);
          if (window.location.hash !== target) replaceLocationHash(target);
        }
      }
      return;
    }

    if (outcome.status === 'failed') {
      const error = outcome.error;
      if (error instanceof ApiError && error.isAuthError) throw error; // render()의 catch가 로그아웃 처리
      // 잘못된/만료된 코드 — 주소에 코드가 있으면 팀 탭의 가입 시트가 코드를 채우고 오류를 보여 준다.
      // 소셜 로그인 복귀처럼 주소에 코드가 없으면 코드 주소로 되돌려 같은 폴백을 연다.
      clearPendingInvite(storage);
      if (!isInviteCode(normalizeInviteCode(currentRoute().code))) {
        replaceLocationHash(`#/join/${code}`);
      }
      return;
    }

    // joined · already-member — 그 팀 상세로 바로 이동
    const teamId = outcome.teamId;
    if (!teamId) return;
    if (outcome.status === 'joined' && !outcome.cached) {
      await loadTeams();
      if (!state.teams.some((team) => team.id === teamId)) await loadTeams();
    }
    selectTeam(teamId);
    clearPendingInvite(storage);
    const target = teamDetailHash(teamId);
    if (window.location.hash !== target) replaceLocationHash(target);
    if (outcome.status === 'already-member') {
      toast('이미 참여 중인 팀이에요', { kind: 'info', ms: 2600 });
    } else if (!outcome.cached) {
      toast('팀에 참여했습니다.', { kind: 'ok', ms: 2600 });
    }
  })();
  try {
    await inviteSettling;
  } finally {
    inviteSettling = null;
  }
}

async function render() {
  if (!getSession()) {
    await boot();
    return;
  }
  if (rendering) {
    // 렌더 중에 들어온 탭 클릭·hashchange를 버리지 않는다 — 지금 렌더가 끝나면
    // 최신 해시로 한 번 더 그린다(스켈레톤 동안 누른 탭이 사라지지 않게).
    pendingRender = true;
    return;
  }
  rendering = true;
  try {
    // 첫 로그인·새 계정: 탭 화면 대신 전체 화면 '본인 정보 설정'을 먼저 보여 준다.
    // 완료하면 이 기기에 표시를 남기고(prefs), 초대 링크(#/join/CODE)가 있으면 그 흐름을 이어 간다.
    // 초대 링크로 온 가입자는 이름을 가입 때 이미 받았으므로 이 설정을 건너뛰고 바로 팀으로 들어간다.
    const inviteCode = activeInviteCode();
    if (inviteCode && state.profile?.id && readPrefs()[PROFILE_SETUP_PREF] !== state.profile.id) {
      writePrefs(markProfileSetupDone(state.profile.id));
    }
    if (needsProfileSetup(state.profile, { teams: state.teams, prefs: readPrefs(), invitePending: Boolean(inviteCode) })) {
      if (!profileSetupShowing) {
        profileSetupShowing = true;
        tabbar.hidden = true;
        await renderProfileSetup(root, {
          profile: state.profile,
          onDone: () => {
            profileSetupShowing = false;
            writePrefs(markProfileSetupDone(state.profile?.id));
            root.classList.remove('setup-screen');
            if (!window.location.hash || window.location.hash === '#/auth') replaceRoute('#/home');
            void render();
          },
        });
      }
      return;
    }
    if (profileSetupShowing) {
      profileSetupShowing = false;
      root.classList.remove('setup-screen');
    }
    // 초대 링크(#/join/CODE) 자동 입장 — 로그인·가입·온보딩을 마친 지금, 버튼 없이 그 팀으로.
    await settleInviteJoin();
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
    // 지금 활성 매치가 있으면 탭바 위 플로팅 바를 갱신하고, 아직 안 닫은 경기면
    // '오늘의 팀' 팝업을 한 번 자동으로 띄운다(다른 시트가 열려 있으면 다음 기회에).
    void refreshMatchBar({ autoOpen: true });
  } catch (error) {
    if (error instanceof ApiError && error.isAuthError) {
      toast('로그인 정보가 만료되었습니다. 다시 로그인해 주세요.', { kind: 'error', ms: 4200 });
      ctx.onSignedOut();
    } else {
      resetMatchBar();
      mount(
        root,
        h('div', { class: 'screen' }, h('div', { class: 'content' }, errorState(error, () => render()))),
      );
      toast(error?.message || '화면을 그리지 못했습니다.', { kind: 'error' });
    }
  } finally {
    rendering = false;
    if (pendingRender) {
      pendingRender = false;
      void render();
    }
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
/** 첫 화면(로그인 또는 홈)이 실제로 그려졌는지 — 인트로가 먼저 끝났을 때 판단에 쓴다. */
let appRendered = false;

/** 앱 안에서 다시 부팅할 때(로그아웃 등) 쓰는 로딩 화면 — 02C 마크 + 워드마크. */
function bootLoading() {
  const markHost = document.createElement('div');
  markHost.className = 'boot-mark';
  markHost.appendChild(buildMark(document, { className: 'mark' }));
  return h(
    'div',
    { class: 'boot' },
    markHost,
    h('p', { class: 'boot-word' }, 'JOKBAL.L'),
    h('p', { class: 'boot-note' }, '불러오는 중…'),
  );
}

/**
 * index.html의 인트로(02C 모션그래픽)가 아직 떠 있으면 그대로 두고, 이미 걷어 낸 뒤
 * (로그아웃 후 재부팅 등)에는 #app 안에 같은 브랜드의 작은 로딩 화면을 띄운다.
 */
function showBoot() {
  if (splashEl && !splashClosed) return;
  mount(root, bootLoading());
}

/**
 * 인트로와 앱 준비는 서로를 기다리지 않는다.
 *   · 앱이 먼저 준비되면: 인트로가 끝날 때까지(2.05초) 두었다가 걷는다.
 *   · 인트로가 먼저 끝나면: 로딩 화면을 깔고 오버레이를 걷는다 — 빈 화면이 보이지 않는다.
 */
const intro = createIntro(splashEl, {
  onEnd: () => {
    if (splashClosed || appRendered) return;
    splashClosed = true;
    showBoot();
    void intro.dismiss();
  },
});

/**
 * 인트로를 걷는다. 기본은 인트로가 끝날 때까지 기다렸다가 220ms 페이드로 걷고,
 * `fast`면 바로 걷는다(로그인 실패처럼 인트로를 기다릴 이유가 없을 때).
 * 한 번 걷은 뒤에는 아무 일도 하지 않는다.
 */
async function finishSplash({ fast = false } = {}) {
  if (splashClosed) return;
  splashClosed = true;
  await intro.dismiss({ now: fast });
}

async function boot() {
  booted = true;
  tabbar.hidden = true;
  showBoot();

  // 초대 링크(#/join/CODE)로 들어왔으면 이 탭에 코드를 남긴다 — 소셜 로그인은 페이지를
  // 한 번 떠났다 돌아오며 해시를 잃으므로, 로그인 뒤 자동 입장에 이 코드를 쓴다.
  const bootInviteCode = normalizeInviteCode(currentRoute().code);
  if (isInviteCode(bootInviteCode)) rememberPendingInvite(inviteStorage(), bootInviteCode);

  // 소셜 로그인으로 돌아온 페이지라면 URL의 코드를 먼저 세션으로 바꾼다.
  let socialNotice = null;
  try {
    await auth.finishSocial();
  } catch (error) {
    socialNotice = error?.message || '소셜 로그인에 실패했습니다. 다시 시도해 주세요.';
  }

  const session = getSession();
  if (!session) {
    renderAuth(root, { onSignedIn: onSignedIn, notice: socialNotice, inviteCode: activeInviteCode() });
    appRendered = true;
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
    normalizeBootUrl();
    await render();
    appRendered = true;
    finishSplash();
    setupServiceWorker();
    void openSharedMatch();
  } catch (error) {
    if (error instanceof ApiError && (error.isAuthError || error.status === 403)) {
      clearSession();
      renderAuth(root, { onSignedIn: onSignedIn, inviteCode: activeInviteCode() });
      appRendered = true;
      finishSplash({ fast: true });
      return;
    }
    finishSplash({ fast: true });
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
    // 로그인 전에 열려 있던 해시(#/team?team=… · #/store · #/records?match=…)는 그대로
    // 둔다 — 로그인 화면에서 돌아왔다고 사용자가 고른 화면을 잃지 않게.
    if (!window.location.hash || window.location.hash === '#/auth') replaceLocationHash('#/home');
    normalizeBootUrl();
    await render();
    setupServiceWorker();
    void openSharedMatch();
  } catch (error) {
    toast(error?.message || '로그인 후 정보를 불러오지 못했습니다.', { kind: 'error', ms: 4200 });
    renderAuth(root, { onSignedIn, inviteCode: activeInviteCode() });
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
