// 팀 탭: 팀 배너(이름·종목·엠블럼·직책), 초대코드, 팀원 티어·포지션 필터, 팀원 목록과 관리.
// 직책은 회장·부회장·주장·코치·서기·선수(0018). 운영진은 팀원의 직책·티어·포지션을,
// 선수는 자기 포지션만 고칠 수 있다. 팀 정보 수정은 회장·부회장만.

import { teams as teamsApi, matches as matchesApi, pitches as pitchesApi, venues as venuesApi } from '../api.js';
import {
  state,
  loadTeams,
  loadMembers,
  currentTeam,
  loadMatches,
  myRole,
  canManage,
  canEditTeam,
  myMember,
} from '../store.js';
import * as fmt from '../lib/format.js';
import { MODE_LABEL, PLAN_LABEL } from '../lib/format.js';
import { ageFromBirthYear, monthlyAttendance } from '../lib/attendance.js';
import { addressText, directionsOptions, openDirections } from '../lib/venueLinks.js';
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
import { h, crest, personAvatar, badge, button, icon, openSheet, confirmDialog, toast, section, list, spinner, mount } from '../ui.js';
import { appHeader, teamSwitcher, renderScreen, iconButton, noTeamState } from './common.js';
import { openCreateTeam, openEditTeam, openJoinTeam } from './teamForms.js';
import { openVenueBrowser } from './venues.js';
import { boardBody } from './board.js';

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

