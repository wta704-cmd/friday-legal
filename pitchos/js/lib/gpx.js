// 애플워치 피트니스 기록(GPX) 분석 — 순수 함수, `web/tests/gpx.test.js`에서 단위 테스트.
//
// 아이폰 건강 앱/피트니스 내보내기 앱이 만드는 GPX는 단순하다.
//   <trkpt lat="37.5" lon="127.0"><ele>12</ele><time>2026-11-22T12:00:00Z</time></trkpt>
// 그래서 DOMParser 없이도 같은 결과를 내는 작은 파서를 쓴다(브라우저·node 모두 동작).
//
// 계산 규칙
//  - 거리: 연속 두 점의 Haversine 거리 합.
//  - 속도: 구간 속도(거리/시간). 1초 단위 GPS 튐을 줄이려고 연속 3구간을 합산한
//    이동 창 속도를 쓴다.
//  - 스프린트: 창 속도가 5.5 m/s(19.8 km/h) 이상인 구간이 1초 이상 이어질 때 1회.
//  - 멈춤: 두 점 사이가 30초를 넘으면 쉬는 시간으로 보고 거리·속도 계산에서 뺀다.
//  - GPS 튐: 15 m/s(54 km/h)를 넘는 구간은 좌표 오류로 보고 버린다.
//  - 쿼터: 기본은 녹음 전체 시간을 쿼터 수로 균등 분할한다(쉬는 시간도 녹음에
//    포함되므로 각 쿼터는 실제 플레이+휴식 구간을 함께 담는다).
//    `quarterRanges`(웹 쿼터 타이머가 남긴 실제 시작·종료 시각)를 주면 그 구간에
//    속한 포인트만으로 계산해, 쉬는 시간이 쿼터에 섞이지 않는다.
//  - 히트맵: 쿼터마다 그 구간의 좌표를 피치 정규화 그리드(기본 28×18)로 만든다.
//    구장 4점(`heatmap.corners`)을 주면 그 보정으로, 없으면 주축 자동 정렬로.
//    자세한 계산은 `lib/heatmap.js`.

import { HEATMAP_COLS, HEATMAP_ROWS, buildHeatmap, mergeGrids } from './heatmap.js';

export const SPRINT_SPEED_MS = 5.5;
// 100 m도 안 뛴 기록은 경기 기록이 아니다 — 워치를 잘못 켰거나, 쿼터 사이에 잠깐
// 움직인 경우다. 이런 기록은 저장하지 않고(이미 저장된 것도 지운다) 쿼터 번호도
// 차지하지 않게 한다.
export const MIN_RECORD_DISTANCE_M = 100;
export const MAX_PLAUSIBLE_SPEED_MS = 15;
export const PAUSE_GAP_SECONDS = 30;
export const MIN_SPRINT_SECONDS = 1;
/** 최고 속도 노이즈를 줄이는 이동 창 길이(초). 1Hz GPX면 약 3초 창이다. */
export const SMOOTH_SECONDS = 3;
const MAX_SMOOTH_SEGMENTS = 5;
export const MAX_QUARTERS = 20;

/** 저장할 만한 거리인지. 100 m 미만·숫자 아님은 저장하지 않는다. */
export function isRecordTooShort(distanceM, min = MIN_RECORD_DISTANCE_M) {
  return !(Number(distanceM) >= Number(min));
}

export class GpxError extends Error {
  constructor(message, code = 'invalid_gpx') {
    super(message);
    this.name = 'GpxError';
    this.code = code;
  }
}

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (degrees) => (Number(degrees) * Math.PI) / 180;

