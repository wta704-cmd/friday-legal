// 3D 입체 히트맵 — 외부 3D 라이브러리 없이 Canvas 2D 위에 직접 원근 투영한다.
//
// 좌표계
//  - 피치 로컬 좌표는 미터 대신 쓰는 임의 단위다: x는 폭(오른쪽 +), z는 길이
//    (우리 골대 -L/2 … 상대 골대 +L/2), y는 높이(피치 바닥 0).
//  - 그리드 row 0이 상대 골대(먼 쪽)라 z가 커진다. 그래서 2D 히트맵과 위아래가 같고,
//    화면에서는 먼 쪽이 위로 올라간다.
//  - 카메라는 피치 앞(-z)에서 +z를 비스듬히 내려다본다. `yaw`는 수직축 회전(좌우),
//    `tilt`는 내려다보는 각도(상하)다.
//
// 원근 투영은 표준 핀홀 모델 하나로 끝낸다. 28×18 칸을 그대로 메쉬로 쓰고, 칸의
// 네 꼭짓점 높이에서 법선을 구해 빛을 곱하므로 iPhone Safari에서도 프레임마다
// 수백 개 사각형을 칠하는 정도로 가볍다.

import { HEAT_MIN_INTENSITY, sampleGrid, smoothGrid } from './heatmap.js';

/** 피치 폭·길이(임의 단위). 길이/폭 ≈ 1.55로 2D 렌더러와 같은 비율. */
export const PITCH_WIDTH = 20;
export const PITCH_LENGTH = 31;
/** 기본 시점: 정면에서 살짝 돌려 입체감이 바로 보이게. */
export const DEFAULT_VIEW = { yaw: -14, tilt: 48 };
/** 드래그로 돌릴 수 있는 범위. 피치가 납작해지지 않게 제한한다. */
export const VIEW_LIMITS = { yaw: 34, tiltMin: 26, tiltMax: 76 };
/** 히트맵이 100인 칸의 높이(피치 폭의 31%). */
export const MAX_HEIGHT = 7.5;
/** 이보다 옅은 칸은 높이 0으로 둬 잔디가 그대로 보이게 한다. */
export const HEIGHT_CUTOFF = 0.06;
/** 캔버스 세로/가로 비율. 3D는 2D(1.55배 세로)보다 납작하다. */
export const VIEW_ASPECT = 0.86;

const CAM_DIST = 64;
const LIGHT = normalize3(-0.72, 0.58, -0.38);

// ---------------------------------------------------------------------------
// 시점
// ---------------------------------------------------------------------------

/** 기본 시점의 사본. 화면마다 따로 돌려도 서로 영향이 없게 새 객체로 준다. */
export function defaultView() {
  return { yaw: DEFAULT_VIEW.yaw, tilt: DEFAULT_VIEW.tilt };
}

/**
 * yaw·tilt를 허용 범위로 자른다. 숫자가 아니면 기본값.
 * @param {{yaw?:number, tilt?:number}} view
 * @returns {{yaw:number, tilt:number}}
 */
export function clampView(view = {}) {
  const yaw = Number(view?.yaw);
  const tilt = Number(view?.tilt);
  return {
    yaw: clamp(
      Number.isFinite(yaw) ? yaw : DEFAULT_VIEW.yaw,
      -VIEW_LIMITS.yaw,
      VIEW_LIMITS.yaw,
    ),
    tilt: clamp(
      Number.isFinite(tilt) ? tilt : DEFAULT_VIEW.tilt,
      VIEW_LIMITS.tiltMin,
      VIEW_LIMITS.tiltMax,
    ),
  };
}

// ---------------------------------------------------------------------------
// 투영
// ---------------------------------------------------------------------------

/**
 * 피치 정규 좌표(u=왼→오른쪽, v=우리 골대 0 → 상대 골대 1)를 로컬 좌표로.
 * @param {number} u
 * @param {number} v
 * @param {number} y 높이
 */
