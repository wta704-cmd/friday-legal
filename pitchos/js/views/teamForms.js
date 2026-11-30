// 팀 만들기 / 초대코드 참여 — 홈·팀·팀 전환 시트에서 함께 쓰는 바텀시트.
//
// 팀 만들기: 관리자가 종목(축구 11인제 / 풋살 5인제)을 분명히 고른다.
// 초대코드 참여: 코드로 팀을 먼저 확인한 뒤, 그 팀 종목에 맞는 포지션을 골라
// 합류한다(초보자용 설명 포함, 선택 사항).

import { teams as teamsApi } from '../api.js';
import { loadTeams, selectTeam } from '../store.js';
import { positionsFor, positionGroup, sportOf, normalizeMode } from '../lib/positions.js';
import { h, input, button, openSheet, toast, icon, crest } from '../ui.js';

const MODES = [
  { value: 'futsal', label: '풋살', format: '5인제', hint: '40×20m · 5:5' },
  { value: 'soccer', label: '축구', format: '11인제', hint: '105×68m · 11:11' },
];

export function openCreateTeam({ onDone } = {}) {
  const name = input({
    label: '팀 이름',
    placeholder: '예: 강남 FC',
    maxlength: 30,
    hint: '1~30자. 팀 목록과 초대 화면에 표시됩니다.',
    required: true,
  });

  let mode = 'futsal';
  const modeRow = h('div', { class: 'vote-seg', style: { gridTemplateColumns: '1fr 1fr' } });
  const modeSummary = h('p', { class: 'hint-box' });

  function drawModes() {
    modeRow.replaceChildren(
      ...MODES.map((option) =>
        h(
          'button',
          {
            class: `vote-btn${mode === option.value ? ' is-active vote-ok' : ''}`,
            type: 'button',
            'aria-pressed': mode === option.value ? 'true' : 'false',
            style: { height: '64px' },
            onclick: () => {
              mode = option.value;
              drawModes();
            },
          },
          h('span', { class: 'sport-choice-label' }, option.label),
          h('span', { class: 'sport-format' }, option.format),
          h('span', { class: 'sport-choice-hint' }, option.hint),
        ),
      ),
    );
    const sport = sportOf(mode);
    const lineup = mode === 'soccer' ? 11 : 5;
    modeSummary.textContent = `${sport.label}(${sport.format})로 만듭니다. 라인업 ${lineup}명, 속도 기준과 포지션 목록도 ${sport.label}에 맞춰집니다.`;
  }
  drawModes();

  const sheet = openSheet({
    title: '팀 만들기',
    subtitle: '만든 사람이 팀장이 되고 6자리 초대코드가 생깁니다.',
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          name.el,
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, '종목'),
            modeRow,
            modeSummary,
          ),
          h(
            'p',
            { class: 'hint-box' },
            '종목에 따라 라인업 인원(풋살 5명 / 축구 11명)·속도 기준·포지션 목록이 정해집니다. 팀원은 참여할 때 자기 포지션을 고를 수 있어요.',
          ),
          button('팀 만들기', {
            block: true,
            size: 'lg',
            iconName: 'plus',
            onClick: async (event) => {
              const target = event.currentTarget;
              const value = name.value.trim();
              if (!value) {
                toast('팀 이름을 입력해 주세요.', { kind: 'error' });
                return;
              }
              target.disabled = true;
              try {
                const teamId = await teamsApi.create(value, mode);
                await loadTeams();
                selectTeam(teamId);
                toast('팀을 만들었습니다.', { kind: 'ok' });
                sheet.close();
                onDone?.(teamId);
              } catch (error) {
                toast(error.message, { kind: 'error', ms: 4000 });
              } finally {
                target.disabled = false;
              }
            },
          }),
        ),
      );
    },
  });
  return sheet;
}

