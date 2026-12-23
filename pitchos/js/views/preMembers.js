// 가입 전 팀원 명단 화면 조각 (DB 0032 team_pre_members · 상세정보 0034).
//
//   · createPreMembersLoader(team, { getMembers, onChange })
//       팀 상세 > 팀원 구역이 team_pre_members를 읽어 일반 팀원 목록에 합쳐 보여 준다.
//       같은 팀 팀원이면 누구나 보고, 운영진(회장·부회장·주장·코치·서기)은
//       추가·수정·삭제·수동 연결을 한다.
//   · preMemberRow(row, { manager, teamMode, onOpen })
//       목록 한 줄 — 일반 팀원(.v3-member)과 같은 카드 스타일. 이름·직책 배지·포지션·나이.
//   · openPreMemberSheet(...)
//       운영진용 상세 시트: 계정 미연결 안내, 이름·출생연도·직책·티어·포지션·등번호 저장,
//       가입한 계정과 수동 연결/해제, 삭제. 이름만으로 자동 연결하지 않는다.
//
// 0032가 아직 운영 서버에 없으면(코드 pre_members_unavailable)
//   · 운영진에게는 "서버 준비(0032) 후" 안내만 보여 주고
//   · 일반 팀원에게는 아무것도 남기지 않는다.
// 0034(상세정보 컬럼)만 아직 없으면(detailsAvailable=false) 이름·출생연도만 저장하고
//   상세 입력칸 자리에 "서버 준비(0034) 후" 안내를 보여 준다.
//
// 가짜 auth.users 계정은 만들지 않는다 — 실제 가입자가 들어오면 운영진이 link로 잇는다.

import { teamPreMembers } from '../api.js';
import { h, icon, personAvatar, button, openSheet, confirmDialog, toast } from '../ui.js';
import {
  uxGroup,
  uxFieldRow,
  uxCap,
  uxProfileHead,
  openPicker,
  tierChipRow,
  createPositionControl,
  positionOption,
  sheetDanger,
  pickerAccountOption,
} from '../lib/ux.js';
import { roleLabel, roleBadgeTone, TEAM_ROLES } from '../lib/roles.js';
import { TIERS, normalizeMode } from '../lib/positions.js';
import {
  PRE_MEMBER_NAME_MAX,
  PRE_MEMBER_BIRTH_YEAR_MIN,
  PRE_MEMBER_BIRTH_YEAR_MAX,
  PRE_MEMBER_JERSEY_MIN,
  PRE_MEMBER_JERSEY_MAX,
  PRE_MEMBER_ROLE_CODES,
  normalizePreMemberName,
  normalizePreMemberTier,
  normalizePreMemberRole,
  validatePreMember,
  validatePreMemberDetails,
  findDuplicatePreMember,
  activeMemberWithName,
  preMemberBadge,
  preMemberCardMeta,
  preMemberAge,
  linkCandidates,
} from '../lib/preMembers.js';

// 운영진용 시트에서 고를 수 있는 직책 — 회장·부회장은 계정 권한이 붙는 직책이라 뺀다.
const PRE_MEMBER_ROLE_OPTIONS = TEAM_ROLES.filter((role) => PRE_MEMBER_ROLE_CODES.includes(role.value));

// ---------------------------------------------------------------------------
// 운영진용 시트 — 추가/수정 · 수동 연결/해제 · 삭제
// ---------------------------------------------------------------------------