export function pitchToWorld(u, v, y = 0) {
  return {
    x: (clamp(u, 0, 1) - 0.5) * PITCH_WIDTH,
    y: Number(y) || 0,
    z: (clamp(v, 0, 1) - 0.5) * PITCH_LENGTH,
  };
}

/** 그리드 칸(col, row)의 왼쪽-먼 꼭짓점을 로컬 좌표로. row 0이 먼 쪽. */
export function gridToWorld(col, row, cols, rows, y = 0) {
  return {
    x: (col / cols - 0.5) * PITCH_WIDTH,
    y: Number(y) || 0,
    z: (0.5 - row / rows) * PITCH_LENGTH,
  };
}

/**
 * 로컬 좌표 → 화면 좌표.
 * @param {{x:number, y?:number, z:number}} point
 * @param {{yaw:number, tilt:number, focal:number, camDist?:number, cx?:number, cy?:number}} camera
 * @returns {{x:number, y:number, depth:number}} depth는 클수록 카메라에서 멀다
 */
export function projectPoint(point, camera) {
  const yaw = toRad(camera.yaw || 0);
  const tilt = toRad(camera.tilt || 0);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  const height = Number(point.y) || 0;

  const x1 = point.x * cosY - point.z * sinY;
  const z1 = point.x * sinY + point.z * cosY;
  const camDist = Number(camera.camDist) > 0 ? Number(camera.camDist) : CAM_DIST;
  const depth = z1 * cosT - height * sinT + camDist;
  const up = height * cosT + z1 * sinT;
  const focal = Number(camera.focal) > 0 ? Number(camera.focal) : 1;
  const safeDepth = Math.max(1, depth);

  return {
    x: (Number(camera.cx) || 0) + (focal * x1) / safeDepth,
    y: (Number(camera.cy) || 0) - (focal * up) / safeDepth,
    depth,
  };
}

/**
 * 주어진 점들이 캔버스 안에 꽉 차도록 초점거리·중심을 맞춘 카메라.
 * 점은 지면 네 귀퉁이와 지형 꼭짓점을 모두 넘겨야 언덕 위가 잘리지 않는다.
 * @param {Array<{x:number, y?:number, z:number}>} points
 * @param {{width:number, height:number, yaw?:number, tilt?:number,
 *          padX?:number, padY?:number, camDist?:number}} options
 */
export function fitCamera(points, { width, height, yaw = 0, tilt = 60, padX = 0.02, padY = 0.05, camDist = CAM_DIST } = {}) {
  const probe = { yaw, tilt, focal: 1, camDist, cx: 0, cy: 0 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points || []) {
    const projected = projectPoint(point, probe);
    if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) continue;
    if (projected.x < minX) minX = projected.x;
    if (projected.x > maxX) maxX = projected.x;
    if (projected.y < minY) minY = projected.y;
    if (projected.y > maxY) maxY = projected.y;
  }
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { yaw, tilt, camDist, focal: w, cx: w / 2, cy: h / 2 };
  }
  const spanX = Math.max(0.0001, maxX - minX);
  const spanY = Math.max(0.0001, maxY - minY);
  const focal = Math.min((w * (1 - 2 * padX)) / spanX, (h * (1 - 2 * padY)) / spanY);
  return {
    yaw,
    tilt,
    camDist,
    focal,
    cx: w / 2 - (focal * (minX + maxX)) / 2,
    cy: h / 2 - (focal * (minY + maxY)) / 2,
  };
}

// ---------------------------------------------------------------------------
// 높이장(terrain field)
// ---------------------------------------------------------------------------

/**
 * 밀도 그리드 → 꼭짓점 높이장. 칸 값은 부드럽게 만든 뒤 꼭짓점에서 쌍선형으로 읽고,
 * 높이는 0..maxHeight로 올린다(옅은 칸은 0).
 * @param {object} grid buildHeatmap/mergeGrids/gridFromStored 결과
 * @param {{maxHeight?:number, passes?:number}} options
 * @returns {{cols:number, rows:number, widths:number, heights:Float32Array,
 *            intensities:Float32Array, peak:number, maxIntensity:number}|null}
 */
