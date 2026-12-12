// 게시판 탭: 지역별 풋살·축구 매칭과 구장 양도 글.
//
// 모두의풋살 카페처럼 지역·종목으로 걸러 보고, 글을 쓸 때 날짜·시간·구장·금액만
// 넣으면 제목이 자동으로 만들어진다(lib/board.js). 읽기는 로그인 사용자 전체,
// 마감·삭제는 본인 글만 — 판단은 서버 RLS와 RPC가 한다.

import { board as boardApi } from '../api.js';
import { state } from '../store.js';
import {
  CATEGORIES,
  BOARD_SPORTS,
  SIDOS,
  EMPTY_FILTERS,
  sigunguFor,
  buildBoardTitle,
  buildBoardPayload,
  validateBoardDraft,
  filterPosts,
  sortPosts,
  postBadge,
  formatLongDate,
  formatTime,
  formatWon,
  dateBlock,
  normalizeSport,
  toInt,
  todayInSeoul,
} from '../lib/board.js';
import { h, button, icon, chip, personAvatar, openSheet, confirmDialog, toast, emptyState, spinner } from '../ui.js';
import { appHeader, renderScreen, iconButton } from './common.js';

// 탭을 오가도 고른 필터가 유지되게 모듈에 둔다.
const view = { filters: { ...EMPTY_FILTERS }, posts: [], loaded: false };

// 당겨서 새로고침(ui.js)이 보내는 신호: 다음 렌더에서 서버에서 다시 읽는다.
if (typeof window !== 'undefined') {
  window.addEventListener('jokbal:pullrefresh', () => {
    view.loaded = false;
  });
}

// ---------------------------------------------------------------------------
// 작은 조각
// ---------------------------------------------------------------------------

/** 게시판 행(author_name·author_avatar·author_preset)을 아바타가 읽는 모양으로. */
function authorOf(post) {
  return {
    display_name: post.author_name || '익명',
    avatar_path: post.author_avatar || null,
    avatar_preset: post.author_preset || null,
  };
}

function field(label, control, hint = null) {
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, label),
    control,
    hint ? h('span', { class: 'field-hint' }, hint) : null,
  );
}

function segRow(options, value, onChange) {
  const row = h('div', { class: 'vote-seg', style: { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } });
  function draw() {
    row.replaceChildren(
      ...options.map((option) =>
        h(
          'button',
          {
            class: `vote-btn${value === option.value ? ' is-active vote-ok' : ''}`,
            type: 'button',
            'aria-pressed': value === option.value ? 'true' : 'false',
            onclick: () => {
              value = option.value;
              draw();
              onChange?.(value);
            },
          },
          h('span', null, option.label),
          option.hint ? h('span', { class: 'sport-format' }, option.hint) : null,
        ),
      ),
    );
  }
  draw();
  return row;
}

async function copyText(text, label) {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else {
      const area = h('textarea', { class: 'offscreen' }, text);
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    toast(`${label}을(를) 복사했습니다.`, { kind: 'ok' });
  } catch {
    toast(text, { ms: 4000 });
  }
}

function timeAgo(value) {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '';
  const diff = Date.now() - then;
  if (diff < 60_000) return '방금';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}시간 전`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}일 전`;
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' }).format(
    new Date(then),
  );
  return p.replace('-', '.');
}

// ---------------------------------------------------------------------------
// 카드 · 목록
// ---------------------------------------------------------------------------