export function openPreMemberSheet({ team, getMembers, rows, row = null, detailsAvailable = true, onChanged }) {
  const isEdit = Boolean(row);
  const members = getMembers() || [];
  const candidates = isEdit ? linkCandidates(members, rows, row.id) : [];
  const memberById = new Map(members.map((member) => [member.user_id, member]));
  const linked = row?.linked_user_id ? memberById.get(row.linked_user_id) || null : null;
  const linkedActive = Boolean(linked && (linked.status || 'active') === 'active');
  const showDetails = detailsAvailable !== false;

  // 0034 상세정보 — 일반 팀원(memberSheet)과 같은 값·같은 선택지.
  let tier = normalizePreMemberTier(row?.tier);
  let role = normalizePreMemberRole(row?.role);
  let linkUserId = linkedActive ? row.linked_user_id : '';
  let saving = false;
  let sheet = null;
  let cap = null;
  let headerBadge = null;
  let syncLinkAction = () => {};

  const badgeInfo = isEdit ? preMemberBadge(row, members) : null;
  const linkedState = badgeInfo?.tone === 'ok';

  // ── 컴팩트 입력 행 (라벨 + 입력칸) ─────────────────────────────────
  const nameInput = h('input', {
    class: 'ux-fieldinput',
    type: 'text',
    value: row?.name || '',
    placeholder: '이름',
    maxlength: PRE_MEMBER_NAME_MAX,
    autocomplete: 'off',
    'aria-label': '이름',
  });
  const yearInput = h('input', {
    class: 'ux-fieldinput is-short',
    type: 'number',
    inputmode: 'numeric',
    value: row?.birth_year ? String(row.birth_year) : '',
    placeholder: '1990',
    min: PRE_MEMBER_BIRTH_YEAR_MIN,
    max: PRE_MEMBER_BIRTH_YEAR_MAX,
    'aria-label': '출생연도',
  });
  const jerseyInput = h('input', {
    class: 'ux-fieldinput is-short',
    type: 'number',
    inputmode: 'numeric',
    value: row?.jersey_number != null ? String(row.jersey_number) : '',
    placeholder: '선택',
    min: PRE_MEMBER_JERSEY_MIN,
    max: PRE_MEMBER_JERSEY_MAX,
    'aria-label': '등번호',
  });

  const roleBadge = () => h('span', { class: `badge badge-${roleBadgeTone(role)}` }, roleLabel(role));

  // ── 포지션 컨트롤 ────────────────────────────────────────────────
  let lastPicked = null;
  const posCtl = createPositionControl({
    mode: team?.mode,
    soccer: row?.position_soccer || null,
    futsal: row?.position_futsal || null,
    onChange: ({ picked }) => {
      lastPicked = picked ? { kind: 'pos', option: picked } : null;
      paintCap();
    },
  });

  // ── 1줄 헤더 메타 ─────────────────────────────────────────────────
  const teamMode = normalizeMode(team?.mode);
  const primaryCode = teamMode === 'soccer' ? row?.position_soccer : row?.position_futsal;
  const primaryMode = primaryCode ? teamMode : row?.position_soccer ? 'soccer' : row?.position_futsal ? 'futsal' : teamMode;
  const age = preMemberAge(row?.birth_year);
  const meta = isEdit
    ? [
        primaryCode ? `${primaryMode === 'soccer' ? '축구' : '풋살'} ${primaryCode}` : '포지션 미지정',
        row?.jersey_number != null ? `#${row.jersey_number}` : null,
        age != null ? `${age}세` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const saveButton = button(isEdit ? '저장' : '명단에 추가', { block: true, size: 'lg', onClick: () => void save() });

  function paintCap() {
    if (!cap) return;
    if (!showDetails) {
      cap.className = 'ux-cap';
      cap.textContent = '티어·포지션·직책·등번호는 서버 준비(0034) 후에 수정할 수 있습니다.';
      cap.hidden = false;
      return;
    }
    cap.className = 'ux-cap';
    const pickedPos = lastPicked?.kind === 'pos' ? lastPicked.option : posCtl.code ? positionOption(posCtl.sport, posCtl.code) : null;
    const tierInfo = TIERS.find((option) => option.value === tier) || null;
    if (lastPicked?.kind === 'pos' && pickedPos) {
      cap.textContent = `${pickedPos.code} ${pickedPos.name} — ${pickedPos.desc}`;
    } else if (tierInfo) {
      cap.textContent = `${tierInfo.label} · ${tierInfo.name} — ${tierInfo.desc}`;
    } else if (pickedPos) {
      cap.textContent = `${pickedPos.code} ${pickedPos.name} — ${pickedPos.desc}`;
    } else if (isEdit) {
      cap.textContent =
        '계정을 연결하면 미리 넣어 둔 티어·포지션·등번호가 계정으로 옮겨집니다. 이름만으로 자동 연결하지 않습니다.';
    } else {
      cap.textContent = '이름·출생연도·상세 정보는 같은 팀 팀원에게만 보입니다. 나이는 화면에서 올해 - 출생연도로 계산합니다.';
    }
    cap.hidden = !cap.textContent;
  }

  async function save() {
    if (saving) return;
    const checked = validatePreMember({ name: nameInput.value, birthYear: yearInput.value });
    if (!checked.ok) {
      toast(checked.message, { kind: 'error' });
      return;
    }
    if (findDuplicatePreMember(rows, { ...checked.value, excludeId: row?.id || null })) {
      toast('이미 같은 이름·출생연도의 팀원이 명단에 있습니다.', { kind: 'error' });
      return;
    }
    // 0034 상세정보는 서버에 0034가 있을 때만 보내고 검증한다.
    let detailsValue = {};
    if (showDetails) {
      const details = validatePreMemberDetails({
        tier,
        role,
        soccer: posCtl.soccer,
        futsal: posCtl.futsal,
        jerseyNumber: jerseyInput.value,
      });
      if (!details.ok) {
        toast(details.message, { kind: 'error' });
        return;
      }
      detailsValue = details.value;
    }
    // 새로 추가하거나 이름을 바꿀 때, 이미 팀에 가입한 활동 팀원과 이름이 같으면 한 번 더 묻는다
    // (자동 연결은 하지 않는다). 연결된 항목의 출생연도만 고치는 경우에는 묻지 않는다.
    const nameChanged = !isEdit || normalizePreMemberName(checked.value.name) !== normalizePreMemberName(row.name);
    if (nameChanged && activeMemberWithName(getMembers() || [], checked.value.name)) {
      const proceed = await confirmDialog({
        title: '이미 팀에 있는 이름과 같습니다',
        message: `'${checked.value.name}' 이름의 팀원이 이미 이 팀에 있습니다. 같은 사람이면 명단에 넣지 말고, 다른 사람일 때만 추가해 주세요.`,
        confirmLabel: '다른 사람 · 추가',
        cancelLabel: '취소',
      });
      if (!proceed) return;
    }
    saving = true;
    saveButton.disabled = true;
    try {
      const payload = { ...checked.value, ...detailsValue };
      if (isEdit) {
        await teamPreMembers.update(row.id, payload);
        toast(`${checked.value.name}님의 가입 전 명단 정보를 저장했습니다.`, { kind: 'ok' });
      } else {
        await teamPreMembers.add(team.id, payload);
        toast(`${checked.value.name}님을 가입 전 명단에 추가했습니다.`, { kind: 'ok' });
      }
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error?.message || '저장하지 못했습니다.', { kind: 'error', ms: 4000 });
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  }

  async function link() {
    if (!isEdit || saving) return;
    if (!linkUserId) {
      toast('연결할 팀원 계정을 골라 주세요.', { kind: 'error' });
      return;
    }
    if (row.linked_user_id === linkUserId) {
      toast('이미 이 계정과 연결되어 있습니다.', { kind: 'info' });
      return;
    }
    saving = true;
    try {
      await teamPreMembers.link(row.id, linkUserId);
      const member = (getMembers() || []).find((item) => item.user_id === linkUserId);
      toast(`${row.name}님을 ${member?.display_name || '팀원'} 계정과 연결했습니다.`, { kind: 'ok', ms: 3400 });
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error?.message || '연결하지 못했습니다.', { kind: 'error', ms: 4200 });
    } finally {
      saving = false;
    }
  }

  async function unlink() {
    if (!isEdit || saving || !row?.linked_user_id) return;
    saving = true;
    try {
      await teamPreMembers.unlink(row.id);
      toast(`${row.name}님의 계정 연결을 풀었습니다.`, { kind: 'ok' });
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error?.message || '연결을 풀지 못했습니다.', { kind: 'error', ms: 4200 });
    } finally {
      saving = false;
    }
  }

  async function remove() {
    if (!isEdit || saving) return;
    const ok = await confirmDialog({
      title: `${row.name}님을 명단에서 지울까요?`,
      message: '가입 전 명단에서만 지웁니다. 가입한 계정과 연결되어 있었다면 계정 자체는 그대로 남습니다.',
      confirmLabel: '지우기',
      danger: true,
    });
    if (!ok) return;
    saving = true;
    try {
      await teamPreMembers.remove(row.id);
      toast('가입 전 명단에서 지웠습니다.', { kind: 'ok' });
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error?.message || '지우지 못했습니다.', { kind: 'error', ms: 4200 });
    } finally {
      saving = false;
    }
  }

  sheet = openSheet({
    title: isEdit ? row.name : '가입 전 팀원 추가',
    subtitle: isEdit ? undefined : '이름·출생연도와 티어·포지션을 함께 넣을 수 있습니다',
    sheetClass: 'ux-premem-sheet',
    customHead: isEdit
      ? ({ close }) =>
          uxProfileHead({
            avatar: personAvatar(row, { size: 46 }),
            name: row.name,
            badge: (headerBadge = roleBadge()),
            meta,
            extra: h('span', { class: `badge badge-${linkedState ? 'ok' : 'muted'}` }, linkedState ? '계정 연결됨' : '계정 미연결'),
            onClose: close,
          })
      : null,
    footer: saveButton,
    render: (body) => {
      const rows = [];

      // 이름 · 출생연도 — 1줄 행
      rows.push(
        uxFieldRow({ label: '이름', input: nameInput }),
        uxFieldRow({ label: '출생연도', input: yearInput }),
      );

      if (showDetails) {
        // 직책 — 주장·코치·서기·선수 (회장·부회장은 가입 후 범위 밖) → 바텀 피커
        const roleValue = h('span', { class: 'ux-val' }, roleBadge(), icon('chevronDown', { size: 16, className: 'ux-chev' }));
        const roleRow = h(
          'button',
          {
            class: 'ux-row',
            type: 'button',
            'aria-label': '직책 고르기',
            onclick: () =>
              openPicker({
                title: '직책',
                subtitle: '회장·부회장은 실제 가입 후 팀원 화면에서 지정합니다',
                options: PRE_MEMBER_ROLE_OPTIONS.map((choice) => ({
                  value: choice.value,
                  lead: h('span', { class: `badge badge-${roleBadgeTone(choice.value)} ux-pick-badge` }, choice.label),
                  desc: choice.desc,
                  disabled: false,
                })),
                value: role,
                onPick: (value) => {
                  role = value;
                  roleValue.replaceChildren(roleBadge(), icon('chevronDown', { size: 16, className: 'ux-chev' }));
                  headerBadge?.replaceWith((headerBadge = roleBadge()));
                  lastPicked = null;
                  paintCap();
                },
                note: '회장·부회장은 실제 가입 후 팀원 화면에서 지정합니다.',
              }),
          },
          h('span', { class: 'ux-label' }, '직책'),
          roleValue,
        );

        // 티어 — 컴팩트 칩 6개 (1티어~6티어)
        const tierControl = tierChipRow({
          value: tier,
          onChange: (value) => {
            tier = value;
            lastPicked = null;
            paintCap();
          },
        });
        const tierRow = h('div', { class: 'ux-row' }, h('span', { class: 'ux-label' }, '티어'), tierControl.el);

        // 등번호 — 1줄 입력 행
        const jerseyRow = uxFieldRow({ label: '등번호', input: jerseyInput });

        rows.push(roleRow, tierRow, posCtl.el, jerseyRow);
      } else {
        rows.push(h('p', { class: 'hint-box' }, '티어·포지션·직책·등번호는 서버 준비(0034) 후에 수정할 수 있습니다.'));
      }

      // 계정 연결 — 가입한 계정과 수동 연결 (isEdit만)
      let accountRow = null;
      let accountValue = null;
      if (isEdit) {
        const currentName = () => {
          if (linkUserId === row.linked_user_id && linkedActive) return linked?.display_name || '연결됨';
          if (!linkUserId) return linked?.display_name && linkedActive ? linked.display_name : '계정 고르기';
          const picked = members.find((member) => member.user_id === linkUserId);
          return picked?.display_name || '계정 고르기';
        };
        accountValue = h(
          'span',
          { class: `ux-val${linkUserId ? '' : ' is-empty'}` },
          currentName(),
          icon('chevronDown', { size: 16, className: 'ux-chev' }),
        );
        accountRow = h(
          'button',
          {
            class: 'ux-row',
            type: 'button',
            'aria-label': '계정 연결 고르기',
            onclick: () => {
              const options = [
                {
                  value: '',
                  lead: h('span', { class: 'badge badge-muted ux-pick-badge' }, '없음'),
                  desc: '계정을 연결하지 않습니다',
                },
                ...candidates.map((member) => pickerAccountOption(member, roleLabel)),
              ];
              openPicker({
                title: '계정 연결',
                subtitle: `${row.name}님과 이어 줄 가입 계정을 골라 주세요`,
                options,
                value: linkUserId || '',
                onPick: (value) => {
                  linkUserId = value || '';
                  accountValue.classList.toggle('is-empty', !linkUserId);
                  accountValue.replaceChildren(currentName(), icon('chevronDown', { size: 16, className: 'ux-chev' }));
                  syncLinkAction();
                  paintCap();
                },
                note: '이름만으로 자동 연결하지 않습니다. 본인이 초대코드로 팀에 가입한 뒤, 운영진이 그 계정을 직접 골라 연결합니다.',
                emptyLabel: '연결할 수 있는 팀원 계정이 없습니다.',
              });
            },
          },
          h('span', { class: 'ux-label' }, '계정 연결'),
          accountValue,
        );
        rows.push(accountRow);
      }

      body.appendChild(uxGroup(...rows));

      // 연결 상태 한 줄 (연결됨 / 미연결 / 경고)
      if (isEdit) {
        if (row?.linked_user_id && !linkedActive) {
          body.appendChild(
            h(
              'p',
              { class: 'ux-cap is-warn' },
              '연결된 계정이 지금 이 팀의 활동 팀원이 아닙니다(나갔거나 다른 팀). 다시 연결하거나 연결을 해제해 주세요.',
            ),
          );
        } else if (linkedState) {
          body.appendChild(
            h(
              'p',
              { class: 'ux-cap' },
              `${linked?.display_name ? `${linked.display_name} 계정과 이어져 있습니다. ` : '가입한 계정과 이어져 있습니다. '}연결을 풀면 계정 미연결 상태로 돌아갑니다.`,
            ),
          );
        }
      }

      // 이어 줄 계정을 바꿨으면 [연결] 버튼을 보여 준다(누르기 전에는 저장하지 않는다).
      const linkAction = isEdit
        ? h(
            'div',
            { class: 'ux-link-action', hidden: true },
            button('이 계정으로 연결', { block: true, kind: 'primary', iconName: 'link', onClick: () => void link() }),
          )
        : null;
      if (linkAction) {
        syncLinkAction = () => {
          linkAction.hidden = !linkUserId || linkUserId === (row?.linked_user_id || '');
        };
        body.appendChild(linkAction);
      }

      cap = uxCap('');
      body.appendChild(cap);
      paintCap();

      // ── 되돌릴 수 없는 동작: 하단 위험 구역 ──────────────────────────
      if (isEdit) {
        body.appendChild(
          sheetDanger(
            h('p', { class: 'ux-danger-title' }, '되돌릴 수 없는 동작'),
            row?.linked_user_id
              ? button('계정 연결 해제', { block: true, kind: 'ghost', iconName: 'link', onClick: () => void unlink() })
              : null,
            button('명단에서 삭제', {
              block: true,
              kind: 'danger',
              iconName: 'trash',
              onClick: () => void remove(),
            }),
          ),
        );
      }
    },
  });

  return sheet;
}

