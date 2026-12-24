// 팀 가입 전체 화면 2단계 마법사 (web-0.20.6).
//
// 초대코드 확인(시트) 뒤에 화면 전체를 한 단계씩 넘긴다.
//   Step 1 — 내 포지션 선택: GK / DF / MF / FW 큰 카드 + 세부 포지션 선택(설명 포함)
//   Step 2 — 내 티어 선택  : 1티어~6티어 큰 카드(플랩식 등급명·실력 기준·색 배지)
// 상단: < 이전 단계 · 진행 표시(1/2, 2/2) · 건너뛰기(나중에 설정)
// 완료 시: join_team_with_code_position(코드, 포지션) → set_my_initial_tier(0039, 티어)
//   · 0039 전 서버(함수 없음)면 가입은 그대로 두고 "티어만 나중에" 안내를 띄운다(조용히 실패하지 않음).
//   · 끝나면 replaceRoute('#/home') — 히스토리를 쌓지 않는다(PR #134 규칙).

import { h, mount, icon, toast, replaceRoute, crest } from '../ui.js';
import { teams as teamsApi } from '../api.js';
import { loadTeams, selectTeam } from '../store.js';
import { isMissingFunction } from '../lib/schemaFallback.js';
import { positionsFor, positionOf, positionGroup, sportOf, normalizeMode } from '../lib/positions.js';
import { TIERS, UNKNOWN_TIER } from '../lib/tiers.js';
import {
  BROAD_GROUPS,
  buildJoinRequest,
  canAdvance,
  chooseDetail,
  chooseGroup,
  chooseTier,
  createJoinWizard,
  joinStepMeta,
  nextJoinStep,
  prevJoinStep,
} from '../lib/onboarding.js';

function tierDisabledText(tier) {
  return `${tier.label} ${tier.grade} — ${tier.standard}`;
}

/** Step 1에서 고른 넓은 포지션(GK/DF/MF/FW)에 속한 세부 포지션 목록. */
export function detailsForGroup(mode, group) {
  if (!group) return [];
  return positionsFor(mode).filter((position) => positionGroup(mode, position.code) === group);
}

