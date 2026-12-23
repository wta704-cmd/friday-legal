// 게시판 계열 화면(인원 모집 · 매칭·양도 · 자유)이 함께 쓰는 작은 조각.

import { h, icon, toast } from '../ui.js';

export function authorOf(post) {
  return {
    display_name: post.author_name || '익명',
    avatar_path: post.author_avatar || null,
    avatar_preset: post.author_preset || null,
  };
}

export function field(label, control, hint = null) {
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label' }, label),
    control,
    hint ? h('span', { class: 'field-hint' }, hint) : null,
  );
}

/**
 * 선택 줄(구분·종목·포지션·수준). 값 하나를 고른다.
 *   · 2~3개 핵심·배타적이고 하나만 고르는 자리(구분·종목) → 세그먼트(.v3-seg)
 *   · 3~5개 빠른 비교·다중 선택(포지션·수준) → 컴팩트 칩 그리드(.v9-choice)
 */
export function segRow(options, value, onChange, { multi = false, values = null } = {}) {
  let selected = value;
  let many = Array.isArray(values) ? [...values] : [];
  const asSeg = !multi && options.length <= 3;
  const row = h(
    asSeg ? 'div' : 'div',
    asSeg
      ? { class: 'v3-seg', role: 'group' }
      : {
          class: `v9-choice${multi ? ' is-multi' : ''}`,
          style: { gridTemplateColumns: `repeat(${Math.min(options.length, 5)}, minmax(0, 1fr))` },
        },
  );
  if (asSeg) row.setAttribute('aria-label', options.map((option) => option.label).join(' / '));
  function isOn(option) {
    return multi ? many.includes(option.value) : selected === option.value;
  }
  function draw() {
    row.replaceChildren(
      ...options.map((option) =>
        h(
          'button',
          {
            class: asSeg ? (isOn(option) ? 'is-active' : '') : `v9-choice-btn${isOn(option) ? ' is-active' : ''}`,
            type: 'button',
            role: asSeg ? 'tab' : null,
            'aria-pressed': asSeg ? null : isOn(option) ? 'true' : 'false',
            'aria-selected': asSeg ? (isOn(option) ? 'true' : 'false') : null,
            onclick: () => {
              if (multi) {
                const has = many.includes(option.value);
                // '무관'은 단독 선택. 다른 포지션을 고르면 '무관'은 풀린다.
                if (option.value === 'ANY') many = has ? ['ANY'] : ['ANY'];
                else {
                  many = many.filter((v) => v !== 'ANY');
                  if (has) many = many.filter((v) => v !== option.value);
                  else many = [...many, option.value];
                  if (!many.length) many = ['ANY'];
                }
                draw();
                onChange?.([...many]);
              } else {
                selected = option.value;
                draw();
                onChange?.(selected);
              }
            },
          },
          option.label,
        ),
      ),
    );
  }
  draw();
  return row;
}

export async function copyText(text, label) {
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

export function timeAgo(value) {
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

/** 목록 위 작은 제목 줄: 왼쪽 제목, 오른쪽 개수·보조 설명. */
export function listHead(title, meta = null) {
  return h(
    'div',
    { class: 'v9-list-head' },
    h('h2', null, title),
    meta ? h('span', null, meta) : null,
  );
}

/** 구장 한 줄(핀 아이콘 + 이름 · 주소). 길찾기는 상세 시트에서. */
export function venueLine(post, { className = '' } = {}) {
  const place = [post.venue_name, post.venue_address].filter(Boolean).join(' · ');
  if (!place) return null;
  return h(
    'span',
    { class: `v9-venue ${className}`.trim() },
    icon('pin', { size: 14 }),
    h('span', null, place),
  );
}

/** 날짜 배지 — 14 / 토. 오늘이면 '오늘'. */
export function dateBadge(day, weekday, { tone = '' } = {}) {
  return h(
    'span',
    { class: `v9-date ${tone}`.trim() },
    h('b', null, day),
    h('i', null, weekday),
  );
}

/** 준비 안 된 기능(마이그레이션 전)을 알리는 카드. */
export function setupNotice({ title, body, command, onRetry }) {
  return h(
    'div',
    { class: 'v9-setup' },
    h('span', { class: 'v9-setup-icon' }, icon('sparkles', { size: 20 })),
    h('h3', null, title),
    h('p', null, body),
    command
      ? h(
          'button',
          { class: 'v9-setup-cmd', type: 'button', onclick: () => copyText(command, '명령어') },
          h('code', null, command),
          icon('copy', { size: 15 }),
        )
      : null,
    onRetry
      ? h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: onRetry }, '다시 확인')
      : null,
  );
}
