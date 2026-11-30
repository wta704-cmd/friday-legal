// GPS 좌표 → 피치 히트맵 그리드. 순수 함수라 `web/tests/heatmap.test.js`에서 단위 테스트한다.
//
// 좌표계
//  - (u, v)는 피치 정규화 좌표다. u는 골라인과 나란한 폭(0=왼쪽, 1=오른쪽),
//    v는 골라인에서 골라인 방향 길이(0=우리 골대, 1=상대 골대)다.
//  - 그리드는 `cells[row][col]`이고 row 0이 상대 골대(위), 마지막 row가 우리
//    골대(아래)다. 화면에 그릴 때 이 순서를 그대로 위→아래로 칠한다.
//  - 각 칸 값은 0..100 정수다. 그 쿼터에서 가장 많이 머문 칸을 100으로 두고
//    나머지를 상대 밀도로 바꾼 값이라, 쿼터끼리 같은 색 기준으로 비교된다.
//
// 구장 4점이 있으면 그 네 꼭짓점으로 피치 안 상대 좌표를 만들고(정확),
// 없으면 GPS 점들을 미터 평면에 옮긴 뒤 주축(PCA)으로 돌려 바운딩 박스에 맞춘다
// (자동 — 어느 쪽이 우리 골대인지는 알 수 없어 아래쪽을 우리 골대로 둔다).

export const HEATMAP_COLS = 28;
export const HEATMAP_ROWS = 18;
/** 구장 4점이 이보다 작으면 보정값이 깨진 것으로 보고 자동 정렬로 넘어간다(m). */
export const MIN_CALIBRATION_SIDE_M = 5;
/** 점이 이보다 좁게 뭉쳐 있으면 방향을 정할 수 없어 가운데 한 칸으로 모은다(m). */
export const MIN_SPREAD_M = 3;
/** 4점 보정에서 피치 밖으로 이만큼까지는 받아 준다(경계선 밖에서 찍힌 점). */
export const CALIBRATION_MARGIN = 0.25;

const METERS_PER_DEG_LAT = 110_540;

const toRad = (degrees) => (Number(degrees) * Math.PI) / 180;

function isLatLon(point) {
  return (
    point &&
    Number.isFinite(Number(point.lat)) &&
    Number.isFinite(Number(point.lon)) &&
    Math.abs(Number(point.lat)) <= 90 &&
    Math.abs(Number(point.lon)) <= 180
  );
}

/**
 * 위경도 점 목록을 국소 미터 평면(x=동, y=북)으로 옮긴다.
 * 기준점은 첫 점(또는 `origin`)이다. 위경도가 아닌 점은 버린다.
 * @param {Array<{lat:number, lon:number}>} points
 * @returns {Array<{x:number, y:number}>}
 */
export function projectToMeters(points, origin = null) {
  const list = (points || []).filter(isLatLon);
  if (!list.length) return [];
  const refLat = Number(origin?.lat ?? list[0].lat);
  const refLon = Number(origin?.lon ?? list[0].lon);
  const metersPerDegLon = 111_320 * Math.cos(toRad(refLat));
  return list.map((point) => ({
    x: (Number(point.lon) - refLon) * metersPerDegLon,
    y: (Number(point.lat) - refLat) * METERS_PER_DEG_LAT,
  }));
}

/**
 * 구장 4점(우리 골대 기준 near-left, near-right, far-right, far-left)을 읽는다.
 * 객체({nearLeft, nearRight, farRight, farLeft})와 배열([nl, nr, fr, fl]) 둘 다 받는다.
 * @returns {Array<{lat:number, lon:number}>|null} 4점이 모두 맞으면 그 순서 그대로, 아니면 null
 */
export function readCorners(corners) {
  if (!corners) return null;
  const list = Array.isArray(corners)
    ? corners
    : [corners.nearLeft, corners.nearRight, corners.farRight, corners.farLeft];
  if (!Array.isArray(list) || list.length < 4) return null;
  const ordered = list.slice(0, 4);
  if (!ordered.every(isLatLon)) return null;
  return ordered.map((point) => ({ lat: Number(point.lat), lon: Number(point.lon) }));
}

/**
 * DB `pitches` 한 행의 네 꼭짓점을 4점 보정으로 바꾼다.
 * @param {object|null} pitch
 * @returns {Array<{lat:number, lon:number}>|null}
 */
