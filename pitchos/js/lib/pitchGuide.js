// 구장 4점(꼭짓점) 찍기 안내.
//
// 왜: 운영 DB의 `인하대 B구장` 4점을 재 보니 near_left → near_right 변이 1.7m,
// far_right → far_left 변이 6.8m 였다. 어느 꼭짓점을 찍고 있는지 헷갈려서 두 점을
// 거의 같은 자리에서 찍은 것이다. 그래서 [위치 찍기]를 누르면 꼭짓점 번호·현재 찍을
// 곳을 강조한 구장 도면 팝업을 띄우고, 네 점이 다 찍혔는데 인접한 변이 너무 짧으면
// (풋살 10m·축구 20m 미만) 저장은 막지 않고 경고만 보여 준다.
//
// 꼭짓점 순서는 design-tokens `engine.calibration.cornerOrder` 와 같다:
// nearLeft → nearRight → farRight → farLeft (내 골대 뒤 왼쪽부터).

export const PITCH_CORNERS = [
  {
    key: 'near_left',
    num: 1,
    label: '① 가까운 왼쪽',
    name: '가까운 왼쪽',
    desc: '내 골대 뒤에 서서 구장을 바라봤을 때 왼쪽 귀퉁이',
    point: { x: 70, y: 174 },
    arrow: { x1: 36, y1: 206 },
  },
  {
    key: 'near_right',
    num: 2,
    label: '② 가까운 오른쪽',
    name: '가까운 오른쪽',
    desc: '내 골대 뒤에 서서 구장을 바라봤을 때 오른쪽 귀퉁이',
    point: { x: 170, y: 174 },
    arrow: { x1: 204, y1: 206 },
  },
  {
    key: 'far_right',
    num: 3,
    label: '③ 먼 오른쪽',
    name: '먼 오른쪽',
    desc: '상대 골대 앞 · 구장을 바라봤을 때 오른쪽 귀퉁이',
    point: { x: 170, y: 34 },
    arrow: { x1: 204, y1: 2 },
  },
  {
    key: 'far_left',
    num: 4,
    label: '④ 먼 왼쪽',
    name: '먼 왼쪽',
    desc: '상대 골대 앞 · 구장을 바라봤을 때 왼쪽 귀퉁이',
    point: { x: 70, y: 34 },
    arrow: { x1: 36, y1: 2 },
  },
];

/** 인접한 두 꼭짓점이 이보다 짧으면 "너무 짧은 변" 경고(m). */
export const MIN_EDGE_METERS = { futsal: 10, soccer: 20 };

const EARTH_RADIUS_M = 6371000;

/** 두 좌표({lat, lon}) 사이 거리(m) — haversine. */
export function haversineMeters(a, b) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const dLat = toRad(Number(b.lat) - Number(a.lat));
  const dLon = toRad(Number(b.lon) - Number(a.lon));
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 이웃한 꼭짓점 사이 변 길이(m). `corners`는 PITCH_CORNERS 순서의
 * `{lat, lon} | null` 4개 배열. 네 점이 다 있어야 계산한다(없으면 null).
 * @returns {Array<{from:number,to:number,meters:number}>}
 */
export function adjacentEdges(corners) {
  if (!Array.isArray(corners) || corners.length !== 4) return [];
  const ready = corners.every(
    (corner) =>
      corner && Number.isFinite(Number(corner.lat)) && Number.isFinite(Number(corner.lon)),
  );
  if (!ready) return [];
  const edges = [];
  for (let index = 0; index < 4; index += 1) {
    const next = (index + 1) % 4;
    edges.push({
      from: index,
      to: next,
      meters: Math.round(haversineMeters(corners[index], corners[next]) * 10) / 10,
    });
  }
  return edges;
}

/**
 * 네 점이 다 찍힌 상태에서 기준(풋살 10m / 축구 20m)보다 짧은 인접 변만 돌려준다.
 * 저장을 막지 않는 경고용이라 네 점이 다 없으면 빈 배열이다.
 */
export function shortEdges(corners, mode = 'futsal') {
  const min = MIN_EDGE_METERS[mode] ?? MIN_EDGE_METERS.futsal;
  return adjacentEdges(corners).filter((edge) => edge.meters < min);
}

export function formatMeters(meters) {
  return meters < 10 ? `${Number(meters).toFixed(1)}m` : `${Math.round(meters)}m`;
}