export function terrainField(grid, { maxHeight = MAX_HEIGHT, passes = 2 } = {}) {
  const smooth = smoothGrid(grid, passes) || (grid && Array.isArray(grid.cells) ? grid : null);
  if (!smooth || !Array.isArray(smooth.cells) || !smooth.cells.length) return null;
  const cols = Math.max(1, Math.round(smooth.cols));
  const rows = Math.max(1, Math.round(smooth.rows));
  const widths = cols + 1;
  const heights = new Float32Array(widths * (rows + 1));
  const intensities = new Float32Array(widths * (rows + 1));
  let peak = 0;
  let maxIntensity = 0;

  for (let row = 0; row <= rows; row += 1) {
    for (let col = 0; col <= cols; col += 1) {
      const intensity = sampleGrid(smooth, row - 0.5, col - 0.5);
      const index = row * widths + col;
      intensities[index] = intensity;
      if (intensity > maxIntensity) maxIntensity = intensity;
      const height = heightFor(intensity, maxHeight);
      heights[index] = height;
      if (height > peak) peak = height;
    }
  }

  return { cols, rows, widths, heights, intensities, peak, maxIntensity };
}

/** 강도 0..1 → 높이. 옅은 칸은 0, 100인 칸은 maxHeight, 사이는 완만하게. */
export function heightFor(intensity, maxHeight = MAX_HEIGHT) {
  const value = clamp(Number(intensity) || 0, 0, 1);
  if (value <= HEIGHT_CUTOFF) return 0;
  const t = (value - HEIGHT_CUTOFF) / (1 - HEIGHT_CUTOFF);
  return Math.max(0, maxHeight) * t ** 1.05;
}

// ---------------------------------------------------------------------------
// 메쉬
// ---------------------------------------------------------------------------

/**
 * 높이장 → 그릴 사각형 목록. 먼 칸부터 그리도록 depth 내림차순으로 정렬한다
 * (화가 알고리즘 — 뒤 언덕이 앞 언덕을 가리지 않게).
 * @param {{cols:number, rows:number, widths:number, heights:Float32Array, intensities:Float32Array}} field
 * @param {{yaw:number, tilt:number, focal:number, camDist?:number, cx?:number, cy?:number}} camera
 * @returns {Array<{points:Array<{x:number,y:number}>, depth:number, intensity:number,
 *                  height:number, shade:number}>}
 */
export function buildTerrainQuads(field, camera) {
  const quads = [];
  if (!field) return quads;
  const cols = field.cols;
  const rows = field.rows;
  const widths = field.widths;
  const cellW = PITCH_WIDTH / cols;
  const cellL = PITCH_LENGTH / rows;

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const i00 = row * widths + col; // 왼쪽-먼
      const i10 = i00 + 1; // 오른쪽-먼
      const i01 = i00 + widths; // 왼쪽-가까운
      const i11 = i01 + 1; // 오른쪽-가까운
      const h00 = field.heights[i00];
      const h10 = field.heights[i10];
      const h01 = field.heights[i01];
      const h11 = field.heights[i11];
      const intensity = (field.intensities[i00] + field.intensities[i10] + field.intensities[i01] + field.intensities[i11]) / 4;
      if (intensity < HEAT_MIN_INTENSITY) continue;

      const x0 = (col / cols - 0.5) * PITCH_WIDTH;
      const x1 = x0 + cellW;
      const z0 = (0.5 - row / rows) * PITCH_LENGTH;
      const z1 = z0 - cellL;

      const a = projectPoint({ x: x0, y: h00, z: z0 }, camera);
      const b = projectPoint({ x: x1, y: h10, z: z0 }, camera);
      const c = projectPoint({ x: x1, y: h11, z: z1 }, camera);
      const d = projectPoint({ x: x0, y: h01, z: z1 }, camera);

      // 법선: 높이 기울기(-dh/dx, 1, -dh/dz). z는 row가 커질수록 작아진다.
      const dhdx = (h10 + h11 - h00 - h01) / (2 * cellW);
      const dhdz = -((h01 + h11) - (h00 + h10)) / (2 * cellL);
      const normal = normalize3(-dhdx, 1, -dhdz);
      const light = normal.x * LIGHT.x + normal.y * LIGHT.y + normal.z * LIGHT.z;
      const height = (h00 + h10 + h01 + h11) / 4;

      quads.push({
        points: [a, b, c, d],
        depth: (a.depth + b.depth + c.depth + d.depth) / 4,
        intensity,
        height,
        slope: Math.hypot(dhdx, dhdz),
        shade: 0.42 + 0.78 * Math.max(0, light) + 0.1 * Math.min(1, height / MAX_HEIGHT),
      });
    }
  }

  quads.sort((left, right) => right.depth - left.depth);
  return quads;
}

