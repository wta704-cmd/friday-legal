// 가입 전 팀원 명단 화면 조각 (DB 0032 team_pre_members).
//
//   · preMembersSection(team, { manager, getMembers })
//       팀 상세 > 팀원 구역의 [가입 전 팀원] 목록. 같은 팀 팀원이면 누구나 보고,
//       운영진(회장·부회장·주장·코치·서기)은 추가·수정·삭제·수동 연결을 한다.
//       운영진이 아니면 읽기 전용이다.
//       각 줄은 "이름, 가입 전(또는 연결됨) 배지, 나이(올해 - birth_year)".
//   · openPreMemberSheet(...)
//       운영진용 시트: 이름·출생연도 저장, 가입한 계정과 수동 연결/해제, 삭제.
//       이름만으로 자동 연결하지 않는다 — 운영진이 계정을 직접 고른다.
//
// 0032가 아직 운영 서버에 없으면(코드 pre_members_unavailable)
//   · 운영진에게는 "서버 준비(0032) 후" 안내만 보여 주고
//   · 일반 팀원에게는 이 구역 자체를 숨긴다(빈 카드를 남기지 않는다).
// 나머지 팀 화면은 그대로 쓴다.

import { teamPreMembers } from '../api.js';
import { h, icon, crest, button, input, select, openSheet, confirmDialog, toast, spinner } from '../ui.js';
import { roleLabel } from '../lib/roles.js';
import {
  PRE_MEMBER_NAME_MAX,
  PRE_MEMBER_BIRTH_YEAR_MIN,
  PRE_MEMBER_BIRTH_YEAR_MAX,
  normalizePreMemberName,
  sortPreMembers,
  validatePreMember,
  findDuplicatePreMember,
  activeMemberWithName,
  preMemberBadge,
  preMemberMeta,
  preMemberSummary,
  linkCandidates,
} from '../lib/preMembers.js';

// ---------------------------------------------------------------------------
// 운영진용 시트 — 추가/수정 · 수동 연결/해제 · 삭제
// ---------------------------------------------------------------------------