/** 두 좌표 사이 거리(m). */
export function haversineMeters(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

function attr(attrs, name) {
  const double = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
  if (double) return double[1];
  const single = new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(attrs);
  return single ? single[1] : null;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * GPX 문자열 → { name, points: [{lat, lon, ele, time, hr}], startedAt, endedAt }
 * time은 epoch 밀리초. 시간이 없으면 속도를 계산할 수 없어 오류로 알린다.
 */
export function parseGpx(xml) {
  const text = String(xml || '');
  if (!/<gpx\b/i.test(text)) {
    throw new GpxError('GPX 파일이 아닙니다. 애플워치에서 내보낸 .gpx 파일을 선택해 주세요.');
  }

  const nameMatch = /<trk>([\s\S]*?)<\/trk>/i.exec(text)?.[1]?.match(/<name>([\s\S]*?)<\/name>/i)?.[1];
  const points = [];
  // <trkpt ...> ... </trkpt> 와 자기닫힘 <trkpt ... /> 둘 다 받는다.
  for (const chunk of text.split(/<trkpt\b/i).slice(1)) {
    const attrEnd = chunk.indexOf('>');
    if (attrEnd === -1) continue;
    const attrs = chunk.slice(0, attrEnd);
    const closeAt = chunk.indexOf('</trkpt>');
    const body = closeAt === -1 ? '' : chunk.slice(attrEnd + 1, closeAt);
    const lat = numberOrNull(attr(attrs, 'lat'));
    const lon = numberOrNull(attr(attrs, 'lon'));
    if (lat === null || lon === null) continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    const timeText = /<time>\s*([^<]+?)\s*<\/time>/i.exec(body)?.[1] || null;
    const time = timeText ? Date.parse(timeText) : null;
    const ele = numberOrNull(/<ele>\s*([^<]+?)\s*<\/ele>/i.exec(body)?.[1]);
    const hrMatch = /<(?:[\w.-]+:)?hr>\s*(\d{2,3})\s*<\//i.exec(body);
    points.push({
      lat,
      lon,
      ele,
      time: Number.isFinite(time) ? time : null,
      hr: hrMatch ? Number(hrMatch[1]) : null,
    });
  }

  if (points.length < 2) {
    throw new GpxError(
      'GPX에서 위치 기록(trkpt)을 두 개 이상 찾지 못했습니다. 운동 기록이 담긴 파일인지 확인해 주세요.',
      'no_points',
    );
  }
  if (points.every((point) => point.time === null)) {
    throw new GpxError('GPX에 시간 정보가 없어 속도를 계산할 수 없습니다.', 'no_time');
  }

  // 시간 순서가 뒤섞인 파일(일부 앱)을 정리한다.
  const ordered = points.every((point, index) => index === 0 || (point.time ?? 0) >= (points[index - 1].time ?? 0))
    ? points
    : [...points].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));

  const timed = ordered.filter((point) => point.time !== null);
  return {
    name: nameMatch ? nameMatch.trim() : null,
    points: ordered,
    startedAt: timed.length ? timed[0].time : null,
    endedAt: timed.length ? timed[timed.length - 1].time : null,
  };
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((Number(value) || 0) * factor) / factor;
}

function epochMs(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * 쿼터 타이머 시간표를 분석용으로 정리한다.
 * `startedAtMs`/`endedAtMs`(epoch ms)를 우선 쓰고, ISO 문자열(`startedAt`/`endedAt`)도 받는다.
 * 시작이 빠른 순으로 정렬해 1..N으로 다시 번호를 매기고, 끝이 시작보다 앞서거나 같으면 버린다.
 * @returns {Array<{quarter:number, startedAtMs:number, endedAtMs:number, isRest:boolean}>|null}
 */
export function normalizeQuarterRanges(ranges) {
  if (!Array.isArray(ranges) || !ranges.length) return null;
  const rows = [];
  for (const row of ranges) {
    if (!row || typeof row !== 'object') continue;
    const startedAtMs = epochMs(row.startedAtMs ?? row.startedAt);
    const endedAtMs = epochMs(row.endedAtMs ?? row.endedAt);
    if (startedAtMs === null || endedAtMs === null || endedAtMs <= startedAtMs) continue;
    rows.push({ startedAtMs, endedAtMs, isRest: Boolean(row.isRest) });
  }
  if (!rows.length) return null;
  rows.sort((a, b) => a.startedAtMs - b.startedAtMs);
  return rows.slice(0, MAX_QUARTERS).map((row, index) => ({
    quarter: index + 1,
    startedAtMs: row.startedAtMs,
    endedAtMs: row.endedAtMs,
    isRest: row.isRest,
  }));
}

/**
 * 정리된 좌표 목록 → 구간·이동 창 속도.
 * @param {Array<{lat:number, lon:number, time:number|null}>} points
 */
export function buildSegments(points) {
  const segments = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    if (from.time === null || to.time === null) continue;
    const dtSeconds = (to.time - from.time) / 1000;
    if (!(dtSeconds > 0) || dtSeconds > PAUSE_GAP_SECONDS) continue; // 멈춤·중복 시각
    const distanceM = haversineMeters(from.lat, from.lon, to.lat, to.lon);
    const speedMs = distanceM / dtSeconds;
    if (speedMs > MAX_PLAUSIBLE_SPEED_MS) continue; // GPS 튐
    segments.push({
      fromLat: from.lat,
      fromLon: from.lon,
      toLat: to.lat,
      toLon: to.lon,
      startAt: from.time,
      endAt: to.time,
      dtSeconds,
      distanceM,
      speedMs,
      hr: from.hr ?? to.hr ?? null,
    });
  }
  // 이동 창 속도: 최근 SMOOTH_SECONDS 안의 구간을 합쳐 노이즈를 줄인다.
  // 샘플 간격이 넓은 파일(3초 간격 등)에서는 구간 하나가 곧 창이 된다.
  for (let index = 0; index < segments.length; index += 1) {
    let distance = 0;
    let seconds = 0;
    for (let cursor = index; cursor >= 0 && index - cursor < MAX_SMOOTH_SEGMENTS; cursor -= 1) {
      distance += segments[cursor].distanceM;
      seconds += segments[cursor].dtSeconds;
      if (seconds >= SMOOTH_SECONDS) break;
    }
    segments[index].windowSpeedMs = seconds > 0 ? distance / seconds : 0;
  }
  return segments;
}

