// 공통 UI 조각 (web-0.18.0) — 전 화면의 간격과 선택 컨트롤을 한 모양으로 맞춘다.
//
//   · 선택 컨트롤 규칙
//       2–4개 핵심·배타적   → 세그먼트(.v3-seg / .ux-sport)
//       3–6개 빠른 비교     → 컴팩트 칩 행(.ux-tierchip / .ux-pos)
//       6개↑ · 설명이 김    → 1줄 행 + 공통 바텀 피커(openPicker)
//       자주 안 바꾸는 옵션 → 접기 아코디언(uxAccordion)
//       되돌릴 수 없는 위험 → 분리된 하단 위험 구역(.sheet-danger)
//   · 시트 안 컴팩트 그룹(.ux-list / .ux-row)과 1줄 프로필 헤더(uxProfileHead)
//   · 클래스는 모두 ux- 접두사 — ux.css 한 파일에서 스타일을 맡는다.

import { h, icon, openSheet, personAvatar } from '../ui.js';
import { TIERS, SPORTS, positionsFor, positionGroup, normalizeMode } from './positions.js';

// ---------------------------------------------------------------------------
// 컴팩트 리스트 그룹
// ---------------------------------------------------------------------------

/** 테두리 하나로 묶는 컴팩트 그룹. 자식 행은 uxRow / uxTierRow 등. */
export function uxGroup(...children) {
  return h('div', { class: 'ux-list' }, ...children.flat(4).filter(Boolean));
}

/**
 * 1줄 행: 왼쪽 라벨, 오른쪽 값(+⌄). onClick이 있으면 버튼.
 * @param {{label:string, value?:any, onClick?:Function, chevron?:boolean, className?:string, ariaLabel?:string}} opts
 */
export function uxRow({ label, value = null, onClick = null, chevron = false, className = '', ariaLabel = null, id = null }) {
  const tag = onClick ? 'button' : 'div';
  const chev = onClick && chevron ? icon('chevronDown', { size: 16, className: 'ux-chev' }) : null;
  return h(
    tag,
    {
      class: `ux-row${className ? ` ${className}` : ''}`,
      type: onClick ? 'button' : null,
      onclick: onClick || null,
      'aria-label': ariaLabel,
      id,
    },
    h('span', { class: 'ux-label' }, label),
    h('span', { class: 'ux-val' }, value, chev),
  );
}

/** 왼쪽 라벨 + 오른쪽 입력칸 1줄 행. */
export function uxFieldRow({ label, input, className = '' }) {
  return h(
    'label',
    { class: `ux-row ux-fieldrow${className ? ` ${className}` : ''}` },
    h('span', { class: 'ux-label' }, label),
    input,
  );
}

/** 그룹 아래 1줄 캡션 — hint-box 남발 대신 고른 항목의 설명 한 줄만.
 * 빈 캡션은 ux.css의 `.ux-cap:empty { display: none }`로 자리를 차지하지 않는다. */
export function uxCap(text = '', { tone = '' } = {}) {
  const el = h('p', { class: `ux-cap${tone ? ` ${tone}` : ''}` });
  if (text && typeof text !== 'string') el.replaceChildren(text);
  else if (text) el.textContent = text;
  return el;
}

// ---------------------------------------------------------------------------
// 1줄 프로필 헤더 (팀원 상세 시트)
// ---------------------------------------------------------------------------

export function uxProfileHead({ avatar, name, badge = null, meta = null, onClose = null, extra = null }) {
  return h(
    'div',
    { class: 'ux-head' },
    avatar,
    h(
      'div',
      { class: 'ux-who' },
      h(
        'div',
        { class: 'ux-nameline' },
        h('b', { class: 'ux-name' }, name),
        badge,
        extra,
      ),
      meta ? h('span', { class: 'ux-meta' }, meta) : null,
    ),
    onClose
      ? h(
          'button',
          { class: 'icon-btn ux-close', type: 'button', 'aria-label': '닫기', onclick: onClose },
          icon('x', { size: 17 }),
        )
      : null,
  );
}