// ---------------------------------------------------------------------------
// 팀원 목록에 합쳐 보여 주는 가입 전 팀원
// ---------------------------------------------------------------------------

/**
 * 가입 전 팀원 명단 로더 — 팀 상세 '팀원' 목록이 일반 팀원과 합쳐 그린다.
 *   · view.rows             team_pre_members 원본(이름·출생연도·연결 + 0034 상세정보)
 *   · view.loading          첫 로딩 중
 *   · view.unavailable      0032가 서버에 아직 없음(pre_members_unavailable)
 *   · view.detailsAvailable 0034 상세 컬럼을 쓸 수 있음
 *   · load()                다시 불러오기(추가·수정·연결·삭제 뒤 onChanged로 호출)
 *   · openSheet(row)        운영진용 상세 시트(추가할 때는 row 없이)
 *
 * @param {object}   team
 * @param {object}   options
 * @param {() => Array} options.getMembers  지금 팀원 목록을 돌려주는 함수(연결 대상·계정 이름 표시용)
 * @param {() => void}  options.onChange   명단을 다시 읽을 때마다(로딩 끝) 부르는 콜백
 * @param {() => Promise<void>} [options.reloadMembers]  연결 뒤 팀원 목록을 다시 읽는 콜백
 *        (link_pre_member가 미리 넣은 티어·포지션·등번호를 계정에 옮기므로 화면도 다시 읽는다)
 */