/** 스프린트(5.5 m/s 이상이 1초 이상 이어진 구간) 횟수와 구간 목록. */
export function findSprints(segments) {
  const runs = [];
  let current = null;
  for (const segment of segments) {
    const sprinting = segment.windowSpeedMs >= SPRINT_SPEED_MS;
    if (sprinting) {
      if (!current) current = { startAt: segment.startAt, endAt: segment.endAt, seconds: 0, distanceM: 0, peakSpeedMs: 0 };
      current.endAt = segment.endAt;
      current.seconds += segment.dtSeconds;
      current.distanceM += segment.distanceM;
      current.peakSpeedMs = Math.max(current.peakSpeedMs, segment.windowSpeedMs);
    } else if (current) {
      runs.push(current);
      current = null;
    }
  }
  if (current) runs.push(current);
  return runs.filter((run) => run.seconds >= MIN_SPRINT_SECONDS);
}

/**
 * 좌표 묶음 하나의 이동 요약(거리·이동 시간·최고 창 속도·심박).
 * 쿼터 분할은 이 결과를 쿼터 구간마다 따로 구하는 식으로 이뤄진다.
 */
function summarizePoints(points) {
  const segments = buildSegments(points);
  const sprints = findSprints(segments);
  const heartRates = points.map((point) => point.hr).filter((hr) => Number.isFinite(hr) && hr > 0);
  return {
    segments,
    sprints,
    distanceM: segments.reduce((sum, segment) => sum + segment.distanceM, 0),
    activeSeconds: segments.reduce((sum, segment) => sum + segment.dtSeconds, 0),
    topSpeedMs: segments.reduce((top, segment) => Math.max(top, segment.windowSpeedMs), 0),
    heartRates,
    avgHeartRate: heartRates.length
      ? Math.round(heartRates.reduce((sum, hr) => sum + hr, 0) / heartRates.length)
      : null,
    maxHeartRate: heartRates.length ? Math.max(...heartRates) : null,
  };
}

function quarterRow({ quarter, isRest, startedAt, endedAt, elapsedSeconds, pointCount, summary, heatmap = null }) {
  const distanceM = summary ? summary.distanceM : 0;
  const activeSeconds = summary ? summary.activeSeconds : 0;
  return {
    quarter,
    isRest,
    startedAt,
    endedAt,
    startedAtMs: startedAt,
    endedAtMs: endedAt,
    elapsedSeconds: round(elapsedSeconds, 1),
    pointCount,
    distanceM: round(distanceM),
    activeSeconds: round(activeSeconds),
    distancePerMin: activeSeconds > 0 ? round((distanceM / activeSeconds) * 60) : 0,
    topSpeedKmh: round((summary ? summary.topSpeedMs : 0) * 3.6, 1),
    sprintCount: summary ? summary.sprints.length : 0,
    avgHeartRate: summary ? summary.avgHeartRate : null,
    maxHeartRate: summary ? summary.maxHeartRate : null,
    heatmap,
  };
}

