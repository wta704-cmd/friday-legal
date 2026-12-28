// JOKBAL.L v4 뉴모피즘 둥근 유니폼 — 인라인 SVG 생성기 (web-0.24.0)
//
// 2026-12-28 정성민님이 승인한 `scratch/jokbal-ux-redesign-v4/` 시안을 앱에 옮긴 것.
//   · 실루엣 1개(path)만 쓴다 — 칼라 립·소매 립·파이핑·옆선·줄무늬·스티치 라인 없음.
//   · 레이어: ① radialGradient 몸판(좌상단 밝음 → 우하단 어두움)
//             ② 실루엣 클립 안쪽 형태광 ③ 어깨 확산광 ④ 안쪽 라이트 림 ⑤ 안쪽 다크 섀도
//             ⑥ 이름(중앙) + 아주 작은 포지션 1개(없으면 생략).
//   · 등번호·티어 배지·엠블럼·점수는 절대 그리지 않는다(0040 타인 티어 비공개 원칙).
//   · 팀 색 8색 팔레트(기존 scrimmage.js TEAM_PALETTE와 같은 key·순서)를 지원한다.
//     기본 옐로우 #F6D03F · 주황 #F57F2A · 검정 #262D38.
//   · 시안 대비 보정 2가지:
//      ① 5명 팀(3+2) 아랫줄을 오른쪽으로 쏠리게 두지 않고 정확히 가운데 정렬한다(kitGridColumns).
//      ② 검정 유니폼의 좌상단 흰 글로우를 뿌연 헤일로처럼 보이지 않게 은은·매트한 림 라이트로 낮췄다
//         (rimA 0.34 · rimWidth 7 · puff 0.05 · 드롭 라이트 0.07 — #11171F 위에서 실루엣은 또렷하게).
//
// DOM 없이도 테스트할 수 있도록 SVG 문자열(kitSvgMarkup·kitDefsMarkup)과 DOM 렌더(renderKits)를 나눈다.

export const KIT_NS = 'http://www.w3.org/2000/svg';
/** 무대 배경(단일 다크) — 유니폼은 이 배경 위에 카드 박스 없이 바로 뜬다. */
export const KIT_STAGE_BG = '#11171F';
export const KIT_VIEWBOX = 200;

// 통통하고 둥근 반팔 유니폼 실루엣 (시안 V1과 같은 path — 깊은 넥 스쿱 · 완만한 어깨 · 짧고 둥근 소매 끝)
export const KIT_SILHOUETTE =
  'M82 30C82 44 118 44 118 30' +
  'C130 29 143 32 152 40' +
  'C164 49 176 62 184 78' +
  'C187 92 178 105 163 107' +
  'C156 107 150 103 148 97' +
  'C150 120 150 146 147 168' +
  'C146 182 139 190 124 192' +
  'Q100 196 76 192' +
  'C61 190 54 182 53 168' +
  'C50 146 50 120 52 97' +
  'C50 103 44 107 37 107' +
  'C22 105 13 92 16 78' +
  'C24 62 36 49 48 40' +
  'C57 32 70 29 82 30Z';

