// 팀 탭: 팀 배너(이름·종목·엠블럼·직책), 초대코드, 팀원 티어·포지션 필터, 팀원 목록과 관리.
// 직책은 회장·부회장·주장·코치·서기·선수(0018). 운영진은 팀원의 직책·티어·포지션을,
// 선수는 자기 포지션만 고칠 수 있다. 팀 정보 수정은 회장·부회장만.

import { teams as teamsApi } from '../api.js';
import {
  state,
  loadTeams,
  loadMembers,
  currentTeam,
  myRole,
  canManage,
  canEditTeam,
  myMember,
} from '../store.js';
import { MODE_LABEL, PLAN_LABEL } from '../lib/format.js';
import {
  roleLabel,
  roleParticle,
  roleOf,
  roleBadgeTone,
  normalizeRole,
  roleChoicesFor,
  canRemoveMember,
  handsOverPresidency,
  sortMembersByRole,
} from '../lib/roles.js';
import {
  TIERS,
  SPORTS,
  tierOf,
  positionsFor,
  positionGroup,
  primaryPosition,
  sportOf,
  normalizeMode,
} from '../lib/positions.js';
import { h, crest, personAvatar, badge, button, icon, openSheet, confirmDialog, toast, section, list } from '../ui.js';
import { appHeader, teamSwitcher, renderScreen, iconButton, noTeamState } from './common.js';
import { openCreateTeam, openEditTeam, openJoinTeam } from './teamForms.js';

async function copyInvite(team) {
  const code = String(team.invite_code || '');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
    } else {
      const area = h('textarea', { class: 'offscreen' }, code);
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    toast('초대코드를 복사했습니다.', { kind: 'ok' });
  } catch {
    toast(`초대코드: ${code}`, { ms: 4000 });
  }
}

function inviteCard(team) {
  const code = String(team.invite_code || '');
  const grouped = `${code.slice(0, 3)} ${code.slice(3)}`.trim();
  return h(
    'div',
    { class: 'stack', style: { gap: '7px' } },
    h(
      'div',
      { class: 'invite' },
      h('span', { class: 'list-row-icon', style: { background: '#fff' } }, icon('key', { size: 17 })),
      h(
        'div',
        { class: 'invite-main' },
        h('span', { class: 'invite-label' }, '팀 초대코드'),
        h('span', { class: 'invite-code' }, grouped || '—'),
      ),
      button('복사', { kind: 'ghost', size: 'sm', iconName: 'copy', onClick: () => copyInvite(team) }),
    ),
    h('p', { class: 'invite-hint' }, '팀원은 홈의 ‘초대코드로 참여’에서 이 코드를 입력합니다.'),
  );
}