export function openJoinWizard({ code, team, onDone = null, onCancel = null } = {}) {
  const root = document.getElementById('app');
  const tabbar = document.getElementById('tabbar');
  if (tabbar) tabbar.hidden = true;
  if (!root) return null;

  const mode = normalizeMode(team?.mode);
  const sport = sportOf(mode);
  let state = createJoinWizard({ code, team, mode });
  let busy = false;

  const topHost = h('div', { class: 'wizard-top' });
  const barHost = h('div', { class: 'wizard-bar', 'aria-hidden': 'true' });
  const body = h('div', { class: 'wizard-body' });
  const errorBox = h('p', { class: 'form-error wizard-error', role: 'alert', hidden: true });
  const footer = h('div', { class: 'wizard-footer' });
  const page = h(
    'div',
    { class: 'screen wizard-page' },
    h('div', { class: 'wizard-inner' }, topHost, barHost, body, errorBox, footer),
  );

  function showError(message) {
    errorBox.textContent = message || '';
    errorBox.hidden = !message;
  }

  function cancel() {
    if (busy) return;
    if (tabbar) tabbar.hidden = false;
    (onCancel || onDone || (() => {}))(null);
  }

  function goBack() {
    if (busy) return;
    if (state.step === 'tier') {
      state = prevJoinStep(state);
      showError('');
      paint();
      return;
    }
    cancel();
  }

  function skip() {
    if (busy) return;
    showError('');
    if (state.step === 'position') {
      state = nextJoinStep(state, { skip: true });
      paint();
      return;
    }
    // Step 2 건너뛰기 = 티어 없이 가입 완료
    void submit({ tier: null });
  }

  async function submit({ tier = state.tier } = {}) {
    if (busy) return;
    const request = buildJoinRequest({ ...state, tier });
    busy = true;
    showError('');
    paint();
    try {
      const joinedId = await teamsApi.joinWithPosition(request.code, request.position);
      const teamId = request.teamId || joinedId;
      let note = '';
      if (request.tier) {
        try {
          await teamsApi.setMyInitialTier(teamId, request.tier);
        } catch (error) {
          const text = `${error?.message || ''} ${JSON.stringify(error?.body || {})}`;
          if (isMissingFunction(error, 'set_my_initial_tier')) {
            note = '티어 저장은 서버 준비(0039) 후에 열려요. 가입은 완료됐고 운영진이 티어를 정할 수 있어요.';
          } else if (/tier already set/i.test(text)) {
            note = '이미 정해진 티어가 있어 그대로 두었어요.';
          } else {
            throw error;
          }
        }
      }
      await loadTeams();
      selectTeam(teamId);
      toast(
        note ? `팀에 참여했습니다. ${note}` : '팀에 참여했습니다. 내 조끼 색과 일정은 홈에서 볼 수 있어요.',
        { kind: note ? 'info' : 'ok', ms: note ? 5600 : 3200 },
      );
      replaceRoute('#/home');
      onDone?.(teamId);
    } catch (error) {
      showError(error?.message || '팀에 참여하지 못했습니다.');
      busy = false;
      paint();
    }
  }

  function teamChip() {
    if (!team) return null;
    return h(
      'div',
      { class: 'join-team-card wizard-team' },
      crest(team.name || '팀', { size: 40 }),
      h(
        'div',
        { class: 'join-team-main' },
        h('span', { class: 'join-team-name' }, team.name || '팀'),
        h('span', { class: 'join-team-sub' }, `${sport.label}(${sport.format}) · 팀원 ${team.member_count ?? 0}명`),
      ),
      h('span', { class: 'board-tag t-open' }, '가입 중'),
    );
  }

  function positionStep() {
    const groupMeta = BROAD_GROUPS.find((item) => item.key === state.group) || null;
    const details = detailsForGroup(mode, state.group);
    const picked = state.detail ? positionOf(mode, state.detail) : null;
    const groupCards = h(
      'div',
      { class: 'wiz-groups', role: 'group', 'aria-label': '넓은 포지션' },
      ...BROAD_GROUPS.map((group) =>
        h(
          'button',
          {
            class: `wiz-group g-${group.key.toLowerCase()}${state.group === group.key ? ' is-active' : ''}`,
            type: 'button',
            'aria-pressed': state.group === group.key ? 'true' : 'false',
            dataset: { group: group.key },
            onclick: () => {
              state = chooseGroup(state, group.key);
              const options = detailsForGroup(mode, state.group);
              // 세부 포지션이 하나뿐이면(풋살 4개·축구 GK) 바로 골라 둔다.
              if (state.group && options.length === 1) state = { ...state, detail: options[0].code };
              showError('');
              paint();
            },
          },
          h('span', { class: 'wiz-group-code' }, group.code),
          h('b', { class: 'wiz-group-label' }, group.label),
          h('span', { class: 'wiz-group-desc' }, group.desc),
        ),
      ),
    );
    const detailBlock = state.group
      ? h(
          'section',
          { class: 'wiz-details-block' },
          h(
            'div',
            { class: 'wiz-details-head' },
            h('span', { class: 'field-label' }, `세부 포지션 · ${groupMeta?.label || ''}`),
            h('span', { class: 'section-note' }, `${details.length}개`),
          ),
          h(
            'div',
            { class: 'wiz-details', role: 'group', 'aria-label': '세부 포지션' },
            ...details.map((position) =>
              h(
                'button',
                {
                  class: `wiz-detail${state.detail === position.code ? ' is-active' : ''} pos-${state.group.toLowerCase()}`,
                  type: 'button',
                  'aria-pressed': state.detail === position.code ? 'true' : 'false',
                  dataset: { detail: position.code },
                  onclick: () => {
                    state = chooseDetail(state, position.code);
                    showError('');
                    paint();
                  },
                },
                h('b', null, position.name),
                h('span', null, position.code),
              ),
            ),
          ),
          h(
            'p',
            { class: `ux-pos-desc wizard-pos-desc${picked ? '' : ' is-empty'}` },
            picked ? `${picked.code} ${picked.name} — ${picked.desc}` : '세부 포지션을 골라 주세요.',
          ),
        )
      : h('p', { class: 'wizard-hint' }, '넓은 포지션을 먼저 고르면 세부 포지션이 여기에 나와요.');

    return h(
      'div',
      { class: 'stack wizard-step' },
      teamChip(),
      h(
        'div',
        { class: 'wizard-head' },
        h('h2', { class: 'wizard-title' }, '내 포지션을 골라 주세요'),
        h('p', { class: 'wizard-sub' }, '라인업 자동 배분과 전술판에 바로 쓰여요. 나중에 팀 화면에서 바꿀 수 있어요.'),
      ),
      groupCards,
      detailBlock,
    );
  }

  function tierStep() {
    return h(
      'div',
      { class: 'stack wizard-step' },
      teamChip(),
      h(
        'div',
        { class: 'wizard-head' },
        h('h2', { class: 'wizard-title' }, '내 티어를 골라 주세요'),
        h(
          'p',
          { class: 'wizard-sub' },
          '플랩풋볼식 6단계 실력 기준이에요. 자체전 팀을 짤 때 티어 밸런스에 쓰여요. 모르면 [건너뛰기]로 나중에 맡겨도 돼요.',
        ),
      ),
      h(
        'div',
        { class: 'wiz-tiers', role: 'group', 'aria-label': '내 티어' },
        ...TIERS.map((tier) =>
          h(
            'button',
            {
              class: `wiz-tier t-${tier.value}${state.tier === tier.value ? ' is-active' : ''}`,
              type: 'button',
              'aria-pressed': state.tier === tier.value ? 'true' : 'false',
              'aria-label': tierDisabledText(tier),
              dataset: { tier: tier.value },
              onclick: () => {
                state = chooseTier(state, tier.value);
                showError('');
                paint();
              },
            },
            h(
              'span',
              { class: 'wiz-tier-top' },
              h('span', { class: `tier-badge t-${tier.value}` }, tier.label),
              h('b', { class: 'wiz-tier-grade' }, tier.grade),
              h('span', { class: 'wiz-tier-name' }, tier.name),
            ),
            h('span', { class: 'wiz-tier-desc' }, tier.standard),
            h('span', { class: 'wiz-tier-check' }, icon('check', { size: 16, strokeWidth: 3 })),
          ),
        ),
      ),
      h(
        'p',
        { class: `wizard-tier-note${state.tier ? '' : ' is-empty'}` },
        state.tier
          ? `${TIERS.find((tier) => tier.value === state.tier)?.label} — ${TIERS.find((tier) => tier.value === state.tier)?.desc}`
          : `${UNKNOWN_TIER.desc}`,
      ),
    );
  }

  function paint() {
    const meta = joinStepMeta(state.step);
    topHost.replaceChildren(
      h(
        'button',
        {
          class: 'av-back wizard-back',
          type: 'button',
          'aria-label': state.step === 'tier' ? '이전 단계' : '팀 가입 취소',
          disabled: busy,
          onclick: goBack,
        },
        icon('back', { size: 20 }),
      ),
      h(
        'div',
        { class: 'wizard-top-main' },
        h('span', { class: 'wizard-progress' }, meta.progress),
        h('h1', { class: 'wizard-step-title' }, meta.title),
      ),
      h(
        'button',
        {
          class: 'link-btn wizard-skip',
          type: 'button',
          disabled: busy,
          onclick: skip,
        },
        '건너뛰기',
      ),
    );
    barHost.replaceChildren(
      h('span', {
        class: 'wizard-bar-fill',
        style: { width: state.step === 'tier' ? '100%' : '50%' },
      }),
    );
    body.replaceChildren(state.step === 'tier' ? tierStep() : positionStep());

    const next = h(
      'button',
      {
        class: 'btn btn-primary btn-lg btn-block wizard-next',
        type: 'button',
        disabled: busy || !canAdvance(state),
        onclick: () => {
          if (busy) return;
          if (state.step === 'position') {
            state = nextJoinStep(state);
            showError('');
            paint();
            window.scrollTo({ top: 0, behavior: 'auto' });
            return;
          }
          void submit();
        },
      },
      busy ? '저장 중…' : meta.cta,
    );
    footer.replaceChildren(next);
  }

  paint();
  mount(root, page);
  return { root: page, state: () => state };
}
