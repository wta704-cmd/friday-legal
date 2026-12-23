// 팀 상세 > 회비 구역 — 카뱅 모임통장 거래내역을 올려 이번 달 납부 현황과 잔액을 본다.
//
// 권한(0027)
//   · 열람: 팀원 전체 — 잔액·이번 달 납부 현황·입출금 내역
//   · 관리: 운영진(회장·부회장·주장·코치·서기) — 업로드·수기 입력·월 회비 설정·매칭 수정·삭제
//
// 0027이 아직 운영 서버에 없으면 안내 카드만 그리고 나머지 화면은 그대로 쓴다.

import { dues as duesApi } from '../api.js';
import { state, canManage } from '../store.js';
import {
  h,
  card,
  button,
  badge,
  icon,
  openSheet,
  toast,
  confirmDialog,
  personAvatar,
  spinner,
  section,
  chip,
  setChildren,
} from '../ui.js';
import { openPicker, uxCap, uxGroup } from '../lib/ux.js';
import * as fmt from '../lib/format.js';
import {
  buildDuesRows,
  checkDuesFile,
  currentMonthStart,
  duesSummary,
  filterDuplicates,
  matchDuesToMembers,
  monthStart,
  parseDuesCsv,
  readDuesFile,
} from '../lib/duesImport.js';

const STATUS_LABEL = {
  paid: '납부 완료',
  partial: '일부 납부',
  unpaid: '미납',
};

const STATUS_TONE = {
  paid: 'ok',
  partial: 'warn',
  unpaid: 'bad',
};

function won(value) {
  return `${fmt.formatNumber(Math.abs(Number(value) || 0))}원`;
}

function monthLabel(month) {
  const text = String(month || '');
  const matched = /^(\d{4})-(\d{2})/.exec(text);
  return matched ? `${Number(matched[1])}년 ${Number(matched[2])}월` : text;
}