// 팀원 설정 시트: 직책(회장·부회장·주장·코치·서기·선수) + 티어 + 축구/풋살 포지션.
// selfOnly=true면 본인이 자기 포지션만 고치는 시트다(직책·티어는 운영진 몫).
function memberSheet(member, { team, onChanged, selfOnly = false }) {
  const teamMode = normalizeMode(team?.mode);
  const isSelf = member.user_id === state.profile?.id;
  const choices = selfOnly ? [] : roleChoicesFor(myRole(), member.role, { self: isSelf });
  const canPickRole = choices.some((choice) => !choice.disabled);
  const canRemove = !selfOnly && !isSelf && canRemoveMember(myRole(), member.role);
  let tier = tierOf(member.tier)?.value || null;
  let role = normalizeRole(member.role);
  let sport = teamMode;
  let soccer = member.position_soccer || null;
  let futsal = member.position_futsal || null;
  let saving = false;
  let saveButton = null;
  let sheet = null;

  function currentCode() {
    return sport === 'soccer' ? soccer : futsal;
  }

  function pick(code) {
    if (sport === 'soccer') soccer = soccer === code ? null : code;
    else futsal = futsal === code ? null : code;
  }

  async function save() {
    if (saving) return;
    saving = true;
    if (saveButton) saveButton.disabled = true;
    const roleChanged = role !== normalizeRole(member.role);
    try {
      if (roleChanged) {
        const handover = handsOverPresidency(myRole(), member.role, role);
        await teamsApi.setRole(state.teamId, member.user_id, role);
        toast(
          handover
            ? `${member.display_name}님에게 회장을 넘겼습니다. 이전 회장은 부회장이 됩니다.`
            : `${member.display_name}님 직책을 '${roleLabel(role)}'${roleParticle(roleLabel(role))} 바꿨습니다.`,
          { kind: 'ok', ms: 3400 },
        );
      }
      if (selfOnly) {
        await teamsApi.setMyPosition(state.teamId, { soccer, futsal });
        if (!roleChanged) toast('내 포지션을 저장했습니다.', { kind: 'ok' });
      } else {
        await teamsApi.setProfile(state.teamId, member.user_id, { tier, soccer, futsal });
        if (!roleChanged) toast('팀원 정보를 저장했습니다.', { kind: 'ok' });
      }
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4000 });
    } finally {
      saving = false;
      if (saveButton) saveButton.disabled = false;
    }
  }

  saveButton = button(selfOnly ? '포지션 저장' : '저장', { block: true, size: 'lg', onClick: () => save() });

  sheet = openSheet({
    title: member.display_name,
    subtitle: selfOnly
      ? '내 포지션 설정'
      : `${roleLabel(member.role)}${member.jersey_number != null ? ` · #${member.jersey_number}` : ''}`,
    footer: saveButton,
    render: (body) => {
      const tierRow = h('div', { class: 'tier-row' });
      const tierHint = h('p', { class: 'hint-box' });

      function drawTiers() {
        tierRow.replaceChildren(
          ...TIERS.map((option) =>
            h(
              'button',
              {
                class: `tier-chip${tier === option.value ? ' is-active' : ''}`,
                type: 'button',
                'aria-pressed': tier === option.value ? 'true' : 'false',
                onclick: () => {
                  tier = tier === option.value ? null : option.value;
                  drawTiers();
                },
              },
              h('b', null, option.label),
              h('span', null, option.name),
            ),
          ),
        );
        const picked = tierOf(tier);
        tierHint.textContent = picked
          ? `${picked.label} · ${picked.name} — ${picked.desc}`
          : '티어를 고르면 한 줄 기준이 표시됩니다. 고른 티어를 다시 누르면 미지정으로 돌아갑니다.';
      }
      drawTiers();

      // 직책: 고를 수 없는 값은 잠금 표시와 함께 흐리게 둔다(서버가 같은 규칙으로 재확인).
      const roleGrid = h('div', { class: 'role-grid' });
      const roleHint = h('p', { class: 'hint-box' });
      function drawRoles() {
        roleGrid.replaceChildren(
          ...choices.map((choice) =>
            h(
              'button',
              {
                class: `role-option${role === choice.value ? ' is-active' : ''}${choice.disabled ? ' is-locked' : ''}`,
                type: 'button',
                'aria-pressed': role === choice.value ? 'true' : 'false',
                disabled: choice.disabled,
                onclick: () => {
                  if (choice.disabled) return;
                  role = choice.value;
                  drawRoles();
                },
              },
              h(
                'span',
                { class: 'role-option-head' },
                h('span', { class: `badge badge-${roleBadgeTone(choice.value)}` }, choice.label),
                choice.disabled ? icon('lock', { size: 14, className: 'role-lock' }) : null,
                role === choice.value && !choice.disabled ? icon('check', { size: 15 }) : null,
              ),
              h('span', { class: 'role-option-desc' }, choice.desc),
            ),
          ),
        );
        const picked = roleOf(role);
        if (!canPickRole) {
          roleHint.textContent = `${
            isSelf ? '본인 직책' : '이 팀원의 직책'
          }을 바꾸려면 회장·부회장 권한이 필요합니다. 지금 직책: ${roleLabel(member.role)}.`;
        } else if (handsOverPresidency(myRole(), member.role, role)) {
          roleHint.textContent = `회장은 팀에 한 명입니다. 저장하면 ${member.display_name}님이 회장이 되고 지금 회장은 부회장이 됩니다.`;
        } else {
          roleHint.textContent = `${picked.label} — ${picked.desc}`;
        }
      }
      if (canPickRole) drawRoles();

      const sportSeg = h('div', { class: 'vote-seg', style: { gridTemplateColumns: '1fr 1fr' } });
      const posList = h('div', { class: 'pos-list' });

      function drawSports() {
        sportSeg.replaceChildren(
          ...['soccer', 'futsal'].map((value) => {
            const info = SPORTS[value];
            return h(
              'button',
              {
                class: `vote-btn${sport === value ? ' is-active vote-ok' : ''}`,
                type: 'button',
                'aria-pressed': sport === value ? 'true' : 'false',
                style: { height: '54px' },
                onclick: () => {
                  sport = value;
                  drawSports();
                  drawPositions();
                },
              },
              h('span', null, info.label),
              h('span', { class: 'sport-format' }, info.format),
            );
          }),
        );
      }

      function drawPositions() {
        const selected = currentCode();
        posList.replaceChildren(
          ...positionsFor(sport).map((option) => {
            const isOn = selected === option.code;
            return h(
              'button',
              {
                class: `pos-option${isOn ? ' is-active' : ''}`,
                type: 'button',
                'aria-pressed': isOn ? 'true' : 'false',
                onclick: () => {
                  pick(option.code);
                  drawPositions();
                },
              },
              h('span', { class: `pos-option-code ${positionGroup(sport, option.code) || ''}` }, option.code),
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

      drawSports();
      drawPositions();

      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          canPickRole
            ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, '직책'), roleGrid, roleHint)
            : h(
                'p',
                { class: 'hint-box' },
                selfOnly
                  ? `내 직책: ${roleLabel(member.role)}. 직책은 팀 화면에서 운영진이 바꿉니다.`
                  : `직책: ${roleLabel(member.role)}. 직책 변경은 회장·부회장만 할 수 있습니다.`,
              ),
          selfOnly
            ? h(
                'p',
                { class: 'hint-box' },
                `티어는 운영진이 설정합니다. 지금 티어: ${tierOf(tier)?.label || '미지정'}`,
              )
            : h(
                'div',
                { class: 'field' },
                h('span', { class: 'field-label' }, '티어'),
                tierRow,
                tierHint,
              ),
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, '포지션'),
            sportSeg,
            posList,
            h(
              'p',
              { class: 'hint-box' },
              '축구와 풋살 포지션은 따로 저장됩니다. 라인업 자동 배분에는 지금 종목의 포지션이 쓰입니다.',
            ),
          ),
          canRemove
            ? h(
                'div',
                { class: 'sheet-danger' },
                button('팀에서 내보내기', {
                  block: true,
                  kind: 'danger',
                  iconName: 'trash',
                  onClick: async () => {
                    const ok = await confirmDialog({
                      title: `${member.display_name}님을 내보낼까요?`,
                      message: '팀 기록은 남지만 이 사람은 더 이상 팀 일정·투표·라인업을 볼 수 없습니다.',
                      confirmLabel: '내보내기',
                      danger: true,
                    });
                    if (!ok) return;
                    try {
                      await teamsApi.removeMember(state.teamId, member.user_id);
                      toast('내보냈습니다.', { kind: 'ok' });
                      sheet?.close();
                      await onChanged?.();
                    } catch (error) {
                      toast(error.message, { kind: 'error', ms: 4000 });
                    }
                  },
                }),
              )
            : null,
        ),
      );
    },
  });

  return sheet;
}