// 팀 색 8색 — key·label·name·legacy 는 scrimmage.js TEAM_PALETTE와 같다(저장 데이터 호환).
//   light / body / deep : 몸판 radialGradient (좌상단 → 본색 → 우하단)
//   rim / rimA          : 안쪽 라이트 림 색과 불투명도
//   puff                : 어깨 확산광 불투명도
//   ink / inkSoft       : 이름·포지션 글자색과 포지션 불투명도 (본색 body 대비 이름 ≥ 5:1, 포지션 ≥ 4.5:1)
//   rimWidth / rimBlur  : 라이트 림 두께·번짐 (검정은 얇고 은은하게 — 매트 림 라이트)
export const KIT_PALETTE = [
  {
    key: 'yellow', label: '옐로우', name: '옐로우팀', legacy: '#FACC15',
    light: '#FFE27A', body: '#F6D03F', deep: '#CC9A10', mid: 0.46,
    formLight: 0.24, formDark: 0.16, rim: '#FFFBE2', rimA: 0.82, rimDark: 0.44, puff: 0.22,
    rimWidth: 11, rimBlur: 2.4, isLight: true, ink: '#1B1503', inkSoft: 0.78,
    pillText: '#1B1503', pillLight: '#FFE784', pillDeep: '#DDB01E',
  },
  {
    key: 'orange', label: '주황', name: '주황팀', legacy: '#F97316',
    light: '#FFA65A', body: '#F57F2A', deep: '#C75607', mid: 0.46,
    formLight: 0.22, formDark: 0.16, rim: '#FFE9D2', rimA: 0.80, rimDark: 0.42, puff: 0.20,
    rimWidth: 11, rimBlur: 2.4, isLight: true, ink: '#1F1206', inkSoft: 0.80,
    pillText: '#1F1206', pillLight: '#FFA65C', pillDeep: '#DB6914',
  },
  {
    key: 'black', label: '검정', name: '검정팀', legacy: '#1F2937',
    // 시안 보정 ②: 흰 글로우를 낮추고 매트한 림 라이트로 (#11171F 배경에서 실루엣은 라이트 림 + 다크 드롭으로 또렷하게)
    light: '#3E4B60', body: '#262D38', deep: '#141A24', mid: 0.42,
    formLight: 0.15, formDark: 0.30, rim: '#D3E1F5', rimA: 0.34, rimDark: 0.58, puff: 0.05,
    rimWidth: 7, rimBlur: 2.0, isLight: false, ink: '#F5F8FC', inkSoft: 0.80,
    pillText: '#F3F6F9', pillLight: '#3F4B5D', pillDeep: '#1E2530', pillBody: '#2B3443',
  },
  {
    key: 'blue', label: '파랑', name: '청팀', legacy: '#3B82F6',
    light: '#86B4FF', body: '#4A8DF8', deep: '#2463CF', mid: 0.46,
    formLight: 0.22, formDark: 0.16, rim: '#E3F0FF', rimA: 0.78, rimDark: 0.42, puff: 0.18,
    rimWidth: 11, rimBlur: 2.4, isLight: true, ink: '#04122B', inkSoft: 0.86,
    pillText: '#04122B', pillLight: '#86B4FF', pillDeep: '#2F72E0',
  },
  {
    key: 'white', label: '흰색', name: '백팀', legacy: '#94A3B8',
    light: '#FFFFFF', body: '#E8EDF4', deep: '#AEBACB', mid: 0.48,
    formLight: 0.20, formDark: 0.14, rim: '#FFFFFF', rimA: 0.86, rimDark: 0.40, puff: 0.18,
    rimWidth: 11, rimBlur: 2.4, isLight: true, ink: '#1B2430', inkSoft: 0.80,
    pillText: '#1B2430', pillLight: '#FFFFFF', pillDeep: '#C9D3E0',
  },
  {
    key: 'red', label: '빨강', name: '홍팀', legacy: '#EF4444',
    light: '#FF9797', body: '#C42B2B', deep: '#7E1717', mid: 0.46,
    formLight: 0.20, formDark: 0.18, rim: '#FFE1E1', rimA: 0.74, rimDark: 0.46, puff: 0.16,
    rimWidth: 11, rimBlur: 2.4, isLight: false, ink: '#FFF7F7', inkSoft: 0.90,
    pillText: '#FFF7F7', pillLight: '#E25555', pillDeep: '#A82222', pillBody: '#C42B2B',
  },
  {
    key: 'green', label: '초록', name: '초록팀', legacy: '#22C55E',
    light: '#7BE8A4', body: '#22C55E', deep: '#15803D', mid: 0.46,
    formLight: 0.22, formDark: 0.16, rim: '#DFFFEA', rimA: 0.80, rimDark: 0.42, puff: 0.18,
    rimWidth: 11, rimBlur: 2.4, isLight: true, ink: '#04210F', inkSoft: 0.82,
    pillText: '#04210F', pillLight: '#7BE8A4', pillDeep: '#17A34A',
  },
  {
    key: 'purple', label: '보라', name: '보라팀', legacy: '#8B5CF6',
    light: '#C9B3FF', body: '#A57AFB', deep: '#6B3FD1', mid: 0.46,
    formLight: 0.22, formDark: 0.16, rim: '#F1E9FF', rimA: 0.80, rimDark: 0.44, puff: 0.18,
    rimWidth: 11, rimBlur: 2.4, isLight: true, ink: '#150A33', inkSoft: 0.86,
    pillText: '#150A33', pillLight: '#C9B3FF', pillDeep: '#8555EE',
  },
];

