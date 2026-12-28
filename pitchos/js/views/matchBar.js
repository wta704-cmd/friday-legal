// 하단 탭바 바로 위 '현재 매치 보기' 플로팅 바 + 앱 진입 시 '오늘의 팀' 자동 팝업.
//
// 활성 매치(킥오프 10분 전 ~ 2시간 뒤 · lib/activeMatch.js)에 자체전 팀 편성이
// 저장돼 있으면
//   · 앱에 들어올 때(또는 활성 시간이 되면) '오늘의 팀' 바텀시트를 한 번 자동으로 띄운다.
//     사용자가 닫으면 같은 경기는 localStorage(`jokbal:seenTeamPopup:<matchId>`)에
//     기록돼 다시 자동으로 뜨지 않는다.
//   · 팝업을 닫아도 경기 시간 동안은 하단 탭바 위에 미니 플레이어 같은 플로팅 바를
//     띄운다 — 내 팀 조끼 색 점 · 팀 이름(또는 '자체전 팀 확인') · 경기 시간/구장 ·
//     '현재 매치 보기 →'. 탭하면 '오늘의 팀' 팝업을 언제든 다시 연다.
//   · 경기 시간이 지나면 바도 자동으로 사라진다(30초마다 다시 계산).
//
// 화면 조각은 app.js가 부르는 refreshMatchBar()와 #match-bar 호스트만 쓴다.

import { state, loadMatches } from '../store.js';
import { h, mount } from '../ui.js';
import { floatingBarModel, pickActiveMatch, shouldAutoOpenTeamPopup } from '../lib/activeMatch.js';
import { loadPreRsvps, openTodayTeamsSheet } from './home.js';

const TICK_MS = 30_000;
const BAR_ID = 'match-bar';

let ctxRef = null;
let timer = null;
let refreshing = false;
let pendingRefresh = false;
let renderedKey = '';
let autoOpening = false;
// 자동으로 경기 목록을 한 번 읽어 본 팀 — 경기가 없는 팀에서 30초마다 다시 읽지 않게.
let autoLoadedTeamId = null;
// 이번 세션에 자동으로 연 경기 id — localStorage를 못 쓰는 환경에서도 1회만 뜨게.
const autoOpened = new Set();

function hostEl() {
  return typeof document === 'undefined' ? null : document.getElementById(BAR_ID);
}

function hideBar() {
  const host = hostEl();
  if (host && !host.hidden) {
    host.hidden = true;
    host.replaceChildren();
  }
  renderedKey = '';
  if (typeof document !== 'undefined') document.body?.classList.remove('has-match-bar');
}

function anyOverlayOpen() {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('.sheet-overlay:not(.closing), .modal-overlay:not(.closing)'));
}

function currentMatch(matchId) {
  return (state.matches || []).find((match) => match.id === matchId) || null;
}

/** 플로팅 바 한 줄 — 내 팀 조끼 색 점 · 팀 이름 · 시간/구장 · '현재 매치 보기 →'. */
function barNode(model, onTap) {
  const dot = model.hasTeam
    ? h('span', {
        class: 'match-bar-dot',
        style: { background: model.teamColor || '#94a3b8' },
        'aria-hidden': 'true',
      })
    : h('span', { class: 'match-bar-dot is-none', 'aria-hidden': 'true' }, '자체전');
  return h(
    'button',
    {
      class: `match-bar-btn${model.hasTeam ? ' has-team' : ' is-none'}`,
      type: 'button',
      'aria-label': `${model.lead} · ${model.subtitle} · 현재 매치 보기`,
      onclick: onTap,
    },
    dot,
    h(
      'span',
      { class: 'match-bar-text' },
      h('b', { class: 'match-bar-lead' }, model.lead),
      h('span', { class: 'match-bar-sub' }, model.subtitle),
    ),
    h('span', { class: 'match-bar-cta' }, model.cta),
  );
}