/**
 * 지면에 드리우는 부드러운 그림자 중심(뜨거운 칸의 국소 최대) 최대 `limit`곳.
 * @returns {Array<{x:number, z:number, intensity:number}>}
 */
export function hotSpots(field, limit = 3) {
  if (!field) return [];
  const spots = [];
  const cols = field.cols;
  const rows = field.rows;
  const widths = field.widths;
  const radius = 2;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const value = field.intensities[row * widths + col];
      if (value < 0.45) continue;
      let highest = true;
      for (let dr = -radius; dr <= radius && highest; dr += 1) {
        for (let dc = -radius; dc <= radius; dc += 1) {
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || c < 0 || r > rows || c > cols) continue;
          if (field.intensities[r * widths + c] > value + 0.001) {
            highest = false;
            break;
          }
        }
      }
      if (highest) {
        spots.push({
          x: (col / cols - 0.5) * PITCH_WIDTH,
          z: (0.5 - row / rows) * PITCH_LENGTH,
          intensity: value,
        });
      }
    }
  }
  spots.sort((left, right) => right.intensity - left.intensity);
  return spots.slice(0, limit);
}

// ---------------------------------------------------------------------------
// 색
// ---------------------------------------------------------------------------

const TERRAIN_STOPS = [
  { at: 0.0, rgb: [22, 163, 74] }, // 옅은 곳: 피치 그린
  { at: 0.24, rgb: [34, 197, 94] }, // #22C55E
  { at: 0.44, rgb: [163, 230, 53] }, // 연두
  { at: 0.62, rgb: [250, 204, 21] }, // 노랑
  { at: 0.8, rgb: [249, 115, 22] }, // 주황
  { at: 1.0, rgb: [239, 68, 68] }, // 빨강
];

/**
 * 강도·음영 → rgba 문자열. 옅은 곳은 투명해서 잔디가 비치고, 많이 뛴 곳은
 * 빨갛게 진해진다. `shade`는 법선 조명(0.5~1.2)이다.
 * @param {number} intensity 0..1
 * @param {number} shade
 * @param {number} alphaScale
 */