export function cornersFromPitch(pitch) {
  if (!pitch) return null;
  return readCorners([
    { lat: pitch.corner_near_left_lat, lon: pitch.corner_near_left_lon },
    { lat: pitch.corner_near_right_lat, lon: pitch.corner_near_right_lon },
    { lat: pitch.corner_far_right_lat, lon: pitch.corner_far_right_lon },
    { lat: pitch.corner_far_left_lat, lon: pitch.corner_far_left_lon },
  ]);
}

/**
 * 구장 4점 → 피치 상대 좌표 변환기. 꼭짓점이 너무 가깝거나 4점이 없으면 null.
 * @param {Array<{lat:number, lon:number}>|object} corners
 * @returns {{project: (point: {lat:number, lon:number}) => {u:number, v:number}|null,
 *            widthM: number, lengthM: number, source: 'calibrated'}|null}
 */
export function calibrationProjector(corners) {
  const ordered = readCorners(corners);
  if (!ordered) return null;
  const [nearLeft, nearRight, , farLeft] = ordered;
  const origin = { lat: nearLeft.lat, lon: nearLeft.lon };
  const [nl, nr, fl] = projectToMeters([nearLeft, nearRight, farLeft], origin);

  // 폭(e_u)·길이(e_v) 벡터. 길이가 0에 가까우면 그은 선이 겹친 것이므로 보정 불가.
  const eu = { x: nr.x - nl.x, y: nr.y - nl.y };
  const ev = { x: fl.x - nl.x, y: fl.y - nl.y };
  const widthM = Math.hypot(eu.x, eu.y);
  const lengthM = Math.hypot(ev.x, ev.y);
  if (widthM < MIN_CALIBRATION_SIDE_M || lengthM < MIN_CALIBRATION_SIDE_M) return null;

  const eu2 = eu.x * eu.x + eu.y * eu.y;
  const ev2 = ev.x * ev.x + ev.y * ev.y;

  return {
    source: 'calibrated',
    widthM,
    lengthM,
    project(point) {
      if (!isLatLon(point)) return null;
      const [local] = projectToMeters([{ lat: point.lat, lon: point.lon }], origin);
      if (!local) return null;
      const u = (local.x * eu.x + local.y * eu.y) / eu2;
      const v = (local.x * ev.x + local.y * ev.y) / ev2;
      if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
      if (u < -CALIBRATION_MARGIN || u > 1 + CALIBRATION_MARGIN) return null;
      if (v < -CALIBRATION_MARGIN || v > 1 + CALIBRATION_MARGIN) return null;
      return { u: clamp01(u), v: clamp01(v) };
    },
  };
}

/**
 * 4점 없이 자동 정렬한다: 미터 평면 → 주축(PCA) 회전 → 바운딩 박스 정규화.
 * 점이 너무 적거나 한곳에 뭉쳐도 NaN 없이 가운데(0.5, 0.5)로 모아 준다.
 * @param {Array<{x:number, y:number}>|Array<{lat:number, lon:number}>} input
 * @returns {{project: (point: {lat:number, lon:number}) => {u:number, v:number},
 *            widthM: number, lengthM: number, angleDeg: number, source: 'auto'}|null}
 */