function shiftMonth(month, delta) {
  const matched = /^(\d{4})-(\d{2})/.exec(String(month || ''));
  if (!matched) return month;
  const base = new Date(Date.UTC(Number(matched[1]), Number(matched[2]) - 1 + delta, 1));
  return `${base.getUTCFullYear()}-${String(base.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * 회비 구역. 팀 상세의 다섯 번째 탭(`#/team?team=<id>&seg=dues`).
 */
export function duesZone(team, ctx = {}) {
  const manager = canManage();
  const wrap = h('div', { class: 'stack dues' });
  const view = {
    loading: true,
    unavailable: false,
    error: null,
    entries: [],
    monthlyAmount: null,
    month: currentMonthStart(),
  };

  function activeMembers() {
    return state.members.filter((member) => member.status === 'active');
  }

  async function load() {
    view.loading = true;
    draw();
    try {
      const [settings, entries] = await Promise.all([duesApi.settings(team.id), duesApi.list(team.id)]);
      view.monthlyAmount = settings.monthlyAmount ?? null;
      view.entries = Array.isArray(entries) ? entries : [];
      view.unavailable = false;
      view.error = null;
    } catch (error) {
      if (error?.code === 'dues_unavailable') {
        view.unavailable = true;
      } else {
        view.error = error?.message || '회비 내역을 불러오지 못했습니다.';
      }
    } finally {
      view.loading = false;
      draw();
    }
  }

  function summaryCard(summary) {
    return h(
      'div',
      { class: 'card dues-summary' },
      h(
        'div',
        { class: 'dues-month-row' },
        h(
          'button',
          { class: 'icon-btn', type: 'button', 'aria-label': '이전 달', onclick: () => { view.month = shiftMonth(view.month, -1); draw(); } },
          icon('back', { size: 16 }),
        ),
        h('b', { class: 'dues-month' }, monthLabel(summary.month)),
        h(
          'button',
          { class: 'icon-btn', type: 'button', 'aria-label': '다음 달', onclick: () => { view.month = shiftMonth(view.month, 1); draw(); } },
          icon('chevron', { size: 16 }),
        ),
      ),
      h(
        'div',
        { class: 'dues-stats' },
        h('div', { class: 'dues-stat' }, h('span', { class: 'dues-stat-label' }, '통장 잔액'), h('b', { class: 'dues-stat-value' }, won(summary.balance))),
        h('div', { class: 'dues-stat' }, h('span', { class: 'dues-stat-label' }, '이번 달 입금'), h('b', { class: 'dues-stat-value is-in' }, `+${won(summary.income)}`)),
        h('div', { class: 'dues-stat' }, h('span', { class: 'dues-stat-label' }, '이번 달 지출'), h('b', { class: 'dues-stat-value is-out' }, `-${won(summary.expense)}`)),
      ),
      h(
        'div',
        { class: 'dues-rate' },
        h('div', { class: 'dues-rate-head' }, h('span', null, `납부율 ${summary.paidCount} / ${summary.memberCount}명`), view.monthlyAmount ? h('span', { class: 'dues-rate-amount' }, `월 회비 ${won(view.monthlyAmount)}`) : h('span', { class: 'dues-rate-amount is-empty' }, '월 회비 미설정')),
        h(
          'div',
          { class: 'dues-bar' },
          h('i', { class: 'is-paid', style: { width: `${summary.memberCount ? (summary.paidCount / summary.memberCount) * 100 : 0}%` } }),
          h('i', { class: 'is-partial', style: { width: `${summary.memberCount ? (summary.partialCount / summary.memberCount) * 100 : 0}%` } }),
        ),
      ),
    );
  }

  function statusRow(status) {
    const member = status.member || {};
    return h(
      'div',
      { class: 'dues-member' },
      personAvatar({ display_name: member.display_name, avatar_path: member.avatar_path, avatar_preset: member.avatar_preset }, { size: 34 }),
      h(
        'div',
        { class: 'dues-member-main' },
        h('span', { class: 'dues-member-name' }, member.display_name || '팀원'),
        h('span', { class: 'dues-member-sub' }, status.paid ? `${won(status.paid)} 입금` : '입금 없음'),
      ),
      badge(STATUS_LABEL[status.status] || status.status, STATUS_TONE[status.status] || 'muted'),
    );
  }

  function reviewRow(entry, summary) {
    const select = h(
      'select',
      { class: 'dues-select', 'aria-label': '입금자를 팀원으로 연결' },
      h('option', { value: '' }, '팀원 선택'),
      ...activeMembers().map((member) => h('option', { value: member.user_id }, member.display_name)),
    );
    return h(
      'div',
      { class: 'dues-review' },
      h(
        'div',
        { class: 'dues-review-main' },
        h('b', null, entry.counterparty_name || entry.memo || '이름 없음'),
        h('span', null, `${fmt.formatMonthDay(`${entry.entry_date}T00:00:00+09:00`)} · ${won(entry.amount)}`),
      ),
      select,
      button('연결', {
        kind: 'soft',
        size: 'sm',
        onClick: async () => {
          const userId = select.value;
          if (!userId) {
            toast('연결할 팀원을 고르세요.', { kind: 'info' });
            return;
          }
          try {
            await duesApi.update(entry.id, { matched_user_id: userId });
            toast('입금자를 연결했습니다.', { kind: 'ok' });
            await load();
          } catch (error) {
            toast(error.message, { kind: 'error' });
          }
        },
      }),
    );
  }

  function historyRow(entry) {
    const income = entry.kind === 'income';
    const member = activeMembers().find((row) => row.user_id === entry.matched_user_id);
    const title = entry.counterparty_name || entry.memo || (income ? '입금' : '출금');
    // 이름이 제목과 같으면 같은 글자를 두 번 쓰지 않는다(제목이 이미 그 사람 이름).
    const extra = [
      entry.memo && entry.memo !== title ? entry.memo : null,
      member && member.display_name !== title ? `→ ${member.display_name}` : null,
    ].filter(Boolean);
    return h(
      'div',
      { class: 'dues-row' },
      h(
        'div',
        { class: 'dues-row-main' },
        h('b', null, title),
        h('span', null, [fmt.formatMonthDay(`${entry.entry_date}T00:00:00+09:00`), ...extra].join(' · ')),
      ),
      h(
        'div',
        { class: `dues-row-amount${income ? ' is-in' : ' is-out'}` },
        h('b', null, `${income ? '+' : '-'}${won(entry.amount)}`),
        entry.balance_after !== null && entry.balance_after !== undefined ? h('span', null, `잔액 ${won(entry.balance_after)}`) : null,
      ),
    );
  }

  function draw() {
    if (view.loading) {
      wrap.replaceChildren(spinner('회비 내역을 불러오는 중…'));
      return;
    }
    if (view.unavailable) {
      // 조건부(null) 항목은 setChildren이 건너뛴다 — replaceChildren에 null을 넘기면 'null' 글자가 찍힌다.
      setChildren(
        wrap,
        h(
          'div',
          { class: 'hint-box' },
          h('b', null, '회비 기능은 서버 준비(0027) 후에 쓸 수 있어요.'),
          h('br'),
          '서버에 0027_team_dues.sql이 올라가면 이 탭에서 통장 잔액·납부 현황을 볼 수 있습니다.',
        ),
        manager
          ? h(
              'div',
              { class: 'hint-box' },
              '준비되는 대로 카뱅 모임통장 거래내역(CSV)을 올려 팀원별 납부·미납을 자동으로 정리할 수 있습니다.',
            )
          : null,
      );
      return;
    }
    if (view.error) {
      wrap.replaceChildren(
        h('div', { class: 'hint-box' }, view.error),
        button('다시 시도', { kind: 'soft', block: true, onClick: () => void load() }),
      );
      return;
    }

    const summary = duesSummary(view.entries, {
      members: activeMembers(),
      monthlyAmount: view.monthlyAmount,
      month: view.month,
    });

    setChildren(
      wrap,
      summaryCard(summary),
      section(
        '팀원 납부 현황',
        h('span', { class: 'section-note' }, `${summary.paidCount}/${summary.memberCount}명`),
        h('div', { class: 'card dues-list' }, ...(summary.statuses.length ? summary.statuses.map(statusRow) : [h('p', { class: 'field-hint' }, '팀원이 없습니다.')])),
      ),
      summary.unmatched.length
        ? section(
            '확인 필요',
            h('span', { class: 'section-note' }, `${summary.unmatched.length}건`),
            h('p', { class: 'field-hint' }, '입금자명이 팀원 이름과 달라 자동으로 연결하지 못했습니다. 팀원을 골라 연결해 주세요.'),
            h('div', { class: 'card dues-list' }, ...summary.unmatched.map((entry) => reviewRow(entry, summary))),
          )
        : null,
      manager
        ? h(
            'div',
            { class: 'dues-actions' },
            button('거래내역 올리기(CSV)', { kind: 'primary', iconName: 'upload', block: true, onClick: () => openDuesImport(team, load) }),
            h(
              'div',
              { class: 'dues-actions-row' },
              button('수기 추가', { kind: 'soft', iconName: 'plus', onClick: () => openManualEntry(team, view.monthlyAmount, load) }),
              button(view.monthlyAmount ? '월 회비 변경' : '월 회비 설정', {
                kind: 'ghost',
                iconName: 'edit',
                onClick: () => openDuesSetting(team, view.monthlyAmount, async (amount) => {
                  view.monthlyAmount = amount;
                  await load();
                }),
              }),
            ),
          )
        : null,
      section(
        '입출금 내역',
        h('span', { class: 'section-note' }, `${view.entries.length}건`),
        view.entries.length
          ? h(
              'div',
              { class: 'card dues-history' },
              ...view.entries
                .slice()
                .sort((first, second) =>
                  `${second.entry_date} ${second.entry_time || '00:00'} ${second.created_at || ''}`.localeCompare(
                    `${first.entry_date} ${first.entry_time || '00:00'} ${first.created_at || ''}`,
                  ),
                )
                .slice(0, 60)
                .map((entry) =>
                  manager
                    ? h(
                        'div',
                        { class: 'dues-row-wrap' },
                        historyRow(entry),
                        h(
                          'button',
                          {
                            class: 'icon-btn dues-row-del',
                            type: 'button',
                            'aria-label': '내역 삭제',
                            onclick: () =>
                              confirmDialog({
                                title: '이 내역을 지울까요?',
                                message: `${entry.counterparty_name || entry.memo || '내역'} ${won(entry.amount)} — 지우면 납부 현황에서도 빠집니다.`,
                                confirmLabel: '지우기',
                                danger: true,
                                onConfirm: async () => {
                                  try {
                                    await duesApi.remove(entry.id);
                                    toast('내역을 지웠습니다.', { kind: 'ok' });
                                    await load();
                                  } catch (error) {
                                    toast(error.message, { kind: 'error' });
                                  }
                                },
                              }),
                          },
                          icon('trash', { size: 16 }),
                        ),
                      )
                    : historyRow(entry),
                ),
            )
          : h('p', { class: 'hint-box' }, manager ? '카뱅 모임통장 거래내역을 올리면 여기에 쌓입니다.' : '아직 올린 내역이 없습니다.'),
      ),
    );
  }

  draw();
  void load();
  return wrap;
}

// ---------------------------------------------------------------------------
// 월 회비 설정
// ---------------------------------------------------------------------------

function openDuesSetting(team, current, onSaved) {
  let value = current ?? null;
  const field = h('input', {
    class: 'dues-input',
    type: 'number',
    inputmode: 'numeric',
    min: '0',
    step: '1000',
    placeholder: '예: 20000',
    value: current ? String(current) : '',
    'aria-label': '월 회비 금액',
  });
  const save = button('저장', { block: true, size: 'lg', iconName: 'check' });
  const sheet = openSheet({
    title: '월 회비 설정',
    subtitle: team.name,
    footer: save,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h('p', { class: 'field-hint' }, '이 금액을 기준으로 이번 달 납부/미납을 가릅니다. 0원으로 두면 입금이 있는지만 봅니다.'),
          field,
        ),
      );
    },
  });
  save.addEventListener('click', async () => {
    const amount = field.value === '' ? null : Number(String(field.value).replace(/[^0-9]/g, ''));
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
      toast('금액을 확인해 주세요.', { kind: 'error' });
      return;
    }
    save.disabled = true;
    save.textContent = '저장 중…';
    try {
      await duesApi.setMonthly(team.id, amount);
      toast(amount === null ? '월 회비 설정을 비웠습니다.' : `월 회비를 ${won(amount)}으로 저장했습니다.`, { kind: 'ok' });
      sheet.close();
      onSaved?.(amount);
    } catch (error) {
      toast(error.message, { kind: 'error' });
      save.disabled = false;
      save.textContent = '저장';
    }
  });
}