// ---------------------------------------------------------------------------
// 공통 바텀 피커 — 6개↑ 또는 설명이 긴 선택지
// ---------------------------------------------------------------------------

/**
 * @param {object} o
 * @param {string} o.title        피커 제목
 * @param {string} [o.subtitle]   "박준호님에게 줄 직책을 골라 주세요"
 * @param {Array<{value:any, lead?:Node, title?:string, desc?:string, disabled?:boolean}>} o.options
 * @param {any}    o.value        지금 고른 값
 * @param {(value:any)=>void} [o.onPick]
 * @param {string|Node} [o.note]  피커 하단 1줄 안내
 * @param {string} [o.emptyLabel] 선택지가 없을 때
 */
export function openPicker({ title, subtitle = null, options = [], value = null, onPick = null, note = null, emptyLabel = '고를 수 있는 항목이 없습니다.' }) {
  let closed = false;
  const sheet = openSheet({
    title,
    sheetClass: 'ux-picker-sheet',
    customHead: ({ close }) => {
      const closeFn = () => {
        if (!closed) close();
      };
      return h(
        'div',
        { class: 'ux-picker-head' },
        h(
          'div',
          { class: 'ux-picker-titles' },
          h('h2', { class: 'ux-picker-title' }, title),
          subtitle ? h('p', { class: 'ux-picker-sub' }, subtitle) : null,
        ),
        h(
          'button',
          { class: 'icon-btn ux-close', type: 'button', 'aria-label': '닫기', onclick: closeFn },
          icon('x', { size: 17 }),
        ),
      );
    },
    onClose: () => {
      closed = true;
    },
    render: (body) => {
      const list = h('div', { class: 'ux-picklist', role: 'listbox', 'aria-label': title });
      if (!options.length) {
        list.appendChild(h('p', { class: 'ux-pick-empty' }, emptyLabel));
      } else {
        for (const opt of options) {
          const selected = String(opt.value) === String(value);
          list.appendChild(
            h(
              'button',
              {
                class: `ux-pick${selected ? ' is-selected' : ''}${opt.disabled ? ' is-locked' : ''}`,
                type: 'button',
                role: 'option',
                'aria-selected': selected ? 'true' : 'false',
                disabled: opt.disabled || null,
                onclick: () => {
                  if (opt.disabled) return;
                  onPick?.(opt.value);
                  sheet.close();
                },
              },
              h('span', { class: 'ux-pick-lead' }, opt.lead || h('span', { class: 'badge badge-muted' }, opt.label || String(opt.value))),
              h(
                'span',
                { class: 'ux-pick-main' },
                opt.title ? h('b', null, opt.title) : null,
                opt.desc ? h('span', { class: 'd' }, opt.desc) : null,
              ),
              h(
                'span',
                { class: 'mark' },
                opt.disabled ? icon('lock', { size: 15 }) : icon('check', { size: 18 }),
              ),
            ),
          );
        }
      }
      body.appendChild(
        h(
          'div',
          { class: 'ux-picker-body' },
          list,
          note
            ? h(
                'p',
                { class: 'ux-picker-note' },
                icon('lock', { size: 13 }),
                h('span', null, note),
              )
            : null,
        ),
      );
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 티어 — 컴팩트 칩 6개 (1티어~6티어, 다시 누르면 미지정)
// ---------------------------------------------------------------------------

export function tierChipRow({ value = null, onChange = null, disabled = false }) {
  let current = value;
  const row = h('div', { class: 'ux-tier', role: 'group', 'aria-label': '티어' });
  function draw() {
    row.replaceChildren(
      ...TIERS.map((option) =>
        h(
          'button',
          {
            class: `ux-tierchip${current === option.value ? ' is-active' : ''}`,
            type: 'button',
            'aria-pressed': current === option.value ? 'true' : 'false',
            disabled: disabled || null,
            title: `${option.label} · ${option.name}`,
            onclick: () => {
              if (disabled) return;
              current = current === option.value ? null : option.value;
              draw();
              onChange?.(current);
            },
          },
          option.label,
        ),
      ),
    );
  }
  draw();
  return {
    el: row,
    get value() {
      return current;
    },
    set(next) {
      current = next || null;
      draw();
    },
  };
}

// ---------------------------------------------------------------------------
// 포지션 — 종목 미니 세그 + (풋살) 칩 4개 / (축구) 바텀 피커
// ---------------------------------------------------------------------------

export function sportMiniSeg(sport, onChange) {
  const seg = h('div', { class: 'ux-sport', role: 'group', 'aria-label': '종목' });
  function draw() {
    seg.replaceChildren(
      ...['futsal', 'soccer'].map((value) =>
        h(
          'button',
          {
            class: sport === value ? 'is-active' : '',
            type: 'button',
            'aria-pressed': sport === value ? 'true' : 'false',
            onclick: () => {
              if (sport === value) return;
              sport = value;
              draw();
              onChange?.(value);
            },
          },
          SPORTS[value].label,
        ),
      ),
    );
  }
  draw();
  return seg;
}

function groupClass(sport, code) {
  return (positionGroup(sport, code) || '').toLowerCase();
}

/** 포지션 설명 1줄 (캡션·피커용). */
export function positionOption(sport, code) {
  if (!code) return null;
  return positionsFor(sport).find((option) => option.code === code) || null;
}

/**
 * 포지션 컨트롤: 종목 미니 세그 + 풋살 칩 4개 또는 축구 10종 바텀 피커.
 * 팀원 상세·가입 전 팀원·가입 시트가 모두 같은 것을 쓴다.
 *
 * @param {{mode?:string, soccer?:string|null, futsal?:string|null, onChange?:(state:{sport:string,code:string|null,soccer:string|null,futsal:string|null})=>void}} opts
 */
export function createPositionControl({ mode = 'futsal', soccer = null, futsal = null, onChange = null } = {}) {
  let sport = normalizeMode(mode);
  const codes = { soccer: soccer || null, futsal: futsal || null };
  const host = h('div', { class: 'ux-pos-control' });

  function emit(picked = null) {
    onChange?.({ sport, code: codes[sport], soccer: codes.soccer, futsal: codes.futsal, picked });
  }

  function pick(code) {
    codes[sport] = codes[sport] === code ? null : code;
    draw();
    emit(positionOption(sport, codes[sport]));
  }

  function openSoccerPicker() {
    const options = [
      {
        value: '',
        lead: h('span', { class: 'badge badge-muted ux-pick-badge' }, '없음'),
        desc: '포지션을 정하지 않습니다',
      },
      ...positionsFor('soccer').map((option) => ({
        value: option.code,
        lead: h('span', { class: `ux-pickcode ${groupClass('soccer', option.code)}` }, option.code),
        title: option.name,
        desc: option.desc,
      })),
    ];
    openPicker({
      title: '축구 포지션',
      subtitle: '한 가지를 고르면 라인업 자동 배분과 전술판에 쓰입니다',
      options,
      value: codes.soccer || '',
      onPick: (value) => {
        codes.soccer = value || null;
        draw();
        emit(positionOption('soccer', codes.soccer));
      },
    });
  }

  function draw() {
    const code = codes[sport];
    const picked = positionOption(sport, code);
    const rows = [];
    rows.push(
      h(
        'div',
        { class: 'ux-row ux-row-tight ux-pos-sport' },
        h('span', { class: 'ux-label' }, '포지션'),
        sportMiniSeg(sport, (next) => {
          sport = next;
          draw();
          emit(positionOption(sport, codes[sport]));
        }),
      ),
    );
    if (sport === 'futsal') {
      rows.push(
        h(
          'div',
          { class: 'ux-posrow', role: 'group', 'aria-label': '풋살 포지션' },
          ...positionsFor('futsal').map((option) => {
            const isOn = code === option.code;
            return h(
              'button',
              {
                class: `ux-pos${isOn ? ' is-active' : ''}`,
                type: 'button',
                'aria-pressed': isOn ? 'true' : 'false',
                title: option.desc,
                onclick: () => pick(option.code),
              },
              h('i', { class: groupClass('futsal', option.code) }),
              h('b', null, option.code),
              option.name,
            );
          }),
        ),
      );
    } else {
      rows.push(
        h(
          'button',
          { class: 'ux-row ux-pos-pickrow', type: 'button', 'aria-label': '축구 포지션 고르기', onclick: openSoccerPicker },
          h('span', { class: 'ux-label' }, '축구 포지션'),
          h(
            'span',
            { class: `ux-val${picked ? '' : ' is-empty'}` },
            picked
              ? [h('span', { class: `ux-pickcode ${groupClass('soccer', picked.code)}` }, picked.code), picked.name]
              : '선택 안 함',
            icon('chevronDown', { size: 16, className: 'ux-chev' }),
          ),
        ),
      );
    }
    // 고른 포지션 설명은 선택창(칩 행·피커 행) 바로 아래에 붙인다 — 고르면 즉시 바뀐다.
    rows.push(
      h(
        'p',
        { class: 'ux-pos-desc', 'aria-live': 'polite' },
        picked
          ? `${picked.code} ${picked.name} — ${picked.desc}`
          : '포지션을 고르면 역할 설명이 여기에 표시됩니다.',
      ),
    );
    host.replaceChildren(...rows);
  }
  draw();

  return {
    el: host,
    get sport() {
      return sport;
    },
    get code() {
      return codes[sport];
    },
    get soccer() {
      return codes.soccer;
    },
    get futsal() {
      return codes.futsal;
    },
    set(next = {}) {
      if (next.sport) sport = normalizeMode(next.sport);
      if ('soccer' in next) codes.soccer = next.soccer || null;
      if ('futsal' in next) codes.futsal = next.futsal || null;
      draw();
    },
    redraw: draw,
  };
}

// ---------------------------------------------------------------------------
// 접기 아코디언 — 자주 안 바꾸는 고급 옵션
// ---------------------------------------------------------------------------

/**
 * @param {{label:string, summary?:string, content:Node|Node[], open?:boolean, id?:string}} o
 */
export function uxAccordion({ label, summary = '', content, open = false, id = null, onToggle = null }) {
  let expanded = Boolean(open);
  const summaryEl = h('span', { class: 'sum' }, summary);
  const body = h('div', { class: 'ux-adv-body', id, hidden: !expanded }, content);
  const head = h(
    'button',
    {
      class: 'ux-row ux-adv',
      type: 'button',
      'aria-expanded': expanded ? 'true' : 'false',
      'aria-controls': id,
      onclick: () => {
        expanded = !expanded;
        head.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        body.hidden = !expanded;
        onToggle?.(expanded);
      },
    },
    h('span', { class: 'ux-label' }, icon('chevronDown', { size: 15, className: 'ux-chev ux-adv-chev' }), label),
    summaryEl,
  );
  return {
    el: h('div', { class: 'ux-adv-wrap' }, head, body),
    head,
    body,
    setSummary(text) {
      summaryEl.textContent = text;
    },
    get expanded() {
      return expanded;
    },
  };
}

// ---------------------------------------------------------------------------
// 작은 조각들
// ---------------------------------------------------------------------------

/** 시트 하단 위험 구역 — 되돌릴 수 없는 동작만 모은다. */
export function sheetDanger(...children) {
  return h('div', { class: 'sheet-danger ux-danger' }, ...children.flat(4).filter(Boolean));
}

/** 값 하나를 보여 주는 배지(라벨 옆). */
export function uxBadge(text, tone = 'muted') {
  return h('span', { class: `badge badge-${tone} ux-badge` }, text);
}

/** 피커용 계정 선택지 (가입 전 팀원 계정 연결). */
export function pickerAccountOption(member, roleLabel) {
  return {
    value: member.user_id,
    lead: personAvatar(member, { size: 30, className: 'ux-pick-avatar' }),
    title: member.display_name || '팀원',
    desc: roleLabel ? roleLabel(member.role) : '',
  };
}
