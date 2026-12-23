// 게시판 > 자유 구역 — 날짜·구장 없는 이야기 글과 한 줄 댓글.
//
// 자유 글은 board_posts의 category='free'로 저장한다(0021). 그 전 서버에서는
// check 제약에 걸려 등록이 거절되므로, 그때는 이유를 그대로 알려 준다.

import { board as boardApi, boardComments } from '../api.js';
import { state } from '../store.js';
import { h, button, openSheet, confirmDialog, toast, emptyState, spinner, personAvatar } from '../ui.js';
import { authorOf, field, timeAgo } from './boardkit.js';
import { reportButton } from './report.js';

const FREE_FILTERS = { category: 'free', sport: 'all', sido: 'all', hideClosed: false };
const view = { posts: [], loaded: false };

if (typeof window !== 'undefined') {
  window.addEventListener('jokbal:pullrefresh', () => {
    view.loaded = false;
  });
}

function isSchemaMissing(error) {
  const text = `${error?.code || ''} ${error?.message || ''} ${error?.body?.message || ''}`;
  return /PGRST205|relation .* does not exist|could not find the table/i.test(text);
}

export function openFreeCompose({ onDone } = {}) {
  const draft = { title: '', body: '' };
  const titleInput = h('input', { class: 'input', maxlength: 120, placeholder: '예: 이번 주말 같이 뛸 팀 찾습니다' });
  const bodyInput = h('textarea', {
    class: 'input textarea',
    rows: 7,
    maxlength: 4000,
    placeholder: '하고 싶은 이야기를 자유롭게 적어 주세요.',
  });
  let sheet = null;
  const save = button('올리기', {
    block: true,
    size: 'lg',
    iconName: 'check',
    onClick: async () => {
      draft.title = titleInput.value.trim();
      draft.body = bodyInput.value.trim();
      if (draft.title.length < 2) {
        toast('제목을 2자 이상 적어 주세요.', { kind: 'error' });
        return;
      }
      save.disabled = true;
      try {
        await boardApi.create({
          author_id: state.profile?.id,
          category: 'free',
          sport: state.teams?.find((t) => t.id === state.teamId)?.mode === 'soccer' ? 'soccer' : 'futsal',
          region_sido: '',
          region_sigungu: '',
          match_date: null,
          start_time: null,
          venue_name: null,
          venue_address: '',
          price: null,
          title: draft.title,
          body: draft.body,
          contact_info: '',
        });
        toast('글을 올렸습니다.', { kind: 'ok' });
        sheet?.close();
        await onDone?.();
      } catch (error) {
        const missing = error?.code === '23514' || isSchemaMissing(error);
        if (missing) console.warn('[jokbal] freeboard create 실패(0021 이전 서버)', error?.code || '', error?.message || '');
        const message = missing
          ? '지금은 글을 올릴 수 없어요. 잠시 후 다시 시도해 주세요.'
          : error.message;
        toast(message, { kind: 'error', ms: 4600 });
      } finally {
        save.disabled = false;
      }
    },
  });
  sheet = openSheet({
    title: '자유 글쓰기',
    subtitle: '날짜·구장 없이 편하게 쓰는 이야기',
    footer: save,
    render: (body) => {
      body.appendChild(
        h('div', { class: 'stack' }, field('제목', titleInput), field('내용', bodyInput)),
      );
    },
  });
  return sheet;
}