export function createPreMembersLoader(team, { getMembers = () => [], onChange = null, reloadMembers = null } = {}) {
  const view = { loading: true, unavailable: false, detailsAvailable: true, error: null, rows: [] };

  async function load() {
    view.loading = true;
    view.error = null;
    try {
      const rows = await teamPreMembers.list(team.id);
      view.rows = Array.isArray(rows) ? rows : [];
      view.unavailable = false;
      view.detailsAvailable = teamPreMembers.supportsDetails();
    } catch (error) {
      if (error?.code === 'pre_members_unavailable') {
        view.unavailable = true;
        view.rows = [];
      } else {
        view.error = error?.message || '팀원 명단을 불러오지 못했습니다.';
      }
    } finally {
      view.loading = false;
      onChange?.();
    }
  }

  // 시트에서 저장·삭제·연결을 마친 뒤: 연결이면 계정 쪽 상세정보가 바뀌므로 팀원 목록도 다시 읽는다.
  async function reloadAll() {
    try {
      await reloadMembers?.();
    } catch {
      /* 팀원 목록 재조회 실패는 명단 로딩을 막지 않는다 */
    }
    await load();
  }

  function openSheet(row = null) {
    return openPreMemberSheet({
      team,
      getMembers,
      rows: view.rows,
      row,
      detailsAvailable: view.detailsAvailable,
      onChanged: reloadAll,
    });
  }

  return { view, load, openSheet };
}

