// 게시판 > 인원 모집 구역 — 용병·팀원 구하기 글.
//
// 카드는 레츠고알레(참석 카드)와 플랩풋볼(매치 목록)에서 가져온 골격을 따른다:
//   날짜 배지 → 시간·구장 → 제목 → 인원 막대(n/m) → 레벨·포지션·회비 알약 → [참여 신청]
// 목록에서 한 번에 신청하고, 상세 시트에서 포지션·한마디를 골라 신청할 수도 있다.

import { recruit as recruitApi } from '../api.js';
import { state } from '../store.js';
import { SIDOS, sigunguFor, todayInSeoul, formatTime, parseDateParts } from '../lib/board.js';
import {
  POSITIONS,
  LEVELS,
  RECRUIT_SPORTS,
  EMPTY_RECRUIT_FILTERS,
  buildRecruitPayload,
  validateRecruitDraft,
  visibleRecruits,
  statusOf,
  headcount,
  recruitAction,
  recruitChips,
  deadlineLabel,
  matchDayLabel,
  formatWhen,
  positionLabel,
  positionsLabel,
  normalizePosition,
  buildRecruitTitle,
  feeLabel,
} from '../lib/recruit.js';
import { h, button, chip, icon, personAvatar, openSheet, confirmDialog, toast, emptyState, spinner } from '../ui.js';
import { pickVenue } from './venues.js';
import { reportButton } from './report.js';
import { authorOf, field, segRow, timeAgo, copyText, venueLine, dateBadge, setupNotice } from './boardkit.js';

const view = { posts: [], loaded: false, missing: false, missingAt: 0, error: null, filters: { ...EMPTY_RECRUIT_FILTERS } };

if (typeof window !== 'undefined') {
  window.addEventListener('jokbal:pullrefresh', () => {
    view.loaded = false;
  });
}

/** 0021이 아직 없는 서버인가(PGRST205 · 테이블 없음). */
export function isRecruitSchemaMissing(error) {
  return /PGRST205|recruit_feed|recruit_posts|relation .* does not exist|could not find the table/i.test(
    `${error?.code || ''} ${error?.message || ''} ${error?.body?.message || ''}`,
  );
}

// ---------------------------------------------------------------------------
// 카드
// ---------------------------------------------------------------------------

function badgeOf(status) {
  return h('span', { class: `v9-badge is-${status.key}` }, status.label);
}

export function recruitCard(post, { onOpen, onApply, onCancel }) {
  const status = statusOf(post);
  const count = headcount(post);
  const parts = parseDateParts(post.match_date);
  const chips = recruitChips(post);
  const action = recruitAction(post, { userId: state.profile?.id });

  const cta =
    action.state === 'open'
      ? h('button', { class: 'v9-cta is-primary', type: 'button', onclick: (event) => { event.stopPropagation(); onApply?.(post); } }, '참여 신청')
      : action.state === 'joined'
        ? h('button', { class: 'v9-cta is-quiet', type: 'button', onclick: (event) => { event.stopPropagation(); onCancel?.(post); } }, '신청 취소')
        : action.state === 'mine'
          ? h('button', { class: 'v9-cta is-quiet', type: 'button', onclick: (event) => { event.stopPropagation(); onOpen?.(post); } }, action.label)
          : h('span', { class: `v9-cta is-done is-${action.state}` }, action.label);

  return h(
    'article',
    { class: `rc-card is-${status.key}` },
    h(
      'button',
      { class: 'rc-body', type: 'button', onclick: () => onOpen?.(post), 'aria-label': post.title },
      h(
        'div',
        { class: 'rc-top' },
        parts ? dateBadge(parts.day, parts.weekday, { tone: status.key === 'closed' ? 'is-dim' : '' }) : null,
        h(
          'div',
          { class: 'rc-when' },
          h('b', null, formatTime(post.start_time) || '시간 미정'),
          h('span', null, matchDayLabel(post)),
        ),
        badgeOf(status),
      ),
      h('h3', { class: 'rc-title' }, post.title),
      venueLine(post, { className: 'rc-venue' }),
      h(
        'div',
        { class: 'rc-count' },
        h(
          'span',
          { class: 'rc-count-num' },
          h('b', null, String(count.joined)),
          h('i', null, `/ ${count.need}명`),
        ),
        h('span', { class: 'rc-bar', 'aria-hidden': 'true' }, h('i', { style: { width: `${count.percent}%` } })),
        h(
          'span',
          { class: 'rc-remain' },
          status.key === 'closed' ? '마감' : count.remain ? `${count.remain}명 더` : '정원 참',
        ),
      ),
      h(
        'div',
        { class: 'rc-tags' },
        ...chips.map((c) =>
          h(
            'span',
            { class: `v9-pill is-${c.kind}${c.kind === 'pos' && c.tone !== 'any' ? ` is-pos-${c.tone}` : ''}` },
            c.label,
          ),
        ),
        h('span', { class: 'v9-pill is-plain' }, post.sport === 'soccer' ? '축구' : '풋살'),
      ),
    ),
    h(
      'div',
      { class: 'rc-foot' },
      h(
        'span',
        { class: 'rc-author' },
        personAvatar(authorOf(post), { size: 20, className: 'rc-author-avatar' }),
        h('span', null, `${post.author_name || '익명'} · ${timeAgo(post.created_at)}`),
      ),
      cta,
    ),
  );
}

