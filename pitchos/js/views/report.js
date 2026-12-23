// 신고 시트 · 제재 안내 · 관리자 신고 관리(0033).
//
// 신고는 접수만 된다. 제재는 관리자가 [신고 관리]에서 고를 때만 걸리고, 권한은 서버가
// 다시 확인한다. 신고한 사람은 상대에게 알려지지 않는다.

import { reports as reportsApi } from '../api.js';
import * as fmt from '../lib/format.js';
import {
  TARGET_LABEL,
  reasonsFor,
  reasonLabel,
  validateReport,
  untilLabel,
  sanctionNotice,
  decisionsFor,
  canRemoveTarget,
  resolveBody,
} from '../lib/report.js';
import { h, badge, button, checkbox, textarea, openSheet, confirmDialog, toast, emptyState, errorState, spinner } from '../ui.js';
import { segRow } from './boardkit.js';

/** 두 칸짜리 선택 줄 — 사유·처리 이름이 길어 다섯 칸으로는 글자가 눌린다. */
function choiceGrid(options, value, onChange) {
  const row = segRow(options, value, onChange);
  row.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
  return row;
}

function choiceField(label, row) {
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), row);
}

export function openReportSheet({ type, targetId, contextId = null, name }) {
  let reason = '';
  let sheet = null;
  const detail = textarea({
    label: '자세한 내용',
    placeholder: '언제, 어떤 일이 있었는지 적어 주시면 확인이 빨라요.',
    maxlength: 1000,
    rows: 4,
  });
  const submit = button('신고하기', {
    block: true,
    size: 'lg',
    kind: 'danger',
    iconName: 'flag',
    onClick: async () => {
      const problem = validateReport({ reason, detail: detail.value });
      if (problem) {
        toast(problem, { kind: 'error' });
        return;
      }
      submit.disabled = true;
      try {
        await reportsApi.create({ type, targetId, contextId, reason, detail: detail.value.trim() });
        toast('신고를 접수했어요. 관리자가 확인할게요.', { kind: 'ok', ms: 3600 });
        sheet.close();
      } catch (error) {
        toast(error.message, { kind: 'error', ms: 4200 });
      } finally {
        submit.disabled = false;
      }
    },
  });
  sheet = openSheet({
    title: `${TARGET_LABEL[type]} 신고`,
    subtitle: name || null,
    footer: submit,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          choiceField('사유', choiceGrid(reasonsFor(type), reason, (value) => {
            reason = value;
          })),
          detail.el,
          h('p', { class: 'ux-cap' }, '신고한 사람은 상대에게 알려지지 않아요. 관리자가 확인한 뒤에만 제재해요.'),
        ),
      );
    },
  });
  return sheet;
}

/** 글·댓글·사람 옆에 붙는 작은 신고 버튼. */
export function reportButton(target, label = '신고') {
  return h(
    'button',
    {
      class: 'v9-text-btn report-btn',
      type: 'button',
      'aria-label': `${target.name ? `${target.name} ` : ''}${TARGET_LABEL[target.type]} 신고`,
      onclick: () => openReportSheet(target),
    },
    label,
  );
}

/** 게시판 위 제재 안내. 제재가 없거나 서버에 0033이 없으면 비어 있다. */
export function sanctionBanner() {
  const slot = h('div', { class: 'sanction-slot', role: 'status' });
  void reportsApi
    .mySanctions()
    .then((rows) => {
      const notice = sanctionNotice(Array.isArray(rows) ? rows : []);
      if (notice) {
        slot.replaceChildren(
          h('div', { class: `sanction-note is-${notice.kind}` }, h('b', null, notice.title), h('p', null, notice.body)),
        );
      }
    })
    .catch(() => undefined);
  return slot;
}

// ---------------------------------------------------------------------------
// 관리자
// ---------------------------------------------------------------------------

function snapshotLines(row) {
  const s = row.snapshot || {};
  return [s.title, [s.when, s.venue].filter(Boolean).join(' · '), s.body, s.contact ? `연락처 ${s.contact}` : '']
    .filter(Boolean)
    .map((line) => h('p', { class: 'ticket-body' }, line));
}