function postCard(post, { onOpen }) {
  const block = dateBlock(post.match_date);
  const info = postBadge(post);
  const closed = post.status === 'closed';
  // 제목에 이미 들어 있는 정보는 카드에서 한 번만 보여 준다:
  // 양도 금액은 오른쪽에 강조해 붙이고, 지역은 제목에 없을 때만 아래 줄에 적는다.
  const displayTitle =
    post.category === 'transfer' && post.price !== null && post.price !== undefined
      ? String(post.title || '').replace(/\s*\([\d,]+원\)\s*$/, '')
      : post.title;
  const showRegion = !String(post.title || '').includes(String(post.region_sido || '\u0000'));
  const timeLabel = formatTime(post.start_time);
  const showTime = Boolean(timeLabel) && !String(post.title || '').includes(timeLabel);
  return h(
    'button',
    {
      class: `board-card${closed ? ' is-closed' : ''}`,
      type: 'button',
      onclick: onOpen,
      'aria-label': post.title,
    },
    h(
      'div',
      { class: `date-block${post.category === 'transfer' ? ' is-transfer' : ''}` },
      h('b', null, block.day),
      h('span', null, block.weekday),
    ),
    h(
      'div',
      { class: 'board-main' },
      h(
        'div',
        { class: 'board-tags' },
        h('span', { class: `board-tag t-${post.category}` }, info.category),
        h('span', { class: 'board-tag t-sport' }, info.sport),
        showTime ? h('span', { class: 'board-time' }, timeLabel) : null,
        closed ? h('span', { class: 'board-tag t-closed' }, '마감') : null,
      ),
      h('span', { class: 'board-title' }, displayTitle),
      h(
        'div',
        { class: 'board-foot' },
        showRegion
          ? h('span', { class: 'board-region' }, [post.region_sido, post.region_sigungu].filter(Boolean).join(' '))
          : null,
        h(
          'span',
          { class: 'board-author' },
          personAvatar(authorOf(post), { size: 18, className: 'board-author-avatar' }),
          `${post.author_name || '익명'} · ${timeAgo(post.created_at)}`,
        ),
        info.price ? h('span', { class: 'board-price' }, info.price) : null,
      ),
    ),
    icon('chevron', { size: 16, className: 'chev' }),
  );
}

// ---------------------------------------------------------------------------
// 상세 시트
// ---------------------------------------------------------------------------

function infoRow(iconName, label, value, action = null) {
  return h(
    'div',
    { class: 'board-info' },
    h('span', { class: 'board-info-icon' }, icon(iconName, { size: 16 })),
    h(
      'div',
      { class: 'board-info-main' },
      h('span', { class: 'board-info-label' }, label),
      h('span', { class: 'board-info-value' }, value),
    ),
    action,
  );
}

function openPostDetail(post, { onChanged }) {
  const mine = post.author_id === state.profile?.id;
  const info = postBadge(post);
  let sheet = null;
  let busy = false;

  async function setStatus(next) {
    if (busy) return;
    busy = true;
    try {
      await boardApi.update(post.id, { status: next });
      toast(next === 'closed' ? '마감했습니다.' : '다시 열었습니다.', { kind: 'ok' });
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4000 });
    } finally {
      busy = false;
    }
  }

  async function remove() {
    const ok = await confirmDialog({
      title: '글을 삭제할까요?',
      message: '삭제한 글은 되돌릴 수 없습니다.',
      confirmLabel: '삭제',
      danger: true,
    });
    if (!ok) return;
    try {
      await boardApi.remove(post.id);
      toast('삭제했습니다.', { kind: 'ok' });
      sheet?.close();
      await onChanged?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4000 });
    }
  }

  const footer = mine
    ? h(
        'div',
        { class: 'board-actions' },
        button(post.status === 'closed' ? '다시 열기' : '마감하기', {
          block: true,
          size: 'lg',
          kind: post.status === 'closed' ? 'primary' : 'soft',
          iconName: post.status === 'closed' ? 'refresh' : 'check',
          onClick: () => setStatus(post.status === 'closed' ? 'open' : 'closed'),
        }),
        post.contact_info
          ? button('연락처 복사', {
              block: true,
              kind: 'ghost',
              iconName: 'copy',
              onClick: () => copyText(post.contact_info, '연락처'),
            })
          : null,
        button('글 삭제', { block: true, kind: 'danger', iconName: 'trash', onClick: remove }),
      )
    : post.contact_info
      ? button('연락처 복사', {
          block: true,
          size: 'lg',
          iconName: 'copy',
          onClick: () => copyText(post.contact_info, '연락처'),
        })
      : button('목록으로', { block: true, kind: 'ghost', size: 'lg', onClick: () => sheet?.close() });

  sheet = openSheet({
    title: post.title,
    subtitle: `${post.region_sido}${post.region_sigungu ? ` ${post.region_sigungu}` : ''} · ${post.author_name || '익명'}`,
    footer,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h(
            'div',
            { class: 'board-author-row' },
            personAvatar(authorOf(post), { size: 38 }),
            h(
              'div',
              { class: 'board-author-main' },
              h('b', null, post.author_name || '익명'),
              h('span', null, timeAgo(post.created_at)),
            ),
            post.author_id === state.profile?.id ? h('span', { class: 'board-me' }, '내 글') : null,
          ),
          h(
            'div',
            { class: 'board-tags' },
            h('span', { class: `board-tag t-${post.category}` }, info.category),
            h('span', { class: 'board-tag t-sport' }, info.sport),
            h('span', { class: `board-tag ${post.status === 'closed' ? 't-closed' : 't-open'}` }, info.status),
            info.price ? h('span', { class: 'board-price' }, info.price) : null,
          ),
          h(
            'div',
            { class: 'board-info-list' },
            infoRow(
              'calendar',
              '일시',
              `${formatLongDate(post.match_date)} ${formatTime(post.start_time)}`.trim(),
            ),
            infoRow('pin', '구장', [post.venue_name, post.venue_address].filter(Boolean).join(' · '), null),
            post.category === 'transfer' && info.price ? infoRow('flag', '양도 금액', info.price) : null,
            post.contact_info ? infoRow('mail', '연락', post.contact_info) : null,
            infoRow('clock', '등록', timeAgo(post.created_at)),
          ),
          post.venue_address
            ? button('구장 주소 복사', {
                block: true,
                kind: 'soft',
                iconName: 'copy',
                onClick: () => copyText(post.venue_address, '구장 주소'),
              })
            : null,
          post.body ? h('p', { class: 'board-body' }, post.body) : h('p', { class: 'hint-box' }, '본문이 없습니다.'),
          post.status === 'closed' ? h('p', { class: 'hint-box' }, '마감된 글입니다. 그래도 연락처가 있으면 문의할 수 있어요.') : null,
        ),
      );
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 글 작성 시트 (자동 제목)
// ---------------------------------------------------------------------------