export function terrainColor(intensity, shade = 1, alphaScale = 1) {
  const value = clamp(Number(intensity) || 0, 0, 1);
  if (value < HEAT_MIN_INTENSITY) return 'rgba(0,0,0,0)';
  let from = TERRAIN_STOPS[0];
  let to = TERRAIN_STOPS[TERRAIN_STOPS.length - 1];
  for (let index = 1; index < TERRAIN_STOPS.length; index += 1) {
    if (value <= TERRAIN_STOPS[index].at) {
      from = TERRAIN_STOPS[index - 1];
      to = TERRAIN_STOPS[index];
      break;
    }
  }
  const span = Math.max(0.0001, to.at - from.at);
  const mix = clamp((value - from.at) / span, 0, 1);
  // 너무 밝게 타지 않게 상한을 낮게 잡는다(노랑·주황이 흰색으로 날아가지 않게).
  const light = clamp(Number(shade) || 1, 0.45, 1.1);
  const rgb = from.rgb.map((channel, index) => Math.round(clamp((channel + (to.rgb[index] - channel) * mix) * light, 0, 255)));
  const t = clamp((value - HEAT_MIN_INTENSITY) / (1 - HEAT_MIN_INTENSITY), 0, 1);
  // 바닥(옅은 곳)도 완전히 투명하지는 않게 해 언덕 덩어리가 단단해 보이게 한다.
  const alpha = (0.42 + 0.58 * t ** 0.7) * clamp(alphaScale, 0, 1.5);
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${clamp(alpha, 0, 1).toFixed(3)})`;
}

// ---------------------------------------------------------------------------
// 렌더러
// ---------------------------------------------------------------------------

/** 2D 히트맵과 같은 자리(카드 안)에 3D 입체 히트맵을 그린다. 그릴 데이터가 있었으면 true. */
export function renderHeatmap3D(
  canvas,
  grid,
  { width = 320, label = '', emptyText = '', dpr = null, view = DEFAULT_VIEW, maxHeight = MAX_HEIGHT } = {},
) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const ratio = dpr ?? (typeof window !== 'undefined' ? Math.min(2.5, window.devicePixelRatio || 1) : 1);
  const w = Math.max(80, Math.round(width));
  const h = Math.round(w * VIEW_ASPECT);
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  canvas.style.width = '100%';
  canvas.style.aspectRatio = `${w} / ${h}`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const { yaw, tilt } = clampView(view);
  const field = terrainField(grid, { maxHeight });
  const hasData = Boolean(field && field.peak > 0.001);

  const ground = [
    pitchToWorld(0, 0),
    pitchToWorld(0, 1),
    pitchToWorld(1, 1),
    pitchToWorld(1, 0),
  ];
  const fitPoints = [...ground];
  if (field) {
    for (let row = 0; row <= field.rows; row += 1) {
      for (let col = 0; col <= field.cols; col += 1) {
        const height = field.heights[row * field.widths + col];
        if (height <= 0.001) continue;
        fitPoints.push(gridToWorld(col, row, field.cols, field.rows, height));
      }
    }
  }
  const camera = fitCamera(fitPoints, { width: w, height: h, yaw, tilt });

  drawBackdrop(ctx, w, h);
  drawGround(ctx, camera, w, h);
  if (hasData) {
    drawContactShadow(ctx, camera, field);
    drawTerrain(ctx, camera, field);
  }
  drawAtmosphere(ctx, w, h);

  if (label) {
    ctx.save();
    ctx.font = `700 ${Math.round(w * 0.045)}px -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 6;
    ctx.fillText(label, w * 0.045, h * 0.035);
    ctx.restore();
  }

  if (!hasData && emptyText) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.74)';
    ctx.font = `600 ${Math.round(w * 0.05)}px -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapText(ctx, emptyText, w * 0.78);
    const lineHeight = Math.round(w * 0.07);
    lines.forEach((line, index) => {
      ctx.fillText(line, w / 2, h / 2 + (index - (lines.length - 1) / 2) * lineHeight);
    });
    ctx.restore();
  }

  return hasData;
}

function drawBackdrop(ctx, w, h) {
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, '#0a2317');
  gradient.addColorStop(0.55, '#0b2b1c');
  gradient.addColorStop(1, '#082013');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.5, h * 0.18, 0, w * 0.5, h * 0.18, w * 0.9);
  glow.addColorStop(0, 'rgba(34, 197, 94, 0.18)');
  glow.addColorStop(1, 'rgba(34, 197, 94, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
}

function drawGround(ctx, camera, w, h) {
  const corners = [
    projectPoint(pitchToWorld(0, 0), camera),
    projectPoint(pitchToWorld(1, 0), camera),
    projectPoint(pitchToWorld(1, 1), camera),
    projectPoint(pitchToWorld(0, 1), camera),
  ];
  const farMid = projectPoint(pitchToWorld(0.5, 1), camera);
  const nearMid = projectPoint(pitchToWorld(0.5, 0), camera);

  ctx.save();
  // 피치 바닥
  const grass = ctx.createLinearGradient(farMid.x, farMid.y, nearMid.x, nearMid.y);
  grass.addColorStop(0, '#15472b');
  grass.addColorStop(0.55, '#12512f');
  grass.addColorStop(1, '#0f3f26');
  ctx.beginPath();
  tracePolygon(ctx, corners);
  ctx.closePath();
  ctx.fillStyle = grass;
  ctx.fill();

  // 잔디 줄무늬(길이 방향 10단)
  const bands = 10;
  for (let index = 0; index < bands; index += 2) {
    const v0 = index / bands;
    const v1 = (index + 1) / bands;
    const quad = [
      projectPoint(pitchToWorld(0, v1), camera),
      projectPoint(pitchToWorld(1, v1), camera),
      projectPoint(pitchToWorld(1, v0), camera),
      projectPoint(pitchToWorld(0, v0), camera),
    ];
    ctx.beginPath();
    tracePolygon(ctx, quad);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fill();
  }

  // 흰 라인: 테두리·하프라인·센터서클·페널티박스·골박스·스폿
  const lineColor = 'rgba(255,255,255,0.46)';
  const lineWidth = Math.max(1, w * 0.0045);
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  strokeRing(ctx, camera, [[0, 0], [1, 0], [1, 1], [0, 1]], true);
  strokeLine(ctx, camera, [0, 0.5], [1, 0.5]);
  strokeCircle(ctx, camera, 0.5, 0.5, (PITCH_WIDTH * 0.13) / PITCH_WIDTH);
  for (const anchor of [0, 1]) {
    const boxDepth = 0.11;
    const vA = anchor === 0 ? 0 : 1 - boxDepth;
    const vB = anchor === 0 ? boxDepth : 1;
    strokeRing(ctx, camera, [[0.24, vA], [0.76, vA], [0.76, vB], [0.24, vB]], true);
    const goalDepth = 0.018;
    const gA = anchor === 0 ? 0 : 1 - goalDepth;
    const gB = anchor === 0 ? goalDepth : 1;
    strokeRing(ctx, camera, [[0.38, gA], [0.62, gA], [0.62, gB], [0.38, gB]], true);
    // 골대(라인 밖으로 살짝)
    const gOut = anchor === 0 ? -goalDepth * 0.9 : 1 + goalDepth * 0.9;
    strokeRing(ctx, camera, [[0.38, anchor === 0 ? 0 : 1], [0.62, anchor === 0 ? 0 : 1], [0.62, gOut], [0.38, gOut]], true);
    fillSpot(ctx, camera, 0.5, anchor === 0 ? 0.07 : 0.93, lineWidth * 1.25);
  }
  fillSpot(ctx, camera, 0.5, 0.5, lineWidth * 1.25);

  // 바닥 안쪽 비네트(가장자리를 어둡게)
  const vignette = ctx.createRadialGradient(w / 2, h * 0.55, w * 0.16, w / 2, h * 0.55, w * 0.82);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(0,0,0,0.34)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawContactShadow(ctx, camera, field) {
  ctx.save();
  // 잔디 밖으로 새지 않게 피치 바닥으로 잘라 낸다.
  const floor = [
    projectPoint(pitchToWorld(0, 0), camera),
    projectPoint(pitchToWorld(1, 0), camera),
    projectPoint(pitchToWorld(1, 1), camera),
    projectPoint(pitchToWorld(0, 1), camera),
  ];
  ctx.beginPath();
  tracePolygon(ctx, floor);
  ctx.closePath();
  ctx.clip();

  for (const spot of hotSpots(field, 3)) {
    const base = projectPoint({ x: spot.x, z: spot.z, y: 0 }, camera);
    const lift = projectPoint({ x: spot.x, z: spot.z, y: field.peak }, camera);
    const radius = clamp(Math.abs(lift.y - base.y) * 1.1 + 12, 14, 120);
    const gradient = ctx.createRadialGradient(base.x, base.y, 0, base.x, base.y, radius);
    gradient.addColorStop(0, `rgba(0, 0, 0, ${(0.32 * spot.intensity).toFixed(3)})`);
    gradient.addColorStop(0.6, `rgba(0, 0, 0, ${(0.16 * spot.intensity).toFixed(3)})`);
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    if (typeof ctx.ellipse === 'function') {
      ctx.ellipse(base.x, base.y, radius, radius * 0.44, 0, 0, Math.PI * 2);
    } else {
      ctx.arc(base.x, base.y, radius * 0.6, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  ctx.restore();
}

function drawTerrain(ctx, camera, field) {
  const quads = buildTerrainQuads(field, camera);
  const peak = Math.max(0.001, field.peak);
  ctx.save();
  ctx.lineJoin = 'round';
  // 지형
  for (const quad of quads) {
    // 먼 칸은 공기 원근으로 조금 어둡게.
    const depth = clamp(1 - (quad.depth - 40) / 90, 0.8, 1);
    const shade = quad.shade * depth;
    // 언덕의 옆면(경사가 큰 면)은 더 불투명하게 — 반투명 면이 겹쳐 탁해 보이지 않게.
    const alphaScale = clamp(0.72 + 0.28 * Math.min(1, (quad.slope || 0) / 1.2), 0.72, 1);
    ctx.beginPath();
    tracePolygon(ctx, quad.points);
    ctx.closePath();
    ctx.fillStyle = terrainColor(quad.intensity, shade, alphaScale);
    ctx.fill();
  }
  // 3) 높이 등고선 결: 아주 옅게 겹쳐 언덕의 결을 남긴다.
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  for (const quad of quads) {
    if (quad.height < peak * 0.18) continue;
    const [a, b, c, d] = quad.points;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.lineTo(d.x, d.y);
    ctx.closePath();
  }
  ctx.stroke();
  ctx.restore();
}

function drawAtmosphere(ctx, w, h) {
  const fog = ctx.createLinearGradient(0, 0, 0, h * 0.32);
  fog.addColorStop(0, 'rgba(3, 16, 10, 0.55)');
  fog.addColorStop(1, 'rgba(3, 16, 10, 0)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, 0, w, h * 0.32);
}

// ---------------------------------------------------------------------------
// 작은 유틸
// ---------------------------------------------------------------------------

function tracePolygon(ctx, points) {
  if (!points.length) return;
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) ctx.lineTo(points[index].x, points[index].y);
}

function strokeRing(ctx, camera, uv, close) {
  ctx.beginPath();
  uv.forEach(([u, v], index) => {
    const point = projectPoint(pitchToWorld(u, v), camera);
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  if (close) ctx.closePath();
  ctx.stroke();
}

function strokeLine(ctx, camera, from, to) {
  strokeRing(ctx, camera, [from, to], false);
}

function strokeCircle(ctx, camera, cu, cv, radiusU) {
  const steps = 48;
  ctx.beginPath();
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    // u·v를 각각 폭·길이로 되돌려 실제 원(미터)로 그린다.
    const u = cu + (Math.cos(angle) * radiusU * PITCH_WIDTH) / PITCH_WIDTH;
    const v = cv + (Math.sin(angle) * radiusU * PITCH_WIDTH) / PITCH_LENGTH;
    const point = projectPoint(pitchToWorld(u, v), camera);
    if (step === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
}

function fillSpot(ctx, camera, u, v, radius) {
  const point = projectPoint(pitchToWorld(u, v), camera);
  ctx.beginPath();
  ctx.arc(point.x, point.y, Math.max(1, radius), 0, Math.PI * 2);
  ctx.fill();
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

function normalize3(x, y, z) {
  const length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
}

function toRad(degrees) {
  return (Number(degrees) * Math.PI) / 180;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