/**
 * 활성 매치를 다시 계산해 플로팅 바를 갱신하고, 아직 닫지 않은 경기면 '오늘의 팀'
 * 팝업을 자동으로 띄운다. 앱이 화면을 그린 뒤·탭이 바뀔 때·30초마다·로그인 직후 부른다.
 * @param {{ autoOpen?: boolean, reload?: boolean }} [options]
 *   autoOpen — 자동 팝업 허용(기본 true). 팝업을 열고 닫은 뒤 갱신할 때는 false.
 *   reload   — 경기 목록을 서버에서 다시 읽는다.
 */
export async function refreshMatchBar({ autoOpen = true, reload = false } = {}) {
  if (refreshing) {
    pendingRefresh = true;
    return;
  }
  if (!state.profile || !state.teamId) {
    hideBar();
    return;
  }
  refreshing = true;
  try {
    if (reload || (!state.matches.length && autoLoadedTeamId !== state.teamId)) {
      autoLoadedTeamId = state.teamId;
      await loadMatches(state.teamId).catch(() => []);
    }
    const now = Date.now();
    const match = pickActiveMatch(state.matches, now);
    if (!match) {
      hideBar();
      return;
    }
    const preRows = await loadPreRsvps(match.id).catch(() => []);
    const model = floatingBarModel({ match, now, userId: state.profile?.id, preRows });
    if (!model) {
      hideBar();
      return;
    }

    const host = hostEl();
    if (host) {
      const key = [model.matchId, model.lead, model.teamColor || '', model.subtitle].join('|');
      if (host.hidden || key !== renderedKey) {
        renderedKey = key;
        mount(
          host,
          barNode(model, () => {
            // '오늘의 팀' 팝업이 이미 열려 있으면(팝업 위로 띄워 둔 바) 같은 팝업을 또 열지 않는다.
            if (typeof document !== 'undefined' && document.body?.classList.contains('today-teams-open')) return;
            const fresh = currentMatch(model.matchId) || match;
            void openTodayTeamsSheet(fresh, ctxRef, {
              onChanged: () => {
                void refreshMatchBar({ autoOpen: false });
              },
            });
          }),
        );
        host.hidden = false;
      }
      if (typeof document !== 'undefined') document.body?.classList.add('has-match-bar');
    }

    // 자동 팝업: 앱 진입(또는 활성 시간이 된 순간)에 1회. 사용자가 닫으면 같은 경기는
    // 다시 자동으로 뜨지 않는다. 다른 시트(공유 딥링크·경기 상세 등)가 떠 있으면
    // 그 시트를 방해하지 않도록 미루고, 다음 갱신 때 다시 본다.
    const tabbarHidden = Boolean(document.getElementById('tabbar')?.hidden);
    if (
      autoOpen &&
      !autoOpening &&
      !autoOpened.has(match.id) &&
      !tabbarHidden &&
      !anyOverlayOpen() &&
      shouldAutoOpenTeamPopup({ match, now })
    ) {
      autoOpening = true;
      autoOpened.add(match.id);
      try {
        await openTodayTeamsSheet(match, ctxRef, {
          onChanged: () => {
            void refreshMatchBar({ autoOpen: false });
          },
        });
      } finally {
        autoOpening = false;
      }
    }
  } finally {
    refreshing = false;
    if (pendingRefresh) {
      pendingRefresh = false;
      void refreshMatchBar({ autoOpen });
    }
  }
}

/** 앱 셸(app.js)이 로그인 단계에서 한 번 부른다 — 30초마다 활성 매치를 다시 본다. */
export function setupMatchBar(ctx) {
  ctxRef = ctx;
  if (timer === null && typeof window !== 'undefined') {
    timer = window.setInterval(() => {
      void refreshMatchBar({ autoOpen: true });
    }, TICK_MS);
  }
}

/** 로그아웃·팀 전환 등 세션이 바뀌면 바와 세션 기억을 비운다. */
export function resetMatchBar({ clearTimer = false } = {}) {
  hideBar();
  autoOpened.clear();
  autoLoadedTeamId = null;
  if (clearTimer && timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
}