/** 히트맵 옵션: 구장 4점(`heatmap.corners`)과 격자 크기. 없으면 자동 정렬·기본 크기. */
function heatmapOptions(options) {
  const source = options?.heatmap || {};
  return {
    corners: source.corners || null,
    cols: Number(source.cols) || HEATMAP_COLS,
    rows: Number(source.rows) || HEATMAP_ROWS,
  };
}

/** 쿼터 좌표 묶음 → 히트맵 그리드(점이 없으면 null). */
function quarterHeatmap(points, options) {
  if (!Array.isArray(points) || !points.length) return null;
  return buildHeatmap(points, heatmapOptions(options));
}

/**
 * 쿼터 타이머 시간표로 나눈다: 각 구간 [startedAtMs, endedAtMs]에 속한 포인트만 쓴다.
 * 구간에 포인트가 2개 미만이면 거리·속도는 0으로 두고 실제 경과 시간만 남긴다.
 */
function analyzeByRanges(points, ranges, options = {}) {
  const timed = points.filter((point) => point.time !== null);
  const inRange = (point, range) => point.time >= range.startedAtMs && point.time <= range.endedAtMs;

  // 쿼터마다 따로 계산하고, 전체 요약은 그 쿼터들의 합으로 만든다.
  // (구간 사이를 가로지르는 짧은 구간이 전체에만 더해져 쿼터 합과 달라지는 일을 막는다.)
  const details = ranges.map((range) => {
    const subset = timed.filter((point) => inRange(point, range));
    return { range, subset, summary: subset.length >= 2 ? summarizePoints(subset) : null };
  });

  const quarters = details.map(({ range, subset, summary }) =>
    quarterRow({
      quarter: range.quarter,
      isRest: range.isRest,
      startedAt: range.startedAtMs,
      endedAt: range.endedAtMs,
      elapsedSeconds: (range.endedAtMs - range.startedAtMs) / 1000,
      pointCount: subset.length,
      summary,
      heatmap: quarterHeatmap(subset, options),
    }),
  );

  const heartRates = details.flatMap(({ subset, summary }) =>
    summary ? summary.heartRates : subset.map((point) => point.hr).filter((hr) => Number.isFinite(hr) && hr > 0),
  );
  let firstTime = null;
  let lastTime = null;
  for (const { subset } of details) {
    for (const point of subset) {
      if (firstTime === null || point.time < firstTime) firstTime = point.time;
      if (lastTime === null || point.time > lastTime) lastTime = point.time;
    }
  }

  return {
    mode: 'ranges',
    rangeApplied: true,
    pointCount: details.reduce((sum, detail) => sum + detail.subset.length, 0),
    startedAt: firstTime ?? ranges[0].startedAtMs,
    endedAt: lastTime ?? ranges[ranges.length - 1].endedAtMs,
    distanceM: round(details.reduce((sum, detail) => sum + (detail.summary ? detail.summary.distanceM : 0), 0)),
    activeSeconds: round(details.reduce((sum, detail) => sum + (detail.summary ? detail.summary.activeSeconds : 0), 0)),
    topSpeedKmh: round(
      details.reduce((top, detail) => Math.max(top, detail.summary ? detail.summary.topSpeedMs : 0), 0) * 3.6,
      1,
    ),
    sprintCount: details.reduce((sum, detail) => sum + (detail.summary ? detail.summary.sprints.length : 0), 0),
    avgHeartRate: heartRates.length
      ? Math.round(heartRates.reduce((sum, hr) => sum + hr, 0) / heartRates.length)
      : null,
    maxHeartRate: heartRates.length ? Math.max(...heartRates) : null,
    quarters,
    heatmap: mergeGrids(quarters.map((quarter) => quarter.heatmap)),
  };
}

/**
 * 좌표 목록 → 요약 + 쿼터별 지표.
 * @param {Array<{lat:number, lon:number, time:number|null, hr:number|null}>} points
 * @param {{quarterCount?:number,
 *          quarterRanges?:Array<{quarter?:number, startedAtMs:number, endedAtMs:number, isRest?:boolean}>,
 *          heatmap?:{corners?:Array|object|null, cols?:number, rows?:number}}} options
 */