/** "찍힌 변이 너무 짧아요 (1↔2 1.7m, 3↔4 6.8m) — 꼭짓점 위치를 다시 확인해 주세요." */
export function edgeWarningText(short) {
  if (!short.length) return '';
  const list = short
    .map((edge) => `${PITCH_CORNERS[edge.from].num}↔${PITCH_CORNERS[edge.to].num} ${formatMeters(edge.meters)}`)
    .join(', ');
  return `찍힌 변이 너무 짧아요 (${list}) — 꼭짓점 위치를 다시 확인해 주세요.`;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/**
 * 구장 도면 SVG 문자열. 내 골대가 아래, 상대 골대가 위다.
 * - 찍을 꼭짓점(activeKey): 초록 원 + 펄스 링 + 화살표
 * - 이미 찍은 점(doneKeys): 초록 테 + ✓ 배지
 * - 아직 안 찍은 점: 회색 원 + 번호
 */
export function pitchDiagramSvg({ activeKey = null, doneKeys = [] } = {}) {
  const done = new Set(doneKeys || []);
  const active = PITCH_CORNERS.find((corner) => corner.key === activeKey) || null;

  let arrow = '';
  if (active) {
    const { x, y } = active.point;
    const { x1, y1 } = active.arrow;
    const dx = x - x1;
    const dy = y - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const tipX = round1(x - ux * 19);
    const tipY = round1(y - uy * 19);
    const baseX = tipX - ux * 10;
    const baseY = tipY - uy * 10;
    const nx = -uy;
    const ny = ux;
    const p1x = round1(baseX + nx * 5.5);
    const p1y = round1(baseY + ny * 5.5);
    const p2x = round1(baseX - nx * 5.5);
    const p2y = round1(baseY - ny * 5.5);
    arrow =
      `<g class="pg-arrow">` +
      `<line x1="${x1}" y1="${y1}" x2="${round1(baseX)}" y2="${round1(baseY)}"/>` +
      `<path d="M${tipX} ${tipY} L${p1x} ${p1y} L${p2x} ${p2y} Z"/>` +
      `</g>`;
  }

  const pins = PITCH_CORNERS.map((corner) => {
    const isActive = corner.key === activeKey;
    const isDone = done.has(corner.key);
    const cls = `pg-corner${isActive ? ' is-active' : isDone ? ' is-done' : ''}`;
    const halo = isActive
      ? `<circle class="pg-halo" cx="${corner.point.x}" cy="${corner.point.y}" r="14"/>`
      : '';
    const badge = isDone
      ? `<g class="pg-done-badge">` +
        `<circle cx="${corner.point.x + 12}" cy="${corner.point.y - 12}" r="6.5"/>` +
        `<path d="M${corner.point.x + 9} ${corner.point.y - 12} l2 2 l3.4 -3.4"/>` +
        `</g>`
      : '';
    return (
      `<g class="${cls}" data-corner="${corner.key}">` +
      halo +
      `<circle class="pg-pin" cx="${corner.point.x}" cy="${corner.point.y}" r="14"/>` +
      `<text class="pg-num" x="${corner.point.x}" y="${corner.point.y + 4.5}" text-anchor="middle">${corner.num}</text>` +
      badge +
      `</g>`
    );
  }).join('');

  const label = active ? `${active.label} 자리` : '네 꼭짓점';
  return (
    `<svg class="pg-svg" viewBox="0 0 240 212" role="img" aria-label="구장 도면 · ${label}">` +
    `<rect class="pg-turf" x="70" y="34" width="100" height="140" rx="2"/>` +
    `<g class="pg-lines">` +
    `<rect x="70" y="34" width="100" height="140" rx="2"/>` +
    `<line x1="70" y1="104" x2="170" y2="104"/>` +
    `<circle cx="120" cy="104" r="16"/>` +
    `<circle class="pg-dot" cx="120" cy="104" r="1.6"/>` +
    `<rect x="96" y="34" width="48" height="26"/>` +
    `<rect x="96" y="148" width="48" height="26"/>` +
    `</g>` +
    `<rect class="pg-goal" x="105" y="25" width="30" height="9" rx="1"/>` +
    `<rect class="pg-goal" x="105" y="174" width="30" height="9" rx="1"/>` +
    `<text class="pg-end" x="120" y="16" text-anchor="middle">상대 골대</text>` +
    `<text class="pg-end" x="120" y="203" text-anchor="middle">내 골대</text>` +
    arrow +
    pins +
    `</svg>`
  );
}