// ---------------------------------------------------------------------------
// 상세 시트
// ---------------------------------------------------------------------------

function statBlock(post) {
  const count = headcount(post);
  return h(
    'div',
    { class: 'rc-stat' },
    h(
      'div',
      { class: 'rc-stat-main' },
      h('b', null, String(count.joined)),
      h('i', null, `/ ${count.need}명`),
      h('em', null, statusOf(post).key === 'closed' ? '마감된 모집' : `${count.remain}명 더 모집`),
    ),
    h('span', { class: 'rc-bar is-lg', 'aria-hidden': 'true' }, h('i', { style: { width: `${count.percent}%` } })),
  );
}

function infoLine(iconName, label, value) {
  if (!value) return null;
  return h(
    'div',
    { class: 'v9-info' },
    h('span', { class: 'v9-info-icon' }, icon(iconName, { size: 16 })),
    h('span', { class: 'v9-info-label' }, label),
    h('span', { class: 'v9-info-value' }, value),
  );
}

export function openRecruitDetail(post, { onChanged } = {}) {
  const mine = post.author_id === state.profile?.id;
  let sheet = null;
  let applicants = [];
  let myPosition = 'ANY';
  let applying = false;

  function applyFooter() {
    const action = recruitAction(post, { userId: state.profile?.id });
    if (mine) {
      return h(
        'div',
        { class: 'rc-actions' },
        button(post.status === 'closed' ? '다시 열기' : '모집 마감하기', {
          block: true,
          size: 'lg',
          kind: post.status === 'closed' ? 'primary' : 'soft',
          iconName: post.status === 'closed' ? 'refresh' : 'check',
          onClick: () => setStatus(post.status === 'closed' ? 'open' : 'closed'),
        }),
        h(
          'button',
          { class: 'v9-text-btn is-danger', type: 'button', onclick: remove },
          '글 삭제',
        ),
      );
    }
    if (action.state === 'joined') {
      return button('신청 취소', {
        block: true,
        size: 'lg',
        kind: 'soft',
        iconName: 'x',
        onClick: () => cancel(),
      });
    }
    if (action.state === 'closed' || action.state === 'full') {
      return button(action.state === 'full' ? '정원이 다 찼어요' : '마감된 모집이에요', { block: true, size: 'lg', kind: 'ghost' });
    }
    return h(
      'div',
      { class: 'rc-apply' },
      h(
        'div',
        { class: 'rc-apply-pos' },
        h('span', { class: 'field-label' }, '내 포지션'),
        segRow(POSITIONS, myPosition, (value) => {
          myPosition = value;
        }),
      ),
      button('참여 신청', { block: true, size: 'lg', iconName: 'check', onClick: () => apply() }),
    );
  }

  async function refreshSheet() {
    const rows = await recruitApi.applicants(post.id).catch(() => []);
    applicants = Array.isArray(rows) ? rows : [];
    const footer = sheet?.overlay.querySelector('.sheet-footer');
    if (footer) {
      footer.replaceChildren(applyFooter());
    }
    const slot = sheet?.body.querySelector('.rc-applicants');
    if (slot) slot.replaceChildren(...applicantNodes());
  }

  function applicantNodes() {
    if (!applicants.length) {
      return [h('p', { class: 'v9-hint' }, '아직 신청한 사람이 없어요. 첫 자리를 채워 보세요.')];
    }
    return [
      h(
        'div',
        { class: 'rc-appliers' },
        ...applicants.map((person) =>
          h(
            'div',
            { class: 'rc-applier' },
            personAvatar(
              { display_name: person.display_name, avatar_path: person.avatar_path, avatar_preset: person.avatar_preset },
              { size: 34 },
            ),
            h(
              'span',
              { class: 'rc-applier-main' },
              h('b', null, person.display_name || '익명'),
              person.message ? h('i', null, person.message) : null,
            ),
            h('span', { class: `v9-pill is-pos-${normalizePosition(person.position).toLowerCase()}` }, positionLabel(person.position)),
            person.user_id === state.profile?.id
              ? null
              : reportButton({ type: 'recruit_applicant', targetId: person.user_id, contextId: post.id, name: person.display_name }),
          ),
        ),
      ),
    ];
  }

  async function apply() {
    if (applying) return;
    applying = true;
    try {
      await recruitApi.apply(post.id, { position: myPosition });
      toast('참여 신청했습니다.', { kind: 'ok' });
      post = { ...post, joined_count: headcount(post).joined + 1, joined_by_me: true };
      await refreshSheet();
      await onChanged?.();
    } catch (error) {
      if (isRecruitSchemaMissing(error)) console.warn('[jokbal] recruit apply 실패(0021 이전 서버)', error?.code || '', error?.message || '');
      toast(
        isRecruitSchemaMissing(error) ? '지금은 신청할 수 없어요. 잠시 후 다시 시도해 주세요.' : error.message,
        { kind: 'error', ms: 4200 },
      );
    } finally {
      applying = false;
    }
  }

  async function cancel() {
    const ok = await confirmDialog({
      title: '신청을 취소할까요?',
      message: '취소하면 자리가 다시 열립니다.',
      confirmLabel: '신청 취소',
      danger: true,
    });
    if (!ok) return;
    try {
      await recruitApi.cancel(post.id);
      toast('신청을 취소했습니다.', { kind: 'ok' });
      post = { ...post, joined_count: Math.max(0, headcount(post).joined - 1), joined_by_me: false };
      await refreshSheet();
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  }

  async function setStatus(next) {
    try {
      await recruitApi.update(post.id, { status: next });
      toast(next === 'closed' ? '모집을 마감했습니다.' : '다시 열었습니다.', { kind: 'ok' });
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  }

  async function remove() {
    const ok = await confirmDialog({
      title: '모집 글을 삭제할까요?',
      message: '신청한 사람의 기록도 함께 사라집니다.',
      confirmLabel: '삭제',
      danger: true,
    });
    if (!ok) return;
    try {
      await recruitApi.remove(post.id);
      toast('삭제했습니다.', { kind: 'ok' });
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  }

  sheet = openSheet({
    title: post.title,
    subtitle: `${post.region_sido || ''}${post.region_sigungu ? ` ${post.region_sigungu}` : ''} · ${post.venue_name || '구장 미정'}`,
    footer: applyFooter(),
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack rc-detail' },
          h(
            'div',
            { class: 'rc-detail-top' },
            h(
              'div',
              null,
              h('p', { class: 'rc-detail-when' }, formatWhen(post)),
              h('p', { class: 'rc-detail-day' }, `${matchDayLabel(post)} · ${deadlineLabel(post)}`),
            ),
            badgeOf(statusOf(post)),
          ),
          statBlock(post),
          h(
            'div',
            { class: 'v9-info-list' },
            infoLine('pin', '구장', [post.venue_name, post.venue_address].filter(Boolean).join(' · ')),
            infoLine('users', '모집 포지션', positionsLabel(post.positions)),
            infoLine('activity', '레벨', LEVELS.find((l) => l.value === post.level)?.label || '무관'),
            infoLine('flag', '회비', feeLabel(post.fee)),
          ),
          post.note ? h('p', { class: 'v9-note' }, post.note) : null,
          h(
            'div',
            { class: 'rc-author-row' },
            personAvatar(authorOf(post), { size: 34 }),
            h('span', { class: 'rc-author-main' }, h('b', null, post.author_name || '익명'), h('i', null, `등록 ${timeAgo(post.created_at)}`)),
            mine
              ? h('span', { class: 'v9-pill is-mine' }, '내 글')
              : reportButton({ type: 'recruit_post', targetId: post.id, name: post.title }),
          ),
          h('div', { class: 'v9-list-head' }, h('h2', null, `신청한 사람 ${headcount(post).joined}`), null),
          h('div', { class: 'rc-applicants' }, ...applicantNodes()),
          post.contact_info
            ? button('연락처 복사', {
                block: true,
                kind: 'soft',
                iconName: 'copy',
                onClick: () => copyText(post.contact_info, '연락처'),
              })
            : null,
        ),
      );
      void refreshSheet();
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 작성 시트
// ---------------------------------------------------------------------------

export function openRecruitCompose({ onDone } = {}) {
  const team = state.teams?.find((item) => item.id === state.teamId);
  const draft = {
    sport: team?.mode === 'soccer' ? 'soccer' : 'futsal',
    sido: '인천',
    sigungu: '',
    date: todayInSeoul(),
    time: '20:00',
    venue: '',
    address: '',
    title: '',
    body: '',
    need: 2,
    positions: ['ANY'],
    level: 'any',
    fee: '',
    contact: '',
    deadline: '',
  };
  let customSigungu = '';
  let venue = null;

  const sportRow = segRow(RECRUIT_SPORTS, draft.sport, (value) => {
    draft.sport = value;
  });
  const positionRow = segRow(POSITIONS, draft.positions, (values) => {
    draft.positions = values;
  }, { multi: true, values: draft.positions });
  const levelRow = segRow(LEVELS, draft.level, (value) => {
    draft.level = value;
  });

  const sidoSelect = h('select', { class: 'input' }, ...SIDOS.map((sido) => h('option', { value: sido, selected: sido === draft.sido }, sido)));
  const sigunguSelect = h('select', { class: 'input' });
  const customInput = h('input', { class: 'input', placeholder: '예: 연수구 송도동', maxlength: 30 });
  customInput.hidden = true;

  function drawSigungu() {
    const list = sigunguFor(sidoSelect.value);
    sigunguSelect.replaceChildren(
      h('option', { value: '' }, '시/군/구'),
      ...list.map((item) => h('option', { value: item, selected: item === draft.sigungu }, item)),
      h('option', { value: '__custom__', selected: Boolean(customSigungu) }, '직접 입력'),
    );
    sigunguSelect.value = customSigungu ? '__custom__' : draft.sigungu || '';
    customInput.hidden = sigunguSelect.value !== '__custom__';
  }
  drawSigungu();
  sidoSelect.addEventListener('change', () => {
    draft.sido = sidoSelect.value;
    draft.sigungu = '';
    customSigungu = '';
    customInput.value = '';
    drawSigungu();
  });
  sigunguSelect.addEventListener('change', () => {
    customSigungu = sigunguSelect.value === '__custom__' ? customInput.value.trim() : '';
    draft.sigungu = sigunguSelect.value === '__custom__' ? customSigungu : sigunguSelect.value;
    customInput.hidden = sigunguSelect.value !== '__custom__';
    if (!customInput.hidden) customInput.focus();
  });
  customInput.addEventListener('input', () => {
    customSigungu = customInput.value.trim();
    draft.sigungu = customSigungu;
  });

  const titleInput = h('input', {
    class: 'input',
    maxlength: 60,
    placeholder: '예: 토요일 저녁 2명 구해요',
    oninput: () => {
      draft.title = titleInput.value;
      drawPreview();
    },
  });
  const dateInput = h('input', { class: 'input', type: 'date', value: draft.date, min: todayInSeoul() });
  const timeInput = h('input', { class: 'input', type: 'time', value: draft.time, step: 1800 });
  const deadlineInput = h('input', { class: 'input', type: 'date', value: draft.date, min: todayInSeoul() });
  const venueInput = h('input', { class: 'input', placeholder: '예: 송도풋살파크 A구장', maxlength: 60 });
  const addressInput = h('input', { class: 'input', placeholder: '예: 인천 연수구 송도동 123', maxlength: 200 });
  const needValue = h('b', { class: 'rc-need-value' }, `${draft.need}명`);
  const feeInput = h('input', { class: 'input', inputmode: 'numeric', placeholder: '0 (무료)' });
  const bodyInput = h('textarea', {
    class: 'input textarea',
    rows: 4,
    maxlength: 600,
    placeholder: '모이는 이유, 경기 방식, 준비물처럼 같이 뛸 사람이 알면 좋은 내용을 적어 주세요.',
  });
  const contactInput = h('input', { class: 'input', placeholder: '예: 오픈채팅 링크, 010-0000-0000', maxlength: 200 });
  const previewText = h('span', { class: 'v9-preview-title' });
  const errorText = h('span', { class: 'v9-form-error' });

  function drawPreview() {
    const title = titleInput.value.trim() || buildRecruitTitle({ ...draft, date: dateInput.value, time: timeInput.value });
    previewText.textContent = title;
  }

  const needBox = h(
    'div',
    { class: 'rc-need' },
    h(
      'button',
      { class: 'rc-need-btn', type: 'button', 'aria-label': '한 명 줄이기', onclick: () => setNeed(draft.need - 1) },
      icon('minus', { size: 17 }),
    ),
    needValue,
    h(
      'button',
      { class: 'rc-need-btn', type: 'button', 'aria-label': '한 명 늘리기', onclick: () => setNeed(draft.need + 1) },
      icon('plus', { size: 17 }),
    ),
  );

  function setNeed(next) {
    draft.need = Math.min(30, Math.max(1, Number(next) || 1));
    needValue.textContent = `${draft.need}명`;
    drawPreview();
  }

  dateInput.addEventListener('change', () => {
    draft.date = dateInput.value;
    if (!deadlineInput.value || deadlineInput.value < dateInput.value) deadlineInput.value = dateInput.value;
    drawPreview();
  });
  timeInput.addEventListener('change', () => {
    draft.time = timeInput.value;
    drawPreview();
  });
  venueInput.addEventListener('input', () => {
    draft.venue = venueInput.value;
    drawPreview();
  });
  addressInput.addEventListener('input', () => {
    draft.address = addressInput.value;
  });
  feeInput.addEventListener('input', () => {
    draft.fee = feeInput.value;
  });
  bodyInput.addEventListener('input', () => {
    draft.body = bodyInput.value;
  });
  contactInput.addEventListener('input', () => {
    draft.contact = contactInput.value;
  });

  const pickButton = h(
    'button',
    { class: 'btn btn-soft btn-sm', type: 'button' },
    icon('search', { size: 15 }),
    '구장 고르기',
  );
  pickButton.addEventListener('click', () => {
    pickVenue({
      mode: draft.sport,
      initial: venue,
      onPick: (picked) => {
        venue = picked;
        venueInput.value = picked.name || '';
        addressInput.value = picked.address_road || picked.address_jibun || '';
        draft.venue = venueInput.value;
        draft.address = addressInput.value;
        drawPreview();
      },
    });
  });

  function readDraft() {
    draft.date = dateInput.value;
    draft.time = timeInput.value;
    draft.deadline = deadlineInput.value || dateInput.value;
    draft.venue = venueInput.value.trim();
    draft.address = addressInput.value.trim();
    draft.title = titleInput.value.trim();
    draft.fee = feeInput.value;
    draft.body = bodyInput.value;
    draft.contact = contactInput.value;
    draft.sido = sidoSelect.value;
    draft.sigungu = sigunguSelect.value === '__custom__' ? customInput.value.trim() : sigunguSelect.value;
    return draft;
  }

  let sheet = null;
  const saveButton = button('모집 글 올리기', {
    block: true,
    size: 'lg',
    iconName: 'check',
    onClick: async () => {
      const current = readDraft();
      const { ok, errors } = validateRecruitDraft(current);
      if (!ok) {
        const first = Object.values(errors)[0];
        errorText.textContent = first;
        errorText.hidden = false;
        toast(first, { kind: 'error', ms: 3200 });
        return;
      }
      saveButton.disabled = true;
      try {
        await recruitApi.create(buildRecruitPayload(current, { authorId: state.profile?.id }));
        toast('모집 글을 올렸습니다.', { kind: 'ok' });
        sheet?.close();
        await onDone?.();
      } catch (error) {
        if (isRecruitSchemaMissing(error)) console.warn('[jokbal] recruit create 실패(0021 이전 서버)', error?.code || '', error?.message || '');
        toast(
          isRecruitSchemaMissing(error)
            ? '지금은 모집 글을 등록할 수 없어요. 잠시 후 다시 시도해 주세요.'
            : error.message,
          { kind: 'error', ms: 4600 },
        );
      } finally {
        saveButton.disabled = false;
      }
    },
  });

  sheet = openSheet({
    title: '인원 모집 글쓰기',
    subtitle: '날짜·구장·인원만 정하면 카드가 바로 만들어집니다.',
    footer: saveButton,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          field('제목', titleInput, '비우면 구장·인원으로 자동 제목을 만듭니다.'),
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '종목'), sportRow),
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, '지역'),
            h('div', { class: 'field-row' }, sidoSelect, sigunguSelect),
            customInput,
          ),
          h('div', { class: 'field-row' }, field('경기 날짜', dateInput), field('시작 시간', timeInput)),
          h(
            'div',
            { class: 'field' },
            h('div', { class: 'v9-field-head' }, h('span', { class: 'field-label' }, '구장'), pickButton),
            venueInput,
            addressInput,
          ),
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, '모집 인원'),
            needBox,
          ),
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '모집 포지션'), positionRow),
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '레벨'), levelRow),
          h('div', { class: 'field-row' }, field('회비', feeInput, '비우면 무료'), field('모집 마감', deadlineInput)),
          field('소개', bodyInput),
          field('연락 방법', contactInput, '오픈채팅 링크나 전화번호를 남기면 바로 연락이 옵니다.'),
          h(
            'div',
            { class: 'v9-preview' },
            h('span', { class: 'v9-preview-label' }, '카드 제목 미리보기'),
            previewText,
            errorText,
          ),
        ),
      );
      drawPreview();
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 목록 본문
// ---------------------------------------------------------------------------