// ---------------------------------------------------------------------------
// 수기 추가
// ---------------------------------------------------------------------------

function openManualEntry(team, monthlyAmount, onSaved) {
  const today = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let kind = 'expense';
  const dateField = h('input', { class: 'dues-input', type: 'date', value: today, 'aria-label': '거래 날짜' });
  const amountField = h('input', { class: 'dues-input', type: 'number', inputmode: 'numeric', min: '1', step: '1000', placeholder: '예: 45000', 'aria-label': '금액' });
  const nameField = h('input', { class: 'dues-input', type: 'text', placeholder: '예: 인하대 풋살장 (대관)', maxlength: '40', 'aria-label': '거래처·내용' });
  // 입금/출금 = 2지선다 핵심 선택 → 세그먼트(.v3-seg)
  let memberId = '';
  const memberVal = h(
    'span',
    { class: 'ux-val is-empty' },
    '선택 안 함',
    icon('chevronDown', { size: 16, className: 'ux-chev' }),
  );
  const memberRow = h(
    'button',
    {
      class: 'ux-row',
      type: 'button',
      'aria-label': '입금한 팀원 고르기',
      onclick: () => {
        const active = state.members.filter((member) => member.status === 'active');
        openPicker({
          title: '입금한 팀원',
          subtitle: '이 입금을 이번 달 납부로 연결할 팀원을 골라 주세요',
          options: [
            { value: '', lead: h('span', { class: 'badge badge-muted ux-pick-badge' }, '없음'), desc: '팀원과 연결하지 않습니다' },
            ...active.map((member) => ({
              value: member.user_id,
              lead: personAvatar(member, { size: 30, className: 'ux-pick-avatar' }),
              title: member.display_name,
              desc: '팀원',
            })),
          ],
          value: memberId,
          onPick: (value) => {
            memberId = value || '';
            const picked = active.find((member) => member.user_id === memberId);
            memberVal.classList.toggle('is-empty', !picked);
            memberVal.replaceChildren(picked?.display_name || '선택 안 함', icon('chevronDown', { size: 16, className: 'ux-chev' }));
          },
          note: '입금이면 팀원을 골라 주면 이번 달 납부로 잡힙니다.',
        });
      },
    },
    h('span', { class: 'ux-label' }, '입금한 팀원'),
    memberVal,
  );
  const memberGroup = uxGroup(memberRow);
  memberGroup.hidden = true;

  const kindSeg = h('div', { class: 'v3-seg ux-seg3', role: 'tablist', 'aria-label': '입출금 구분' });
  function drawKind() {
    kindSeg.replaceChildren(
      ...[
        { value: 'income', label: '입금' },
        { value: 'expense', label: '출금' },
      ].map((option) =>
        h(
          'button',
          {
            class: option.value === kind ? 'is-active' : '',
            type: 'button',
            role: 'tab',
            'aria-selected': option.value === kind ? 'true' : 'false',
            onclick: () => {
              if (kind === option.value) return;
              kind = option.value;
              drawKind();
              memberGroup.hidden = kind !== 'income';
            },
          },
          option.label,
        ),
      ),
    );
  }
  drawKind();

  const save = button('추가', { block: true, size: 'lg', iconName: 'check' });
  const sheet = openSheet({
    title: '회비 내역 추가',
    subtitle: team.name,
    footer: save,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          kindSeg,
          h('label', { class: 'dues-field' }, h('span', null, '날짜'), dateField),
          h('label', { class: 'dues-field' }, h('span', null, '금액'), amountField),
          h('label', { class: 'dues-field' }, h('span', null, '거래처·내용'), nameField),
          memberGroup,
          uxCap('지출은 대관비·음료비처럼 통장에서 나간 돈입니다. 입금이면 팀원을 골라 주면 이번 달 납부로 잡힙니다.'),
        ),
      );
    },
  });

  save.addEventListener('click', async () => {
    const amount = Number(String(amountField.value).replace(/[^0-9]/g, ''));
    if (!amount) {
      toast('금액을 입력해 주세요.', { kind: 'error' });
      return;
    }
    if (!dateField.value) {
      toast('날짜를 골라 주세요.', { kind: 'error' });
      return;
    }
    save.disabled = true;
    save.textContent = '추가 중…';
    const entry = {
      entry_date: dateField.value,
      kind,
      amount,
      counterparty_name: nameField.value.trim() || null,
      memo: null,
      matched_user_id: kind === 'income' ? memberId || null : null,
    };
    try {
      await duesApi.insertMany(buildDuesRows(team.id, [entry], { createdBy: state.profile?.id || null, source: 'manual' }));
      toast('회비 내역을 추가했습니다.', { kind: 'ok' });
      sheet.close();
      onSaved?.();
    } catch (error) {
      toast(error.message, { kind: 'error' });
      save.disabled = false;
      save.textContent = '추가';
    }
  });
}