export function autoProjector(points, origin = null) {
  const source = (points || []).filter(isLatLon);
  // 위경도 점은 여기서 같은 기준점으로 미터로 옮긴다(넘겨받은 미터 좌표와 섞이지 않게).
  const anchor = source.length
    ? { lat: Number(origin?.lat ?? source[0].lat), lon: Number(origin?.lon ?? source[0].lon) }
    : origin && Number.isFinite(Number(origin.lat))
      ? { lat: Number(origin.lat), lon: Number(origin.lon) }
      : null;
  const meters = source.length
    ? projectToMeters(source, anchor)
    : (points || [])
        .map((point) => (Number.isFinite(point?.x) && Number.isFinite(point?.y) ? { x: point.x, y: point.y } : null))
        .filter(Boolean);
  if (!meters.length) return null;

  const count = meters.length;
  const cx = meters.reduce((sum, p) => sum + p.x, 0) / count;
  const cy = meters.reduce((sum, p) => sum + p.y, 0) / count;
  let cxx = 0;
  let cxy = 0;
  let cyy = 0;
  for (const p of meters) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    cxx += dx * dx;
    cxy += dx * dy;
    cyy += dy * dy;
  }
  cxx /= count;
  cxy /= count;
  cyy /= count;

  const spread = Math.sqrt(Math.max(cxx, cyy));
  if (!(spread >= MIN_SPREAD_M)) {
    // 뭉친 점: 방향을 정할 수 없다. 모두 가운데로 모은다.
    return {
      source: 'auto',
      widthM: 0,
      lengthM: 0,
      angleDeg: 0,
      project: () => ({ u: 0.5, v: 0.5 }),
    };
  }

  // 주축(분산이 큰 방향) 각도. 0이면 남북(x=동, y=북 기준).
  const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const along = [];
  const across = [];
  for (const p of meters) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    along.push(dx * sin + dy * cos); // 주축 방향 = 피치 길이
    across.push(dx * cos - dy * sin); // 그 직각 = 피치 폭
  }
  const alongMin = Math.min(...along);
  const alongMax = Math.max(...along);
  const acrossMin = Math.min(...across);
  const acrossMax = Math.max(...across);
  let lengthM = alongMax - alongMin;
  let widthM = acrossMax - acrossMin;

  // 축이 뒤집혀 폭이 길이보다 크면 90° 돌려 세로 피치로 만든다(길이 ≥ 폭).
  let useAngle = angle;
  let lengthMin = alongMin;
  let widthMin = acrossMin;
  if (widthM > lengthM) {
    useAngle = angle + Math.PI / 2;
    lengthMin = acrossMin;
    widthMin = -alongMax;
    [lengthM, widthM] = [widthM, lengthM];
  }
  const cos2 = Math.cos(useAngle);
  const sin2 = Math.sin(useAngle);
  const spanLength = Math.max(1, lengthM);
  const spanWidth = Math.max(1, widthM);

  return {
    source: 'auto',
    widthM,
    lengthM,
    angleDeg: (useAngle * 180) / Math.PI,
    project(point) {
      if (!isLatLon(point)) return { u: 0.5, v: 0.5 };
      const [local] = projectToMeters([{ lat: point.lat, lon: point.lon }], anchor);
      if (!local) return { u: 0.5, v: 0.5 };
      const dx = local.x - cx;
      const dy = local.y - cy;
      const vRaw = dx * sin2 + dy * cos2;
      const uRaw = dx * cos2 - dy * sin2;
      const u = (uRaw - widthMin) / spanWidth;
      const v = (vRaw - lengthMin) / spanLength;
      if (!Number.isFinite(u) || !Number.isFinite(v)) return { u: 0.5, v: 0.5 };
      return { u: clamp01(u), v: clamp01(v) };
    },
  };
}

/** 0..1 밖의 값을 잘라 준다(NaN은 0.5). */
export function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0.5;
  return Math.min(1, Math.max(0, number));
}

/**
 * 점 목록 → 밀도 그리드.
 * @param {Array<{lat:number, lon:number}>} points
 * @param {{corners?:Array|object|null, cols?:number, rows?:number}} options
 * @returns {{cols:number, rows:number, cells:number[][], counts:number[][], max:number,
 *            pointCount:number, insideCount:number, source:'calibrated'|'auto'|'none',
 *            widthM:number, lengthM:number}|null} 점이 없으면 null
 */
export function buildHeatmap(points, { corners = null, cols = HEATMAP_COLS, rows = HEATMAP_ROWS } = {}) {
  const list = (points || []).filter(isLatLon);
  if (!list.length) return null;
  const gridCols = clampInt(cols, 1, 100, HEATMAP_COLS);
  const gridRows = clampInt(rows, 1, 100, HEATMAP_ROWS);

  const projector = calibrationProjector(corners) || autoProjector(list);
  if (!projector) return null;

  const counts = Array.from({ length: gridRows }, () => new Array(gridCols).fill(0));
  let insideCount = 0;
  for (const point of list) {
    const uv = projector.project(point);
    if (!uv) continue;
    const col = Math.min(gridCols - 1, Math.max(0, Math.floor(uv.u * gridCols)));
    const rowFromBottom = Math.min(gridRows - 1, Math.max(0, Math.floor(uv.v * gridRows)));
    counts[gridRows - 1 - rowFromBottom][col] += 1;
    insideCount += 1;
  }

  let max = 0;
  for (const row of counts) for (const value of row) max = Math.max(max, value);
  const cells = counts.map((row) => row.map((value) => (max > 0 ? Math.round((value / max) * 100) : 0)));

  return {
    cols: gridCols,
    rows: gridRows,
    cells,
    counts,
    max,
    pointCount: list.length,
    insideCount,
    source: projector.source,
    widthM: round1(projector.widthM),
    lengthM: round1(projector.lengthM),
  };
}