export function recruitBody(ctx, { onChanged = null } = {}) {
  const listBox = h('div', { class: 'v9-list rc-list' });
  const countText = h('span', null, '');
  const statusChips = h('div', { class: 'v9-chips' });
  const positionChips = h('div', { class: 'v9-chips is-scroll' });

  function drawChips() {
    statusChips.replaceChildren(
      chip('모집중', { active: view.filters.status === 'open', onClick: () => setFilter({ status: 'open' }) }),
      chip('마감 포함', { active: view.filters.status === 'all', onClick: () => setFilter({ status: 'all' }) }),
    );
    positionChips.replaceChildren(
      chip('포지션 전체', { active: view.filters.position === 'all', onClick: () => setFilter({ position: 'all' }) }),
      ...POSITIONS.filter((p) => p.value !== 'ANY').map((p) =>
        chip(p.label, { active: view.filters.position === p.value, onClick: () => setFilter({ position: p.value }) }),
      ),
    );
  }

  function setFilter(patch) {
    view.filters = { ...view.filters, ...patch };
    drawChips();
    draw();
  }

  const content = h(
    'div',
    { class: 'v9-body' },
    statusChips,
    positionChips,
    h('div', { class: 'v9-list-meta' }, countText),
    listBox,
  );

  async function reload(force = false) {
    if (view.loaded && !force) {
      draw();
      return;
    }
    // 0021이 없다고 확인된 뒤에는 3분 동안 다시 묻지 않는다(구역을 오갈 때마다 404를 쌓지 않게).
    if (!force && view.missing && Date.now() - view.missingAt < 180_000) {
      draw();
      return;
    }
    if (!view.posts.length) listBox.replaceChildren(spinner('모집 글을 불러오는 중…'));
    try {
      const rows = await recruitApi.list();
      view.posts = Array.isArray(rows) ? rows : [];
      view.loaded = true;
      view.missing = false;
      view.error = null;
      draw();
    } catch (error) {
      view.loaded = false;
      // 0021이 아직 적용되지 않은 서버 — 치명 오류가 아니라 '준비 중'이다.
      view.missingAt = Date.now();
      view.missing = isRecruitSchemaMissing(error);
      if (view.missing) console.warn('[jokbal] recruit list 실패(0021 이전 서버)', error?.code || '', error?.message || '');
      view.error = error;
      draw();
    }
  }

  async function quickApply(post) {
    try {
      await recruitApi.apply(post.id, { position: 'ANY' });
      toast('참여 신청했습니다. 상세에서 포지션을 바꿀 수 있어요.', { kind: 'ok', ms: 3200 });
      await reload(true);
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  }

  async function quickCancel(post) {
    const ok = await confirmDialog({
      title: '신청을 취소할까요?',
      message: '취소하면 자리가 다시 열립니다.',
      confirmLabel: '신청 취소',
      danger: true,
    });
    if (!ok) return;
    try {
      await recruitApi.cancel(post.id);
      toast('신청을 취소했습니다.', { kind: 'ok' });
      await reload(true);
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  }

  function draw() {
    if (view.missing) {
      countText.textContent = '';
      listBox.replaceChildren(
        setupNotice({
          title: '인원 모집을 준비하고 있어요',
          body: '잠시 후 다시 확인해 주세요. 그동안 다른 게시판은 그대로 쓸 수 있어요.',
          onRetry: () => reload(true),
        }),
      );
      return;
    }
    if (view.error) {
      listBox.replaceChildren(
        emptyState({
          iconName: 'alert',
          title: '모집 글을 불러오지 못했습니다',
          body: view.error?.message || '잠시 뒤 다시 시도해 주세요.',
          actionLabel: '다시 시도',
          onAction: () => reload(true),
        }),
      );
      return;
    }
    const visible = visibleRecruits(view.posts, {
      userId: state.profile?.id,
      includeClosed: view.filters.status === 'all',
    }).filter((post) => {
      const status = statusOf(post);
      if (view.filters.status === 'open' && status.key === 'closed') return false;
      if (view.filters.position !== 'all') {
        const list = (post.positions || []).map(normalizePosition);
        const open = list.includes('ANY') || list.length === 0;
        if (!open && !list.includes(view.filters.position)) return false;
      }
      return true;
    });
    const openCount = visible.filter((post) => statusOf(post).key !== 'closed').length;
    countText.textContent = visible.length ? `모집중 ${openCount} · 전체 ${visible.length}` : '';
    if (!visible.length) {
      listBox.replaceChildren(
        emptyState({
          iconName: 'megaphone',
          title: view.filters.position !== 'all' || view.filters.status !== 'open' ? '조건에 맞는 모집이 없어요' : '아직 모집 글이 없어요',
          body: '우리 팀에 필요한 자리를 한 줄로 알려 보세요. 상대 팀·용병이 바로 신청합니다.',
          actionLabel: '모집 글 쓰기',
          onAction: () => openRecruitCompose({ onDone: () => reload(true) }),
        }),
      );
      return;
    }
    listBox.replaceChildren(
      ...visible.map((post) =>
        recruitCard(post, {
          onOpen: (row) => openRecruitDetail(row, { onChanged: () => reload(true) }),
          onApply: (row) => quickApply(row),
          onCancel: (row) => quickCancel(row),
        }),
      ),
    );
  }

  drawChips();
  void reload(false);

  content.reload = (force = false) => reload(force);
  content.draw = draw;
  return content;
}