function memberRow(member, { teamMode, manager, onChanged }) {
  const isMe = member.user_id === state.profile?.id;
  const tierInfo = tierOf(member.tier);
  const primary = primaryPosition(member, teamMode);
  const sportLabel = primary ? sportOf(primary.mode).label : null;
  const meta = [
    member.jersey_number != null ? `#${member.jersey_number}` : null,
    primary?.meta ? `${sportLabel} ${primary.meta.name}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const clickable = member.status === 'active' && (manager || isMe);
  const tag = clickable ? 'button' : 'div';
  return h(
    tag,
    {
      class: `member-row${member.status !== 'active' ? ' is-inactive' : ''}`,
      type: clickable ? 'button' : null,
      onclick: clickable
        ? () => memberSheet(member, { team: currentTeam(), onChanged, selfOnly: !manager })
        : null,
    },
    personAvatar(member, { size: 40 }),
    h(
      'div',
      { class: 'member-main' },
      h(
        'span',
        { class: 'member-name' },
        member.display_name,
        isMe ? h('span', { class: 'me-tag' }, '나') : null,
        badge(roleLabel(member.role), roleBadgeTone(member.role)),
      ),
      h('span', { class: 'member-meta' }, meta || '등번호 없음'),
    ),
    h(
      'div',
      { class: 'member-tags' },
      member.status !== 'active' ? badge('나감', 'muted') : null,
      tierInfo
        ? h('span', { class: `tier-badge t-${tierInfo.value}` }, tierInfo.label)
        : clickable
          ? h('span', { class: 'tier-badge is-empty' }, '티어')
          : null,
      primary
        ? h('span', { class: `pos-badge ${positionGroup(primary.mode, primary.code) || ''}` }, primary.code)
        : h('span', { class: 'pos-badge is-empty' }, clickable ? '포지션' : '미지정'),
      clickable ? icon('chevron', { size: 16, className: 'chev' }) : null,
    ),
  );
}

async function build(root, ctx) {
  const team = currentTeam();
  const crew = canEditTeam();
  const header = appHeader({
    title: '팀',
    subtitle: team ? `${team.name} · ${MODE_LABEL[team.mode] || team.mode}` : '팀을 만들거나 참여하세요',
    right: [
      team && crew
        ? iconButton('edit', '팀 수정', () => openEditTeam(team, { onDone: () => ctx.render() }))
        : null,
      iconButton('plus', '팀 만들기', () => openCreateTeam({ onDone: () => ctx.render() })),
      iconButton('refresh', '새로고침', () => ctx.render()),
    ],
  });
  const content = h('div', { class: 'content' });
  const screen = h('div', { class: 'screen' }, header, content);

  if (!state.teams.length) {
    content.appendChild(
      noTeamState({
        iconName: 'team',
        title: '아직 팀이 없습니다',
        body: '팀을 만들면 6자리 초대코드가 생기고, 팀원은 그 코드로 합류합니다.',
        onDone: () => ctx.render(),
      }),
    );
    return screen;
  }

  content.appendChild(teamSwitcher(() => ctx.render()));
  await loadMembers(team.id);
  const manager = canManage();
  const role = myRole();
  const active = state.members.filter((member) => member.status === 'active');

  content.appendChild(
    h(
      'div',
      { class: 'team-banner' },
      crest(team.name, { size: 56, logoUrl: team.logo_url, color: team.crest_color }),
      h(
        'div',
        { class: 'team-banner-main' },
        h('h2', { class: 'team-banner-name' }, team.name),
        h(
          'div',
          { class: 'team-banner-tags' },
          badge(MODE_LABEL[team.mode] || team.mode),
          badge(`${PLAN_LABEL[team.plan] || team.plan || '무료'} 플랜`),
          role ? badge(roleLabel(role), roleBadgeTone(role)) : null,
        ),
        crew
          ? h(
              'button',
              {
                class: 'team-banner-edit',
                type: 'button',
                onclick: () => openEditTeam(team, { onDone: () => ctx.render() }),
              },
              icon('edit', { size: 14 }),
              '팀 수정',
            )
          : null,
      ),
      h('div', { class: 'team-banner-count' }, h('span', null, '팀원'), h('b', null, `${active.length}명`)),
    ),
  );

  content.appendChild(inviteCard(team));

  let filter = 'ALL';
  const chipRow = h('div', { class: 'chip-row' });
  const listHolder = h('div', { class: 'list' });

  function tierOfMember(member) {
    return tierOf(member.tier)?.value || null;
  }

  function drawChips() {
    const pools = { ALL: active.length, NONE: active.filter((member) => !tierOfMember(member)).length };
    for (const option of TIERS) {
      pools[option.value] = active.filter((member) => tierOfMember(member) === option.value).length;
    }
    const entries = [
      ['ALL', '전체'],
      ...TIERS.map((option) => [option.value, option.label]),
      ['NONE', '미지정'],
    ];
    chipRow.replaceChildren(
      ...entries.map(([value, label]) =>
        h(
          'button',
          {
            class: `chip${filter === value ? ' is-active' : ''}`,
            type: 'button',
            onclick: () => {
              filter = value;
              drawChips();
              drawList();
            },
          },
          label,
          h('span', { class: 'chip-count' }, String(pools[value] || 0)),
        ),
      ),
    );
  }

  function drawList() {
    const rows = state.members.filter((member) => {
      if (filter === 'ALL') return true;
      if (member.status !== 'active') return false;
      if (filter === 'NONE') return !tierOfMember(member);
      return tierOfMember(member) === filter;
    });
    const emptyLabel =
      filter === 'ALL' ? '팀원이 없습니다.' : filter === 'NONE' ? '티어가 미지정인 팀원이 없습니다.' : '이 티어인 팀원이 없습니다.';
    listHolder.replaceChildren(
      ...(rows.length
        ? sortMembersByRole(rows).map((member) =>
            memberRow(member, {
              teamMode: team.mode,
              manager,
              onChanged: async () => {
                await loadMembers(team.id);
                drawChips();
                drawList();
              },
            }),
          )
        : [h('p', { class: 'muted small pad' }, emptyLabel)]),
    );
  }

  drawChips();
  drawList();

  content.appendChild(
    section(
      `팀원 ${active.length}명`,
      manager ? h('span', { class: 'section-note' }, '팀원을 눌러 직책·티어·포지션 변경') : null,
      chipRow,
      listHolder,
    ),
  );

  const my = myMember();
  const otherPresidents = active.filter(
    (member) => normalizeRole(member.role) === 'president' && member.user_id !== state.profile?.id,
  );
  const leaveBlocked = normalizeRole(my?.role) === 'president' && otherPresidents.length === 0;

  content.appendChild(
    section(
      '팀 관리',
      null,
      list([
        {
          iconName: 'key',
          title: '다른 팀 참여',
          sub: '초대코드로 팀을 추가할 수 있습니다.',
          onClick: () => openJoinTeam({ onDone: () => ctx.render() }),
        },
        {
          iconName: 'logout',
          tone: 'red',
          title: '팀 나가기',
          sub: leaveBlocked
            ? '회장이 한 명뿐이라 바로 나갈 수 없습니다. 다른 팀원에게 회장을 넘긴 뒤 나가 주세요.'
            : '기록은 팀에 남고, 이후 일정·투표에서 빠집니다.',
          onClick: leaveBlocked
            ? null
            : async () => {
                const ok = await confirmDialog({
                  title: `‘${team.name}’ 팀에서 나갈까요?`,
                  message: '되돌리려면 초대코드로 다시 참여해야 합니다.',
                  confirmLabel: '나가기',
                  danger: true,
                });
                if (!ok) return;
                try {
                  await teamsApi.leave(team.id);
                  await loadTeams();
                  toast('팀에서 나왔습니다.', { kind: 'ok' });
                  ctx.render();
                } catch (error) {
                  toast(error.message, { kind: 'error', ms: 4000 });
                }
              },
        },
      ]),
    ),
  );

  content.appendChild(
    h(
      'p',
      { class: 'foot-note' },
      '직책은 회장·부회장·주장·코치·서기·선수 순으로 표시됩니다. 운영진은 팀원을 눌러 직책·티어·포지션을 바꾸거나 내보낼 수 있고, 팀 이름·종목·엠블럼은 회장·부회장이 팀 수정에서 고칩니다.',
    ),
  );

  return screen;
}

export async function renderTeam(root, ctx) {
  root.classList.remove('auth-screen');
  await renderScreen(root, ctx, () => build(root, ctx));
}
