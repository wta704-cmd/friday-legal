// 경기 리뷰 · 칭찬 카드 화면 조각 (DB 0031 match_reviews · match_praises).
//
//   · matchReviewCard(match)  — 경기 상세의 [경기 리뷰] 카드
//       팀원 누구나 별점(1~5) + 한 줄 의견. "운영진에게만 공개" 토글(기본 켜짐).
//       켜면 운영진과 본인만 보고(서버 RLS), 끄면 팀원 전체가 본다.
//   · matchPraiseCard(match)  — 경기 상세의 [칭찬 카드] 카드
//       팀원에게 배지 6종 + 짧은 한마디(익명 — 보낸 사람은 표시하지 않는다).
//       이 경기에서 내가 받은 칭찬(배지별 횟수 + 최근 한마디)을 함께 보여 준다.
//   · praiseBoardCard()       — 마이 화면의 [내가 받은 칭찬 카드] 누적 보드
//
// 0031이 아직 운영 서버에 없으면(코드 reviews_unavailable / praises_unavailable)
// 카드는 "서버 준비(0031) 후" 안내만 그리고 나머지 화면은 그대로 쓴다.
// 마이 화면 보드는 아직 서버에 없을 때 스스로 숨는다(빈 카드를 남기지 않는다).

import { matchReviews, matchPraises } from '../api.js';
import { state, loadMembers } from '../store.js';
import { h, icon, toast, spinner, personAvatar, switchToggle, setChildren, confirmDialog } from '../ui.js';
import * as fmt from '../lib/format.js';
import {
  REVIEW_COMMENT_MAX,
  PRAISE_NOTE_MAX,
  PRAISE_BADGES,
  buildPraiseBoard,
  normalizePraiseNote,
  normalizeReviewComment,
  praiseLabel,
  praiseRecipients,
  reviewSummary,
  sentPraiseKey,
  sentPraiseSet,
  sortReviews,
  validatePraise,
  validateReview,
} from '../lib/reviewPraise.js';

function starIcon(size, filled) {
  return icon('star', { size, className: filled ? 'rv-star-on' : 'rv-star-off', strokeWidth: filled ? 1.2 : 1.7 });
}

/** 읽기 전용 별점 — 채운 별 rating개 + 빈 별. */
export function starRow(rating, { size = 14, className = '' } = {}) {
  const value = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return h(
    'span',
    { class: `rv-stars is-static${className ? ` ${className}` : ''}`, 'aria-label': `별점 5점 만점에 ${value}점` },
    ...Array.from({ length: 5 }, (_, i) => starIcon(size, i < value)),
  );
}

// ---------------------------------------------------------------------------
// 경기 리뷰 카드
// ---------------------------------------------------------------------------