export function analyzePoints(points, { quarterCount = null, quarterRanges = null, heatmap = null } = {}) {
  const options = { heatmap };
  const ranges = normalizeQuarterRanges(quarterRanges);
  if (ranges) return analyzeByRanges(points, ranges, options);

  const summary = summarizePoints(points);
  const { segments, sprints, distanceM, topSpeedMs, heartRates } = summary;
  const recordedSeconds = summary.activeSeconds;
  const topSpeedKmh = topSpeedMs * 3.6;
  const times = points.map((point) => point.time).filter((time) => time !== null);

  const count = Math.max(1, Math.min(MAX_QUARTERS, Math.round(Number(quarterCount)) || 4));
  const startedAt = times.length ? times[0] : null;
  const endedAt = times.length ? times[times.length - 1] : null;
  const spanMs = startedAt !== null && endedAt !== null ? Math.max(1, endedAt - startedAt) : 1;

  const quarters = Array.from({ length: count }, (_, index) => ({
    quarter: index + 1,
    distanceM: 0,
    activeSeconds: 0,
    topSpeedMs: 0,
    sprintCount: 0,
    heartRates: [],
    points: [],
  }));

  const quarterOf = (time) => {
    if (startedAt === null || time === null) return quarters[0];
    const ratio = Math.min(0.999999, Math.max(0, (time - startedAt) / spanMs));
    return quarters[Math.min(count - 1, Math.floor(ratio * count))];
  };

  // 히트맵은 같은 균등 분할 기준으로 포인트를 나눠 만든다(세그먼트가 아니라 점).
  for (const point of points) quarterOf(point.time).points.push(point);

  for (const segment of segments) {
    const quarter = quarterOf(segment.endAt);
    quarter.distanceM += segment.distanceM;
    quarter.activeSeconds += segment.dtSeconds;
    quarter.topSpeedMs = Math.max(quarter.topSpeedMs, segment.windowSpeedMs);
    if (Number.isFinite(segment.hr) && segment.hr > 0) quarter.heartRates.push(segment.hr);
  }
  for (const sprint of sprints) {
    quarterOf(sprint.endAt).sprintCount += 1;
  }

  const heatmaps = quarters.map((quarter) => quarterHeatmap(quarter.points, options));
  return {
    mode: 'even',
    rangeApplied: false,
    pointCount: points.length,
    startedAt,
    endedAt,
    distanceM: round(distanceM),
    activeSeconds: round(recordedSeconds),
    topSpeedKmh: round(topSpeedKmh, 1),
    sprintCount: sprints.length,
    avgHeartRate: heartRates.length
      ? Math.round(heartRates.reduce((sum, hr) => sum + hr, 0) / heartRates.length)
      : null,
    maxHeartRate: heartRates.length ? Math.max(...heartRates) : null,
    heatmap: mergeGrids(heatmaps),
    quarters: quarters.map((quarter, index) => ({
      quarter: quarter.quarter,
      isRest: false,
      elapsedSeconds: round(spanMs / count / 1000, 1),
      pointCount: quarter.points.length,
      distanceM: round(quarter.distanceM),
      activeSeconds: round(quarter.activeSeconds),
      distancePerMin: quarter.activeSeconds > 0 ? round((quarter.distanceM / quarter.activeSeconds) * 60) : 0,
      topSpeedKmh: round(quarter.topSpeedMs * 3.6, 1),
      sprintCount: quarter.sprintCount,
      avgHeartRate: quarter.heartRates.length
        ? Math.round(quarter.heartRates.reduce((sum, hr) => sum + hr, 0) / quarter.heartRates.length)
        : null,
      maxHeartRate: quarter.heartRates.length ? Math.max(...quarter.heartRates) : null,
      heatmap: heatmaps[index],
    })),
  };
}

/** GPX 문자열 한 번에 분석: 파싱 + 요약 + 쿼터 분할. */
export function analyzeGpx(xml, options = {}) {
  const track = parseGpx(xml);
  return { track, ...analyzePoints(track.points, options) };
}