export function openCompose({ onDone } = {}) {
  const draft = {
    category: 'match',
    sport: state.teamId ? normalizeSport(state.teams.find((t) => t.id === state.teamId)?.mode) : 'futsal',
    sido: '인천',
    sigungu: '',
    date: todayInSeoul(),
    time: '20:00',
    venue: '',
    address: '',
    price: '',
    body: '',
    contact: '',
  };
  let customSigungu = '';

  const categoryRow = segRow(CATEGORIES, draft.category, (value) => {
    draft.category = value;
    priceField.hidden = value !== 'transfer';
    refresh();
  });
  const sportRow = segRow(BOARD_SPORTS, draft.sport, (value) => {
    draft.sport = value;
    refresh();
  });

  const sidoSelect = h(
    'select',
    { class: 'input' },
    ...SIDOS.map((sido) => h('option', { value: sido, selected: sido === draft.sido }, sido)),
  );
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
    refresh();
  });
  sigunguSelect.addEventListener('change', () => {
    if (sigunguSelect.value === '__custom__') {
      customSigungu = customInput.value.trim();
      draft.sigungu = customSigungu;
      customInput.hidden = false;
      customInput.focus();
    } else {
      customSigungu = '';
      draft.sigungu = sigunguSelect.value;
      customInput.hidden = true;
    }
    refresh();
  });
  customInput.addEventListener('input', () => {
    customSigungu = customInput.value.trim();
    draft.sigungu = customSigungu;
    refresh();
  });

  const dateInput = h('input', { class: 'input', type: 'date', value: draft.date, min: todayInSeoul() });
  const timeInput = h('input', { class: 'input', type: 'time', value: draft.time, step: 1800 });
  const venueInput = h('input', { class: 'input', placeholder: '예: 송도풋살파크 A구장', maxlength: 60 });
  const addressInput = h('input', { class: 'input', placeholder: '예: 인천 연수구 송도동 123', maxlength: 200 });
  const priceInput = h('input', {
    class: 'input',
    inputmode: 'numeric',
    placeholder: '예: 110000',
    value: draft.price,
  });
  const priceHint = h('span', { class: 'field-hint' });
  const bodyInput = h('textarea', {
    class: 'input textarea',
    rows: 5,
    maxlength: 4000,
    placeholder: '모집 인원, 경기 방식, 실력 수준 등 알려 주고 싶은 내용을 적어 주세요.',
  });
  const contactInput = h('input', {
    class: 'input',
    placeholder: '예: 카카오톡 오픈채팅 링크, 010-0000-0000',
    maxlength: 200,
  });

  const priceField = field(
    '양도 금액',
    h(
      'div',
      { class: 'price-input' },
      priceInput,
      h('span', { class: 'price-unit' }, '원'),
    ),
    '양도 글일 때만 입력합니다.',
  );
  priceField.hidden = draft.category !== 'transfer';

  const previewText = h('span', { class: 'board-preview-title' });
  const errorText = h('span', { class: 'board-preview-error' });

  function readDraft() {
    draft.date = dateInput.value;
    draft.time = timeInput.value;
    draft.venue = venueInput.value;
    draft.address = addressInput.value;
    draft.price = priceInput.value;
    draft.body = bodyInput.value;
    draft.contact = contactInput.value;
    if (sigunguSelect.value === '__custom__') draft.sigungu = customInput.value.trim();
    else draft.sigungu = sigunguSelect.value;
    return draft;
  }

  function refresh() {
    const current = readDraft();
    previewText.textContent = buildBoardTitle(current) || '제목이 여기에 자동으로 만들어집니다';
    const amount = toInt(current.price);
    priceHint.textContent =
      current.category === 'transfer' && amount !== null ? `${formatWon(amount)}으로 표시됩니다.` : '';
    errorText.textContent = '';
    errorText.hidden = true;
  }
  priceField.appendChild(priceHint);

  for (const el of [dateInput, timeInput, venueInput, addressInput, priceInput, bodyInput, contactInput]) {
    el.addEventListener('input', refresh);
    el.addEventListener('change', refresh);
  }

  let sheet = null;
  const saveButton = button('등록하기', {
    block: true,
    size: 'lg',
    iconName: 'check',
    onClick: async () => {
      const current = readDraft();
      const { ok, errors } = validateBoardDraft(current);
      if (!ok) {
        const first = Object.values(errors)[0];
        errorText.textContent = first;
        errorText.hidden = false;
        toast(first, { kind: 'error', ms: 3200 });
        return;
      }
      saveButton.disabled = true;
      try {
        const payload = buildBoardPayload(current, { authorId: state.profile?.id });
        await boardApi.create(payload);
        toast('글을 등록했습니다.', { kind: 'ok' });
        sheet?.close();
        await onDone?.();
      } catch (error) {
        toast(error.message, { kind: 'error', ms: 4200 });
      } finally {
        saveButton.disabled = false;
      }
    },
  });

  sheet = openSheet({
    title: '글쓰기',
    subtitle: '지역·날짜·구장을 넣으면 제목이 자동으로 만들어집니다.',
    footer: saveButton,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '구분'), categoryRow),
          h('div', { class: 'field' }, h('span', { class: 'field-label' }, '종목'), sportRow),
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, '지역'),
            h('div', { class: 'field-row' }, sidoSelect, sigunguSelect),
            customInput,
            h('span', { class: 'field-hint' }, '목록에 없는 동네는 “직접 입력”으로 적어 주세요.'),
          ),
          h('div', { class: 'field-row' }, field('날짜', dateInput), field('시작 시간', timeInput)),
          field('구장 이름', venueInput),
          field('구장 주소', addressInput, '상세 시트에서 주소를 복사할 수 있습니다.'),
          priceField,
          field('내용', bodyInput),
          field('연락 방법', contactInput, '오픈채팅 링크나 전화번호를 남기면 상대가 바로 연락합니다.'),
          h(
            'div',
            { class: 'board-preview' },
            h('span', { class: 'board-preview-label' }, '자동 제목'),
            previewText,
            errorText,
          ),
        ),
      );
      refresh();
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 화면
// ---------------------------------------------------------------------------