export function matchReviewCard(match) {
  const myId = state.profile?.id || null;
  const view = {
    loading: true,
    unavailable: false,
    error: null,
    rows: [],
    draft: { rating: 0, comment: '', staffOnly: true },
    saved: null,
    saving: false,
  };
  const root = h('div', { class: 'card rv-card' });

  function applyMine() {
    const mine = view.rows.find((row) => row.is_mine || (myId && row.user_id === myId)) || null;
    view.saved = mine;
    // 저장된 리뷰가 있으면 그 값으로 편집 상자를 채운다(수정).
    view.draft = {
      rating: Number(mine?.rating) || 0,
      comment: mine?.comment || '',
      staffOnly: mine ? Boolean(mine.staff_only) : true,
    };
  }

  async function load() {
    view.loading = true;
    view.error = null;
    draw();
    try {
      view.rows = sortReviews(await matchReviews.list(match.id));
      view.unavailable = false;
      applyMine();
    } catch (error) {
      if (error?.code === 'reviews_unavailable') view.unavailable = true;
      else view.error = error?.message || '리뷰를 불러오지 못했습니다.';
    } finally {
      view.loading = false;
      draw();
    }
  }

  async function save() {
    if (view.saving) return;
    const checked = validateReview(view.draft);
    if (!checked.ok) {
      toast(checked.message, { kind: 'error' });
      return;
    }
    if (!myId) {
      toast('로그인이 필요합니다.', { kind: 'error' });
      return;
    }
    view.saving = true;
    paintEditorState();
    try {
      await matchReviews.save(match.id, {
        userId: myId,
        rating: checked.value.rating,
        comment: checked.value.comment,
        staffOnly: view.draft.staffOnly,
      });
      toast(view.saved ? '리뷰를 수정했어요.' : '경기 리뷰를 남겼어요.', { kind: 'ok' });
      await load();
    } catch (error) {
      toast(error?.message || '리뷰를 저장하지 못했습니다.', { kind: 'error', ms: 4200 });
    } finally {
      view.saving = false;
      paintEditorState();
    }
  }

  async function remove() {
    if (!myId) return;
    const ok = await confirmDialog({
      title: '리뷰를 삭제할까요?',
      message: '남긴 별점과 한 줄 의견이 지워집니다.',
      confirmLabel: '삭제',
      danger: true,
    });
    if (!ok) return;
    try {
      await matchReviews.remove(match.id, myId);
      toast('리뷰를 삭제했어요.', { kind: 'ok' });
      await load();
    } catch (error) {
      toast(error?.message || '리뷰를 삭제하지 못했습니다.', { kind: 'error', ms: 4200 });
    }
  }

  // 편집 상자의 별점·버튼 상태만 제자리에서 갱신한다(입력 중 포커스를 잃지 않게).
  let starButtons = [];
  let saveButton = null;
  function paintEditorState() {
    for (const item of starButtons) {
      const on = item.dataset.value <= view.draft.rating;
      item.classList.toggle('is-on', on);
      item.setAttribute('aria-pressed', item.dataset.value === String(view.draft.rating) ? 'true' : 'false');
      item.replaceChildren(starIcon(24, on));
    }
    if (saveButton) {
      saveButton.disabled = view.saving || !(view.draft.rating >= 1);
      saveButton.textContent = '';
      saveButton.appendChild(icon('check', { size: 17 }));
      saveButton.appendChild(document.createTextNode(view.saving ? '저장 중…' : view.saved ? '리뷰 수정 저장' : '리뷰 남기기'));
    }
  }

  function editorBlock() {
    starButtons = Array.from({ length: 5 }, (_, i) => {
      const value = i + 1;
      return h(
        'button',
        {
          class: 'rv-star',
          type: 'button',
          dataset: { value: String(value) },
          'aria-label': `${value}점`,
          'aria-pressed': view.draft.rating === value ? 'true' : 'false',
          onclick: () => {
            view.draft.rating = value;
            paintEditorState();
          },
        },
        starIcon(24, value <= view.draft.rating),
      );
    });

    const commentInput = h('input', {
      class: 'rv-comment-input',
      type: 'text',
      maxlength: REVIEW_COMMENT_MAX,
      placeholder: '한 줄 의견 (예: 수비 라인이 좋았어요)',
      value: view.draft.comment,
      'aria-label': '한 줄 의견',
      oninput: (event) => {
        view.draft.comment = event.target.value;
      },
    });

    const visText = h('span', { class: 'rv-vis-text' });
    const paintVis = (next) => {
      visText.textContent = next ? '운영진과 나만 봅니다.' : '팀원 모두가 봅니다.';
    };
    const visSwitch = switchToggle({
      checked: view.draft.staffOnly,
      label: '운영진에게만 공개',
      onChange: (next) => {
        view.draft.staffOnly = next;
        paintVis(next);
      },
    });
    paintVis(view.draft.staffOnly);

    saveButton = h(
      'button',
      {
        class: 'btn btn-primary',
        type: 'button',
        disabled: view.saving || !(view.draft.rating >= 1),
        onclick: () => void save(),
      },
      icon('check', { size: 17 }),
      view.saved ? '리뷰 수정 저장' : '리뷰 남기기',
    );

    return h(
      'div',
      { class: 'rv-editor' },
      h(
        'div',
        { class: 'rv-editor-top' },
        h('span', { class: 'rv-editor-label' }, view.saved ? '내 리뷰 수정' : '내 리뷰'),
        h('span', { class: 'rv-stars', role: 'group', 'aria-label': '별점 선택' }, ...starButtons),
      ),
      commentInput,
      h(
        'div',
        { class: 'rv-visibility' },
        h(
          'div',
          { class: 'rv-visibility-main' },
          h('b', null, '운영진에게만 공개'),
          visText,
        ),
        visSwitch,
      ),
      h(
        'div',
        { class: 'rv-actions' },
        saveButton,
        view.saved
          ? h(
              'button',
              { class: 'btn btn-ghost rv-delete', type: 'button', onclick: () => void remove() },
              icon('trash', { size: 16 }),
              '삭제',
            )
          : null,
      ),
    );
  }

  function reviewItem(row) {
    const mine = row.is_mine || (myId && row.user_id === myId);
    const comment = String(row.comment || '').trim();
    return h(
      'div',
      { class: 'rv-item' },
      personAvatar(row, { size: 32, className: 'rv-item-avatar' }),
      h(
        'div',
        { class: 'rv-item-main' },
        h(
          'div',
          { class: 'rv-item-top' },
          h(
            'span',
            { class: 'rv-item-name' },
            row.display_name || '팀원',
            mine ? h('span', { class: 'me-tag is-mine' }, '나') : null,
          ),
          starRow(row.rating, { size: 12, className: 'rv-item-stars' }),
          h('span', { class: 'rv-item-date' }, fmt.formatMonthDay(row.updated_at || row.created_at)),
        ),
        comment
          ? h('p', { class: 'rv-item-comment' }, comment)
          : h('p', { class: 'rv-item-comment is-empty' }, '별점만 남겼어요.'),
        row.staff_only
          ? h('span', { class: 'rv-lock' }, icon('lock', { size: 11 }), '운영진만 보기')
          : null,
      ),
    );
  }

  function draw() {
    const head = h(
      'div',
      { class: 'rv-head' },
      h('h3', { class: 'card-title' }, '경기 리뷰'),
      h('span', { class: 'rv-head-note' }, '팀원 누구나 · 별점 + 한 줄 의견'),
    );

    if (view.loading) {
      setChildren(root, head, h('div', { class: 'rv-loading' }, spinner('리뷰를 불러오는 중…')));
      return;
    }
    if (view.unavailable) {
      setChildren(
        root,
        head,
        h('p', { class: 'rv-notice' }, '경기 리뷰는 지금은 쓸 수 없어요. 잠시 후 다시 시도해 주세요.'),
      );
      return;
    }
    if (view.error) {
      setChildren(
        root,
        head,
        h(
          'p',
          { class: 'rv-notice is-error' },
          view.error,
          ' ',
          h('button', { class: 'rv-retry', type: 'button', onclick: () => void load() }, '다시 불러오기'),
        ),
      );
      return;
    }

    const summary = reviewSummary(view.rows);
    const summaryBlock = summary.count
      ? h(
          'div',
          { class: 'rv-summary' },
          h('b', { class: 'rv-score' }, summary.averageText),
          h('div', { class: 'rv-summary-main' }, starRow(summary.average, { size: 15 }), h('span', { class: 'rv-summary-count' }, `${summary.count}명 참여`)),
        )
      : null;

    const list = view.rows.length
      ? h('div', { class: 'rv-list' }, ...view.rows.map(reviewItem))
      : h('p', { class: 'rv-empty' }, '아직 리뷰가 없어요. 첫 리뷰를 남겨 보세요.');

    setChildren(root, head, summaryBlock, editorBlock(), list);
    paintEditorState();
  }

  draw();
  void load();
  return root;
}