const POSITIONS = ['GK', 'DF', 'MF', 'FW'];

function norm(value) {
  return String(value ?? '').trim();
}

/** 팀 색 key·이름·색(옛 팔레트 hex·v4 hex 모두)으로 유니폼 색 항목을 찾는다. */
export function kitFor(value) {
  if (!value) return null;
  const raw = typeof value === 'string' ? { key: value, name: value, color: value } : value;
  const key = norm(raw.key).toLowerCase();
  if (key) {
    const byKey = KIT_PALETTE.find((item) => item.key === key);
    if (byKey) return byKey;
  }
  const name = norm(raw.name || raw.label);
  if (name) {
    const byName = KIT_PALETTE.find((item) => item.name === name || item.label === name);
    if (byName) return byName;
  }
  const color = norm(raw.color).toLowerCase();
  if (color) {
    const byColor = KIT_PALETTE.find(
      (item) => item.body.toLowerCase() === color || item.legacy.toLowerCase() === color,
    );
    if (byColor) return byColor;
  }
  return null;
}

/** 저장된 팀(또는 색 key)의 유니폼 색 항목 — 모르는 값이면 기본 옐로우. */
export function kitForTeam(team) {
  return kitFor(team) || KIT_PALETTE[0];
}

/** 팀 탭에 보이는 짧은 이름 — 기본 이름(옐로우팀)이면 색 라벨(옐로우), 직접 붙인 이름이면 그 이름. */
export function kitTabLabel(team) {
  const spec = kitForTeam(team);
  const name = norm(team?.name);
  if (!name || name === spec.name) return spec.label;
  return name;
}

/** 유니폼 안에 넣을 포지션 — GK/DF/MF/FW만. 미지정('—'·빈 값)이면 생략(null). */
export function kitPosition(position) {
  const key = norm(position).toUpperCase();
  return POSITIONS.includes(key) ? key : null;
}

/** 이름 길이에 따른 글자 크기(viewBox 200 단위) — 3자 이하 29 · 4자 22.5 · 5자 이상은 더 줄인다. */
export function kitNameFontSize(name) {
  const length = Array.from(norm(name)).length;
  if (length <= 3) return 29;
  if (length === 4) return 22.5;
  return Math.max(14, Math.round((22.5 * 4) / length * 10) / 10);
}

/**
 * 3열 그리드(6칸 트랙 · 칸마다 2칸씩)의 각 칸 시작 열(1부터).
 *   · 3칸 = 한 줄 가득(1, 3, 5)
 *   · 마지막 줄이 2명이면 2, 4 — 왼쪽/오른쪽에 반 칸씩 남겨 **정확히 가운데**(시안 보정 ①: 5명 3+2)
 *   · 마지막 줄이 1명이면 3 — 가운데
 * @returns {number[]} 예: 5 → [1,3,5,2,4], 6 → [1,3,5,1,3,5], 8 → [1,3,5,1,3,5,2,4]
 */