function filterBar(onChange) {
  const categoryChips = h('div', { class: 'chip-row' });
  const sportChips = h('div', { class: 'chip-row' });

  function drawCategories() {
    categoryChips.replaceChildren(
      chip('전체', { active: view.filters.category === 'all', onClick: () => set({ category: 'all' }) }),
      ...CATEGORIES.map((item) =>
        chip(item.label, { active: view.filters.category === item.value, onClick: () => set({ category: item.value }) }),
      ),
    );
  }
  function drawSports() {
    sportChips.replaceChildren(
      chip('전체 종목', { active: view.filters.sport === 'all', onClick: () => set({ sport: 'all' }) }),
      ...BOARD_SPORTS.map((item) =>
        chip(item.label, { active: view.filters.sport === item.value, onClick: () => set({ sport: item.value }) }),
      ),
    );
  }
  function set(patch) {
    view.filters = { ...view.filters, ...patch };
    drawCategories();
    drawSports();
    drawRegion();
    onChange?.();
  }

  const regionSelect = h(
    'select',
    {
      class: 'input board-region-select',
      'aria-label': '지역',
      onchange: () => set({ sido: regionSelect.value }),
    },
    h('option', { value: 'all' }, '지역 전체'),
    ...SIDOS.map((sido) => h('option', { value: sido }, sido)),
  );
  function drawRegion() {
    regionSelect.value = view.filters.sido;
    closedChip.classList.toggle('is-active', view.filters.hideClosed);
  }

  const closedChip = chip('마감 제외', {
    active: view.filters.hideClosed,
    onClick: () => set({ hideClosed: !view.filters.hideClosed }),
  });

  drawCategories();
  drawSports();
  drawRegion();

  return h(
    'div',
    { class: 'board-filters' },
    categoryChips,
    h('div', { class: 'board-filter-row' }, sportChips, closedChip),
    regionSelect,
  );
}