// ---------------------------------------------------------------------------
// 칭찬 카드 (경기 상세)
// ---------------------------------------------------------------------------

function praiseTile(row) {
  const badgeDef = PRAISE_BADGES.find((item) => item.id === row.badge) || null;
  const label = badgeDef?.label || praiseLabel(row.badge);
  const count = Number(row.praise_count) || 0;
  const note = String(row.latest_note || '').trim();
  return h(
    'div',
    { class: 'pr-rec' },
    h('span', { class: 'pr-rec-icon' }, icon(badgeDef?.iconName || 'award', { size: 16 })),
    h(
      'div',
      { class: 'pr-rec-main' },
      h(
        'div',
        { class: 'pr-rec-top' },
        h('b', { class: 'pr-rec-label' }, label),
        h('span', { class: 'pr-rec-count' }, `×${count}`),
      ),
      note ? h('p', { class: 'pr-rec-note' }, `“${note}”`) : h('p', { class: 'pr-rec-note is-empty' }, '한마디 없이 보낸 카드'),
    ),
  );
}

export function matchPraiseCard(match) {
  const myId = state.profile?.id || null;
  const view = {
    loading: true,
    unavailable: false,
    error: null,
    sent: [], // my_sent_praises 행
    received: [], // my_match_praises 행
    selectedTo: null,
    selectedBadge: null,
    note: '',
    sending: false,
  };
  const root = h('div', { class: 'card pr-card' });

  function sentMap() {
    const map = new Map();
    for (const row of view.sent || []) {
      if (row?.to_user_id && row?.badge) map.set(sentPraiseKey(row.to_user_id, row.badge), row);
    }
    return map;
  }

  function recipients() {
    return praiseRecipients(state.members || [], myId);
  }

  async function load() {
    view.loading = true;
    view.error = null;
    draw();
    try {
      if (!state.members?.some((member) => member.team_id === (match.team_id || state.teamId))) {
        await loadMembers(match.team_id || state.teamId).catch(() => []);
      }
      const [sent, received] = await Promise.all([
        matchPraises.sent(match.id),
        matchPraises.receivedForMatch(match.id),
      ]);
      view.sent = Array.isArray(sent) ? sent : [];
      view.received = Array.isArray(received) ? received : [];
      view.unavailable = false;
    } catch (error) {
      if (error?.code === 'praises_unavailable') view.unavailable = true;
      else view.error = error?.message || '칭찬 카드를 불러오지 못했습니다.';
    } finally {
      view.loading = false;
      draw();
    }
  }

  async function refreshSent() {
    try {
      const sent = await matchPraises.sent(match.id);
      view.sent = Array.isArray(sent) ? sent : [];
    } catch {
      /* 보낸 목록 갱신 실패는 다음 열람 때 다시 읽는다 */
    }
  }

  function selectRecipient(userId) {
    view.selectedTo = userId;
    const map = sentMap();
    const sentRow = view.selectedBadge ? map.get(sentPraiseKey(userId, view.selectedBadge)) : null;
    if (sentRow) view.note = sentRow.note || '';
    draw();
  }

  function selectBadge(badgeId) {
    view.selectedBadge = view.selectedBadge === badgeId ? null : badgeId;
    const map = sentMap();
    const sentRow = view.selectedTo && view.selectedBadge ? map.get(sentPraiseKey(view.selectedTo, view.selectedBadge)) : null;
    view.note = sentRow?.note || '';
    draw();
  }

  async function send() {
    if (view.sending) return;
    const checked = validatePraise({
      toUserId: view.selectedTo,
      badge: view.selectedBadge,
      note: view.note,
      selfId: myId,
    });
    if (!checked.ok) {
      toast(checked.message, { kind: 'error' });
      return;
    }
    const already = sentMap().has(sentPraiseKey(checked.value.toUserId, checked.value.badge));
    view.sending = true;
    draw();
    try {
      await matchPraises.send(match.id, checked.value);
      toast(already ? '칭찬 한마디를 고쳤어요.' : '익명 칭찬 카드를 보냈어요.', { kind: 'ok' });
      await refreshSent();
    } catch (error) {
      toast(error?.message || '칭찬 카드를 보내지 못했습니다.', { kind: 'error', ms: 4200 });
    } finally {
      view.sending = false;
      draw();
    }
  }

  async function undo() {
    if (view.sending || !view.selectedTo || !view.selectedBadge) return;
    view.sending = true;
    draw();
    try {
      await matchPraises.remove(match.id, { toUserId: view.selectedTo, badge: view.selectedBadge });
      toast('보낸 칭찬 카드를 취소했어요.', { kind: 'ok' });
      view.note = '';
      await refreshSent();
    } catch (error) {
      toast(error?.message || '카드를 취소하지 못했습니다.', { kind: 'error', ms: 4200 });
    } finally {
      view.sending = false;
      draw();
    }
  }

  function receivedBlock() {
    const rows = buildPraiseBoard(view.received).filter((item) => item.count > 0);
    if (!rows.length) {
      return h('p', { class: 'pr-empty' }, '아직 이 경기에서 받은 칭찬 카드가 없어요.');
    }
    return h('div', { class: 'pr-rec-list' }, ...view.received.map(praiseTile));
  }

  function draw() {
    const head = h(
      'div',
      { class: 'rv-head' },
      h('h3', { class: 'card-title' }, '칭찬 카드'),
      h('span', { class: 'rv-head-note' }, '경기 후 팀원에게 · 익명'),
    );

    if (view.loading) {
      setChildren(root, head, h('div', { class: 'rv-loading' }, spinner('칭찬 카드를 불러오는 중…')));
      return;
    }
    if (view.unavailable) {
      setChildren(root, head, h('p', { class: 'rv-notice' }, '칭찬 카드는 지금은 쓸 수 없어요. 잠시 후 다시 시도해 주세요.'));
      return;
    }
    if (view.error) {
      setChildren(
        root,
        head,
        h(
          'p',
          { class: 'rv-notice is-error' },
          view.error,
          ' ',
          h('button', { class: 'rv-retry', type: 'button', onclick: () => void load() }, '다시 불러오기'),
        ),
      );
      return;
    }

    const people = recipients();
    const map = sentMap();
    const sentSet = sentPraiseSet(view.sent);
    const pairKey =
      view.selectedTo && view.selectedBadge ? sentPraiseKey(view.selectedTo, view.selectedBadge) : null;
    const isSent = Boolean(pairKey && sentSet.has(pairKey));
    const sentRow = pairKey ? map.get(pairKey) : null;

    const recipientRow = people.length
      ? h(
          'div',
          { class: 'pr-people', role: 'group', 'aria-label': '칭찬할 팀원' },
          ...people.map((person) =>
            h(
              'button',
              {
                class: `pr-person${view.selectedTo === person.user_id ? ' is-active' : ''}`,
                type: 'button',
                'aria-pressed': view.selectedTo === person.user_id ? 'true' : 'false',
                onclick: () => selectRecipient(person.user_id),
              },
              personAvatar(person, { size: 26 }),
              h('span', { class: 'pr-person-name' }, person.display_name || '팀원'),
            ),
          ),
        )
      : h('p', { class: 'pr-empty' }, '칭찬 카드를 보낼 수 있는 팀원이 없어요.');

    const badgeGrid = h(
      'div',
      { class: 'pr-badges', role: 'group', 'aria-label': '칭찬 배지' },
      ...PRAISE_BADGES.map((item) => {
        const sentThis = view.selectedTo ? sentSet.has(sentPraiseKey(view.selectedTo, item.id)) : false;
        return h(
          'button',
          {
            class: `pr-badge${view.selectedBadge === item.id ? ' is-active' : ''}${sentThis ? ' is-sent' : ''}`,
            type: 'button',
            'aria-pressed': view.selectedBadge === item.id ? 'true' : 'false',
            onclick: () => selectBadge(item.id),
          },
          h('span', { class: 'pr-badge-icon' }, icon(item.iconName, { size: 16 })),
          h('span', { class: 'pr-badge-text' }, h('b', null, item.label), h('span', null, item.hint)),
          sentThis ? h('span', { class: 'pr-badge-sent' }, icon('check', { size: 12 })) : null,
        );
      }),
    );

    const noteInput = h('input', {
      class: 'rv-comment-input pr-note-input',
      type: 'text',
      maxlength: PRAISE_NOTE_MAX,
      placeholder: '짧은 칭찬 한마디 (선택 · 익명으로 전해져요)',
      value: view.note,
      'aria-label': '짧은 칭찬 한마디',
      oninput: (event) => {
        view.note = normalizePraiseNote(event.target.value);
      },
    });

    const canSend = Boolean(view.selectedTo && view.selectedBadge) && !view.sending;
    const primaryLabel = isSent ? '한마디 고치기' : '칭찬 카드 보내기';

    // 보냄 표시를 위해 이미 보낸 카드가 한마디를 보여 준다.
    const sentHint = isSent && sentRow
      ? h('p', { class: 'pr-sent-hint' }, `이미 보낸 카드예요${sentRow.note ? ` · “${sentRow.note}”` : ''}`)
      : null;

    setChildren(
      root,
      head,
      h(
        'div',
        { class: 'pr-section' },
        h('h4', { class: 'pr-sub' }, '이 경기에서 내가 받은 칭찬'),
        receivedBlock(),
      ),
      h(
        'div',
        { class: 'pr-section' },
        h('h4', { class: 'pr-sub' }, '팀원에게 칭찬 카드 보내기'),
        recipientRow,
        badgeGrid,
        noteInput,
        sentHint,
        h(
          'div',
          { class: 'rv-actions' },
          h(
            'button',
            {
              class: 'btn btn-primary',
              type: 'button',
              disabled: !canSend,
              onclick: () => void send(),
            },
            icon('heart', { size: 16 }),
            view.sending ? '보내는 중…' : primaryLabel,
          ),
          isSent
            ? h(
                'button',
                { class: 'btn btn-ghost rv-delete', type: 'button', disabled: view.sending, onclick: () => void undo() },
                icon('x', { size: 15 }),
                '취소',
              )
            : null,
        ),
      ),
    );
  }

  draw();
  void load();
  return root;
}