/**
 * 팀원 목록 안에 합쳐 보여 주는 가입 전 팀원 한 줄.
 * 일반 팀원(.v3-member)과 같은 카드 스타일 — 이름·직책 배지·포지션·나이를 같은 모양으로 보여 준다.
 * 계정이 없어 사진도 캐릭터도 없으므로 기본 축구 필드 프로필이 함께 보인다 —
 * 이름은 옆에 그대로 선명하게 표시한다.
 * 운영진만 눌러 상세 시트(계정 미연결 안내 · 연결 · 상세 수정 · 삭제)를 연다.
 */
export function preMemberRow(row, { manager = false, teamMode = 'futsal', onOpen = null } = {}) {
  const meta = preMemberCardMeta(row, teamMode);
  const role = normalizePreMemberRole(row?.role);
  const tag = manager ? 'button' : 'div';
  return h(
    tag,
    {
      class: 'v3-member premem-row',
      type: manager ? 'button' : null,
      onclick: manager ? () => onOpen?.(row) : null,
    },
    personAvatar(row, { size: 40 }),
    h(
      'div',
      { class: 'm' },
      h(
        'div',
        { class: 'nmline' },
        h('b', null, row?.name || ''),
        h('span', { class: `badge badge-${roleBadgeTone(role)}` }, roleLabel(role)),
      ),
      h('div', { class: 'sub' }, meta),
    ),
    manager ? icon('chevron', { size: 16, className: 'chev' }) : null,
  );
}
