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
import { h, icon, personAvatar, button, input, select, openSheet, confirmDialog, toast } from '../ui.js';
import { roleLabel, roleBadgeTone, TEAM_ROLES } from '../lib/roles.js';
import { TIERS, SPORTS, normalizeMode, positionsFor, positionGroup } from '../lib/positions.js';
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
  let sport = normalizeMode(team?.mode);
  let soccer = row?.position_soccer || null;
  let futsal = row?.position_futsal || null;

  let saving = false;
  let sheet = null;

  function currentPositionCode() {
    return sport === 'soccer' ? soccer : futsal;
  }

  function pickPosition(code) {
    if (sport === 'soccer') soccer = soccer === code ? null : code;
    else futsal = futsal === code ? null : code;
  }

  const nameField = input({
    label: '이름',
    value: row?.name || '',
    placeholder: '이름',
    maxlength: PRE_MEMBER_NAME_MAX,
    autocomplete: 'off',
    required: true,
  });
  const yearField = input({
    label: '출생연도',
    type: 'number',
    inputmode: 'numeric',
    value: row?.birth_year ? String(row.birth_year) : '',
    placeholder: '예: 1990',
    min: PRE_MEMBER_BIRTH_YEAR_MIN,
    max: PRE_MEMBER_BIRTH_YEAR_MAX,
    hint: `출생연도(${PRE_MEMBER_BIRTH_YEAR_MIN}~${PRE_MEMBER_BIRTH_YEAR_MAX})만 저장합니다. 나이는 화면에서 올해 - 출생연도로 계산해 보여 줍니다.`,
    required: true,
  });
  const jerseyField = input({
    label: '등번호 (선택)',
    type: 'number',
    inputmode: 'numeric',
    value: row?.jersey_number != null ? String(row.jersey_number) : '',
    placeholder: `예: 10 (${PRE_MEMBER_JERSEY_MIN}~${PRE_MEMBER_JERSEY_MAX})`,
    min: PRE_MEMBER_JERSEY_MIN,
    max: PRE_MEMBER_JERSEY_MAX,
    hint: '비워 두면 등번호 없이 저장합니다.',
  });

  const linkPick = isEdit
    ? select({
        label: '가입한 계정과 연결',
        value: linkedActive ? row.linked_user_id : '',
        options: [
          { value: '', label: '계정 고르기' },
          ...candidates.map((member) => ({
            value: member.user_id,
            label: `${member.display_name} · ${roleLabel(member.role)}`,
          })),
        ],
      })
    : null;

  const saveButton = button(isEdit ? '저장' : '명단에 추가', { block: true, size: 'lg', onClick: () => void save() });

  async function save() {
    if (saving) return;
    const checked = validatePreMember({ name: nameField.value, birthYear: yearField.value });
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
        soccer,
        futsal,
        jerseyNumber: jerseyField.value,
      });
      if (!details.ok) {
        toast(details.message, { kind: 'error' });
        return;
      }
      detailsValue = details.value;
    }
    // 새로 추가하거나 이름을 바꿀 때, 이미 팀에 가입한 활동 팀원과 이름이 같으면 한 번 더 묻는다
    // (자동 연결은 하지 않는다). 연결된 항목의 출생연도만 고치는 경우에는 묻지 않는다.
    const nameChanged =
      !isEdit || normalizePreMemberName(checked.value.name) !== normalizePreMemberName(row.name);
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
    const userId = linkPick.value;
    if (!userId) {
      toast('연결할 팀원 계정을 골라 주세요.', { kind: 'error' });
      return;
    }
    if (row.linked_user_id === userId) {
      toast('이미 이 계정과 연결되어 있습니다.', { kind: 'info' });
      return;
    }
    saving = true;
    try {
      await teamPreMembers.link(row.id, userId);
      const member = (getMembers() || []).find((item) => item.user_id === userId);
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

  const badgeInfo = isEdit ? preMemberBadge(row, members) : null;
  const linkedState = badgeInfo?.tone === 'ok';

  sheet = openSheet({
    title: isEdit ? row.name : '가입 전 팀원 추가',
    subtitle: isEdit
      ? linkedState
        ? '계정 연결됨 · 가입한 계정과 이어져 있습니다'
        : '계정 미연결 · 실제 가입 시 계정 연결'
      : '이름·출생연도와 티어·포지션을 함께 넣을 수 있습니다',
    footer: saveButton,
    render: (body) => {
      const detailNodes = [];

      if (showDetails) {
        // --- 직책 (주장·코치·서기·선수) — 일반 팀원 시트와 같은 role-grid ---
        const roleGrid = h('div', { class: 'role-grid' });
        const roleHint = h('p', { class: 'hint-box' });
        function drawRoles() {
          roleGrid.replaceChildren(
            ...PRE_MEMBER_ROLE_OPTIONS.map((choice) =>
              h(
                'button',
                {
                  class: `role-option${role === choice.value ? ' is-active' : ''}`,
                  type: 'button',
                  'aria-pressed': role === choice.value ? 'true' : 'false',
                  onclick: () => {
                    role = choice.value;
                    drawRoles();
                  },
                },
                h(
                  'span',
                  { class: 'role-option-head' },
                  h('span', { class: `badge badge-${roleBadgeTone(choice.value)}` }, choice.label),
                  role === choice.value ? icon('check', { size: 15 }) : null,
                ),
                h('span', { class: 'role-option-desc' }, choice.desc),
              ),
            ),
          );
          const picked = PRE_MEMBER_ROLE_OPTIONS.find((choice) => choice.value === role) || PRE_MEMBER_ROLE_OPTIONS[PRE_MEMBER_ROLE_OPTIONS.length - 1];
          roleHint.textContent = `${picked.label} — ${picked.desc}. 회장·부회장은 실제 가입 후 팀원 화면에서 지정합니다.`;
        }
        drawRoles();

        // --- 티어 (S/A/B/C/루키) — 일반 팀원 시트와 같은 tier-chip ---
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
          const picked = TIERS.find((option) => option.value === tier) || null;
          tierHint.textContent = picked
            ? `${picked.label} · ${picked.name} — ${picked.desc}`
            : '티어를 고르면 한 줄 기준이 표시됩니다. 고른 티어를 다시 누르면 미지정으로 돌아갑니다.';
        }
        drawTiers();

        // --- 포지션 (축구/풋살 따로) — 일반 팀원 시트와 같은 vote-seg + pos-list ---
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
          const selected = currentPositionCode();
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
                    pickPosition(option.code);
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

        detailNodes.push(
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '직책'), roleGrid, roleHint),
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '티어'), tierRow, tierHint),
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, '포지션'),
            sportSeg,
            posList,
            h(
              'p',
              { class: 'hint-box' },
              '축구와 풋살 포지션은 따로 저장됩니다. 가입한 계정과 연결하면 미리 넣어 둔 티어·포지션·등번호가 계정에 옮겨집니다.',
            ),
          ),
          jerseyField.el,
        );
      } else {
        detailNodes.push(
          h('p', { class: 'hint-box' }, '티어·포지션·직책·등번호는 서버 준비(0034) 후에 수정할 수 있습니다.'),
        );
      }

      body.appendChild(
        h(
          'div',
          { class: 'stack premem-form' },
          isEdit
            ? h(
                'div',
                { class: `premem-state${linkedState ? ' is-linked' : ''}` },
                h('b', null, linkedState ? '계정 연결됨' : '계정 미연결 · 실제 가입 시 계정 연결'),
                h(
                  'span',
                  null,
                  linkedState
                    ? `${linked?.display_name ? `${linked.display_name} 계정과 이어져 있습니다.` : '가입한 계정과 이어져 있습니다.'} 연결을 풀으면 계정 미연결 상태로 돌아갑니다.`
                    : '아직 앱에 가입하지 않은 팀원입니다. 본인이 가입해 팀에 들어오면 아래 [가입한 계정과 연결]에서 그 계정을 골라 연결합니다.',
                ),
              )
            : null,
          nameField.el,
          yearField.el,
          ...detailNodes,
          h(
            'p',
            { class: 'hint-box' },
            '이름·출생연도·상세 정보는 같은 팀 팀원에게만 보입니다. 나이는 저장하지 않고 화면에서 올해 - 출생연도로 계산합니다.',
          ),
          isEdit
            ? h(
                'div',
                { class: 'premem-link' },
                linkPick.el,
                h(
                  'p',
                  { class: 'hint-box' },
                  '이름만으로 자동 연결하지 않습니다. 본인이 초대코드로 팀에 가입한 뒤, 운영진이 그 계정을 직접 골라 연결합니다.',
                ),
                row?.linked_user_id && !linkedActive
                  ? h(
                      'p',
                      { class: 'hint-box is-warn' },
                      '연결된 계정이 지금 이 팀의 활동 팀원이 아닙니다(나갔거나 다른 팀). 다시 연결하거나 연결을 풀어 주세요.',
                    )
                  : null,
                h(
                  'div',
                  { class: 'premem-link-actions' },
                  button('연결', { kind: 'primary', iconName: 'link', onClick: () => void link() }),
                  row?.linked_user_id
                    ? button('연결 해제', { kind: 'ghost', onClick: () => void unlink() })
                    : null,
                ),
              )
            : null,
          isEdit
            ? h(
                'div',
                { class: 'sheet-danger premem-delete' },
                button('명단에서 삭제', {
                  block: true,
                  kind: 'danger',
                  iconName: 'trash',
                  onClick: () => void remove(),
                }),
              )
            : null,
        ),
      );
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