/**
 * 매칭·양도 게시판 본문 — 팀 탭의 '매칭·양도' 구역과 (옛 링크용) 게시판 화면이 함께 쓴다.
 * 필터·목록·글쓰기를 스스로 관리하고, 새로고침은 `body.reload()`로 부른다.
 */
export function boardBody(ctx, { onDone = null } = {}) {
  const listBox = h('div', { class: 'board-list' });
  const writeButton = h(
    'button',
    { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => openCompose({ onDone: () => reload(true) }) },
    icon('plus', { size: 15 }),
    '글쓰기',
  );
  const content = h(
    'div',
    { class: 'board-body' },
    h('div', { class: 'v3-sec' }, h('h3', null, '동네 매칭·구장 양도'), h('span', null, '우리 동네 팀과 자리')),
    filterBar(() => reload(true)),
    h('div', { class: 'row', style: { gap: '8px' } }, writeButton),
    listBox,
  );

  let loading = false;

  async function reload(force = false) {
    if (loading) return;
    if (view.loaded && !force) {
      draw();
      return;
    }
    loading = true;
    // 필터만 바꿨을 때는 이전 목록을 그대로 두고 조용히 새로 읽는다(화면 깜빡임 없이).
    if (!view.posts.length) listBox.replaceChildren(spinner('글을 불러오는 중…'));
    try {
      const rows = await boardApi.list(view.filters);
      view.posts = Array.isArray(rows) ? rows : [];
      view.loaded = true;
      draw();
    } catch (error) {
      listBox.replaceChildren(
        emptyState({
          iconName: 'alert',
          title: '글을 불러오지 못했습니다',
          body: error?.message || '잠시 뒤 다시 시도해 주세요.',
          actionLabel: '다시 시도',
          onAction: () => reload(true),
        }),
      );
    } finally {
      loading = false;
    }
  }

  function draw() {
    const visible = sortPosts(filterPosts(view.posts, view.filters));
    if (!visible.length) {
      listBox.replaceChildren(
        emptyState({
          iconName: 'board',
          title: view.filters.hideClosed || view.filters.category !== 'all' || view.filters.sport !== 'all' || view.filters.sido !== 'all'
            ? '조건에 맞는 글이 없어요'
            : '아직 올라온 글이 없어요',
          body: '첫 글을 올려 동네 팀을 찾거나 남는 구장 자리를 양도해 보세요.',
          actionLabel: '글쓰기',
          onAction: () => openCompose({ onDone: () => reload(true) }),
        }),
      );
      return;
    }
    listBox.replaceChildren(
      ...visible.map((post) =>
        postCard(post, {
          onOpen: () => openPostDetail(post, { onChanged: () => reload(true) }),
        }),
      ),
    );
  }

  content.reload = (force = false) => reload(force);
  content.draw = draw;
  // 구역을 처음 열 때 조용히 읽어 둔다(이미 읽었으면 캐시로 바로 그린다).
  void reload(false);
  return content;
}

async function build(root, ctx) {
  const header = appHeader({
    title: '매칭·양도',
    subtitle: '동네 풋살·축구 매칭과 구장 양도',
    right: [
      iconButton('plus', '글쓰기', () => openCompose({ onDone: () => screen.reload(true) })),
      iconButton('refresh', '새로고침', () => screen.reload(true)),
    ],
  });
  const body = boardBody(ctx);
  const content = h('div', { class: 'content' }, body);
  const screen = h('div', { class: 'screen' }, header, content);
  screen.reload = (force) => body.reload(force);
  return screen;
}

export async function renderBoard(root, ctx) {
  const screen = await renderScreen(root, ctx, () => build(root, ctx));
  await screen?.reload?.(false);
}