export function openJoinTeam({ onDone } = {}) {
  const code = input({
    label: '초대코드 6자리',
    placeholder: 'ABC123',
    maxlength: 6,
    inputmode: 'text',
    autocomplete: 'off',
    hint: '팀장에게 받은 코드를 입력하세요. 대소문자는 구분하지 않습니다.',
    required: true,
  });
  code.input.classList.add('code-input');
  code.input.addEventListener('input', () => {
    code.input.value = code.input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  });

  const state = { team: null, picked: null, loading: false, joining: false };

  const errorLine = h('p', { class: 'hint-box board-join-error', hidden: true });
  const codeSection = h('div', { class: 'stack' });
  const teamSection = h('div', { class: 'stack', hidden: true });
  let sheet = null;

  function showError(message) {
    errorLine.textContent = message;
    errorLine.hidden = !message;
  }

  const lookupButton = button('팀 확인', {
    block: true,
    size: 'lg',
    iconName: 'search',
    onClick: async () => {
      const value = code.value.trim().toUpperCase();
      if (value.length !== 6) {
        showError('초대코드는 6자리입니다.');
        return;
      }
      showError('');
      lookupButton.disabled = true;
      try {
        const team = await teamsApi.preview(value);
        if (!team) {
          showError('초대코드에 맞는 팀을 찾지 못했습니다.');
          return;
        }
        state.team = team;
        state.picked = null;
        drawTeam();
      } catch (error) {
        showError(error.message);
      } finally {
        lookupButton.disabled = false;
      }
    },
  });

  codeSection.append(
    h('div', { class: 'empty-icon', style: { margin: '2px auto 0' } }, icon('key', { size: 24 })),
    code.el,
    errorLine,
    lookupButton,
    h('p', { class: 'hint-box' }, '확인을 누르면 팀 이름과 종목을 먼저 보여 드립니다. 포지션은 그다음에 고를 수 있어요.'),
  );

  function drawTeam() {
    const team = state.team;
    const mode = normalizeMode(team.mode);
    const sport = sportOf(mode);
    const positions = positionsFor(mode);

    const positionList = h('div', { class: 'pos-list' });
    const joinButton = button(team.already_member ? '팀 열기' : '이 포지션으로 참여하기', {
      block: true,
      size: 'lg',
      iconName: team.already_member ? 'arrowRight' : 'check',
      onClick: async () => {
        if (team.already_member) {
          selectTeam(team.team_id);
          sheet?.close();
          onDone?.(team.team_id);
          return;
        }
        if (state.joining) return;
        state.joining = true;
        joinButton.disabled = true;
        try {
          await teamsApi.joinWithPosition(code.value.trim().toUpperCase(), {
            soccer: mode === 'soccer' ? state.picked : null,
            futsal: mode === 'futsal' ? state.picked : null,
          });
          await loadTeams();
          selectTeam(team.team_id);
          const picked = positions.find((position) => position.code === state.picked);
          toast(picked ? `${picked.name}(으)로 참여했습니다.` : '팀에 참여했습니다.', { kind: 'ok' });
          sheet?.close();
          onDone?.(team.team_id);
        } catch (error) {
          showError(error.message);
        } finally {
          state.joining = false;
          joinButton.disabled = false;
        }
      },
    });

    function drawPositions() {
      positionList.replaceChildren(
        ...positions.map((option) => {
          const isOn = state.picked === option.code;
          return h(
            'button',
            {
              class: `pos-option${isOn ? ' is-active' : ''}`,
              type: 'button',
              'aria-pressed': isOn ? 'true' : 'false',
              onclick: () => {
                state.picked = isOn ? null : option.code;
                drawPositions();
              },
            },
            h('span', { class: `pos-option-code ${positionGroup(mode, option.code) || ''}` }, option.code),
            h(
              'span',
              { class: 'pos-option-main' },
              h('span', { class: 'pos-option-name' }, option.name),
              h('span', { class: 'pos-option-desc' }, option.desc),
            ),
            isOn ? icon('check', { size: 17, className: 'pos-option-check' }) : null,
          );
        }),
      );
    }
    drawPositions();

    teamSection.replaceChildren(
      h(
        'div',
        { class: 'join-team-card' },
        crest(team.name, { size: 44 }),
        h(
          'div',
          { class: 'join-team-main' },
          h('span', { class: 'join-team-name' }, team.name),
          h(
            'span',
            { class: 'join-team-sub' },
            `${sport.label}(${sport.format}) · 팀원 ${team.member_count}명`,
          ),
        ),
        team.already_member ? h('span', { class: 'board-tag t-open' }, '참여 중') : null,
      ),
      team.already_member
        ? h('p', { class: 'hint-box' }, '이미 이 팀의 팀원입니다. 팀을 열어 포지션을 바꿀 수 있어요.')
        : h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, `내 포지션 · ${sport.label}`),
            positionList,
            h(
              'p',
              { class: 'hint-box' },
              '선택 사항입니다. 고르면 라인업 자동 배분과 전술판에 바로 쓰이고, 나중에 팀 화면에서 바꿀 수 있어요.',
            ),
          ),
      errorLine,
      joinButton,
      h(
        'button',
        {
          class: 'link-btn',
          type: 'button',
          onclick: () => {
            teamSection.hidden = true;
            codeSection.hidden = false;
            showError('');
          },
        },
        '다른 초대코드 입력',
      ),
    );
    codeSection.hidden = true;
    teamSection.hidden = false;
  }

  sheet = openSheet({
    title: '초대코드로 참여',
    subtitle: '팀을 확인하고 내 포지션을 골라 합류합니다.',
    render: (body) => {
      body.appendChild(h('div', { class: 'stack' }, codeSection, teamSection));
    },
  });
  return sheet;
}