function inviteLink(team) {
  const code = String(team.invite_code || '');
  if (!code) return '';
  const base = `${window.location.origin}${window.location.pathname}`.replace(/index\.html$/, '');
  return `${base}#/join/${code}`;
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label}를 복사했습니다.`, { kind: 'ok' });
  } catch {
    toast(text, { kind: 'info', ms: 4200 });
  }
}

/**
 * v3 초대 카드 — 팀 배지 + 초대 코드 + 1탭 초대 링크.
 * 링크(#/join/CODE)를 받은 팀원은 코드 입력 없이 바로 가입 화면이 열린다.
 */
function inviteCard(team) {
  const code = String(team.invite_code || '');
  const grouped = `${code.slice(0, 3)} ${code.slice(3)}`.trim();
  const link = inviteLink(team);
  const pretty = link.replace(/^https?:\/\//, '');
  return h(
    'div',
    { class: 'v3-invite' },
    h(
      'div',
      { class: 'bn-top' },
      h('div', { class: 'cr' }, crest(team.name, { size: 28, logoUrl: team.logo_url, color: team.crest_color })),
      h(
        'div',
        null,
        h('div', { class: 'nm' }, team.name),
        h(
          'div',
          { class: 'mt' },
          `${MODE_LABEL[team.mode] || team.mode} · 멤버 ${state.members.filter((m) => m.status === 'active').length}명`,
        ),
      ),
      h('div', { class: 'rl' }, icon('check', { size: 10 }), '내 팀'),
    ),
    h(
      'div',
      { class: 'inv' },
      h('div', { class: 'ih' }, h('span', { class: 'plusm' }, '+'), '팀원 초대'),
      h(
        'div',
        { class: 'code' },
        h('span', { class: 'lb' }, '초대 코드'),
        h('b', null, grouped || '—'),
        h(
          'button',
          { class: 'cp', type: 'button', onclick: () => copyText(code, '초대코드') },
          icon('copy', { size: 11 }),
          '복사',
        ),
      ),
      h(
        'button',
        { class: 'linkrow', type: 'button', onclick: () => copyText(link, '초대 링크') },
        icon('link', { size: 12 }),
        h('span', null, '1탭 초대 링크 '),
        h('span', { class: 'u' }, pretty || '—'),
        h('span', { class: 'arrow' }, icon('chevron', { size: 12 })),
      ),
      h(
        'div',
        { class: 'ivcap' },
        '링크를 받은 팀원은 ',
        h('b', null, '코드 입력 없이 바로 팀에 합류'),
        '합니다.',
      ),
    ),
  );
}

/** 팀원 한 명의 이번 달 출석 — 경기 목록과 그 경기의 참석 투표를 모아 계산한다. */
async function attendanceFor(userId) {
  const team = currentTeam();
  if (!team) return null;
  try {
    await loadMatches(team.id);
    const list = state.matches.slice(0, 12);
    const rows = await Promise.all(list.map((match) => matchesApi.rsvps(match.id).catch(() => [])));
    const map = new Map(list.map((match, index) => [match.id, rows[index] || []]));
    return monthlyAttendance({ matches: state.matches, rsvps: map, userId });
  } catch {
    return null;
  }
}

/** 팀원 자세히 보기 맨 위 — 이번 달 출석·출석률·최근 참석 로그(v3). */
async function paintAttendance(holder, member) {
  const att = await attendanceFor(member.user_id);
  if (!att) {
    mount(holder, h('p', { class: 'hint-box' }, '출석 기록을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.'));
    return;
  }
  mount(
    holder,
    h(
      'div',
      { class: 'v3-att-head' },
      h('b', null, '이번 달 출석'),
      h('span', null, att.month ? att.month.replace('-', '.') : ''),
    ),
    h(
      'div',
      { class: 'dstats' },
      h('div', { class: 'dstat' }, h('b', null, String(att.attended), h('i', null, '회')), h('span', null, '참석')),
      h('div', { class: 'dstat' }, h('b', null, att.rate == null ? '—' : String(att.rate), att.rate == null ? null : h('i', null, '%')), h('span', null, '출석률')),
      h('div', { class: 'dstat' }, h('b', null, String(att.total)), h('span', null, '지난 경기')),
    ),
    att.logs.length
      ? h(
          'div',
          { class: 'v3-att-logs' },
          ...att.logs.slice(0, 3).map((log) =>
            h(
              'div',
              { class: 'logrow' },
              h('div', { class: 'd' }, fmt.formatMonthDay(log.kickoff_at)),
              h(
                'div',
                { class: 'm' },
                h('b', null, log.title || '경기'),
                h('span', null, log.attended ? '참석으로 응답' : log.status === 'no_response' ? '응답 없음' : '불참으로 응답'),
              ),
              h('span', { class: `st ${log.attended ? 'in' : 'out'}` }, log.attended ? '참석' : '불참'),
            ),
          ),
        )
      : h('p', { class: 'hint-box' }, '이번 달에 끝난 경기가 아직 없습니다.'),
  );
}

function sportPositionLabel(member, teamMode) {
  const primary = primaryPosition(member, teamMode);
  if (!primary) return '포지션 미지정';
  return `${primary.mode === 'soccer' ? '축구' : '풋살'} ${primary.code}`;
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

      // v3: 이번 달 출석·출석률·최근 참석 로그는 목록이 아니라 여기(자세히 보기)에서.
      const attCard = h('div', { class: 'card v3-att' }, h('div', { class: 'v3-att-loading' }, spinner('출석을 계산하는 중…')));
      body.appendChild(attCard);
      void paintAttendance(attCard, member);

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
  const primary = primaryPosition(member, teamMode);
  const age = ageFromBirthYear(member.birth_year);
  const clickable = member.status === 'active' && (manager || isMe || member.status === 'active');
  const tag = clickable ? 'button' : 'div';
  const meta = [primary ? primary.code : '포지션 미지정', age ? `${age}세` : null].filter(Boolean).join(' · ');
  return h(
    tag,
    {
      class: `v3-member${member.status !== 'active' ? ' is-inactive' : ''}`,
      type: clickable ? 'button' : null,
      onclick: clickable
        ? () =>
            memberSheet(member, {
              team: currentTeam(),
              onChanged,
              selfOnly: !manager && isMe,
            })
        : null,
    },
    personAvatar(member, { size: 40 }),
    h(
      'div',
      { class: 'm' },
      h(
        'div',
        { class: 'nmline' },
        h('b', null, member.display_name),
        isMe ? h('span', { class: 'me-tag' }, '나') : null,
        h('span', { class: `badge badge-${roleBadgeTone(member.role)}` }, roleLabel(member.role)),
        member.status !== 'active' ? badge('나감', 'muted') : null,
      ),
      h('div', { class: 'sub' }, meta),
    ),
    clickable ? icon('chevron', { size: 16, className: 'chev' }) : null,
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
  const active = state.members.filter((member) => member.status === 'active');

  // v3 팀 탭: 팀원 / 매칭·양도 / 구장 세그먼트. 예전 #/board는 매칭·양도로 열린다.
  const SEGMENTS = [
    { id: 'members', label: '팀원' },
    { id: 'board', label: '매칭·양도' },
    { id: 'venues', label: '구장' },
  ];
  let activeSeg = SEGMENTS.some((seg) => seg.id === ctx.route?.seg) ? ctx.route.seg : 'members';
  const segBar = h('div', { class: 'v3-seg', role: 'tablist', 'aria-label': '팀 보기' });
  const body = h('div', { class: 'stack v3-seg-body' });

  // 초대 코드를 받은 1탭 링크(#/join/CODE)로 들어오면 바로 가입 시트를 연다.
  const joinCode = ctx.route?.code || null;
  let joinOpened = false;

  // ------------------------------------------------------------------ 팀원
  const memberZone = h('div', { class: 'stack' });

  const invite = inviteCard(team);

  let filter = 'ALL';
  const chipRow = h('div', { class: 'chip-row' });
  const listHolder = h('div', { class: 'v3-member-list' });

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

  memberZone.append(
    invite,
    h(
      'div',
      { class: 'v3-sec' },
      h('h3', null, `팀원 ${active.length}명`),
      manager ? h('span', null, '눌러서 직책·포지션·출석') : h('span', null, '눌러서 출석 보기'),
    ),
    chipRow,
    listHolder,
    h(
      'div',
      { class: 'v3-note' },
      icon('info', { size: 13 }),
      h(
        'span',
        null,
        '목록은 포지션·나이만 — 이번 달 출석과 출석률은 팀원을 눌러\u00A0',
        h('b', null, '자세히 보기'),
        '\u00A0에서 확인합니다.',
      ),
    ),
  );

  // ------------------------------------------------------------------ 매칭·양도
  const boardZone = h('div', { class: 'stack' }, boardBody(ctx, { onDone: () => ctx.render() }));

  // ------------------------------------------------------------------ 구장
  const venueZone = h('div', { class: 'stack' });

  async function drawVenues() {
    mount(venueZone, spinner('구장을 불러오는 중…'));
    let pitches = [];
    try {
      pitches = (await pitchesApi.list(team.id)) || [];
    } catch {
      pitches = [];
    }
    const ids = pitches.map((pitch) => pitch.venue_id).filter(Boolean);
    const cards = new Map();
    if (ids.length) {
      try {
        for (const venue of await venuesApi.cards(ids)) cards.set(venue.id, venue);
      } catch {
        /* 카탈로그가 아직 없으면 이름만 */
      }
    }
    const linked = pitches.filter((pitch) => pitch.venue_id && cards.get(pitch.venue_id));
    const notes = new Map();
    await Promise.all(
      linked.map(async (pitch) => {
        try {
          notes.set(pitch.id, (await venuesApi.notes(pitch.venue_id)) || []);
        } catch {
          notes.set(pitch.id, []);
        }
      }),
    );

    mount(
      venueZone,
      h(
        'div',
        { class: 'stack' },
        h(
          'div',
          { class: 'v3-sec' },
          h('h3', null, '팀 구장'),
          h('span', null, `${pitches.length}곳`),
        ),
        h(
          'div',
          { class: 'v3-venue-actions' },
          button('전국 구장 검색', {
            kind: 'soft',
            size: 'sm',
            iconName: 'search',
            onClick: () => openVenueBrowser({ mode: team.mode }),
          }),
        ),
        h(
          'div',
          { class: 'list' },
          ...(pitches.length
            ? pitches.map((pitch) => {
                const venue = pitch.venue_id ? cards.get(pitch.venue_id) || null : null;
                const tips = notes.get(pitch.id) || [];
                return h(
                  'div',
                  { class: 'v3-venue' },
                  h(
                    'div',
                    { class: 'v3-venue-head' },
                    h('span', { class: 'v3-venue-icon' }, icon('ruler', { size: 16 })),
                    h(
                      'div',
                      { class: 'v3-venue-main' },
                      h('b', null, pitch.name),
                      h(
                        'span',
                        null,
                        [
                          `${Number(pitch.width_m)}×${Number(pitch.height_m)}m`,
                          pitch.is_indoor ? '실내' : '야외',
                          MODE_LABEL[pitch.mode] || pitch.mode,
                          venue ? addressText(venue) : null,
                        ]
                          .filter(Boolean)
                          .join(' · '),
                      ),
                    ),
                  ),
                  venue
                    ? h(
                        'div',
                        { class: 'v3-venue-row' },
                        ...directionsOptions(venue).map((option) =>
                          h(
                            'button',
                            {
                              class: 'v3-dir',
                              type: 'button',
                              onclick: () => openDirections(option),
                            },
                            icon(option.key === 'tmap' ? 'flag' : 'pin', { size: 14 }),
                            option.label,
                          ),
                        ),
                      )
                    : h('p', { class: 'v3-venue-hint' }, '주소·좌표를 연결하면 카카오맵·네이버지도·티맵으로 바로 길찾기를 넘깁니다.'),
                  tips.length
                    ? h(
                        'ul',
                        { class: 'v3-venue-tips' },
                        ...tips.slice(0, 3).map((note) =>
                          h(
                            'li',
                            null,
                            icon('info', { size: 12 }),
                            h('span', null, note.body),
                          ),
                        ),
                      )
                    : venue
                      ? h('p', { class: 'v3-venue-hint' }, '현장 팁이 아직 없습니다. 경기 상세의 구장 카드에서 첫 팁을 남겨 보세요.')
                      : null,
                );
              })
            : [
                h(
                  'div',
                  { class: 'v3-venue' },
                  h(
                    'div',
                    { class: 'v3-venue-main' },
                    h('b', null, '등록된 팀 구장이 없습니다'),
                    h('span', null, '경기마다 구장을 고르면 이곳에 모입니다. 전국 구장 검색으로 카탈로그에서 찾을 수 있습니다.'),
                  ),
                ),
              ]),
        ),
      ),
    );
  }

  // ------------------------------------------------------------------ 관리
  const my = myMember();
  const otherPresidents = active.filter(
    (member) => normalizeRole(member.role) === 'president' && member.user_id !== state.profile?.id,
  );
  const leaveBlocked = normalizeRole(my?.role) === 'president' && otherPresidents.length === 0;

  const manage = section(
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
  );

  function paintSeg() {
    for (const seg of SEGMENTS) {
      const node = segBar.querySelector(`[data-seg="${seg.id}"]`);
      node?.classList.toggle('is-active', seg.id === activeSeg);
      node?.setAttribute('aria-selected', seg.id === activeSeg ? 'true' : 'false');
    }
    if (activeSeg === 'members') mount(body, memberZone, manage);
    else if (activeSeg === 'board') mount(body, boardZone);
    else {
      mount(body, venueZone);
      void drawVenues();
    }
    if (history.replaceState) {
      const hash = activeSeg === 'members' ? '#/team' : `#/team?seg=${activeSeg}`;
      if (window.location.hash !== hash) history.replaceState(null, '', hash);
    }
  }

  mount(
    segBar,
    ...SEGMENTS.map((seg) =>
      h(
        'button',
        {
          class: 'is-active',
          type: 'button',
          role: 'tab',
          dataset: { seg: seg.id },
          onclick: () => {
            activeSeg = seg.id;
            paintSeg();
          },
        },
        seg.label,
      ),
    ),
  );

  content.appendChild(segBar);
  content.appendChild(body);
  paintSeg();

  content.appendChild(
    h(
      'p',
      { class: 'foot-note' },
      '직책은 회장·부회장·주장·코치·서기·선수 순으로 표시됩니다. 운영진은 팀원을 눌러 직책·티어·포지션을 바꾸거나 내보낼 수 있고, 팀 이름·종목·엠블럼은 회장·부회장이 팀 수정에서 고칩니다.',
    ),
  );

  if (joinCode && !joinOpened) {
    joinOpened = true;
    openJoinTeam({ initialCode: joinCode, onDone: () => ctx.render() });
    if (history.replaceState) history.replaceState(null, '', '#/team');
  }

  return screen;
}

export async function renderTeam(root, ctx) {
  root.classList.remove('auth-screen');
  await renderScreen(root, ctx, () => build(root, ctx));
}