/**
 * 쿼터별 그리드를 하나의 `전체` 그리드로 합친다(칸 수를 그대로 더한 뒤 0..100으로 다시 맞춘다).
 * @param {Array<object|null>} grids
 * @returns {object|null}
 */
export function mergeGrids(grids) {
  const valid = (grids || []).filter(
    (grid) => grid && Array.isArray(grid.cells) && grid.cells.length > 0 && grid.cols > 0 && grid.rows > 0,
  );
  if (!valid.length) return null;
  if (valid.length === 1) return normalizeGrid(valid[0]);

  const cols = Math.max(...valid.map((grid) => grid.cols));
  const rows = Math.max(...valid.map((grid) => grid.rows));
  const useCounts = valid.every((grid) => Array.isArray(grid.counts) && grid.counts.length === grid.rows);
  const sum = Array.from({ length: rows }, () => new Array(cols).fill(0));

  for (const grid of valid) {
    const source = useCounts ? grid.counts : grid.cells;
    for (let row = 0; row < grid.rows; row += 1) {
      const target = row + (rows - grid.rows); // 높이가 다르면 아래(우리 골대)를 맞춘다
      for (let col = 0; col < grid.cols; col += 1) {
        const scale = cols / grid.cols;
        const targetCol = Math.min(cols - 1, Math.floor(col * scale));
        sum[target][targetCol] += Number(source[row]?.[col]) || 0;
      }
    }
  }

  const totalPoints = valid.reduce((acc, grid) => acc + (Number(grid.pointCount) || 0), 0);
  const sources = new Set(valid.map((grid) => grid.source));
  return normalizeGrid({
    cols,
    rows,
    counts: sum,
    pointCount: totalPoints,
    insideCount: valid.reduce((acc, grid) => acc + (Number(grid.insideCount) || 0), 0),
    source: sources.size === 1 ? [...sources][0] : 'auto',
    widthM: round1(Math.max(...valid.map((grid) => Number(grid.widthM) || 0))),
    lengthM: round1(Math.max(...valid.map((grid) => Number(grid.lengthM) || 0))),
  });
}

/** 칸 수(`counts`) → 0..100 정수 그리드. counts가 없으면 cells를 그대로 다시 맞춘다. */
export function normalizeGrid(grid) {
  if (!grid) return null;
  const cols = clampInt(grid.cols, 1, 100, HEATMAP_COLS);
  const rows = clampInt(grid.rows, 1, 100, HEATMAP_ROWS);
  const source = Array.isArray(grid.counts) ? grid.counts : grid.cells;
  if (!Array.isArray(source)) return null;

  let max = 0;
  const counts = Array.from({ length: rows }, (_, row) => {
    const line = source[row] || [];
    return Array.from({ length: cols }, (_, col) => {
      const value = Math.max(0, Number(line[col]) || 0);
      max = Math.max(max, value);
      return value;
    });
  });
  const cells = counts.map((row) => row.map((value) => (max > 0 ? Math.round((value / max) * 100) : 0)));
  return {
    cols,
    rows,
    cells,
    counts,
    max,
    pointCount: Number(grid.pointCount) || 0,
    insideCount: Number(grid.insideCount) || 0,
    source: grid.source === 'calibrated' ? 'calibrated' : grid.source === 'none' ? 'none' : 'auto',
    widthM: Number(grid.widthM) || 0,
    lengthM: Number(grid.lengthM) || 0,
  };
}

/**
 * DB `quarter_stats.heatmap`(jsonb) → 그리드 객체. 형식이 어긋나면 null(깨진 기록은 조용히 넘긴다).
 * 받아 주는 모양: `{cols, rows, cells:[[..]]}`, `{grid:[[..]]}`, 또는 `[[..]]`.
 * @param {unknown} stored
 * @param {{cols?:number, rows?:number}} fallback 저장된 격자 크기가 없을 때 쓸 크기
 */