export function openFreeDetail(post, { onChanged } = {}) {
  const mine = post.author_id === state.profile?.id;
  let sheet = null;
  let comments = [];
  let commentsMissing = false;

  function commentNodes() {
    if (commentsMissing) {
      return [h('p', { class: 'v9-hint' }, '댓글은 지금 불러올 수 없어요. 잠시 후 다시 시도해 주세요.')];
    }
    if (!comments.length) return [h('p', { class: 'v9-hint' }, '첫 댓글을 남겨 보세요.')];
    return comments.map((row) =>
      h(
        'div',
        { class: 'fb-comment' },
        personAvatar(authorOf(row), { size: 26 }),
        h(
          'span',
          { class: 'fb-comment-main' },
          h('b', null, row.author_name || '익명'),
          h('span', { class: 'fb-comment-body' }, row.body),
          h('i', null, timeAgo(row.created_at)),
        ),
        row.author_id === state.profile?.id
          ? null
          : reportButton({ type: 'board_comment', targetId: row.id, name: row.author_name }),
      ),
    );
  }

  async function loadComments() {
    const slot = sheet?.body.querySelector('.fb-comments');
    if (!slot) return;
    try {
      const rows = await boardComments.list(post.id);
      comments = Array.isArray(rows) ? rows : [];
      commentsMissing = false;
    } catch (error) {
      commentsMissing = isSchemaMissing(error);
      comments = [];
    }
    slot.replaceChildren(...commentNodes());
  }

  const input = h('input', { class: 'input', maxlength: 600, placeholder: '한 줄 댓글' });
  const send = h(
    'button',
    { class: 'v9-cta is-primary', type: 'button' },
    '등록',
  );
  send.addEventListener('click', async () => {
    const body = input.value.trim();
    if (!body) return;
    send.disabled = true;
    try {
      await boardComments.add(post.id, body, { authorId: state.profile?.id });
      input.value = '';
      await loadComments();
    } catch (error) {
      if (isSchemaMissing(error)) console.warn('[jokbal] comment add 실패(0021 이전 서버)', error?.code || '', error?.message || '');
      toast(isSchemaMissing(error) ? '지금은 댓글을 남길 수 없어요. 잠시 후 다시 시도해 주세요.' : error.message, { kind: 'error', ms: 4200 });
    } finally {
      send.disabled = false;
    }
  });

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
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  }

  sheet = openSheet({
    title: post.title,
    subtitle: `${post.author_name || '익명'} · ${timeAgo(post.created_at)}`,
    footer: h('div', { class: 'fb-comment-input' }, input, send),
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h(
            'div',
            { class: 'rc-author-row' },
            personAvatar(authorOf(post), { size: 34 }),
            h('span', { class: 'rc-author-main' }, h('b', null, post.author_name || '익명'), h('i', null, timeAgo(post.created_at))),
            mine
              ? h('span', { class: 'v9-pill is-mine' }, '내 글')
              : reportButton({ type: 'board_post', targetId: post.id, name: post.title }),
          ),
          post.body ? h('p', { class: 'fb-body' }, post.body) : h('p', { class: 'v9-hint' }, '본문이 없습니다.'),
          h('div', { class: 'v9-list-head' }, h('h2', null, '댓글')),
          h('div', { class: 'fb-comments' }, spinner('댓글을 불러오는 중…')),
          mine
            ? h('button', { class: 'v9-text-btn is-danger', type: 'button', onclick: remove }, '글 삭제')
            : null,
        ),
      );
      void loadComments();
    },
  });
  return sheet;
}

export function freeBody(ctx) {
  const listBox = h('div', { class: 'v9-list' });
  const content = h('div', { class: 'v9-body' }, listBox);

  async function reload(force = false) {
    if (view.loaded && !force) {
      draw();
      return;
    }
    if (!view.posts.length) listBox.replaceChildren(spinner('글을 불러오는 중…'));
    try {
      const rows = await boardApi.list(FREE_FILTERS);
      view.posts = (Array.isArray(rows) ? rows : []).filter((row) => row.category === 'free');
      view.loaded = true;
    } catch (error) {
      view.posts = [];
      view.loaded = false;
      listBox.replaceChildren(
        emptyState({
          iconName: 'alert',
          title: '글을 불러오지 못했습니다',
          body: error?.message || '잠시 뒤 다시 시도해 주세요.',
          actionLabel: '다시 시도',
          onAction: () => reload(true),
        }),
      );
      return;
    }
    draw();
  }

  function draw() {
    if (!view.posts.length) {
      listBox.replaceChildren(
        emptyState({
          iconName: 'board',
          title: '아직 자유 글이 없어요',
          body: '첫 이야기를 남겨 보세요. 팀 자랑, 장비 후기, 같이 뛸 사람 찾기 모두 좋아요.',
          actionLabel: '자유 글쓰기',
          onAction: () => openFreeCompose({ onDone: () => reload(true) }),
        }),
      );
      return;
    }
    listBox.replaceChildren(
      ...view.posts.map((post) =>
        h(
          'article',
          { class: 'fb-card' },
          h(
            'button',
            { class: 'fb-card-btn', type: 'button', onclick: () => openFreeDetail(post, { onChanged: () => reload(true) }) },
            h('h3', null, post.title),
            post.body ? h('p', null, post.body) : null,
            h(
              'span',
              { class: 'fb-card-foot' },
              personAvatar(authorOf(post), { size: 18 }),
              `${post.author_name || '익명'} · ${timeAgo(post.created_at)}`,
            ),
          ),
        ),
      ),
    );
  }

  void reload(false);
  content.reload = (force = false) => reload(force);
  content.draw = draw;
  return content;
}