function openDecision(row, onDone) {
  const hasUser = Boolean(row.target_user_id);
  const options = decisionsFor(row.target_type, { hasUser });
  let decision = '';
  let sheet = null;
  const removeToo = checkbox({ label: { team: '로고도 내리기', recruit_applicant: '신청도 삭제' }[row.target_type] || '신고된 글도 삭제', hint: '경고나 제한을 고를 때만 적용돼요.' });
  const note = textarea({ label: '관리자 메모', placeholder: '당사자에게 보이지 않아요.', maxlength: 1000, rows: 2 });
  const save = button('처리하기', {
    block: true,
    size: 'lg',
    onClick: async () => {
      if (!decision) {
        toast('처리 방법을 골라 주세요.', { kind: 'error' });
        return;
      }
      const body = resolveBody(row.id, decision, { remove: removeToo.checked, note: note.value });
      const label = options.find((o) => o.value === decision).label;
      if (decision !== 'dismiss') {
        const ok = await confirmDialog({
          title: `${row.target_name || TARGET_LABEL[row.target_type]} · ${label}`,
          message: body.p_remove ? '삭제한 내용은 되돌릴 수 없어요.' : '당사자의 게시판에 사유와 기간이 보여요.',
          confirmLabel: label,
          danger: true,
        });
        if (!ok) return;
      }
      save.disabled = true;
      try {
        await reportsApi.resolve(body);
        toast('처리했어요.', { kind: 'ok' });
        sheet.close();
        onDone();
      } catch (error) {
        toast(error.message, { kind: 'error', ms: 4200 });
      } finally {
        save.disabled = false;
      }
    },
  });
  sheet = openSheet({
    title: row.target_name || TARGET_LABEL[row.target_type],
    subtitle: `${TARGET_LABEL[row.target_type]} · ${reasonLabel(row.reason)}`,
    footer: save,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h('div', { class: 'list' }, h('div', { class: 'ticket-row' }, h('b', null, '신고 당시 내용'), ...snapshotLines(row))),
          row.detail ? h('div', { class: 'list' }, h('div', { class: 'ticket-row' }, h('b', null, '신고한 이유'), h('p', { class: 'ticket-body' }, row.detail))) : null,
          choiceField('처리', choiceGrid(options, decision, (value) => {
            decision = value;
          })),
          hasUser && canRemoveTarget(row.target_type) ? removeToo.el : null,
          note.el,
        ),
      );
    },
  });
}

function reportRow(row, reload) {
  const pending = row.status === 'pending';
  return h(
    'div',
    { class: 'ticket-row' },
    h(
      'div',
      { class: 'ticket-head' },
      badge(TARGET_LABEL[row.target_type] || row.target_type, 'primary'),
      badge(reasonLabel(row.reason), 'muted'),
      pending ? null : badge(row.status === 'dismissed' ? '문제 없음' : '조치함', row.status === 'dismissed' ? 'muted' : 'ok'),
      h('span', { class: 'ticket-date' }, fmt.formatDateTime(pending ? row.created_at : row.handled_at)),
    ),
    h('b', null, row.target_name || '알 수 없음'),
    row.snapshot?.title || row.snapshot?.body ? h('p', { class: 'ticket-body' }, row.snapshot.title || row.snapshot.body) : null,
    row.detail ? h('p', { class: 'ticket-body' }, `신고 내용: ${row.detail}`) : null,
    row.admin_note ? h('p', { class: 'ticket-body' }, `메모: ${row.admin_note}`) : null,
    h(
      'p',
      { class: 'ux-cap' },
      `신고한 사람 ${row.reporter_name || '탈퇴한 사용자'} · 대기 중 신고 ${row.pending_count}건 · 받은 제재 ${row.sanction_count}건`,
    ),
    row.active_sanction_id
      ? h(
          'div',
          { class: 'report-active' },
          h('span', null, `이용 제한 중 · ${untilLabel(row.active_ends_at)}`),
          button('제한 풀기', { kind: 'soft', size: 'sm', onClick: () => lift(row, reload) }),
        )
      : null,
    pending ? button('검토하기', { block: true, kind: 'soft', onClick: () => openDecision(row, reload) }) : null,
  );
}

async function lift(row, reload) {
  const ok = await confirmDialog({
    title: `${row.target_name || '이 계정'}의 제한을 풀까요?`,
    message: '바로 글쓰기와 참여 신청을 다시 할 수 있어요.',
    confirmLabel: '제한 풀기',
  });
  if (!ok) return;
  try {
    await reportsApi.lift(row.active_sanction_id);
    toast('제한을 풀었어요.', { kind: 'ok' });
    reload();
  } catch (error) {
    toast(error.message, { kind: 'error', ms: 4200 });
  }
}

export function openReportAdmin({ onClose } = {}) {
  let status = 'pending';
  const slot = h('div', { 'aria-live': 'polite' });

  async function load() {
    const asked = status;
    slot.replaceChildren(spinner('신고를 불러오는 중…'));
    try {
      const rows = await reportsApi.adminList(asked);
      if (asked !== status) return;
      slot.replaceChildren(
        rows.length
          ? h('div', { class: 'list' }, ...rows.map((row) => reportRow(row, load)))
          : emptyState({
              iconName: 'flag',
              title: asked === 'pending' ? '검토할 신고가 없어요' : '처리한 신고가 없어요',
              body: asked === 'pending' ? '새 신고가 들어오면 여기에 쌓여요.' : '처리한 신고는 1년 뒤 지워져요.',
            }),
      );
    } catch (error) {
      if (asked === status) slot.replaceChildren(errorState(error, load));
    }
  }

  openSheet({
    title: '신고 관리',
    onClose,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          choiceGrid([{ value: 'pending', label: '검토 대기' }, { value: 'done', label: '처리함' }], status, (value) => {
            status = value;
            void load();
          }),
          slot,
        ),
      );
      void load();
    },
  });
}