export function kitGridColumns(count) {
  const total = Math.max(0, Math.trunc(Number(count) || 0));
  const cols = [];
  for (let index = 0; index < total; index += 1) {
    const row = Math.floor(index / 3);
    const slot = index % 3;
    const inRow = total - row * 3 >= 3 ? 3 : total - row * 3;
    if (inRow === 3) cols.push(slot * 2 + 1);
    else if (inRow === 2) cols.push(slot === 0 ? 2 : 4);
    else cols.push(3);
  }
  return cols;
}

/** '오늘의 팀' 팝업 미니 한 줄 — 5명 이하는 5칸, 6명 이상은 6칸(더 작게). */
export function kitMiniColumns(count) {
  return Math.max(0, Math.trunc(Number(count) || 0)) >= 6 ? 6 : 5;
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 문서에 한 번 붙이는 defs 문자열 — 8색 그라데이션 + 번짐 필터 + 실루엣 클립. */
export function kitDefsMarkup() {
  const parts = [];
  for (const c of KIT_PALETTE) {
    const k = c.key;
    parts.push(
      `<radialGradient id="ng-body-${k}" cx="0.30" cy="0.22" r="0.96">` +
        `<stop offset="0" stop-color="${c.light}"/>` +
        `<stop offset="${c.mid}" stop-color="${c.body}"/>` +
        `<stop offset="1" stop-color="${c.deep}"/>` +
        `</radialGradient>`,
      `<linearGradient id="ng-form-${k}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="#fff" stop-opacity="${c.formLight}"/>` +
        `<stop offset=".42" stop-color="#fff" stop-opacity="0"/>` +
        `<stop offset=".58" stop-color="#000" stop-opacity="0"/>` +
        `<stop offset="1" stop-color="#000" stop-opacity="${c.formDark}"/>` +
        `</linearGradient>`,
      `<linearGradient id="ng-rim-${k}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset="0" stop-color="${c.rim}" stop-opacity="${c.rimA}"/>` +
        `<stop offset=".42" stop-color="${c.rim}" stop-opacity="0"/>` +
        `</linearGradient>`,
      `<linearGradient id="ng-rimdark-${k}" x1="0" y1="0" x2="1" y2="1">` +
        `<stop offset=".46" stop-color="#000" stop-opacity="0"/>` +
        `<stop offset="1" stop-color="#000" stop-opacity="${c.rimDark}"/>` +
        `</linearGradient>`,
      `<radialGradient id="ng-puff-${k}" cx=".5" cy=".5" r=".5">` +
        `<stop offset="0" stop-color="#fff" stop-opacity="${c.puff}"/>` +
        `<stop offset="1" stop-color="#fff" stop-opacity="0"/>` +
        `</radialGradient>`,
    );
  }
  parts.push(
    '<filter id="ng-b2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.4"/></filter>',
    '<filter id="ng-b5" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="4.6"/></filter>',
    `<clipPath id="ng-clip" clipPathUnits="userSpaceOnUse"><path d="${KIT_SILHOUETTE}"/></clipPath>`,
  );
  return parts.join('');
}

/**
 * 뉴모피즘 유니폼 SVG 한 벌 문자열.
 * @param {{kit?:string, name?:string, position?:string, size?:number, label?:string}} options
 *   name 은 유니폼 가운데 글자, position 은 아주 작은 포지션(없으면 생략), label 은 접근성 이름.
 */
export function kitSvgMarkup({ kit = 'yellow', name = '', position = '', size = 134, label = '' } = {}) {
  const spec = kitFor(kit) || KIT_PALETTE[0];
  const k = spec.key;
  const sz = Number(size) || 134;
  const text = norm(name);
  const pos = kitPosition(position);
  const a11y = norm(label) || `${text ? `${text} ` : ''}${spec.name} 유니폼`;
  const nameSize = kitNameFontSize(text);
  const nameY = pos ? 147 : 155;
  const p = [];
  p.push(
    `<svg class="kit-svg kit-${k}" xmlns="${KIT_NS}" viewBox="0 0 ${KIT_VIEWBOX} ${KIT_VIEWBOX}" width="${sz}" height="${sz}" role="img" aria-label="${esc(a11y)}">`,
  );
  // ① 몸판 베이스 (radialGradient — 좌상단 밝음 → 우하단 어두움)
  p.push(`<path d="${KIT_SILHOUETTE}" fill="url(#ng-body-${k})"/>`);
  // ② 실루엣 클립 안쪽 레이어 — 형태광 · 어깨 확산광 · 라이트 림 · 다크 섀도
  p.push('<g clip-path="url(#ng-clip)">');
  p.push(`<path d="${KIT_SILHOUETTE}" fill="url(#ng-form-${k})"/>`);
  p.push('<ellipse cx="84" cy="64" rx="56" ry="36" fill="url(#ng-puff-' + k + ')"/>');
  p.push(
    `<path d="${KIT_SILHOUETTE}" fill="none" stroke="url(#ng-rim-${k})" stroke-width="${spec.rimWidth}" stroke-linejoin="round" filter="url(#ng-b2)"/>`,
  );
  p.push(
    `<path d="${KIT_SILHOUETTE}" fill="none" stroke="url(#ng-rimdark-${k})" stroke-width="20" stroke-linejoin="round" filter="url(#ng-b5)"/>`,
  );
  p.push('</g>');
  // ③ 이름 — 중앙에 또렷하게 (등번호·티어 없음)
  if (text) {
    p.push(
      `<text class="kit-name" x="100" y="${nameY}" text-anchor="middle" font-size="${nameSize}" font-weight="800" letter-spacing="-1.2" fill="${spec.ink}">${esc(text)}</text>`,
    );
  }
  // ④ 아주 작고 은은한 포지션 1개 — 없으면 생략
  if (pos) {
    p.push(
      `<text class="kit-pos" x="100" y="169" text-anchor="middle" font-size="13.5" font-weight="700" letter-spacing="2" fill="${spec.ink}" fill-opacity="${spec.inkSoft}">${esc(pos)}</text>`,
    );
  }
  p.push('</svg>');
  return p.join('');
}

/** defs 를 문서에 한 번 설치한다(이미 있으면 그대로). */
export function installKitDefs(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.body || doc.getElementById('ng-defs')) return;
  const svg = doc.createElementNS(KIT_NS, 'svg');
  svg.setAttribute('id', 'ng-defs');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.position = 'absolute';
  svg.style.width = '0';
  svg.style.height = '0';
  svg.style.overflow = 'hidden';
  svg.innerHTML = `<defs>${kitDefsMarkup()}</defs>`;
  doc.body.insertBefore(svg, doc.body.firstChild);
}

/**
 * root 안의 `[data-kit]` 요소마다 유니폼 SVG 를 끼워 넣는다.
 *   <span data-kit="yellow" data-name="김민수" data-pos="MF" data-size="134" data-label="김민수 옐로우팀 유니폼"></span>
 *   data-pos 가 아예 없으면 포지션 없이(팝업 히어로처럼 이름만) 그린다.
 */
export function renderKits(root = typeof document !== 'undefined' ? document : null) {
  if (!root) return 0;
  const doc = root.ownerDocument || root;
  installKitDefs(doc);
  let count = 0;
  Array.from(root.querySelectorAll('[data-kit]')).forEach((el) => {
    const first = el.firstElementChild;
    if (first && first.classList?.contains('kit-svg')) return;
    const hasPos = el.hasAttribute('data-pos');
    el.insertAdjacentHTML(
      'afterbegin',
      kitSvgMarkup({
        kit: el.getAttribute('data-kit') || 'yellow',
        name: el.getAttribute('data-name') || '',
        position: hasPos ? el.getAttribute('data-pos') || '' : '',
        size: Number(el.getAttribute('data-size')) || 134,
        label: el.getAttribute('data-label') || '',
      }),
    );
    count += 1;
  });
  return count;
}