// ---------------------------------------------------------------------------
// 거래내역(CSV) 올리기
// ---------------------------------------------------------------------------

function openDuesImport(team, onSaved) {
  let parsed = null;
  let prepared = null;
  let busy = false;
  const summary = h('div', { class: 'roster-summary' }, h('p', { class: 'field-hint' }, '아직 파일을 고르지 않았습니다.'));
  const warnBox = h('div', { class: 'roster-warn' });
  const save = button('이 내역 저장', { block: true, size: 'lg', iconName: 'check', disabled: true });
  const fileInput = h('input', {
    type: 'file',
    accept: '.csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values',
    hidden: true,
    onchange: () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) void handleFile(file);
    },
  });

  async function handleFile(file) {
    const check = checkDuesFile(file);
    if (!check.ok) {
      toast(check.message, { kind: 'error', ms: 4400 });
      return;
    }
    try {
      parsed = await readDuesFile(file);
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4400 });
      return;
    }
    const members = state.members.filter((member) => member.status === 'active');
    const matched = matchDuesToMembers(parsed.entries, members, { month: null, monthlyAmount: null });
    const rows = buildDuesRows(team.id, matched.items.map((item) => ({ ...item, entry_date: item.date, entry_time: item.time, matched_user_id: item.matchedUserId })), {
      createdBy: state.profile?.id || null,
      source: 'csv',
    });
    const { fresh, duplicates } = filterDuplicates(rows);
    prepared = { rows, fresh, duplicates, matched, file: file.name };
    drawPreview();
  }

  function drawPreview() {
    if (!parsed) return;
    const rows = prepared.rows.length;
    const income = prepared.rows.filter((row) => row.kind === 'income').length;
    const linked = prepared.matched.items.filter((item) => item.matchedUserId).length;
    const review = prepared.matched.unmatched.length;
    summary.replaceChildren(
      ...[
        h(
          'div',
          { class: 'roster-head' },
          h('span', { class: 'roster-file' }, prepared.file),
          h('span', { class: 'badge badge-ok' }, `${rows}건`),
        ),
        h('p', { class: 'roster-line' }, `입금 ${income}건 · 출금 ${rows - income}건`),
        h('p', { class: 'roster-line' }, `팀원 자동 연결 ${linked}건 · 확인 필요 ${review}건`),
        prepared.duplicates.length ? h('p', { class: 'roster-line is-warn' }, `이미 있는 내역 ${prepared.duplicates.length}건은 건너뜁니다.`) : null,
      ].filter(Boolean),
    );
    const messages = [...parsed.errors.map((item) => `${item.line}행: ${item.message}`), ...parsed.warnings.map((item) => `${item.line}행: ${item.message}`)];
    warnBox.replaceChildren(
      ...(messages.length
        ? [
            h('p', { class: 'roster-warn-title' }, `확인이 필요한 줄 ${messages.length}개`),
            ...messages.slice(0, 6).map((message) => h('p', { class: 'roster-warn-item' }, message)),
            messages.length > 6 ? h('p', { class: 'roster-warn-item' }, `외 ${messages.length - 6}개`) : null,
          ].filter(Boolean)
        : []),
    );
    save.disabled = busy || !prepared.fresh.length;
  }

  save.addEventListener('click', async () => {
    if (busy || !prepared?.fresh.length) return;
    busy = true;
    save.disabled = true;
    save.textContent = '저장 중…';
    try {
      await duesApi.insertMany(prepared.fresh);
      toast(`${prepared.fresh.length}건을 저장했습니다.${prepared.duplicates.length ? ` (중복 ${prepared.duplicates.length}건 제외)` : ''}`, { kind: 'ok', ms: 3600 });
      sheet.close();
      onSaved?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4400 });
      busy = false;
      save.textContent = '이 내역 저장';
      drawPreview();
    }
  });

  const sheet = openSheet({
    title: '거래내역 올리기(CSV)',
    subtitle: `${team.name} · 카카오뱅크 모임통장`,
    footer: save,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack roster-import' },
          h(
            'div',
            { class: 'roster-drop' },
            h('p', { class: 'roster-drop-title' }, '카뱅 앱 → 모임통장 → [거래내역 내려받기]로 받은 CSV를 올려 주세요.'),
            h('p', { class: 'roster-drop-sub' }, '.csv · .tsv · .txt만 됩니다(매크로·실행 파일 차단, 최대 1MB·500건). 파일은 서버로 보내지 않고 이 브라우저 안에서만 읽습니다.'),
            h('div', { class: 'roster-drop-actions' }, button('파일 선택', { kind: 'soft', iconName: 'upload', onClick: () => fileInput.click() })),
            fileInput,
          ),
          summary,
          warnBox,
        ),
      );
    },
  });
}