function openPreMemberSheet({ team, getMembers, rows, row = null, onChanged }) {
  const isEdit = Boolean(row);
  const members = getMembers() || [];
  const candidates = isEdit ? linkCandidates(members, rows, row.id) : [];
  const memberById = new Map(members.map((member) => [member.user_id, member]));
  const linked = row?.linked_user_id ? memberById.get(row.linked_user_id) || null : null;
  const linkedActive = Boolean(linked && (linked.status || 'active') === 'active');

  let saving = false;
  let sheet = null;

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
      if (isEdit) {
        await teamPreMembers.update(row.id, checked.value);
        toast(`${checked.value.name}님의 가입 전 명단 정보를 저장했습니다.`, { kind: 'ok' });
      } else {
        await teamPreMembers.add(team.id, checked.value);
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

  sheet = openSheet({
    title: isEdit ? row.name : '가입 전 팀원 추가',
    subtitle: isEdit
      ? badgeInfo.label === '연결됨'
        ? '연결됨 · 가입한 계정과 이어져 있습니다'
        : '가입 전 · 아직 계정과 연결되지 않았습니다'
      : '이름과 출생연도만으로 명단에 둡니다',
    footer: saveButton,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack premem-form' },
          nameField.el,
          yearField.el,
          h(
            'p',
            { class: 'hint-box' },
            '이름과 출생연도는 같은 팀 팀원에게만 보입니다. 나이는 저장하지 않고 화면에서 올해 - 출생연도로 계산합니다.',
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
// 팀원 구역의 [가입 전 팀원] 목록
// ---------------------------------------------------------------------------

/**
 * @param {object}   team           팀 행(id 포함)
 * @param {object}   options
 * @param {boolean}  options.manager    운영진이면 true(추가·수정·연결·삭제 버튼 노출)
 * @param {() => Array} options.getMembers  지금 팀원 목록을 돌려주는 함수(연결 대상·계정 이름 표시용)
 */
export function preMembersSection(team, { manager = false, getMembers = () => [] } = {}) {
  const wrap = h('div', { class: 'stack premem' });
  const view = { loading: true, unavailable: false, error: null, rows: [] };

  function openSheet(row = null) {
    openPreMemberSheet({
      team,
      getMembers,
      rows: view.rows,
      row,
      onChanged: load,
    });
  }

  function rowNode(row, members) {
    const badgeInfo = preMemberBadge(row, members);
    const meta = preMemberMeta(row, members);
    const tag = manager ? 'button' : 'div';
    return h(
      tag,
      {
        class: 'v3-member premem-row',
        type: manager ? 'button' : null,
        onclick: manager ? () => openSheet(row) : null,
      },
      crest(row.name || '?', { size: 36 }),
      h(
        'div',
        { class: 'm' },
        h(
          'div',
          { class: 'nmline' },
          h('b', null, row.name),
          h('span', { class: `badge badge-${badgeInfo.tone}` }, badgeInfo.label),
        ),
        h('div', { class: 'sub' }, meta),
      ),
      manager ? icon('chevron', { size: 16, className: 'chev' }) : null,
    );
  }

  function draw() {
    if (view.loading) {
      wrap.replaceChildren(h('div', { class: 'premem-loading' }, spinner('가입 전 명단을 불러오는 중…')));
      return;
    }
    if (view.unavailable) {
      wrap.classList.remove('pr-hidden');
      if (!manager) {
        // 0032 전: 일반 팀원에게는 빈 카드를 보여 주지 않는다.
        wrap.classList.add('pr-hidden');
        wrap.replaceChildren();
        return;
      }
      wrap.replaceChildren(
        h(
          'div',
          { class: 'hint-box' },
          h('b', null, '가입 전 명단은 서버 준비(0032) 후에 쓸 수 있어요.'),
          h('br'),
          '서버에 0032_team_pre_members.sql이 올라가면 이 자리에서 가입 전 팀원을 추가하고 가입한 계정과 연결할 수 있습니다.',
        ),
      );
      return;
    }
    wrap.classList.remove('pr-hidden');
    if (view.error) {
      wrap.replaceChildren(
        h('p', { class: 'field-hint premem-error' }, view.error),
        button('다시 시도', { kind: 'soft', block: true, onClick: () => void load() }),
      );
      return;
    }

    const members = getMembers() || [];
    const rows = sortPreMembers(view.rows);
    const summary = preMemberSummary(rows, members);

    wrap.replaceChildren(
      h(
        'div',
        { class: 'v3-sec premem-head' },
        h('h3', null, '가입 전 팀원'),
        h(
          'span',
          { class: 'premem-count' },
          summary.total ? `${summary.total}명 · 가입 전 ${summary.pending} · 연결됨 ${summary.linked}` : '0명',
        ),
      ),
      h(
        'p',
        { class: 'field-hint premem-desc' },
        '아직 앱에 가입하지 않은 팀원입니다. 이름과 나이만으로 명단에 두고, 본인이 가입하면 운영진이 그 계정을 직접 연결합니다.',
      ),
      rows.length
        ? h(
            'div',
            { class: 'v3-member-list premem-list' },
            ...rows.map((row) => rowNode(row, members)),
          )
        : h(
            'p',
            { class: 'muted small pad premem-empty' },
            manager ? '가입 전 팀원이 없습니다. 아래 [가입 전 팀원 추가]로 이름과 출생연도를 등록해 보세요.' : '가입 전 팀원이 없습니다.',
          ),
      manager
        ? h(
            'div',
            { class: 'premem-actions' },
            button('가입 전 팀원 추가', {
              kind: 'soft',
              block: true,
              iconName: 'plus',
              onClick: () => openSheet(null),
            }),
          )
        : null,
    );
  }

  async function load() {
    view.loading = true;
    view.error = null;
    draw();
    try {
      const rows = await teamPreMembers.list(team.id);
      view.rows = Array.isArray(rows) ? rows : [];
      view.unavailable = false;
    } catch (error) {
      if (error?.code === 'pre_members_unavailable') view.unavailable = true;
      else view.error = error?.message || '가입 전 명단을 불러오지 못했습니다.';
    } finally {
      view.loading = false;
      draw();
    }
  }

  void load();
  return wrap;
}
