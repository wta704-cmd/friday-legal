// 팀 탭: ① 팀 목록(+ 팀추가 · 공유하기) ② 팀 상세(팀 정보 + 팀원 · 라인업 · 지난경기 · 구장).
// 직책은 회장·부회장·주장·코치·서기·선수(0018). 운영진은 팀원의 직책·티어·포지션을,
// 선수는 자기 포지션만 고칠 수 있다. 팀 정보 수정은 회장·부회장만.

import { teams as teamsApi, matches as matchesApi, pitches as pitchesApi, venues as venuesApi } from '../api.js';
import {
  state,
  loadTeams,
  loadMembers,
  currentTeam,
  loadMatches,
  selectTeam,
  myRole,
  canManage,
  canEditTeam,
  myMember,
} from '../store.js';
import * as fmt from '../lib/format.js';
import { MODE_LABEL } from '../lib/format.js';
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
  roleRank,
} from '../lib/roles.js';
import { TIERS, tierOf, primaryPosition, normalizeMode } from '../lib/positions.js';
import { canSeeTier } from '../lib/tiers.js';
import { h, crest, personAvatar, badge, button, chip, icon, openSheet, confirmDialog, toast, section, list, spinner, mount, emptyState, replaceRoute } from '../ui.js';
import {
  uxGroup,
  uxCap,
  uxProfileHead,
  openPicker,
  tierChipRow,
  createPositionControl,
  sheetDanger,
} from '../lib/ux.js';
import { appHeader, openTeamSwitcher, renderScreen, iconButton, noTeamState } from './common.js';
import { openCreateTeam, openEditTeam, openJoinTeam } from './teamForms.js';
import { openVenueBrowser } from './venues.js';
import { duesZone } from './dues.js';
import { createPreMembersLoader, preMemberRow } from './preMembers.js';
import {
  pendingPreMembers,
  rosterCount,
  preMemberTier,
  preMemberMatchesTier,
  normalizePreMemberRole,
} from '../lib/preMembers.js';
import { splitMatches, isScrimmageMatch } from '../lib/homeFeed.js';
import { TEAM_SEGMENTS, TEAM_SEGMENT_LABEL, parseRoute } from '../lib/tabs.js';
import {
  lineupCard,
  loadPreRsvps,
  loadRsvps,
  matchDistances,
  matchRow,
  openCreateMatch,
  openMatchSheet,
  openPitchForm,
  scrimmageLineupBoard,
} from './home.js';
import { refreshMatchBar } from './matchBar.js';
import { openReportSheet, reportButton } from './report.js';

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
async function paintAttendance(holder, member, preloaded) {
  const att = preloaded !== undefined ? preloaded : await attendanceFor(member.user_id);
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
// 0040: 일반 팀원은 남의 개인 티어를 볼 수 없다(운영진·본인만) — 타인 시트에서는 티어 줄 자체를 뺀다.
function memberSheet(member, { team, onChanged, selfOnly = false }) {
  const teamMode = normalizeMode(team?.mode);
  // 0025가 올라간 서버에서만 오는 나이. 없으면 이 줄은 그대로 빠진다.
  const age = ageFromBirthYear(member.birth_year);
  const isSelf = member.user_id === state.profile?.id;
  const choices = selfOnly ? [] : roleChoicesFor(myRole(), member.role, { self: isSelf });
  const canPickRole = choices.some((choice) => !choice.disabled);
  const canRemove = !selfOnly && !isSelf && canRemoveMember(myRole(), member.role);
  // 0040: 운영진이거나 본인 줄일 때만 티어를 보여 준다. 일반 팀원이 보는 남의 시트에는 티어를 그리지 않는다.
  const showTier = canSeeTier(member, { canManage: canManage(), myUserId: state.profile?.id });
  let tier = showTier ? tierOf(member.tier)?.value || null : null;
  let role = normalizeRole(member.role);
  let saving = false;
  let saveButton = null;
  let sheet = null;

  // 1줄 헤더 메타: 지금 팀 종목의 포지션 · 나이 (등번호는 2026-12-23 요청으로 화면에서 뺐다)
  const primary = primaryPosition(member, teamMode);
  const meta = [
    primary ? `${primary.mode === 'soccer' ? '축구' : '풋살'} ${primary.code}` : '포지션 미지정',
    age ? `${age}세` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const tabs = [
    { id: 'info', label: '정보' },
    { id: 'att', label: '출석' },
    ...(canRemove ? [{ id: 'manage', label: '관리' }] : []),
  ];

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
        await teamsApi.setMyPosition(state.teamId, { soccer: posCtl.soccer, futsal: posCtl.futsal });
        if (!roleChanged) toast('내 포지션을 저장했습니다.', { kind: 'ok' });
      } else {
        await teamsApi.setProfile(state.teamId, member.user_id, {
          tier,
          soccer: posCtl.soccer,
          futsal: posCtl.futsal,
        });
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

  // 포지션 컨트롤 — 종목 미니 세그(풋살/축구) + 풋살 4종 칩 / 축구 10종 바텀 피커.
  // 고른 포지션의 설명은 컨트롤 안(선택창 바로 아래)에 붙는다(ux.js).
  let cap = null;
  let headerBadge = null;
  const roleBadge = () => h('span', { class: `badge badge-${roleBadgeTone(role)}` }, roleLabel(role));

  const posCtl = createPositionControl({
    mode: teamMode,
    soccer: member.position_soccer || null,
    futsal: member.position_futsal || null,
    onChange: () => paintCap(),
  });

  function paintCap() {
    if (!cap) return;
    const handover = canPickRole && handsOverPresidency(myRole(), member.role, role);
    if (handover) {
      cap.className = 'ux-cap is-warn';
      cap.textContent = `회장은 팀에 한 명입니다. 저장하면 ${member.display_name}님이 회장이 되고 지금 회장은 부회장이 됩니다.`;
      cap.hidden = false;
      return;
    }
    cap.className = 'ux-cap';
    let text = '';
    const tierInfo = tierOf(tier);
    if (tierInfo) {
      text = `${tierInfo.label} · ${tierInfo.name} — ${tierInfo.desc}`;
    } else if (selfOnly) {
      text = '지금 종목의 포지션을 고르면 라인업 자동 배분과 전술판에 쓰입니다.';
    } else if (!canPickRole) {
      text = `직책 변경은 회장·부회장만 할 수 있습니다. 지금 직책: ${roleLabel(member.role)}.`;
    } else {
      text = '축구·풋살 포지션은 따로 저장됩니다. 고른 항목을 다시 누르면 미지정으로 돌아갑니다.';
    }
    cap.textContent = text;
    cap.hidden = !text;
  }

  sheet = openSheet({
    title: member.display_name,
    sheetClass: 'ux-member-sheet',
    customHead: ({ close }) =>
      uxProfileHead({
        avatar: personAvatar(member, { size: 46 }),
        name: member.display_name,
        badge: (headerBadge = roleBadge()),
        meta,
        extra: isSelf ? h('span', { class: 'me-tag' }, '나') : null,
        onClose: close,
      }),
    footer: saveButton,
    render: (body) => {
      // ── 미니 탭: 정보 / 출석 / 관리 ─────────────────────────────────
      const tabBar = h('div', { class: 'v3-seg ux-tabs', role: 'tablist', 'aria-label': '팀원 상세 보기' });
      for (const tab of tabs) {
        tabBar.appendChild(
          h(
            'button',
            {
              class: tab.id === 'info' ? 'is-active' : '',
              type: 'button',
              role: 'tab',
              dataset: { tab: tab.id },
              'aria-selected': tab.id === 'info' ? 'true' : 'false',
              onclick: () => selectTab(tab.id),
            },
            tab.label,
          ),
        );
      }

      const infoPane = h('div', { class: 'ux-tab' });
      const attPane = h('div', { class: 'ux-tab', hidden: true });
      const managePane = h('div', { class: 'ux-tab', hidden: true });
      const attHolder = h('div', { class: 'card v3-att' }, h('div', { class: 'v3-att-loading' }, spinner('출석을 계산하는 중…')));
      attPane.appendChild(attHolder);
      attPane.appendChild(h('p', { class: 'ux-cap' }, '이번 달 경기 기준으로 참석·불참 응답과 출석률을 계산합니다.'));

      let attData;
      let attPainted = false;
      let attPainting = false;
      const attPromise = attendanceFor(member.user_id)
        .then((att) => {
          attData = att ?? null;
          paintAttSummary();
          return attData;
        })
        .catch(() => {
          attData = null;
          paintAttSummary();
          return null;
        });

      // ── 정보 탭: 직책 · 티어 · 포지션 ────────────────────────────
      const roleValue = h(
        'span',
        { class: 'ux-val' },
        roleBadge(),
        canPickRole ? icon('chevronDown', { size: 16, className: 'ux-chev' }) : null,
      );

      function openRolePicker() {
        openPicker({
          title: '직책',
          subtitle: `${member.display_name}님에게 줄 직책을 골라 주세요`,
          options: choices.map((choice) => ({
            value: choice.value,
            lead: h('span', { class: `badge badge-${roleBadgeTone(choice.value)} ux-pick-badge` }, choice.label),
            desc: choice.desc,
            disabled: choice.disabled,
          })),
          value: role,
          onPick: (value) => {
            role = value;
            roleValue.replaceChildren(roleBadge(), icon('chevronDown', { size: 16, className: 'ux-chev' }));
            headerBadge.replaceWith((headerBadge = roleBadge()));
            paintCap();
          },
          note: '회장은 팀에 한 명이에요. 회장 직책은 지금 회장만 임명하거나 바꿀 수 있어요.',
        });
      }

      const roleRow = h(
        canPickRole ? 'button' : 'div',
        {
          class: 'ux-row',
          type: canPickRole ? 'button' : null,
          onclick: canPickRole ? openRolePicker : null,
          'aria-label': canPickRole ? '직책 고르기' : null,
        },
        h('span', { class: 'ux-label' }, '직책'),
        roleValue,
      );

      // 0040: 일반 팀원에게는 남의 티어 줄을 아예 그리지 않는다(운영진·본인만).
      const tierRow = !showTier
        ? null
        : selfOnly
          ? h(
              'div',
              { class: 'ux-row' },
              h('span', { class: 'ux-label' }, '티어'),
              h('span', { class: `badge badge-${tierOf(tier) ? 'primary' : 'muted'}` }, tierOf(tier)?.label || '미지정'),
            )
          : (() => {
              const control = tierChipRow({
                value: tier,
                onChange: (value) => {
                  tier = value;
                  paintCap();
                },
              });
              return h('div', { class: 'ux-row' }, h('span', { class: 'ux-label' }, '티어'), control.el);
            })();

      infoPane.appendChild(uxGroup(roleRow, tierRow, posCtl.el));
      cap = uxCap('');
      infoPane.appendChild(cap);

      // 이번 달 출석 1줄 요약 → 출석 탭
      const attSummaryRow = h(
        'button',
        { class: 'ux-att', type: 'button', 'aria-label': '이번 달 출석 자세히 보기', onclick: () => selectTab('att') },
        h('span', { class: 'ic' }, icon('chart', { size: 16 })),
        h('span', { class: 't' }, '이번 달 출석'),
        h('span', { class: 'v' }, '—'),
        icon('chevron', { size: 15, className: 'chev' }),
      );
      function paintAttSummary() {
        const v = attSummaryRow.querySelector('.v');
        if (!attData) {
          v.textContent = '—';
          return;
        }
        v.replaceChildren(
          `${attData.attended}회`,
          attData.rate == null ? '' : h('em', null, ` · ${attData.rate}%`),
        );
      }
      attSummaryRow.querySelector('.v').replaceChildren('…');
      infoPane.appendChild(attSummaryRow);
      if (!isSelf && !selfOnly) {
        infoPane.appendChild(
          reportButton(
            { type: 'member', targetId: member.user_id, contextId: state.teamId, name: member.display_name },
            '이 팀원 신고하기',
          ),
        );
      }

      // ── 관리 탭: 되돌릴 수 없는 동작만 맨 아래 위험 구역에 ──────────
      if (canRemove) {
        managePane.appendChild(
          sheetDanger(
            h('p', { class: 'ux-danger-title' }, '되돌릴 수 없는 동작'),
            h(
              'p',
              { class: 'ux-cap ux-cap-first' },
              '내보내면 이 팀원은 더 이상 팀 일정·투표·라인업을 볼 수 없습니다. 팀 기록은 남습니다.',
            ),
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
          ),
        );
      }

      function selectTab(id) {
        if (id === 'att' && !attPainted) {
          attPainted = true;
          attPainting = true;
          void paintAttendance(attHolder, member, attData).finally(() => {
            attPainting = false;
          });
        }
        for (const tab of tabs) {
          const button = tabBar.querySelector(`[data-tab="${tab.id}"]`);
          button?.classList.toggle('is-active', tab.id === id);
          button?.setAttribute('aria-selected', tab.id === id ? 'true' : 'false');
        }
        infoPane.hidden = id !== 'info';
        attPane.hidden = id !== 'att';
        if (canRemove) managePane.hidden = id !== 'manage';
        body.scrollTop = 0;
      }

      mount(body, tabBar, infoPane, attPane, canRemove ? managePane : null);
      paintCap();
      void attPromise;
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

// ---------------------------------------------------------------------------
// 팀 탭 — ① 팀 목록(+ 팀추가 · 공유하기) ② 팀 상세(팀원 · 라인업 · 지난경기 · 구장)
// ---------------------------------------------------------------------------
// 2026-12-14 요청: 팀 메뉴를 처음 누르면 `+ 팀추가` + 공유하기가 맨 위에 있고,
// 그 아래에 내가 가입한 팀이 쭉 나온다. 팀을 눌러 들어가면 팀 정보와 함께
// 팀원·라인업·지난경기·구장을 탭으로 본다(라인업·지난경기·구장은 홈에서 이리로
// 옮겨 왔다 — 홈은 다가오는 경기·다른 팀 결과·게시판·스토어만 남았다).

/** 팀 상세 해시. 팀 목록에서 이 주소로 들어가고, 홈의 '팀 탭에서 봅니다'도 같은 주소를 쓴다. */
export function teamDetailHash(teamId, seg = 'members') {
  return `#/team?team=${encodeURIComponent(teamId)}&seg=${seg}`;
}

/** 공유하기 — 초대 링크(1탭) · 초대 코드 · 공유 시트를 한 장에. */
function openShareTeam(team) {
  const code = String(team?.invite_code || '');
  const link = inviteLink(team);
  const text = [
    `[${team?.name || '팀'}] JOKBAL.L에서 같이 뛰어요`,
    '아래 링크를 누르면 초대코드 없이 바로 팀에 합류합니다.',
    '',
    link,
    '',
    `초대코드 ${code}`,
  ].join('\n');

  openSheet({
    title: '팀 공유하기',
    subtitle: team ? `${team.name} · ${MODE_LABEL[team.mode] || team.mode}` : null,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack v12-share' },
          h(
            'div',
            { class: 'v12-share-card' },
            crest(team?.name || '팀', { size: 40, logoUrl: team?.logo_url, color: team?.crest_color }),
            h(
              'div',
              { class: 'main' },
              h('b', null, team?.name || '팀'),
              h(
                'span',
                null,
                `${MODE_LABEL[team?.mode] || '풋살'} · 멤버 ${state.members.filter((m) => m.status === 'active').length}명`,
              ),
            ),
          ),
          h(
            'div',
            { class: 'v12-share-code' },
            h('span', null, '초대 코드'),
            h('b', null, `${code.slice(0, 3)} ${code.slice(3)}`.trim() || '—'),
            h(
              'button',
              { class: 'cp', type: 'button', onclick: () => copyText(code, '초대코드') },
              icon('copy', { size: 12 }),
              '복사',
            ),
          ),
          h(
            'button',
            { class: 'v12-share-link', type: 'button', onclick: () => copyText(link, '1탭 초대 링크') },
            icon('link', { size: 13 }),
            h('span', { class: 'u' }, link.replace(/^https?:\/\//, '') || '초대 링크 없음'),
            h('span', { class: 'arrow' }, icon('chevron', { size: 12 })),
          ),
          h(
            'div',
            { class: 'btn-row' },
            button('링크 공유', {
              block: true,
              kind: 'primary',
              iconName: 'share',
              onClick: async () => {
                const nav = navigator;
                if (nav?.share) {
                  try {
                    await nav.share({ title: `${team?.name || '팀'} 초대`, text, url: link });
                    return;
                  } catch (error) {
                    if (error?.name === 'AbortError') return;
                  }
                }
                await copyText(text, '초대 문구');
              },
            }),
            button('코드만 복사', {
              block: true,
              kind: 'ghost',
              iconName: 'copy',
              onClick: () => copyText(code, '초대코드'),
            }),
          ),
          h(
            'p',
            { class: 'hint-box' },
            '링크를 받은 팀원은 코드 입력 없이 열린 화면에서 [팀 참여]만 누르면 됩니다. 링크에는 팀 이름과 초대코드만 담기고 팀원 정보는 담기지 않습니다.',
          ),
        ),
      );
    },
  });
}

/** 팀 한 줄 — 목록에서 누르면 그 팀으로 바꾸고 상세로 들어간다. */
function teamListRow(team, ctx) {
  const members = team.id === state.teamId ? state.members.filter((m) => m.status === 'active').length : null;
  return h(
    'button',
    {
      class: `v12-teamrow${team.id === state.teamId ? ' is-current' : ''}`,
      type: 'button',
      onclick: () => {
        if (team.id !== state.teamId) selectTeam(team.id);
        window.location.hash = teamDetailHash(team.id, 'members');
      },
    },
    crest(team.name, { size: 44, logoUrl: team.logo_url, color: team.crest_color }),
    h(
      'div',
      { class: 'main' },
      h(
        'div',
        { class: 'nm' },
        h('b', null, team.name),
        team.id === state.teamId ? h('span', { class: 'me-tag is-mine' }, '지금 팀') : null,
      ),
      h(
        'span',
        { class: 'sub' },
        [
          MODE_LABEL[team.mode] || team.mode,
          members != null ? `팀원 ${members}명` : null,
          team.invite_code ? `초대 ${team.invite_code}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    ),
    icon('chevron', { size: 17, className: 'chev' }),
  );
}

/** ① 팀 목록 화면. */
async function buildTeamList(root, ctx) {
  const team = currentTeam();
  const content = h('div', { class: 'content' });
  const screen = h(
    'div',
    { class: 'screen' },
    appHeader({
      title: '팀',
      subtitle: state.teams.length ? `가입한 팀 ${state.teams.length}개` : '팀을 만들거나 참여하세요',
      right: [iconButton('refresh', '새로고침', () => ctx.render())],
    }),
    content,
  );

  // 맨 위: [+ 팀추가] 옆에 [공유하기].
  content.appendChild(
    h(
      'div',
      { class: 'v12-teambar' },
      h(
        'button',
        {
          class: 'v12-teambar-add',
          type: 'button',
          onclick: () =>
            openSheet({
              title: '팀 추가',
              subtitle: '새 팀을 만들거나, 받은 초대코드로 참여합니다.',
              render: (body) => {
                body.appendChild(
                  h(
                    'div',
                    { class: 'stack' },
                    h(
                      'button',
                      {
                        class: 'list-row',
                        type: 'button',
                        style: { borderRadius: '14px', border: '1px solid var(--line)' },
                        onclick: () => openCreateTeam({ onDone: () => ctx.render() }),
                      },
                      h('span', { class: 'list-row-icon' }, icon('plus', { size: 17 })),
                      h(
                        'div',
                        { class: 'list-row-main' },
                        h('span', { class: 'list-row-title' }, '팀 만들기'),
                        h('span', { class: 'list-row-sub' }, '이름과 종목만 정하면 6자리 초대코드가 생깁니다.'),
                      ),
                      icon('chevron', { size: 17, className: 'chev' }),
                    ),
                    h(
                      'button',
                      {
                        class: 'list-row',
                        type: 'button',
                        style: { borderRadius: '14px', border: '1px solid var(--line)' },
                        onclick: () => openJoinTeam({ onDone: () => ctx.render() }),
                      },
                      h('span', { class: 'list-row-icon' }, icon('key', { size: 17 })),
                      h(
                        'div',
                        { class: 'list-row-main' },
                        h('span', { class: 'list-row-title' }, '초대코드로 참여'),
                        h('span', { class: 'list-row-sub' }, '링크를 받았다면 그 링크를 그대로 열어도 됩니다.'),
                      ),
                      icon('chevron', { size: 17, className: 'chev' }),
                    ),
                  ),
                );
              },
            }),
        },
        icon('plus', { size: 17 }),
        '팀추가',
      ),
      h(
        'button',
        {
          class: 'v12-teambar-share',
          type: 'button',
          disabled: !team,
          onclick: () => (team ? openShareTeam(team) : toast('공유할 팀이 없습니다. 팀을 먼저 만들어 주세요.')),
        },
        icon('share', { size: 16 }),
        '공유하기',
      ),
    ),
  );

  // 초대 링크(#/join/CODE)가 아직 남아 있으면(자동 입장이 안 된 경우 — 잘못된/만료된 코드 등)
  // 팀이 하나도 없어도 코드가 채워진 가입 시트를 먼저 연다.
  if (ctx.route?.code) {
    const code = ctx.route.code;
    // 초대 링크 주소(#/join/CODE)를 먼저 팀 목록 주소로 바꾸고(replace) 가입 시트를 연다(push).
    // 시트 뒤로가기 = 팀 목록, 한 번 더 = 이전 페이지 — 뒤로가기에서 초대 주소가 되살아나
    // 가입 시트가 다시 열리지 않는다.
    if (history.replaceState) history.replaceState(history.state ?? null, '', '#/team');
    openJoinTeam({ initialCode: code, onDone: () => ctx.render() });
  }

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

  content.appendChild(
    h(
      'div',
      { class: 'v12-sec' },
      h('div', { class: 'v3-sec' }, h('h3', null, '내 팀'), h('span', null, '눌러서 팀 정보')),
      h('div', { class: 'list v12-teamlist' }, ...state.teams.map((item) => teamListRow(item, ctx))),
    ),
  );

  content.appendChild(
    h(
      'p',
      { class: 'foot-note' },
      '팀을 누르면 그 팀으로 화면이 바뀌고, 팀원·라인업·지난경기·구장을 탭으로 봅니다. 다른 팀으로 돌아오려면 이 목록에서 다시 고르세요.',
    ),
  );

  return screen;
}

/** ② 팀 상세 화면 — 팀 정보 + 네 구역 탭. */
async function buildTeamDetail(root, ctx, team) {
  if (team.id !== state.teamId) selectTeam(team.id);
  await Promise.all([loadMembers(team.id), loadMatches(team.id)]);

  const active = state.members.filter((member) => member.status === 'active');
  // 팀원 수는 '팀원' 탭에서 가입 전 팀원(team_pre_members)까지 합쳐 다시 계산한다.
  // Phase 0: 일반 화면의 앱바에는 요금 플랜을 적지 않는다 — 종목과 팀원 수만.
  const subText = (total) => [MODE_LABEL[team.mode] || team.mode, `팀원 ${total}명`].join(' · ');
  const cardText = (total) => `${MODE_LABEL[team.mode] || team.mode} · 팀원 ${total}명`;
  const appbarSubEl = h('p', { class: 'appbar-sub' }, subText(active.length));
  const cardSubEl = h('span', null, cardText(active.length));
  const setRosterCount = (total) => {
    appbarSubEl.textContent = subText(total);
    cardSubEl.textContent = cardText(total);
  };
  const content = h('div', { class: 'content' });
  const screen = h(
    'div',
    { class: 'screen' },
    h(
      'header',
      { class: 'appbar v12-appbar' },
      h(
        'div',
        { class: 'appbar-main' },
        h(
          'button',
          {
            class: 'v12-back',
            type: 'button',
            'aria-label': '팀 목록',
            onclick: () => {
              // 목록으로 돌아가는 화면 전환 — 해시를 쌓지 않는다(뒤로가기 핑퐁 방지).
              replaceRoute('#/team');
              ctx.render();
            },
          },
          icon('back', { size: 18 }),
          '팀',
        ),
        h('h1', { class: 'appbar-title' }, team.name),
        appbarSubEl,
      ),
      h(
        'div',
        { class: 'appbar-actions' },
        iconButton('share', '팀 공유하기', () => openShareTeam(team)),
        canEditTeam() ? iconButton('edit', '팀 수정', () => openEditTeam(team, { onDone: () => ctx.render() })) : null,
      ),
    ),
    content,
  );

  // 팀 정보 카드: 엠블럼 · 초대코드 · 공유.
  content.appendChild(
    h(
      'div',
      { class: 'card v12-teamcard' },
      crest(team.name, { size: 52, logoUrl: team.logo_url, color: team.crest_color }),
      h(
        'div',
        { class: 'main' },
        h('b', null, team.name),
        cardSubEl,
      ),
      h(
        'div',
        { class: 'acts' },
        button('공유', { kind: 'soft', size: 'sm', iconName: 'share', onClick: () => openShareTeam(team) }),
      ),
    ),
  );

  const activeSeg = TEAM_SEGMENTS.includes(ctx.route?.seg) ? ctx.route.seg : 'members';
  const segBar = h('div', { class: 'v3-seg v12-teamseg', role: 'tablist', 'aria-label': '팀 상세 보기' });
  const body = h('div', { class: 'stack v3-seg-body' });

  const zones = {
    members: memberZone(team, ctx, setRosterCount),
    lineup: null,
    past: null,
    venues: null,
    dues: null,
  };

  function paintSeg() {
    for (const seg of TEAM_SEGMENTS) {
      const node = segBar.querySelector(`[data-seg="${seg}"]`);
      node?.classList.toggle('is-active', seg === activeSegCurrent());
      node?.setAttribute('aria-selected', seg === activeSegCurrent() ? 'true' : 'false');
    }
    const seg = activeSegCurrent();
    if (seg === 'members') {
      mount(body, zones.members);
    } else if (seg === 'venues') {
      zones.venues = zones.venues || venueZone(team, ctx);
      mount(body, zones.venues);
    } else if (seg === 'lineup') {
      zones.lineup = zones.lineup || lineupZone(team, ctx);
      mount(body, zones.lineup);
    } else if (seg === 'dues') {
      zones.dues = zones.dues || duesZone(team, ctx);
      mount(body, zones.dues);
    } else {
      zones.past = zones.past || pastZone(team, ctx);
      mount(body, zones.past);
    }
    if (history.replaceState) {
      const hash = teamDetailHash(team.id, seg);
      // 렌더 중에 다른 화면으로 옮겼으면 해시를 되돌리지 않는다.
      const live = parseRoute(window.location.hash);
      const stillHere = live.tab === 'team' && TEAM_SEGMENTS.includes(live.seg) && (!live.team || live.team === team.id);
      // history.state의 시트 토큰(jokbalSheet)은 그대로 둔다.
      if (stillHere && window.location.hash !== hash) history.replaceState(history.state ?? null, '', hash);
    }
  }

  let current = activeSeg;
  function activeSegCurrent() {
    return current;
  }

  mount(
    segBar,
    ...TEAM_SEGMENTS.map((seg) =>
      h(
        'button',
        {
          class: 'is-active',
          type: 'button',
          role: 'tab',
          dataset: { seg },
          onclick: () => {
            current = seg;
            paintSeg();
          },
        },
        TEAM_SEGMENT_LABEL[seg] || seg,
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

  return screen;
}

/** 팀원 구역 — 티어 필터 + 일반 팀원·가입 전 팀원을 합친 목록 + 팀 관리. */
function memberZone(team, ctx, onRosterCount = null) {
  const manager = canManage();
  const zone = h('div', { class: 'stack' });
  let filter = 'ALL';
  const headCount = h('h3', null, '팀원');
  const chipRow = h('div', { class: 'chip-row' });
  const listHolder = h('div', { class: 'v3-member-list' });
  const preAction = h('div', { class: 'premem-actions pr-hidden' });

  // 가입 전 팀원(team_pre_members, 0032) — 별도 박스 대신 일반 팀원 목록에 합쳐 보여 준다.
  const pre = createPreMembersLoader(team, {
    getMembers: () => state.members,
    onChange: () => {
      drawChips();
      drawList();
      drawPreAction();
    },
    // 계정을 연결하면 link_pre_member가 미리 넣은 티어·포지션·등번호를 계정에 옮긴다.
    // 연결한 팀원 줄에도 그 값이 바로 보이도록 팀원 목록을 다시 읽는다.
    reloadMembers: () => loadMembers(team.id),
  });

  function activeMembers() {
    return state.members.filter((member) => member.status === 'active');
  }

  // 계정 미연결 인원 — 활동 계정과 이미 연결된 항목은 그 계정 줄이 목록에 있으므로 뺀다.
  function preList() {
    return pendingPreMembers(pre.view.rows, state.members);
  }

  function tierOfMember(member) {
    return tierOf(member.tier)?.value || null;
  }

  function drawChips() {
    // 총 인원 = 활동 팀원 + 계정 미연결(가입 전) 팀원
    const total = rosterCount(state.members, pre.view.rows);
    headCount.textContent = `팀원 ${total}명`;
    onRosterCount?.(total);
    // 0040: 티어별 필터는 운영진만 — 일반 팀원에게는 티어 칩(인원 분포)을 그리지 않는다.
    if (!manager) {
      filter = 'ALL';
      chipRow.hidden = true;
      chipRow.replaceChildren();
      return;
    }
    chipRow.hidden = false;
    const active = activeMembers();
    const preRows = preList();
    // 티어 칩 인원 — 일반 팀원과 가입 전 팀원(0034 상세정보)을 함께 센다.
    const pools = {
      ALL: active.length + preRows.length,
      NONE:
        active.filter((member) => !tierOfMember(member)).length +
        preRows.filter((row) => !preMemberTier(row)).length,
    };
    for (const option of TIERS) {
      pools[option.value] =
        active.filter((member) => tierOfMember(member) === option.value).length +
        preRows.filter((row) => preMemberTier(row) === option.value).length;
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
    const memberRows = state.members.filter((member) => {
      if (filter === 'ALL') return true;
      if (member.status !== 'active') return false;
      if (filter === 'NONE') return !tierOfMember(member);
      return tierOfMember(member) === filter;
    });
    // 가입 전 팀원도 같은 티어 칩 필터를 그대로 탄다(미지정은 'NONE'에만).
    const preRows = preList().filter((row) => preMemberMatchesTier(row, filter));
    // 일반 팀원과 가입 전 팀원을 직책 순(회장→선수) → 이름 순으로 한 목록에 합친다.
    const entries = [
      ...memberRows.map((member) => ({
        role: normalizeRole(member.role),
        name: String(member.display_name || ''),
        birthYear: Number(member.birth_year) || 0,
        node: memberRow(member, {
          teamMode: team.mode,
          manager,
          onChanged: async () => {
            await loadMembers(team.id);
            drawChips();
            drawList();
            drawPreAction();
          },
        }),
      })),
      ...preRows.map((row) => ({
        role: normalizePreMemberRole(row.role),
        name: String(row.name || ''),
        birthYear: Number(row.birth_year) || 0,
        node: preMemberRow(row, {
          manager,
          teamMode: team.mode,
          onOpen: (picked) => pre.openSheet(picked),
        }),
      })),
    ].sort(
      (a, b) =>
        roleRank(a.role) - roleRank(b.role) ||
        a.name.localeCompare(b.name, 'ko') ||
        a.birthYear - b.birthYear,
    );
    const rows = entries.map((entry) => entry.node);
    const emptyLabel =
      filter === 'ALL' ? '팀원이 없습니다.' : filter === 'NONE' ? '티어가 미지정인 팀원이 없습니다.' : '이 티어인 팀원이 없습니다.';
    listHolder.replaceChildren(
      ...(rows.length ? rows : [h('p', { class: 'muted small pad' }, emptyLabel)]),
    );
  }

  // 목록 아래 운영진 전용 [가입 전 팀원 추가] 버튼(또는 0032 미적용·오류 안내).
  function drawPreAction() {
    if (!manager) {
      preAction.classList.add('pr-hidden');
      preAction.replaceChildren();
      return;
    }
    if (pre.view.unavailable) {
      preAction.classList.remove('pr-hidden');
      preAction.replaceChildren(
        h(
          'div',
          { class: 'hint-box' },
          h('b', null, '가입 전 명단 기능을 준비하고 있어요.'),
          h('br'),
          '잠시 후 다시 확인해 주세요.'
        ),
      );
      return;
    }
    if (pre.view.error) {
      preAction.classList.remove('pr-hidden');
      preAction.replaceChildren(
        h('p', { class: 'field-hint premem-error' }, pre.view.error),
        button('다시 시도', { kind: 'soft', block: true, onClick: () => void pre.load() }),
      );
      return;
    }
    if (pre.view.loading) {
      preAction.classList.add('pr-hidden');
      preAction.replaceChildren();
      return;
    }
    preAction.classList.remove('pr-hidden');
    preAction.replaceChildren(
      button('가입 전 팀원 추가', {
        kind: 'soft',
        block: true,
        iconName: 'plus',
        onClick: () => pre.openSheet(null),
      }),
    );
  }

  drawChips();
  drawList();
  drawPreAction();
  void pre.load();

  // Element.append는 null을 문자열 "null"로 붙이므로 빈 칸은 걸러 낸다.
  zone.append(
    ...[
      h(
        'div',
        { class: 'v3-sec' },
        headCount,
        manager ? h('span', null, '눌러서 직책·포지션·출석') : h('span', null, '눌러서 출석 보기'),
      ),
      // 0040: 티어 필터는 운영진에게만 — 일반 팀원에게는 칩 줄 자체를 붙이지 않는다.
      manager ? chipRow : null,
      listHolder,
      preAction,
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
      manageSection(team, ctx),
    ].filter(Boolean),
  );

  return zone;
}

/** 팀 관리 — 다른 팀 참여 · 팀 나가기. */
function manageSection(team, ctx) {
  const active = state.members.filter((member) => member.status === 'active');
  const my = myMember();
  const otherPresidents = active.filter(
    (member) => normalizeRole(member.role) === 'president' && member.user_id !== state.profile?.id,
  );
  const leaveBlocked = normalizeRole(my?.role) === 'president' && otherPresidents.length === 0;

  return section(
    '팀 관리',
    null,
    list([
      {
        iconName: 'key',
        title: '다른 팀 참여',
        sub: '초대코드로 팀을 추가할 수 있습니다.',
        onClick: () => openJoinTeam({ onDone: () => ctx.render() }),
      },
      normalizeRole(my?.role) === 'president'
        ? null
        : {
            iconName: 'flag',
            title: '팀 이름·로고 신고',
            sub: '불쾌하거나 남의 것을 베낀 이름과 사진을 관리자에게 알립니다.',
            onClick: () => openReportSheet({ type: 'team', targetId: team.id, name: team.name }),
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
                selectTeam(state.teams[0]?.id || null);
                toast('팀에서 나왔습니다.', { kind: 'ok' });
                replaceRoute('#/team');
                ctx.render();
              } catch (error) {
                toast(error.message, { kind: 'error', ms: 4000 });
              }
            },
      },
    ]),
  );
}

/** 라인업 구역 — 홈에서 옮겨 온 전술판(경기를 골라 확인·수정). */
function lineupZone(team, ctx) {
  const zone = h('div', { class: 'stack' });
  const matches = state.matches || [];
  const { upcoming, past } = splitMatches(matches, Date.now(), { isMine: () => false });
  const candidates = [...upcoming, ...past].slice(0, 8);

  if (!candidates.length) {
    mount(
      zone,
      emptyState({
        iconName: 'users',
        title: '라인업을 짤 경기가 없어요',
        body: canManage()
          ? '경기를 만들면 쿼터별 라인업을 짜고, 경기 시작 10분 전에 팀원에게 공개됩니다.'
          : '운영진이 경기를 만들면 쿼터별 라인업이 여기에 공개됩니다.',
        actionLabel: canManage() ? '경기 만들기' : null,
        onAction: () => openCreateMatch(ctx),
      }),
    );
    return zone;
  }

  let selectedId = candidates[0].id;
  const chipRow = h('div', { class: 'chip-row' });
  const holder = h('div', { class: 'stack' });

  function selected() {
    return candidates.find((match) => match.id === selectedId) || candidates[0];
  }

  function drawChips() {
    chipRow.replaceChildren(
      ...candidates.map((match) =>
        chip(fmt.formatMonthDay(match.kickoff_at), {
          active: match.id === selectedId,
          onClick: () => {
            selectedId = match.id;
            drawChips();
            void draw();
          },
        }),
      ),
    );
  }

  async function draw() {
    const match = selected();
    mount(holder, spinner('라인업을 불러오는 중…'));
    const scrimmage = isScrimmageMatch(match);
    let rows = [];
    let saved = [];
    let preRows = [];
    let summary = null;
    try {
      rows = (await loadRsvps(match.id, true)) || [];
      if (scrimmage) {
        // 자체전: 가입 팀원 투표 + 가입 전 팀원 투표(0043)를 합친다(linked_user_id 중복 제거는 preRsvpPlayerRows가 맡는다).
        preRows = (await loadPreRsvps(match.id, true)) || [];
        // 0040: 일반 팀원은 남의 개인 티어가 NULL이라 서버 집계(scrimmage_team_summary)를 얹어 그린다.
        if (!canManage() && match.scrimmage_teams) summary = await matchesApi.scrimmageSummary(match.id).catch(() => null);
      } else {
        saved = (await matchesApi.lineups(match.id)) || [];
      }
    } catch {
      rows = rows || [];
      preRows = preRows || [];
      saved = saved || [];
    }
    // 자체전이면 1Q~4Q 쿼터 보드 대신 인라인 자체전 팀 배분 보드를, 일반 매칭이면 기존 라인업 보드를 그린다.
    const board = scrimmage
      ? scrimmageLineupBoard(match, rows, {
          preRows,
          summary,
          onSaved: () => {
            // 저장 직후 이 탭을 다시 그리고, 하단 '현재 매치 보기' 바도 바로 동기화한다.
            void refreshMatchBar({ autoOpen: false });
            void draw();
          },
          onRefresh: () => void draw(),
        })
      : lineupCard({ match, rows, saved, onSaved: () => void draw(), showTitle: false });
    mount(
      holder,
      h(
        'div',
        { class: 'stack' },
        h(
          'div',
          { class: 'v3-sec' },
          h('h3', null, match.title || '경기'),
          h('span', null, `${fmt.formatKickoff(match.kickoff_at)} · ${scrimmage ? '자체전 팀 배분' : `${match.quarter_count}쿼터`}`),
        ),
        board,
        button('경기 상세 열기', {
          block: true,
          kind: 'ghost',
          iconName: 'arrowRight',
          onClick: () => openMatchSheet(match, ctx),
        }),
      ),
    );
  }

  drawChips();
  void draw();
  mount(zone, chipRow, holder);
  return zone;
}

/** 지난경기 구역 — 지난 경기 목록 + 내가 뛴 거리. 누르면 경기 상세. */
function pastZone(team, ctx) {
  const zone = h('div', { class: 'stack' });
  const { past } = splitMatches(state.matches || [], Date.now(), { isMine: () => false });

  if (!past.length) {
    mount(
      zone,
      emptyState({
        iconName: 'calendar',
        title: '지난 경기가 없어요',
        body: '경기가 끝나면 결과와 내 기록이 여기에 쌓입니다.',
      }),
    );
    return zone;
  }

  const holder = h('div', { class: 'list' });
  mount(zone, h('div', { class: 'v3-sec' }, h('h3', null, '지난 경기'), h('span', null, `${past.length}건`)), holder);
  holder.replaceChildren(...past.map((match) => matchRow(match, [], () => openMatchSheet(match, ctx), { past: true })));

  // 거리(내 기록)는 한 번의 요청으로 모아 붙인다 — 늦게 도착하면 숫자만 채운다.
  void matchDistances()
    .then((distances) => {
      if (!distances || !distances.size) return;
      const rows = [...holder.children];
      past.forEach((match, index) => {
        const distance = distances.get(match.id);
        if (!distance || !rows[index]) return;
        const host = rows[index].classList.contains('member-row') ? rows[index] : rows[index];
        if (host.querySelector('.mrow-km')) return;
        host.appendChild(h('span', { class: 'mrow-km' }, fmt.formatNumber(Number(distance) / 1000, 1), h('i', null, 'km')));
      });
    })
    .catch(() => undefined);

  return zone;
}

/** 구역 — 팀 구장 4점 + 길찾기(홈에서 옮겨 옴). */
function venueZone(team, ctx) {
  const zone = h('div', { class: 'stack' });

  async function draw() {
    mount(zone, spinner('구장을 불러오는 중…'));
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
      zone,
      h(
        'div',
        { class: 'stack' },
        h('div', { class: 'v3-sec' }, h('h3', null, '팀 구장'), h('span', null, `${pitches.length}곳`)),
        h(
          'div',
          { class: 'v3-venue-actions' },
          button('전국 구장 검색', {
            kind: 'soft',
            size: 'sm',
            iconName: 'search',
            onClick: () => openVenueBrowser({ mode: team.mode }),
          }),
          // 구장 크기(4점) 등록 입구 — 2026-12-15 팀 탭 개편 때 빠졌던 버튼을 되살림.
          canManage()
            ? button('구장 크기 등록', {
                kind: 'soft',
                size: 'sm',
                iconName: 'plus',
                onClick: () => openPitchForm(ctx),
              })
            : null,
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
                          h('li', null, icon('info', { size: 12 }), h('span', null, note.body)),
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

  void draw();
  return zone;
}

async function build(root, ctx) {
  const wanted = ctx.route?.team || null;
  if (wanted) {
    const found = state.teams.find((item) => item.id === wanted);
    if (found) return buildTeamDetail(root, ctx, found);
  }
  // `#/team?seg=venues` 처럼 팀 없이 구역만 오면 지금 팀의 상세를 연다.
  // 초대 링크(#/join/CODE)는 목록 화면이 가입 시트를 열어야 하므로 목록으로 보낸다.
  if (!ctx.route?.code && TEAM_SEGMENTS.includes(ctx.route?.seg) && currentTeam()) {
    return buildTeamDetail(root, ctx, currentTeam());
  }
  return buildTeamList(root, ctx);
}

export async function renderTeam(root, ctx) {
  root.classList.remove('auth-screen');
  await renderScreen(root, ctx, () => build(root, ctx));
}