// ---------------------------------------------------------------------------
// 마이 화면 — 내가 받은 칭찬 카드 누적 보드
// ---------------------------------------------------------------------------

export function praiseBoardCard() {
  const view = { loading: true, unavailable: false, error: null, rows: [] };
  const root = h('div', { class: 'card pb-card' });

  async function load() {
    view.loading = true;
    draw();
    try {
      const rows = await matchPraises.receivedSummary();
      view.rows = Array.isArray(rows) ? rows : [];
      view.unavailable = false;
      view.error = null;
    } catch (error) {
      if (error?.code === 'praises_unavailable') view.unavailable = true;
      else view.error = error?.message || '받은 칭찬 카드를 불러오지 못했습니다.';
    } finally {
      view.loading = false;
      draw();
    }
  }

  function draw() {
    if (view.unavailable) {
      root.classList.add('pr-hidden');
      setChildren(root);
      return;
    }
    root.classList.remove('pr-hidden');

    const board = buildPraiseBoard(view.rows);
    const total = board.reduce((sum, item) => sum + item.count, 0);

    const head = h(
      'div',
      { class: 'rv-head' },
      h('h3', { class: 'card-title' }, '내가 받은 칭찬 카드'),
      total > 0 ? h('span', { class: 'pb-total' }, `총 ${total}장`) : h('span', { class: 'rv-head-note' }, '익명'),
    );

    if (view.loading) {
      setChildren(root, head, h('div', { class: 'rv-loading' }, spinner('칭찬 카드를 불러오는 중…')));
      return;
    }
    if (view.error) {
      setChildren(
        root,
        head,
        h(
          'p',
          { class: 'rv-notice is-error' },
          view.error,
          ' ',
          h('button', { class: 'rv-retry', type: 'button', onclick: () => void load() }, '다시 불러오기'),
        ),
      );
      return;
    }
    if (!total) {
      setChildren(
        root,
        head,
        h('p', { class: 'pb-empty' }, '아직 받은 칭찬 카드가 없어요. 경기 후 팀원에게 칭찬 카드를 주고받아 보세요.'),
      );
      return;
    }

    setChildren(
      root,
      head,
      h(
        'div',
        { class: 'pb-grid' },
        ...board.map((item) =>
          h(
            'div',
            { class: `pb-tile${item.count > 0 ? ' is-on' : ' is-off'}` },
            h('span', { class: 'pb-tile-icon' }, icon(item.iconName, { size: 16 })),
            h(
              'div',
              { class: 'pb-tile-main' },
              h(
                'div',
                { class: 'pb-tile-top' },
                h('b', { class: 'pb-tile-label' }, item.label),
                h('span', { class: 'pb-tile-count' }, `${item.count}`),
              ),
              item.latestNote
                ? h('p', { class: 'pb-tile-note' }, `“${item.latestNote}”`)
                : item.count > 0
                  ? h('p', { class: 'pb-tile-note is-empty' }, '한마디 없이 받은 카드')
                  : h('p', { class: 'pb-tile-note is-off' }, item.hint),
            ),
          ),
        ),
      ),
    );
  }

  draw();
  void load();
  return root;
}