export function gridFromStored(stored, { cols = null, rows = null } = {}) {
  if (!stored) return null;
  let value = stored;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;

  const rawCells = Array.isArray(value) ? value : value.cells || value.grid || value.heatmap;
  if (!Array.isArray(rawCells) || !rawCells.length || !Array.isArray(rawCells[0])) return null;
  if (!rawCells.every(Array.isArray)) return null;
  const storedCols = Number(value.cols ?? fallbackCols(cols, rawCells[0].length));
  const storedRows = Number(value.rows ?? fallbackCols(rows, rawCells.length));
  const normalized = normalizeGrid({
    cols: storedCols || rawCells[0].length,
    rows: storedRows || rawCells.length,
    cells: rawCells,
    pointCount: Number(value.points ?? value.pointCount) || 0,
    source: value.source === 'calibrated' ? 'calibrated' : 'auto',
  });
  return normalized;
}

function fallbackCols(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

/** DB에 넣을 jsonb 값. 그리드가 없으면 null(= 좌표 저장 전 기록). */
export function heatmapToStored(grid) {
  if (!grid || !Array.isArray(grid.cells) || !grid.cells.length) return null;
  return {
    cols: grid.cols,
    rows: grid.rows,
    cells: grid.cells,
    source: grid.source === 'calibrated' ? 'calibrated' : 'auto',
    // 화면의 "N개 좌표" 캡션용(칸 밀도만으로는 총점을 알 수 없다).
    points: Number(grid.pointCount) || gridPointCount(grid),
  };
}

/** 그리드에 담긴 점 수(칸 수 합). 비어 있으면 0. */
export function gridPointCount(grid) {
  if (!grid) return 0;
  if (Array.isArray(grid.counts)) return grid.counts.flat().reduce((sum, value) => sum + (Number(value) || 0), 0);
  if (Array.isArray(grid.cells)) return grid.cells.flat().reduce((sum, value) => sum + (Number(value) || 0), 0);
  return 0;
}

/** [1,2,1] 커널로 부드럽게 만든 새 그리드(표시용). 값은 0..100 그대로 맞춘다. */
export function smoothGrid(grid, passes = 2) {
  if (!grid || !Array.isArray(grid.cells) || !grid.cells.length) return null;
  let cells = grid.cells.map((row) => row.map((value) => Number(value) || 0));
  const rows = grid.rows;
  const cols = grid.cols;
  for (let pass = 0; pass < Math.max(1, passes); pass += 1) {
    const horizontal = cells.map((row) => {
      const next = new Array(cols).fill(0);
      for (let col = 0; col < cols; col += 1) {
        const left = row[Math.max(0, col - 1)];
        const right = row[Math.min(cols - 1, col + 1)];
        next[col] = (left + 2 * row[col] + right) / 4;
      }
      return next;
    });
    const vertical = Array.from({ length: rows }, () => new Array(cols).fill(0));
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const up = horizontal[Math.max(0, row - 1)][col];
        const down = horizontal[Math.min(rows - 1, row + 1)][col];
        vertical[row][col] = (up + 2 * horizontal[row][col] + down) / 4;
      }
    }
    cells = vertical;
  }
  let max = 0;
  for (const row of cells) for (const value of row) max = Math.max(max, value);
  return {
    ...grid,
    cells: cells.map((row) => row.map((value) => (max > 0 ? Math.round((value / max) * 100) : 0))),
  };
}

/**
 * 칸 값을 그라데이션 이어 붙이기(쌍선형)로 읽는다. 0..1 강도.
 * row/col은 0..rows-1, 0..cols-1 실수 좌표.
 */
export function sampleGrid(grid, row, col) {
  if (!grid || !Array.isArray(grid.cells)) return 0;
  const rows = grid.rows;
  const cols = grid.cols;
  const r = Math.min(rows - 1, Math.max(0, row));
  const c = Math.min(cols - 1, Math.max(0, col));
  const r0 = Math.floor(r);
  const c0 = Math.floor(c);
  const r1 = Math.min(rows - 1, r0 + 1);
  const c1 = Math.min(cols - 1, c0 + 1);
  const fr = r - r0;
  const fc = c - c0;
  const top = grid.cells[r0][c0] * (1 - fc) + grid.cells[r0][c1] * fc;
  const bottom = grid.cells[r1][c0] * (1 - fc) + grid.cells[r1][c1] * fc;
  return (top * (1 - fr) + bottom * fr) / 100;
}

const HEAT_STOPS = [
  { at: 0.0, rgb: [37, 99, 235] }, // 파랑
  { at: 0.28, rgb: [34, 197, 94] }, // 초록
  { at: 0.52, rgb: [250, 204, 21] }, // 노랑
  { at: 0.74, rgb: [249, 115, 22] }, // 주황
  { at: 1.0, rgb: [239, 68, 68] }, // 빨강
];

/** 이보다 옅은 칸은 칠하지 않는다(피치가 그대로 비친다). */
export const HEAT_MIN_INTENSITY = 0.12;

/**
 * 0..1 강도 → rgba 문자열. `HEAT_MIN_INTENSITY` 미만은 투명해서 피치가 비쳐 보이고,
 * 그 위는 제곱근보다 급한 곡선(`t^1.35`)으로 올려 한두 번 지나간 자리는 옅게,
 * 머문 자리는 진하게 남긴다.
 * @param {number} intensity
 * @param {number} alphaScale
 */
export function heatColor(intensity, alphaScale = 0.92) {
  const value = Math.min(1, Math.max(0, Number(intensity) || 0));
  if (value < HEAT_MIN_INTENSITY) return 'rgba(0,0,0,0)';
  const t = (value - HEAT_MIN_INTENSITY) / (1 - HEAT_MIN_INTENSITY);
  let from = HEAT_STOPS[0];
  let to = HEAT_STOPS[HEAT_STOPS.length - 1];
  for (let index = 1; index < HEAT_STOPS.length; index += 1) {
    if (value <= HEAT_STOPS[index].at) {
      from = HEAT_STOPS[index - 1];
      to = HEAT_STOPS[index];
      break;
    }
  }
  const span = Math.max(0.0001, to.at - from.at);
  const colorT = Math.min(1, Math.max(0, (value - from.at) / span));
  const rgb = from.rgb.map((channel, index) => Math.round(channel + (to.rgb[index] - channel) * colorT));
  const alpha = Math.min(1, Math.max(0.06, t ** 1.35)) * alphaScale;
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(3)})`;
}

/** `기록 탭` 칩 라벨. 0번은 전체. */
export function heatmapChips(quarters, { includeRest = false } = {}) {
  const rows = (quarters || []).filter((row) => includeRest || !row.is_rest);
  return [{ key: 'all', label: '전체' }, ...rows.map((row) => ({ key: String(row.quarter), label: `${row.quarter}Q` }))];
}

function clampInt(value, min, max, fallback) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function round1(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 10) / 10 : 0;
}

// ---------------------------------------------------------------------------
// 캔버스 렌더러 (브라우저 전용 — 테스트는 위의 순수 함수만 쓴다)
// ---------------------------------------------------------------------------

const PITCH_RATIO = 1.55; // 세로:가로. 풋살(20×40)보다 화면에 담기 좋게 조금 납작하게.

/**
 * Canvas에 피치 위 히트맵을 그린다.
 * 짙은 피치 그린 바탕 + 하프라인·센터서클·페널티박스·골대, 그 위에
 * 쌍선형 보간한 밀도를 파랑→초록→노랑→주황→빨강으로 칠한다.
 * @param {HTMLCanvasElement} canvas
 * @param {object|null} grid buildHeatmap/mergeGrids/gridFromStored 결과
 * @param {{width?:number, height?:number, label?:string, emptyText?:string, dpr?:number}} options
 * @returns {boolean} 그릴 데이터가 있었는지
 */
export function renderHeatmap(canvas, grid, { width = 320, label = '', emptyText = '', dpr = null, flip = false } = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const ratio = dpr ?? (typeof window !== 'undefined' ? Math.min(3, window.devicePixelRatio || 1) : 1);
  const w = Math.max(80, Math.round(width));
  const h = Math.round(w * PITCH_RATIO);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  canvas.style.width = '100%';
  canvas.style.aspectRatio = `${w} / ${h}`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);

  drawPitch(ctx, w, h);

  const smooth = smoothGrid(grid, 2);
  const hasData = Boolean(smooth && smooth.cells.some((row) => row.some((value) => value > 0)));
  if (hasData) {
    const image = ctx.createImageData(w, h);
    const data = image.data;
    for (let y = 0; y < h; y += 1) {
      const rowFloat = (flip ? 1 - (y + 0.5) / h : (y + 0.5) / h) * smooth.rows - 0.5;
      for (let x = 0; x < w; x += 1) {
        const colFloat = ((x + 0.5) / w) * smooth.cols - 0.5;
        const intensity = sampleGrid(smooth, rowFloat, colFloat);
        if (intensity < HEAT_MIN_INTENSITY) continue;
        const [r, g, b, a] = rgbaParts(heatColor(intensity, 0.9));
        const offset = (y * w + x) * 4;
        data[offset] = r;
        data[offset + 1] = g;
        data[offset + 2] = b;
        data[offset + 3] = a;
      }
    }
    // 그린 픽셀만 남기고 피치는 아래 레이어 그대로: 임시 캔버스에 올려 합성한다.
    const layer = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (layer) {
      layer.width = w;
      layer.height = h;
      const layerCtx = layer.getContext('2d');
      if (layerCtx) {
        layerCtx.putImageData(image, 0, 0);
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(layer, 0, 0, w, h);
        ctx.restore();
      }
    }
    // 피치 라인을 다시 얹어 히트맵 아래로 잠기지 않게 한다(옅게).
    drawPitchLines(ctx, w, h, 'rgba(255,255,255,0.34)');
  }

  if (label) {
    ctx.save();
    ctx.font = `600 ${Math.round(w * 0.045)}px -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 6;
    ctx.fillText(label, w * 0.045, h * 0.04);
    ctx.restore();
  }

  if (!hasData && emptyText) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = `600 ${Math.round(w * 0.05)}px -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapText(ctx, emptyText, w * 0.8);
    const lineHeight = Math.round(w * 0.07);
    lines.forEach((line, index) => {
      ctx.fillText(line, w / 2, h / 2 + (index - (lines.length - 1) / 2) * lineHeight);
    });
    ctx.restore();
  }

  return hasData;
}

function rgbaParts(color) {
  const match = /rgba?\(([^)]+)\)/.exec(color);
  if (!match) return [0, 0, 0, 0];
  const parts = match[1].split(',').map((part) => Number(part.trim()));
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0, Math.round((parts[3] ?? 1) * 255)];
}

function drawPitch(ctx, w, h) {
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, '#123f27');
  gradient.addColorStop(1, '#0d3020');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  // 잔디 줄무늬
  const bands = 10;
  for (let index = 0; index < bands; index += 2) {
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fillRect(0, (h / bands) * index, w, h / bands);
  }
  drawPitchLines(ctx, w, h, 'rgba(255,255,255,0.42)');
}

function drawPitchLines(ctx, w, h, color) {
  const pad = Math.round(w * 0.03);
  const left = pad;
  const top = pad;
  const right = w - pad;
  const bottom = h - pad;
  const lineWidth = Math.max(1, w * 0.006);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';

  // 외곽선
  ctx.strokeRect(left, top, right - left, bottom - top);
  // 하프라인 + 센터서클
  const midY = (top + bottom) / 2;
  ctx.beginPath();
  ctx.moveTo(left, midY);
  ctx.lineTo(right, midY);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w / 2, midY, (right - left) * 0.13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w / 2, midY, lineWidth * 1.4, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  const boxWidth = (right - left) * 0.52;
  const boxHeight = (bottom - top) * 0.11;
  const goalWidth = (right - left) * 0.24;
  const goalDepth = (bottom - top) * 0.016;
  // 페널티 박스(위·아래) + 골대
  for (const anchor of ['top', 'bottom']) {
    const boxTop = anchor === 'top' ? top : bottom - boxHeight;
    ctx.strokeRect(w / 2 - boxWidth / 2, boxTop, boxWidth, boxHeight);
    const goalY = anchor === 'top' ? top - goalDepth : bottom;
    ctx.strokeRect(w / 2 - goalWidth / 2, goalY, goalWidth, goalDepth);
  }
  ctx.restore();
}

function wrapText(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [String(text)];
}
