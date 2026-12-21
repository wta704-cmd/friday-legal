// 기록 탭: ① 어떤 경기를 선택하시겠습니까?(초록 브리드) ② 대시보드·쿼터별·히트맵
// ③ 내 세션 ④ 팀 공유 기록.
//
// 이 웹은 GPS를 직접 기록하지 않는다. 폰·워치 앱이 남긴 세션을 읽고, 애플워치
// 피트니스 기록(GPX)은 여기서 올려 거리·속도·스프린트·쿼터 지표로 바꿔 저장한다.
//
// 등록된 경기에 없는 경기(플랩·용병·직접 입력)는 경기 대신 이름표
// (player_sessions.match_label)로 묶는다 — 고른 경기는 해시(`#/records?match=`,
// `?label=`)에 남겨 새로고침·공유에도 같은 화면이 열린다.

import { matches as matchesApi, pitches as pitchesApi, sessions as sessionsApi } from '../api.js';
import { state, loadMatches, loadMembers, currentTeam, canManage, memberMap } from '../store.js';
import * as fmt from '../lib/format.js';
import { analyzeGpx, GpxError, isRecordTooShort, MIN_RECORD_DISTANCE_M } from '../lib/gpx.js';
import { HEATMAP_COLS, HEATMAP_ROWS, cornersFromPitch, gridFromStored, mergeGrids, renderHeatmap } from '../lib/heatmap.js';
import { calibrationForMatch } from '../lib/venueShare.js';
import { heatInsightText, renderHeatShareCard, shareCardFileName, shareHeatCard } from '../lib/heatcard.js';
import { clampView, defaultView, renderHeatmap3D } from '../lib/heatmap3d.js';
import { HEAT_VIEW_KEY, normalizeHeatView } from '../lib/heatPref.js';
import {
  TARGET_PRESETS,
  formatClockSeconds,
  formatStopwatch,
  timerSummary,
} from '../lib/quarterTimer.js';
import { getQuarterTimer, primeQuarterAlarm, playQuarterWhistle } from '../quarterTimerStore.js';
import {
  PRACTICE_KINDS,
  focusSessions,
  normalizeLabel,
  pickerBadge,
  pickerMatches,
  practiceLabel as practiceLabelFor,
  sessionTitle,
} from '../lib/recordsFocus.js';
import {
  h,
  badge,
  button,
  personAvatar,
  icon,
  openSheet,
  toast,
  emptyState,
  section,
  statTile,
  barChart,
  switchToggle,
  stepper,
  select,
  chip,
  mount,
  confirmDialog,
} from '../ui.js';
import { appHeader, openTeamSwitcher, renderScreen, iconButton, noTeamState } from './common.js';

const SAMPLE_GPX = new URL('../../samples/apple-watch-futsal-sample.gpx', import.meta.url);

function quartersBySession(rows) {
  const map = new Map();
  for (const row of rows || []) {
    if (!map.has(row.session_id)) map.set(row.session_id, []);
    map.get(row.session_id).push(row);
  }
  for (const list of map.values()) list.sort((a, b) => a.quarter - b.quarter);
  return map;
}

function matchTitle(matchId) {
  if (!matchId) return '개인 연습';
  return state.matches.find((match) => match.id === matchId)?.title || '경기 기록';
}

/** KST 기준 날짜 키(YYYY-MM-DD) — 같은 날 올린 세션을 한 묶음으로 본다. */
function kstDayKey(value) {
  const parts = fmt.kstParts ? fmt.kstParts(new Date(value)) : null;
  if (parts) return `${parts.year}-${parts.month}-${parts.day}`;
  return new Date(value).toISOString().slice(0, 10);
}

function sessionSub(session) {
  const parts = [fmt.formatDateTime(session.started_at)];
  if (session.is_indoor) parts.push('실내');
  parts.push(session.record_source === 'watch' ? '워치' : session.record_source === 'both' ? '워치+폰' : '폰');
  return parts.join(' · ');
}

// ---------------------------------------------------------------------------
// 피치 히트맵
// ---------------------------------------------------------------------------
//
// quarter_stats.heatmap(jsonb)은 28×18 칸의 밀도(0..100)다. 좌표 원본은 기기 밖으로
// 나오지 않고 이 그리드만 저장되므로, 웹에서는 캔버스에 피치를 그리고 칸 값을
// 보간해 칠한다. `전체` 칩은 쿼터 그리드를 합친 값이다.

const NO_HEATMAP_TEXT = '좌표 저장 전에 올린 기록이라 히트맵이 없습니다. GPX를 다시 올리면 표시됩니다.';
// 실내·지붕 구장처럼 GPS 좌표가 없어 쿼터 시간·심박만 저장한 워치 기록(애플워치).
const NO_GPS_HEATMAP_TEXT = 'GPS 좌표 없이 기록한 세션이라 히트맵이 없습니다. 쿼터 시간(과 심박)만 저장했습니다.';

/** 좌표 없이 시간·쿼터만 저장된 세션인지 (실내 모드 또는 좌표 0개). */
function isDurationOnlySession(session) {
  return Boolean(session?.is_indoor) || !(Number(session?.point_count) > 0);
}

// 2D/3D 선택은 기기별 취향이라 localStorage에 남긴다. v3부터 기본은 3D다.
function readHeatView() {
  try {
    return normalizeHeatView(window.localStorage.getItem(HEAT_VIEW_KEY));
  } catch {
    return '3d';
  }
}

function saveHeatView(mode) {
  try {
    window.localStorage.setItem(HEAT_VIEW_KEY, mode === '3d' ? '3d' : '2d');
  } catch {
    /* 사파리 프라이빗 모드 등 — 저장 실패는 무시한다. */
  }
}

/**
 * 3D 히트맵의 드래그 회전과 더블탭 초기화. 2D일 때는 캔버스가 스크롤을 막지 않는다.
 * @param {HTMLCanvasElement} canvas
 * @param {{mode:string, yaw:number, tilt:number}} view
 * @param {() => void} draw
 */
function wireHeatViewDrag(canvas, view, draw) {
  let drag = null;
  let lastTap = 0;
  let frame = 0;

  const schedule = () => {
    if (typeof requestAnimationFrame !== 'function') {
      draw();
      return;
    }
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  };

  const reset = () => {
    const base = defaultView();
    view.yaw = base.yaw;
    view.tilt = base.tilt;
    draw();
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (view.mode !== '3d') return;
    if (event.button !== undefined && event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: view.yaw, tilt: view.tilt, moved: false };
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      /* 캡처가 안 되어도 드래그는 동작한다. */
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (view.mode !== '3d' || !drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    const next = clampView({ yaw: drag.yaw + dx * 0.42, tilt: drag.tilt - dy * 0.36 });
    view.yaw = next.yaw;
    view.tilt = next.tilt;
    if (event.cancelable) event.preventDefault();
    schedule();
  });

  const finish = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (view.mode !== '3d' || moved) return;
    // 두 번 탭하면 기본 각도로. 한 번 탭은 아무것도 하지 않는다.
    const now = Date.now();
    if (now - lastTap < 320) {
      lastTap = 0;
      reset();
    } else {
      lastTap = now;
    }
  };

  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', () => {
    drag = null;
  });
  canvas.addEventListener('lostpointercapture', () => {
    drag = null;
  });
  canvas.addEventListener('dblclick', () => {
    if (view.mode === '3d') reset();
  });

  return reset;
}

/** 쿼터 행(DB jsonb 또는 분석 결과의 그리드 객체) → 그리드. 없으면 null. */
function gridOfRow(row) {
  if (!row) return null;
  const stored = row.heatmap ?? row.grid ?? null;
  if (!stored) return null;
  return gridFromStored(stored, { cols: row.grid_cols, rows: row.grid_rows });
}

function heatColorBar() {
  return h(
    'div',
    { class: 'heat-scale', 'aria-hidden': 'true' },
    h('span', { class: 'heat-scale-label' }, '적음'),
    h('span', { class: 'heat-scale-bar' }),
    h('span', { class: 'heat-scale-label' }, '많음'),
  );
}

/**
 * 히트맵 칩 + 캔버스 + 설명. 카드에 넣어 쓰는 본문만 돌려준다.
 * @param {{quarters: Array, emptyText?: string, note?: string}} input
 * quarters의 각 행은 `heatmap`(jsonb) 또는 `grid`를 가진다. 휴식 쿼터는 빼고 그린다.
 */
/**
 * 히트맵 카드: 칩·2D/3D는 피치 **위**(캔버스 밖)에 두고, 필드 위에는 아무 UI도 얹지 않는다.
 * 필드 아래에 한 줄 인사이트 + 2×2 수치 + 공유 카드 버튼.
 * @param {{quarters: Array, emptyText?: string, initial?: string, onSelect?: (key:string)=>void, share?: {title:string, subtitle:string}}} input
 * `el.setSelection(key)`로 바깥(쿼터 비교 칩)에서도 같은 선택을 옮길 수 있다.
 */
function heatmapPanel({ quarters, emptyText = NO_HEATMAP_TEXT, initial = 'all', onSelect = null, share = null }) {
  const rows = (quarters || [])
    .filter((row) => row && !row.is_rest && gridOfRow(row))
    .map((row) => ({ quarter: Number(row.quarter) || 0, grid: gridOfRow(row), row }));
  const overall = mergeGrids(rows.map((row) => row.grid));

  if (!overall) {
    return h(
      'div',
      { class: 'heat-empty' },
      h('span', { class: 'heat-empty-title' }, '히트맵이 아직 없어요'),
      h('p', null, emptyText),
    );
  }

  const grids = new Map();
  grids.set('all', overall);
  for (const row of rows) if (!grids.has(String(row.quarter))) grids.set(String(row.quarter), row.grid);
  const labels = new Map([['all', '전체'], ...rows.map((row) => [String(row.quarter), `${row.quarter}Q`])]);
  let current = grids.has(initial) ? initial : 'all';

  const canvas = h('canvas', { class: 'heat-canvas', role: 'img', 'aria-label': '피치 히트맵' });
  const caption = h('p', { class: 'heat-caption' });
  const chipRow = h('div', { class: 'chip-row heat-chips' });
  const insightEl = h('p', { class: 'heat-insight' });
  const statsEl = h('div', { class: 'kpi-grid heat-stats' });
  const view = { mode: readHeatView(), ...defaultView() };
  let drawnWidth = 0;
  let resetView = () => {};

  const viewButtons = [
    { mode: '2d', label: '2D' },
    { mode: '3d', label: '3D' },
  ].map(({ mode, label }) =>
    h(
      'button',
      {
        class: 'heat-view-btn',
        type: 'button',
        'aria-pressed': 'false',
        dataset: { mode },
        onclick: () => setMode(mode),
      },
      label,
    ),
  );

  const resetBtn = h(
    'button',
    {
      class: 'heat-view-reset',
      type: 'button',
      'aria-label': '3D 히트맵 각도 초기화',
      title: '각도 초기화',
      hidden: true,
      onclick: () => resetView(),
    },
    icon('refresh', { size: 15 }),
  );

  const viewToggle = h(
    'div',
    { class: 'heat-view-toggle', role: 'group', 'aria-label': '히트맵 보기 방식' },
    ...viewButtons,
  );
  const dragHint = h(
    'p',
    { class: 'heat-3d-hint', hidden: true },
    '드래그해 각도를 돌려보세요 · 두 번 탭하면 처음 시점',
  );

  function syncMode() {
    const is3d = view.mode === '3d';
    for (const button of viewButtons) {
      const active = button.dataset.mode === view.mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    canvas.classList.toggle('is-3d', is3d);
    resetBtn.hidden = !is3d;
    dragHint.hidden = !is3d;
  }

  function setMode(mode) {
    if (view.mode === mode) return;
    view.mode = mode === '3d' ? '3d' : '2d';
    saveHeatView(view.mode);
    syncMode();
    draw();
  }

  function draw() {
    const grid = grids.get(current) || overall;
    const width = Math.round(canvas.parentElement?.clientWidth || canvas.clientWidth || 320);
    drawnWidth = width;
    const label = labels.get(current) || '';
    if (view.mode === '3d') {
      renderHeatmap3D(canvas, grid, { width, label, view });
    } else {
      // 2D의 쿼터 표시는 피치 위 칩이 맡는다 — 필드 위에 글자를 얹지 않는다.
      renderHeatmap(canvas, grid, { width });
    }
    const sourceLabel = grid.source === 'calibrated' ? '구장 4점 보정' : '자동 정렬';
    const units =
      grid.pointCount > 0
        ? `${fmt.formatNumber(grid.pointCount)}개 좌표`
        : '저장된 좌표 밀도';
    caption.textContent =
      view.mode === '3d' ? `${sourceLabel} · ${units}` : `${sourceLabel} · ${units} · 왼쪽이 우리 골대`;
  }

  function statsFor(key) {
    if (key === 'all') return fmt.sumQuarters(rows.map((row) => row.row));
    const entry = rows.find((row) => String(row.quarter) === String(key));
    return fmt.sumQuarters(entry ? [entry.row] : []);
  }

  function paintStats() {
    const totals = statsFor(current);
    mount(
      statsEl,
      statTile({ label: '이동 거리', value: fmt.formatMeters(totals.distance_m), iconName: 'activity' }),
      statTile({ label: '활동 시간', value: fmt.formatDuration(totals.active_seconds), iconName: 'heart', tone: 'red' }),
      statTile({ label: '최고 속도', value: fmt.formatNumber(totals.top_speed_kmh, 1), unit: 'km/h', iconName: 'clock', tone: 'green' }),
      statTile({ label: '스프린트', value: fmt.formatNumber(totals.sprint_count), unit: '회', iconName: 'trophy', tone: 'amber' }),
    );
  }

  function paintInsight() {
    const text = heatInsightText(grids.get(current) || overall);
    insightEl.hidden = !text;
    insightEl.replaceChildren(icon('sparkles', { size: 15 }), h('span', null, text));
  }

  function drawChips() {
    chipRow.replaceChildren(
      ...[...grids.keys()].map((key) =>
        chip(labels.get(key) || key, {
          active: key === current,
          onClick: () => select(key),
        }),
      ),
    );
  }

  function select(key) {
    current = grids.has(key) ? key : 'all';
    drawChips();
    draw();
    paintStats();
    paintInsight();
    onSelect?.(current);
  }

  const shareBtn = share
    ? button('히트맵 카드로 공유', {
        kind: 'ghost',
        block: true,
        iconName: 'share',
        onClick: async (event) => {
          const target = event.currentTarget;
          target.disabled = true;
          try {
            const card = document.createElement('canvas');
            const totals = statsFor(current);
            const drawn = renderHeatShareCard(card, {
              grid: grids.get(current) || overall,
              title: share.title,
              subtitle: share.subtitle,
              label: labels.get(current) || '',
              insight: heatInsightText(grids.get(current) || overall),
              stats: [
                { label: '이동 거리', value: fmt.formatMeters(totals.distance_m) },
                { label: '활동 시간', value: fmt.formatDuration(totals.active_seconds) },
                { label: '최고 속도', value: fmt.formatNumber(totals.top_speed_kmh, 1), unit: 'km/h' },
                { label: '스프린트', value: fmt.formatNumber(totals.sprint_count), unit: '회' },
              ],
            });
            if (!drawn) {
              toast('공유 카드를 만들 기록이 없습니다.', { kind: 'error' });
              return;
            }
            const filename = shareCardFileName({ title: share.title, date: share.subtitle });
            const result = await shareHeatCard(card, filename);
            if (result.downloaded) toast('히트맵 카드를 저장했습니다.', { kind: 'ok' });
          } catch (error) {
            toast(error.message, { kind: 'error', ms: 4200 });
          } finally {
            target.disabled = false;
          }
        },
      })
    : null;

  const el = h(
    'div',
    { class: 'heat-block' },
    h('div', { class: 'heat-toolbar' }, chipRow, viewToggle),
    h('div', { class: 'heat-canvas-wrap' }, canvas, resetBtn),
    h('div', { class: 'heat-legend' }, heatColorBar()),
    caption,
    insightEl,
    dragHint,
    statsEl,
    shareBtn,
  );
  el.setSelection = (key) => select(String(key));

  resetView = wireHeatViewDrag(canvas, view, draw);
  syncMode();
  drawChips();
  draw();
  paintStats();
  paintInsight();
  // 폭이 바뀔 때(회전·창 크기 변경)만 다시 그린다. ResizeObserver는 캔버스의
  // intrinsic 높이 변경까지 알려 와 "undelivered notifications" 경고를 만들기 때문에
  // 창 resize 이벤트를 쓰고, 카드가 화면에서 빠지면 스스로 listener를 뗀다.
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onResize = () => {
      if (!canvas.isConnected) {
        window.removeEventListener('resize', onResize);
        return;
      }
      const width = Math.round(canvas.parentElement?.clientWidth || 0);
      if (width && Math.abs(width - drawnWidth) >= 2) draw();
    };
    window.addEventListener('resize', onResize);
  }
  return el;
}

function quarterTable(rows) {
  if (!rows?.length) return h('p', { class: 'muted small' }, '쿼터 기록이 없습니다.');
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'stat-table' },
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          h('th', null, '쿼터'),
          h('th', null, '거리'),
          h('th', null, 'm/min'),
          h('th', null, '최고'),
          h('th', null, '스프린트'),
          h('th', null, '심박'),
        ),
      ),
      h(
        'tbody',
        null,
        ...rows.map((row) =>
          h(
            'tr',
            { class: row.is_rest ? 'is-rest' : null },
            h('td', null, row.is_rest ? `${row.quarter}Q 휴식` : `${row.quarter}Q`),
            h('td', null, fmt.formatMeters(row.distance_m)),
            h('td', null, row.is_rest ? '—' : fmt.formatNumber(row.distance_per_min, 1)),
            h('td', null, row.is_rest ? '—' : fmt.formatNumber(row.top_speed_kmh, 1)),
            h('td', null, row.is_rest ? '—' : fmt.formatNumber(row.sprint_count)),
            h(
              'td',
              null,
              row.avg_heart_rate ? `${fmt.formatNumber(row.avg_heart_rate)}/${fmt.formatNumber(row.max_heart_rate)}` : '—',
            ),
          ),
        ),
      ),
    ),
  );
}

/** GPX 미리보기용: 타이머 시간표로 나눈 쿼터(플레이 시간·거리·강도). */
function quarterRangeTable(rows) {
  return h(
    'div',
    { class: 'qt-range-table' },
    h(
      'div',
      { class: 'qt-range-row is-head' },
      h('span', null, '쿼터'),
      h('span', null, '플레이'),
      h('span', null, '거리'),
      h('span', null, 'm/min'),
    ),
    ...rows.map((row) =>
      h(
        'div',
        {
          class: `qt-range-row${row.pointCount === 0 ? ' is-empty' : ''}${row.isRest ? ' is-rest' : ''}`,
        },
        h('span', null, row.isRest ? `${row.quarter}Q 휴식` : `${row.quarter}Q`),
        h('span', null, formatStopwatch(row.elapsedSeconds * 1000)),
        h('span', null, fmt.formatMeters(row.distanceM)),
        h('span', null, row.pointCount === 0 ? '—' : fmt.formatNumber(row.distancePerMin, 1)),
      ),
    ),
  );
}

function openSessionSheet(session, quarters, onChange) {
  const sheet = openSheet({
    title: matchTitle(session.match_id),
    subtitle: fmt.formatDateTime(session.started_at),
    render: (body) => {
      const share = switchToggle({
        checked: session.share_with_team,
        label: '팀에 공유',
        onChange: async (next) => {
          try {
            await sessionsApi.setShare(session.id, next);
            session.share_with_team = next;
            toast(next ? '팀원에게 공유합니다.' : '공유를 껐습니다.', { kind: 'ok' });
            onChange?.();
          } catch (error) {
            toast(error.message, { kind: 'error', ms: 4000 });
          }
        },
      });

      const totals = fmt.sumQuarters(quarters);
      mount(
        body,
        h(
          'div',
          { class: 'stack' },
          h(
            'div',
            { class: 'kpi-grid' },
            // 실내·지붕 구장처럼 GPS 없이 저장된 기록은 거리 0을 수치로 보여 주지 않고
            // 실제로 기록된 시간과 쿼터만 보여 준다.
            ...(isDurationOnlySession(session)
              ? [
                  statTile({ label: '기록 시간', value: fmt.formatDuration(totals.active_seconds), iconName: 'heart', tone: 'red' }),
                  statTile({ label: '쿼터', value: fmt.formatQuarterSpan(quarters) || '-', iconName: 'flag', tone: 'green' }),
                ]
              : [
                  statTile({ label: '이동 거리', value: fmt.formatMeters(totals.distance_m), iconName: 'activity' }),
                  statTile({ label: '쿼터', value: fmt.formatQuarterSpan(quarters) || '-', iconName: 'flag', tone: 'green' }),
                  statTile({ label: '최고 속도', value: fmt.formatNumber(totals.top_speed_kmh, 1), unit: 'km/h', iconName: 'clock' }),
                  statTile({ label: '스프린트', value: fmt.formatNumber(totals.sprint_count), unit: '회', iconName: 'trophy', tone: 'amber' }),
                ]),
          ),
          isDurationOnlySession(session)
            ? h(
                'p',
                { class: 'hint-box' },
                'GPS 좌표 없이 쿼터 시간만으로 저장된 기록입니다(실내·지붕 구장). 거리·속도·히트맵은 표시하지 않습니다.',
              )
            : null,
          h(
            'div',
            { class: 'card card-flush' },
            h('div', { class: 'info-row' }, h('span', { class: 'info-label' }, '기록 시간'), h('span', { class: 'info-value' }, fmt.formatDuration(totals.active_seconds))),
            h('div', { class: 'info-row' }, h('span', { class: 'info-label' }, '동기화'), h('span', { class: 'info-value' }, fmt.SYNC_POLICY_LABEL[session.sync_policy] || session.sync_policy)),
            h('div', { class: 'info-row' }, h('span', { class: 'info-label' }, '측정 포인트'), h('span', { class: 'info-value' }, `${fmt.formatNumber(session.point_count)}개`)),
            h(
              'div',
              { class: 'share-row' },
              h(
                'div',
                { class: 'share-row-main' },
                h('span', { class: 'share-title' }, '팀원에게 공유'),
                h('span', { class: 'share-sub' }, '켜면 같은 경기의 팀원이 집계 지표를 봅니다.'),
              ),
              share,
            ),
          ),
          section('쿼터별 기록', null, quarterTable(quarters)),
          section(
            '피치 히트맵',
            null,
            heatmapPanel({
              quarters,
              emptyText: isDurationOnlySession(session) ? NO_GPS_HEATMAP_TEXT : NO_HEATMAP_TEXT,
              share: {
                title: matchTitle(session.match_id),
                subtitle: fmt.formatDateTime(session.started_at),
              },
            }),
          ),
          isDurationOnlySession(session)
            ? null
            : h(
                'p',
                { class: 'hint-box' },
                '좌표 원본은 워치에서 내보낸 GPX에만 있고, 서버에는 어느 칸에 얼마나 머물렀는지(히트맵 그리드)만 저장됩니다.',
              ),
        ),
      );
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// Team shared feed
// ---------------------------------------------------------------------------

async function teamSharedSection(ctx) {
  const matches = state.matches.filter((match) => match.status !== 'scheduled').slice(0, 12);
  if (!matches.length) {
    return section(
      '팀 공유 기록',
      null,
      h('p', { class: 'hint-box' }, '지난 경기가 생기면 팀원이 공유한 기록을 여기서 볼 수 있습니다.'),
    );
  }

  let selected = matches[0].id;
  const chipRow = h('div', { class: 'chip-row' });
  const holder = h('div', { class: 'list' });

  function drawChips() {
    chipRow.replaceChildren(
      ...matches.map((match) =>
        h(
          'button',
          {
            class: `chip${match.id === selected ? ' is-active' : ''}`,
            type: 'button',
            onclick: () => {
              selected = match.id;
              drawChips();
              load();
            },
          },
          fmt.formatMonthDay(match.kickoff_at),
        ),
      ),
    );
  }

  async function load() {
    mount(holder, h('p', { class: 'muted small pad' }, '공유 기록을 불러오는 중…'));
    try {
      const rows = (await sessionsApi.forMatch(selected)) || [];
      const names = memberMap();
      if (!rows.length) {
        holder.replaceChildren(h('p', { class: 'muted small pad' }, '아직 이 경기의 기록이 없습니다.'));
        return;
      }
      holder.replaceChildren(
        ...rows.map((row) => {
          const mine = row.user_id === state.profile?.id;
          const member = mine ? state.profile : names.get(row.user_id);
          const name = mine ? state.profile?.display_name || '나' : member?.display_name || '팀원';
          return h(
            'div',
            { class: 'member-row' },
            personAvatar({ ...(member || {}), display_name: name }, { size: 34 }),
            h(
              'div',
              { class: 'member-main' },
              h('span', { class: 'member-name' }, name, mine ? h('span', { class: 'me-tag' }, '나') : null),
              h('span', { class: 'member-meta' }, fmt.formatDateTime(row.started_at)),
            ),
            badge(
              row.share_with_team || mine ? (mine ? (row.share_with_team ? '공유 중' : '비공개') : '공유됨') : '공유됨',
              row.share_with_team || mine ? (row.share_with_team ? 'ok' : 'muted') : 'ok',
            ),
          );
        }),
      );
    } catch (error) {
      holder.replaceChildren(h('p', { class: 'muted small pad' }, error.message));
    }
  }

  drawChips();
  void load();
  return section('팀 공유 기록', null, chipRow, holder);
}

// ---------------------------------------------------------------------------
// 워치 기록(GPX) 업로드
// ---------------------------------------------------------------------------

function matchOptions() {
  const rows = [...state.matches].sort((a, b) => new Date(b.kickoff_at) - new Date(a.kickoff_at));
  return [
    { value: '', label: '개인 연습 (경기 없음)' },
    ...rows.slice(0, 12).map((match) => ({
      value: match.id,
      label: `${match.title} · ${fmt.formatMonthDay(match.kickoff_at)}`,
    })),
  ];
}

export function openWatchUpload(ctx, { matchId: wantedMatchId = null, practiceLabel = null } = {}) {
  // 쿼터 타이머가 남긴 시간표가 있으면 그 구간으로 나누는 것이 기본이다.
  const timerService = getQuarterTimer(state.profile?.id || 'guest');
  const timerRows = timerService.ranges;
  const timerMatches = timerService.state.matchId
    ? state.matches.find((row) => row.id === timerService.state.matchId)
    : null;
  const first =
    (wantedMatchId ? state.matches.find((row) => row.id === wantedMatchId) : null) ||
    timerMatches ||
    [...state.matches].sort((a, b) => new Date(b.kickoff_at) - new Date(a.kickoff_at))[0] ||
    null;
  // 등록된 경기가 아닌 기록(플랩·용병·직접 입력)은 경기 대신 이름표로 저장한다.
  let matchLabel = practiceLabel ? normalizeLabel(practiceLabel) : '';
  let matchId = matchLabel ? '' : wantedMatchId || first?.id || '';
  // 고른 파일들: {name, text}. 경기 중 워치를 끊었다 켜면 파일이 여러 개 나오므로
  // 한 번에 여러 장을 고를 수 있다. 저장할 때 시작 시각 순으로 쿼터 번호를 이어 붙인다.
  let picks = [];
  // 파일별 분석 결과: {name, analysis, tooShort, error}
  let entries = [];
  // 미리보기·저장 버튼이 보는 대표 기록(가장 먼저 시작한, 저장할 수 있는 기록).
  let analysis = null;
  let tooShort = false;
  let shareWithTeam = false;
  let busy = false;
  let useTimer = timerRows.length > 0;
  // 구장 4점(pitches)은 팀 단위로 한 번만 불러 두고, 같은 구장에 다른 팀이 등록한
  // 4점(0023)도 함께 둔다. 경기에 pitch_id가 있으면 그 구장, 없으면 구장(venue_id)으로
  // 찾아 히트맵 방향을 맞춘다(없으면 자동 정렬).
  let pitches = [];

  function cornersForSelectedMatch() {
    if (!matchId) return null;
    const match = state.matches.find((row) => row.id === matchId);
    return cornersFromPitch(calibrationForMatch(match, pitches));
  }

  const matchField = select({
    label: '어느 경기의 기록인가요?',
    options: matchOptions(),
    value: matchId,
    hint: '경기의 쿼터 수에 맞춰 거리를 나눕니다. 경기 없이 올리면 개인 연습으로 저장됩니다.',
  });

  // 등록된 경기가 아닌 기록(플랩·용병·직접 입력)은 경기 대신 이름표로 남긴다.
  const labelRow = h('div', { class: 'v12-upload-label', hidden: !matchLabel });
  function drawLabelRow() {
    labelRow.hidden = !matchLabel;
    if (!matchLabel) return;
    mount(
      labelRow,
      icon('flag', { size: 15 }),
      h('div', { class: 'main' }, h('b', null, matchLabel), h('span', null, '등록된 경기가 아닌 기록으로 저장합니다.')),
      h(
        'button',
        {
          class: 'lk',
          type: 'button',
          onclick: () => {
            openPracticeSheet({
              current: matchLabel,
              onPick: (picked) => {
                matchLabel = picked ? normalizeLabel(picked) : '';
                if (matchLabel) {
                  matchId = '';
                  matchField.input.value = '';
                }
                drawLabelRow();
                if (picks.length) parse();
              },
            });
          },
        },
        '변경',
      ),
    );
  }
  drawLabelRow();

  const quarterField = stepper({
    label: '쿼터 수',
    value: useTimer ? timerRows.length : first?.quarter_count || 4,
    min: 1,
    max: 20,
    step: 1,
    suffix: '쿼터',
    hint: '고른 경기의 쿼터 수가 기본값입니다. 실제 경기 쿼터 수로 맞추면 저장할 때 그 경기에도 반영됩니다.',
    onChange: () => {
      if (picks.length) parse();
    },
  });

  matchField.input.addEventListener('change', () => {
    matchId = matchField.value;
    if (matchId) {
      // 경기를 고르면 이름표는 의미가 없다(이름표는 등록되지 않은 기록용).
      matchLabel = '';
      drawLabelRow();
    }
    const match = state.matches.find((row) => row.id === matchId);
    if (match?.quarter_count) quarterField.set(match.quarter_count, { silent: true });
    if (picks.length) parse();
  });

  if (state.teamId) {
    pitchesApi
      .list(state.teamId)
      .then(async (rows) => {
        const own = rows || [];
        // 경기에 pitch_id가 없어도 구장이 같으면 다른 팀의 4점을 쓸 수 있다.
        const venueIds = [
          ...new Set(
            (state.matches || []).filter((row) => !row.pitch_id && row.venue_id).map((row) => row.venue_id),
          ),
        ];
        const shared = venueIds.length ? await pitchesApi.sharedForVenues(venueIds).catch(() => []) : [];
        const seen = new Set(own.map((row) => row.id));
        pitches = own.concat((shared || []).filter((row) => !seen.has(row.id)));
        if (picks.length) parse();
      })
      .catch(() => undefined);
  }

  // 타이머 시간표를 쓰면 쿼터 수는 시간표가 정한다(쿼터 스텝퍼는 숨긴다).
  const timerToggle = timerRows.length
    ? switchToggle({
        checked: useTimer,
        label: '타이머 시간표 적용',
        onChange: (next) => {
          useTimer = next;
          quarterField.el.hidden = useTimer;
          if (picks.length > 1) {
            picks = picks.slice(0, 1);
            toast('타이머 시간표는 한 경기의 시작·종료 시각이라 파일 하나에만 적용합니다.', { ms: 3600 });
          }
          if (picks.length) parse();
        },
      })
    : null;

  const timerBlock = timerRows.length
    ? h(
        'div',
        { class: 'card card-flush qt-sheet-block' },
        h(
          'div',
          { class: 'qt-sheet-head' },
          icon('whistle', { size: 18 }),
          h('span', null, `타이머 시간표 ${timerRows.length}쿼터`),
        ),
        h(
          'div',
          { class: 'qt-sheet-rows' },
          ...timerRows.map((row) =>
            h(
              'div',
              { class: 'qt-sheet-row' },
              h('span', { class: 'qt-sheet-q' }, `${row.quarter}Q`),
              h('span', { class: 'qt-sheet-dur' }, formatStopwatch(row.endedAtMs - row.startedAtMs)),
              h(
                'span',
                { class: 'qt-sheet-span' },
                `${formatClockSeconds(row.startedAtMs)} ~ ${formatClockSeconds(row.endedAtMs)}`,
              ),
              row.isRest ? h('span', { class: 'qt-sheet-rest' }, '휴식') : null,
            ),
          ),
        ),
        h(
          'div',
          { class: 'share-row' },
          h(
            'div',
            { class: 'share-row-main' },
            h('span', { class: 'share-title' }, '타이머 시간표로 나누기'),
            h('span', { class: 'share-sub' }, '경기 중 찍은 쿼터 시작·종료 시각에 맞춰 GPX를 자릅니다.'),
          ),
          timerToggle,
        ),
        h('p', { class: 'field-hint' }, '끄면 녹음 전체 시간을 쿼터 수로 균등하게 나눕니다.'),
      )
    : null;
  quarterField.el.hidden = useTimer;

  const fileNameEl = h('span', { class: 'file-name' }, '선택한 파일 없음');
  const fileInput = h('input', {
    type: 'file',
    accept: '.gpx,application/gpx+xml,text/xml,application/xml',
    multiple: true,
    hidden: true,
    onchange: (event) => {
      const files = [...(event.target.files || [])];
      event.target.value = '';
      if (files.length) void readFiles(files);
    },
  });
  const pickButton = button('GPX 파일 선택', {
    kind: 'soft',
    iconName: 'share',
    onClick: () => fileInput.click(),
  });

  const preview = h('div', { class: 'stack' });
  // 3단계 표시: 파일 선택 → 쿼터 확인 → 저장. 분석이 끝나면 2단계가 켜진다.
  const stepsEl = h('div', { class: 'steps' });
  function drawSteps() {
    const active = analysis ? 2 : 1;
    const labels = [
      { n: 1, label: 'GPX 선택' },
      { n: 2, label: '쿼터 확인' },
      { n: 3, label: '저장' },
    ];
    stepsEl.replaceChildren(
      ...labels.flatMap((step, index) => {
        const state = step.n === active ? 'is-on' : step.n < active ? 'is-done' : '';
        const pill = h(
          'span',
          { class: `step-pill ${state}`.trim() },
          h('b', null, step.n < active ? '✓' : String(step.n)),
          step.label,
        );
        return index < labels.length - 1 ? [pill, h('span', { class: 'step-line' })] : [pill];
      }),
    );
  }
  drawSteps();
  const saveButton = button('이 기록 저장하기', {
    block: true,
    size: 'lg',
    iconName: 'check',
    disabled: true,
    onClick: async (event) => {
      const targets = savableEntries();
      if (!targets.length || busy) return;
      const target = event.currentTarget;
      busy = true;
      target.disabled = true;
      target.textContent = '저장 중…';
      let saved = 0;
      try {
        let firstQuarter = null;
        let lastQuarter = null;
        let groupTotal = 0;
        let usedTimer = false;
        for (const entry of targets) {
          const result = await sessionsApi.uploadWatch({
            matchId: matchId || null,
            matchLabel: matchId ? null : matchLabel || null,
            analysis: entry.analysis,
            shareWithTeam,
          });
          saved += 1;
          usedTimer = usedTimer || Boolean(entry.analysis.rangeApplied);
          if (firstQuarter === null) firstQuarter = result.firstQuarter;
          lastQuarter = result.lastQuarter;
          groupTotal = Math.max(groupTotal, Number(result.groupQuarterTotal) || 0);
          if (targets.length > 1) target.textContent = `저장 중… (${saved}/${targets.length})`;
        }
        // 기록에서 맞춘 쿼터 수가 그 경기의 값과 다르면 경기에도 저장한다(0017).
        // 추가 쿼터(예: 4 → 5)는 여기서 넣는 것이 기본 동선이다.
        const recordMatch = state.matches.find((row) => row.id === matchId) || null;
        // 이 경기(또는 이 날 연습)에서 지금까지 쓴 마지막 쿼터 번호가 경기의 쿼터 수다.
        const quarters = Math.max(
          1,
          groupTotal || targets.reduce((sum, entry) => sum + entry.analysis.quarters.length, 0),
        );
        const span =
          firstQuarter === null
            ? ''
            : firstQuarter === lastQuarter
              ? `${firstQuarter}쿼터`
              : `${firstQuarter}~${lastQuarter}쿼터`;
        let synced = false;
        if (recordMatch && canManage() && Number(recordMatch.quarter_count) !== quarters) {
          try {
            await matchesApi.setQuarters(matchId, quarters);
            recordMatch.quarter_count = quarters;
            synced = true;
          } catch {
            /* 기록은 이미 저장됐다. 경기 쿼터 동기화 실패는 아래 문구로만 알린다. */
          }
        }
        toast(
          `${
            saved > 1 ? `${saved}개 기록을 ${span}로 저장했습니다.` : `${span} 기록을 저장했습니다.`
          }${synced ? ` 경기도 ${quarters}쿼터로 맞췄습니다.` : ''}`,
          { kind: 'ok', ms: 3600 },
        );
        sheet.close();
        ctx.render();
        // 타이머 시간표로 저장했으면, 다음 경기를 위해 타이머를 비울지 물어본다.
        if (usedTimer) {
          const clearIt = await confirmDialog({
            title: '쿼터 타이머를 비울까요?',
            message: '방금 저장한 시간표를 지우고 다음 경기를 받을 준비를 합니다. 치울 때까지 쿼터는 타이머에 남아 있습니다.',
            confirmLabel: '비우기',
            cancelLabel: '남기기',
          });
          if (clearIt) {
            timerService.clear();
            toast('타이머를 비웠습니다. 다음 경기에서 다시 시작하세요.', { kind: 'ok' });
          }
        }
      } catch (error) {
        // 여러 개 중 일부는 이미 저장됐을 수 있다 — 그 사실을 함께 알린다.
        toast(
          saved > 0 ? `${saved}건은 저장했지만 나머지는 실패했습니다. ${error.message}` : error.message,
          { kind: 'error', ms: 4400 },
        );
        busy = false;
        target.disabled = false;
        target.textContent = '이 기록 저장하기';
      }
    },
  });

  async function readFiles(list) {
    const files = [...(list || [])];
    if (!files.length) return;
    // 타이머 시간표는 한 경기의 시작·종료 시각이다 — 여러 파일에 같이 적용하지 않는다.
    const chosen = useTimer && files.length > 1 ? files.slice(0, 1) : files;
    if (chosen.length !== files.length) {
      toast('타이머 시간표를 쓰는 동안은 파일 하나씩 저장합니다.', { ms: 3600 });
    }
    const loaded = [];
    for (const file of chosen) {
      if (!/\.gpx$/i.test(file.name)) {
        toast(`${file.name}은 .gpx 파일이 아닙니다.`, { kind: 'error', ms: 3600 });
        continue;
      }
      try {
        loaded.push({ name: file.name, text: await file.text() });
      } catch {
        toast(`${file.name}을 읽지 못했습니다.`, { kind: 'error', ms: 3600 });
      }
    }
    if (!loaded.length) return;
    picks = loaded;
    fileNameEl.textContent = picks.length > 1 ? `파일 ${picks.length}개` : picks[0].name;
    parse();

    const skipped = entries.filter((entry) => entry.analysis && entry.tooShort);
    if (skipped.length === 1) {
      toast(`${fmt.formatMeters(skipped[0].analysis.distanceM)} 기록은 100 m 미만이라 저장하지 않습니다.`, { ms: 4000 });
    } else if (skipped.length > 1) {
      toast(`100 m 미만 기록 ${skipped.length}개는 저장하지 않습니다.`, { ms: 4000 });
    }
    if (entries.some((entry) => entry.error)) {
      toast('읽지 못한 GPX가 있습니다. 목록에서 확인해 주세요.', { kind: 'error', ms: 4000 });
    }
  }

  /** 지금 고른 설정(쿼터 수·타이머 시간표·구장 4점)으로 한 파일을 분석한다. */
  function analyzePick(text) {
    return analyzeGpx(text, {
      ...(useTimer && timerRows.length ? { quarterRanges: timerRows } : { quarterCount: quarterField.value }),
      heatmap: { cols: HEATMAP_COLS, rows: HEATMAP_ROWS, corners: cornersForSelectedMatch() },
    });
  }

  function parse() {
    entries = picks.map((pick) => {
      try {
        const result = analyzePick(pick.text);
        return { name: pick.name, analysis: result, tooShort: isRecordTooShort(result.distanceM), error: null };
      } catch (error) {
        return { name: pick.name, analysis: null, tooShort: false, error };
      }
    });

    const ready = savableEntries();
    const anyReady = entries
      .filter((entry) => entry.analysis)
      .sort((a, b) => a.analysis.startedAt - b.analysis.startedAt);
    analysis = ready[0]?.analysis || anyReady[0]?.analysis || null;
    tooShort = Boolean(analysis) && isRecordTooShort(analysis.distanceM);
    drawPreview();
    drawSteps();
    saveButton.disabled = !ready.length;
    saveButton.textContent = ready.length > 1 ? `${ready.length}개 기록 저장하기` : '이 기록 저장하기';
  }

  /** 저장할 수 있는 기록만 시작 시각 순으로(100 m 미만·읽기 실패·기록 없는 시간표는 뺀다). */
  function savableEntries() {
    return entries
      .filter(
        (entry) =>
          entry.analysis &&
          !entry.tooShort &&
          !(entry.analysis.rangeApplied && entry.analysis.pointCount === 0),
      )
      .sort((a, b) => a.analysis.startedAt - b.analysis.startedAt);
  }

  function drawPreview() {
    const ready = entries
      .filter((entry) => entry.analysis)
      .sort((a, b) => a.analysis.startedAt - b.analysis.startedAt);
    const failed = entries.filter((entry) => !entry.analysis);
    if (ready.length > 1) {
      mount(preview, multiPreview(ready, failed));
      return;
    }
    if (!analysis) {
      const firstError = failed[0]?.error;
      mount(
        preview,
        h(
          'p',
          { class: 'hint-box' },
          firstError instanceof GpxError ? firstError.message : 'GPX를 분석하지 못했습니다. 파일을 확인해 주세요.',
        ),
      );
      return;
    }
    const from = new Date(analysis.startedAt);
    const to = new Date(analysis.endedAt);
    mount(
      preview,
      h(
        'div',
        { class: 'section-head' },
        h('h3', { class: 'card-title' }, '분석 결과'),
        h('span', { class: 'section-note' }, `${analysis.quarters.length}쿼터`),
      ),
      tooShort
        ? h(
            'p',
            { class: 'hint-box is-warn' },
            `${fmt.formatMeters(analysis.distanceM)}밖에 안 뛴 기록이라 저장하지 않습니다. ${MIN_RECORD_DISTANCE_M} m 이상 움직인 기록만 쿼터로 남깁니다.`,
          )
        : null,
      h(
        'div',
        { class: 'kpi-grid' },
        statTile({ label: '총 거리', value: fmt.formatMeters(analysis.distanceM), iconName: 'activity' }),
        statTile({ label: '최고 속도', value: fmt.formatNumber(analysis.topSpeedKmh, 1), unit: 'km/h', iconName: 'clock', tone: 'green' }),
        statTile({ label: '스프린트', value: fmt.formatNumber(analysis.sprintCount), unit: '회', iconName: 'trophy', tone: 'amber' }),
        statTile({ label: '활동 시간', value: fmt.formatDuration(analysis.activeSeconds), iconName: 'heart', tone: 'red' }),
      ),
      barChart(
        analysis.quarters.map((row) => ({
          label: `${row.quarter}Q`,
          value: row.distanceM,
          display: fmt.formatMeters(row.distanceM),
        })),
        { emptyLabel: '쿼터 구간이 없습니다.' },
      ),
      h(
        'div',
        { class: 'card card-flush heat-preview' },
        h('div', { class: 'section-head' }, h('h3', { class: 'card-title' }, '피치 히트맵 미리보기')),
        heatmapPanel({
          quarters: analysis.quarters,
          share: {
            title: '워치 기록',
            subtitle: fmt.formatDateTime(from),
          },
        }),
      ),
      h(
        'div',
        { class: 'card card-flush' },
        h('div', { class: 'info-row' }, h('span', { class: 'info-label' }, '기록 구간'), h('span', { class: 'info-value' }, `${fmt.formatDateTime(from)} ~ ${fmt.formatClock(to)}`)),
        h('div', { class: 'info-row' }, h('span', { class: 'info-label' }, '측정 포인트'), h('span', { class: 'info-value' }, `${fmt.formatNumber(analysis.pointCount)}개`)),
        h('div', { class: 'info-row' }, h('span', { class: 'info-label' }, '쿼터 분할'), h('span', { class: 'info-value' }, analysis.rangeApplied ? `타이머 시간표 ${analysis.quarters.length}쿼터` : `녹음 시간 균등 분할 ${analysis.quarters.length}쿼터`)),
        analysis.avgHeartRate
          ? h('div', { class: 'info-row' }, h('span', { class: 'info-label' }, '평균·최고 심박'), h('span', { class: 'info-value' }, `${analysis.avgHeartRate} / ${analysis.maxHeartRate}`))
          : null,
      ),
      analysis.rangeApplied ? quarterRangeTable(analysis.quarters) : null,
      analysis.rangeApplied && analysis.pointCount === 0
        ? h(
            'p',
            { class: 'hint-box is-warn' },
            '워치 기록 시간대가 타이머 시간표와 겹치지 않습니다. 타이머를 켠 시각과 워치 운동 시작 시각을 확인하거나, 위에서 시간표 적용을 끄고 올려 주세요.',
          )
        : null,
      analysis.rangeApplied && analysis.pointCount > 0 && analysis.quarters.some((row) => row.pointCount === 0)
        ? h(
            'p',
            { class: 'field-hint' },
            '회색 쿼터는 그 시간대에 워치 기록이 없습니다(거리 0). 기록 구간을 확인해 주세요.',
          )
        : null,
      h(
        'p',
        { class: 'field-hint' },
        analysis.rangeApplied
          ? '타이머로 찍은 쿼터 구간에 속한 포인트만 써서 계산했습니다. 쉬는 시간은 쿼터에 섞이지 않습니다. 저장하면 기록 탭·쿼터 차트·팀 공유 기록에 바로 반영됩니다.'
          : '녹음 전체 시간을 쿼터 수로 균등 분할합니다. 저장하면 기록 탭·쿼터 차트·팀 공유 기록에 바로 반영됩니다.',
      ),
      h(
        'div',
        { class: 'share-row' },
        h(
          'div',
          { class: 'share-row-main' },
          h('span', { class: 'share-title' }, '팀원에게 공유'),
          h('span', { class: 'share-sub' }, '켜면 같은 경기의 팀원이 집계 지표를 봅니다. 기본은 비공개입니다.'),
        ),
        switchToggle({ checked: shareWithTeam, label: '팀 공유', onChange: (next) => (shareWithTeam = next) }),
      ),
    );
  }

  /** 여러 파일을 골랐을 때: 파일별 목록 + 합계 + 저장 순서 안내. */
  function multiPreview(ready, failed) {
    const savable = ready.filter((entry) => !entry.tooShort);
    const totalDistance = savable.reduce((sum, entry) => sum + entry.analysis.distanceM, 0);
    const totalSeconds = savable.reduce((sum, entry) => sum + entry.analysis.activeSeconds, 0);
    const topSpeed = savable.reduce((top, entry) => Math.max(top, entry.analysis.topSpeedKmh), 0);
    const row = (title, sub, right, tone) =>
      h(
        'div',
        { class: 'session-row' },
        h(
          'div',
          { class: 'session-main' },
          h('div', { class: 'session-top' },
            h('span', { class: 'session-title' }, title),
            sub ? h('span', { class: 'session-date' }, sub) : null,
          ),
          h('div', { class: 'session-stats' },
            h('span', null, right),
            tone ? h('span', null, tone) : null,
          ),
        ),
      );

    return h(
        'div',
        { class: 'stack' },
        h(
          'div',
          { class: 'section-head' },
          h('h3', { class: 'card-title' }, `고른 기록 ${ready.length + failed.length}개`),
          h('span', { class: 'section-note' }, `저장 ${savable.length}개`),
        ),
        h(
          'div',
          { class: 'kpi-grid' },
          statTile({ label: '저장할 거리', value: fmt.formatMeters(totalDistance), iconName: 'activity' }),
          statTile({ label: '최고 속도', value: fmt.formatNumber(topSpeed, 1), unit: 'km/h', iconName: 'clock', tone: 'green' }),
          statTile({ label: '활동 시간', value: fmt.formatDuration(totalSeconds), iconName: 'heart', tone: 'red' }),
          statTile({ label: '저장할 기록', value: String(savable.length), unit: '개', iconName: 'check' }),
        ),
        h(
          'div',
          { class: 'list' },
          ...ready.map((entry) =>
            row(
              fmt.formatDateTime(entry.analysis.startedAt),
              null,
              fmt.formatMeters(entry.analysis.distanceM),
              entry.tooShort ? '저장 안 함 · 100 m 미만' : `${entry.analysis.quarters.length}쿼터`,
            ),
          ),
          ...failed.map((entry) => row(entry.name, null, '읽지 못함', '빼기')),
        ),
        h(
          'p',
          { class: 'field-hint' },
          '저장하면 시작 시각 순서대로 쿼터 번호가 이어집니다(1, 2, 3…). 100 m 미만 기록은 건너뜁니다.',
        ),
        h(
          'div',
          { class: 'share-row' },
          h(
            'div',
            { class: 'share-row-main' },
            h('span', { class: 'share-title' }, '팀원에게 공유'),
            h('span', { class: 'share-sub' }, '켜면 같은 경기의 팀원이 집계 지표를 봅니다. 기본은 비공개입니다.'),
          ),
          switchToggle({ checked: shareWithTeam, label: '팀 공유', onChange: (next) => (shareWithTeam = next) }),
        ),
    );
  }

  const fileDrop = h(
    'div',
    {
      class: 'file-row',
      ondragover: (event) => event.preventDefault(),
      ondrop: (event) => {
        event.preventDefault();
        const files = [...(event.dataTransfer?.files || [])];
        if (files.length) void readFiles(files);
      },
    },
    icon('share', { size: 22 }),
    pickButton,
    fileNameEl,
    fileInput,
  );

  const sheet = openSheet({
    title: '워치 기록 올리기',
    subtitle: '애플워치 운동 기록(GPX)을 거리·속도·스프린트·쿼터 지표로 바꿉니다.',
    footer: saveButton,
    onClose: () => undefined,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          stepsEl,
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, 'GPX 파일'),
            fileDrop,
            h('span', { class: 'field-hint' }, '.gpx 파일을 여러 개 한 번에 고를 수 있습니다(경기 중 워치를 끊었다 켰다면 파일이 여러 개 나옵니다). 파일은 브라우저에서만 읽고 원본은 서버에 보내지 않습니다.'),
          ),
          matchField.el,
          labelRow,
          quarterField.el,
          timerBlock,
          preview,
          h(
            'div',
            { class: 'guide' },
            h('span', { class: 'guide-title' }, '애플워치 기록 → GPX, 기본 앱만으로 (무료)'),
            h(
              'ol',
              null,
              h('li', null, '경기 때 애플워치 기본 ', h('b', null, '운동'), ' 앱에서 ', h('b', null, '실외 달리기'), '를 시작하고, 경기가 끝나면 종료합니다.'),
              h(
                'li',
                null,
                '아이폰 기본 ', h('b', null, '건강'),
                ' 앱 → 오른쪽 위 프로필 → ',
                h('b', null, '모든 건강 데이터 내보내기'),
                ' → 파일 앱에 저장한 뒤 압축을 풉니다.',
              ),
              h(
                'li',
                null,
                '압축을 푼 ',
                h('b', null, 'workout-routes'),
                ' 폴더에서 오늘 날짜 ',
                h('b', null, '.gpx'),
                ' 파일을 골라 이 화면 ',
                h('b', null, '+ 워치 기록 올리기'),
                '로 올립니다.',
              ),
            ),
            h('p', { class: 'guide-note' }, 'GPS가 잡히는 야외 구장에서 기록해야 거리·속도·히트맵이 제대로 나옵니다. 실내 구장은 시간·심박만 기록됩니다.'),
          ),
          h(
            'div',
            { class: 'sample-row' },
            h('span', { class: 'field-hint' }, '테스트용 풋살 샘플 기록(4쿼터·심박 포함)'),
            h('a', { class: 'link-btn', href: SAMPLE_GPX.href, download: 'JOKBAL_풋살_샘플.gpx' }, '샘플 GPX 내려받기'),
          ),
          h('p', { class: 'hint-box' }, '정확도를 높이려면 경기 시작과 동시에 워치 운동을 시작하고, 경기가 끝나면 바로 종료해 주세요.'),
        ),
      );
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 쿼터 타이머: 경기 중 폰에서 쿼터 시작/종료를 찍어 두면, 나중에 워치 GPX 한
// 파일을 그 실제 시간 구간으로 잘라 분석한다. 목표 시간을 정하면 그 시각에
// 자동으로 쿼터를 마감하고 알람을 울린다(앱이 다른 탭에 있어도 감시가 돈다).
// ---------------------------------------------------------------------------

function quarterTimerSection(ctx) {
  const service = getQuarterTimer(state.profile?.id || 'guest');

  // 한 번 만들고 값만 갱신하는 요소들(타이머 틱이 250ms마다 건드린다).
  const stateEl = h('span', { class: 'badge badge-muted' }, '1Q 대기');
  const clockEl = h('div', { class: 'qt-clock' }, '00:00');
  const subEl = h('div', { class: 'qt-clock-sub' }, '버튼을 눌러 쿼터를 시작하세요');
  const barFill = h('span', { class: 'qt-bar-fill' });
  const barEl = h('div', { class: 'qt-bar', hidden: true }, barFill);
  const alertEl = h('div', { class: 'qt-alert', hidden: true });
  const chipsEl = h('div', { class: 'chip-row chip-wrap qt-targets' });
  const listEl = h('div', { class: 'qt-list' });
  const footEl = h('div', { class: 'qt-foot' });

  let customOpen = false;
  let alertTimer = null;

  const matchField = select({
    label: '경기',
    options: matchOptions(),
    value: service.state.matchId || '',
    hint: '선택 사항입니다. 고르면 워치 기록 올리기에서 이 경기가 미리 선택됩니다.',
  });
  matchField.input.addEventListener('change', () => {
    service.setMatch(matchField.value || null);
  });

  const customStepper = stepper({
    label: '쿼터 시간 직접 입력',
    value: service.state.targetMinutes || 10,
    min: 1,
    max: 60,
    step: 1,
    suffix: '분',
    hint: '이 시간이 되면 자동으로 쿼터를 마감하고 경기 종료 휘슬이 울립니다.',
    onChange: (value) => service.setTarget(value),
  });
  customStepper.el.hidden = !customOpen;

  const mainButton = h('button', { class: 'btn btn-primary btn-lg btn-block qt-main', type: 'button' });

  function startOrStop() {
    const running = service.state.running;
    if (running) {
      service.stop();
      toast(`${running.quarter}쿼터를 기록했습니다.`, { kind: 'ok' });
      return;
    }
    // 버튼 탭(사용자 제스처) 안에서 알람 컨텍스트를 깨워야 아이폰에서 소리가 난다.
    primeQuarterAlarm();
    const result = service.start();
    if (!result.started) {
      toast(result.reason === 'full' ? '쿼터는 20개까지만 기록합니다.' : '이미 진행 중인 쿼터가 있습니다.', {
        kind: 'error',
      });
      return;
    }
  }
  mainButton.addEventListener('click', startOrStop);

  function paintChips() {
    const selected = service.state.targetMinutes;
    const chips = TARGET_PRESETS.map((minutes) =>
      chip(minutes === 0 ? '수동' : `${minutes}분`, {
        active: !customOpen && selected === minutes,
        onClick: () => {
          customOpen = false;
          customStepper.el.hidden = true;
          service.setTarget(minutes);
        },
      }),
    );
    chips.push(
      chip('직접', {
        active: customOpen,
        onClick: () => {
          customOpen = true;
          customStepper.el.hidden = false;
          customStepper.set(service.state.targetMinutes || 10, { silent: true });
          draw();
        },
      }),
    );
    chipsEl.replaceChildren(...chips);
  }

  function paintList() {
    const rows = service.state.quarters;
    if (!rows.length) {
      listEl.replaceChildren();
      return;
    }
    listEl.replaceChildren(
      ...rows.map((row) => {
        const duration = formatStopwatch(row.endedAtMs - row.startedAtMs);
        return h(
          'div',
          { class: `qt-row${row.isRest ? ' is-rest' : ''}` },
          h('span', { class: 'qt-q' }, `${row.quarter}Q`),
          h('span', { class: 'qt-dur' }, duration),
          h(
            'span',
            { class: 'qt-span' },
            `${formatClockSeconds(row.startedAtMs)} ~ ${formatClockSeconds(row.endedAtMs)}`,
          ),
          h(
            'button',
            {
              class: `qt-rest${row.isRest ? ' is-on' : ''}`,
              type: 'button',
              'aria-pressed': row.isRest ? 'true' : 'false',
              title: '이 쿼터를 휴식으로 표시',
              onclick: () => service.toggleRest(row.quarter),
            },
            '휴식',
          ),
          h(
            'button',
            {
              class: 'qt-del',
              type: 'button',
              'aria-label': `${row.quarter}쿼터 삭제`,
              onclick: () => service.removeQuarter(row.quarter),
            },
            icon('x', { size: 15 }),
          ),
        );
      }),
    );
  }

  function clearButton() {
    return h(
      'button',
      {
        class: 'qt-clear',
        type: 'button',
        onclick: async () => {
          const ok = await confirmDialog({
            title: '쿼터 타이머를 비울까요?',
            message: '저장된 쿼터 시간표가 지워집니다. 이미 저장한 기록은 그대로 남습니다.',
            confirmLabel: '비우기',
            danger: true,
          });
          if (ok) {
            service.clear();
            toast('타이머를 비웠습니다.', { kind: 'ok' });
          }
        },
      },
      '초기화',
    );
  }

  function paintFoot() {
    const summary = timerSummary(service.state);
    if (!summary.count && service.state.running) {
      footEl.replaceChildren(
        h(
          'div',
          { class: 'qt-foot-top' },
          h('span', { class: 'qt-note' }, `${service.state.running.quarter}쿼터 진행 중 · 종료를 누르면 기록됩니다.`),
          clearButton(),
        ),
      );
      return;
    }
    if (!summary.count) {
      footEl.replaceChildren(
        h(
          'p',
          { class: 'qt-note' },
          '경기 중 쿼터 시작·종료만 눌러 두면, 워치 기록을 올릴 때 이 시간표로 나눠 저장해요.',
        ),
      );
      return;
    }
    footEl.replaceChildren(
      h(
        'div',
        { class: 'qt-foot-top' },
        h(
          'span',
          { class: 'qt-note' },
          `${summary.count}쿼터 · 플레이 ${formatStopwatch(summary.playMs)}` +
            (summary.restCount ? ` · 휴식 ${summary.restCount}` : ''),
        ),
        clearButton(),
      ),
    );
  }

  /** 배지·버튼 문구는 상태가 바뀔 때만(구독), 시계는 250ms마다 따로 갱신한다. */
  function paint() {
    const st = service.state;
    const running = st.running;
    const count = st.quarters.length;
    const next = service.nextQuarter();

    stateEl.className = `badge ${running ? 'badge-ok' : count ? 'badge-primary' : 'badge-muted'}`;
    stateEl.textContent = running
      ? `${running.quarter}Q 진행 중`
      : count
        ? `${count}Q 완료 · ${next}Q 대기`
        : '1Q 대기';

    mainButton.classList.toggle('btn-primary', !running);
    mainButton.classList.toggle('btn-danger', Boolean(running));
    mainButton.replaceChildren(
      icon(running ? 'flag' : 'whistle', { size: 20 }),
      running ? `${running.quarter}쿼터 종료` : `${next}쿼터 시작`,
    );

    if (matchField.input.value !== (st.matchId || '')) matchField.input.value = st.matchId || '';
    if (!customOpen && st.targetMinutes > 0 && !TARGET_PRESETS.includes(st.targetMinutes)) {
      // 직접 입력한 값은 '직접' 칩으로 보여 준다.
      customOpen = true;
      customStepper.el.hidden = false;
      customStepper.set(st.targetMinutes, { silent: true });
    }
    paintChips();
    paintList();
    paintFoot();
    paintClock();
  }

  function paintClock() {
    const nowMs = Date.now();
    const st = service.state;
    const running = st.running;
    if (running) {
      clockEl.textContent = formatStopwatch(service.elapsed(nowMs));
      const remaining = service.remaining(nowMs);
      if (remaining !== null) {
        const total = Math.max(1, st.targetMinutes * 60_000);
        subEl.textContent = `남은 ${formatStopwatch(remaining)} · 목표 ${st.targetMinutes}분이 되면 자동 종료`;
        barEl.hidden = false;
        barEl.classList.toggle('is-low', remaining <= 10_000);
        barFill.style.width = `${Math.max(0, Math.min(100, (remaining / total) * 100))}%`;
      } else {
        subEl.textContent = `${running.quarter}쿼터 진행 중 · 종료를 누를 때까지 기록합니다`;
        barEl.hidden = true;
      }
      return;
    }
    barEl.hidden = true;
    const summary = timerSummary(st);
    clockEl.textContent = summary.count ? formatStopwatch(summary.playMs) : '00:00';
    subEl.textContent = summary.count
      ? `다음은 ${service.nextQuarter()}쿼터 · 시작을 누르면 이어서 기록합니다`
      : st.targetMinutes
        ? `목표 ${st.targetMinutes}분 · 시간이 되면 자동으로 끝나고 종료 휘슬이 울립니다`
        : '버튼을 눌러 쿼터를 시작하세요';
  }

  function showAlert(quarter) {
    alertEl.hidden = false;
    alertEl.textContent = `${quarter}쿼터 종료 — 목표 시간이 다 됐어요. 종료 휘슬이 울렸습니다.`;
    alertEl.classList.add('is-on');
    if (alertTimer) clearTimeout(alertTimer);
    alertTimer = setTimeout(() => {
      alertEl.classList.remove('is-on');
      alertEl.hidden = true;
    }, 6000);
  }

  function draw(meta) {
    paint();
    if (meta?.type === 'auto-end' && meta.quarter) showAlert(meta.quarter);
  }

  const off = service.subscribe((nextState, meta) => draw(meta));

  // 카드는 build() 안에서 먼저 만들어지고 화면에 붙기까지(API 대기) 시간이 걸린다.
  // 그래서 '한 번 붙은 뒤에 떨어졌을 때'만 정리한다 — 붙기 전에 스스로 꺼지면 구독도 잃는다.
  let wasConnected = false;
  const ticker = setInterval(() => {
    if (card.isConnected) {
      wasConnected = true;
    } else if (wasConnected) {
      clearInterval(ticker);
      if (alertTimer) clearTimeout(alertTimer);
      off();
      return;
    }
    paintClock();
    // 감시(앱 전역)가 켜져 있어도, 이 카드가 떠 있는 동안은 여기서도 바로 확인한다.
    service.tick();
  }, 250);

  const card = h(
    'div',
    { class: 'card qt-card' },
    h(
      'div',
      { class: 'qt-head' },
      stateEl,
      h(
        'button',
        {
          class: 'qt-test',
          type: 'button',
          'aria-label': '휘슬 테스트',
          onclick: () => playQuarterWhistle(),
        },
        icon('whistle', { size: 14 }),
        '휘슬 테스트',
      ),
    ),
    alertEl,
    h('div', { class: 'qt-face' }, clockEl, subEl, barEl),
    mainButton,
    h('div', { class: 'qt-target-wrap' }, h('span', { class: 'qt-target-label' }, '쿼터 시간'), chipsEl),
    customStepper.el,
    matchField.el,
    listEl,
    footEl,
  );

  paint();

  return section(
    '쿼터 타이머',
    h('span', { class: 'section-note' }, '시작 → 종료, 시간은 자동 기록'),
    card,
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ① 어떤 경기를 선택하시겠습니까? — 기록 탭의 첫 카드(초록 빛이 숨쉬는 제목)
// ---------------------------------------------------------------------------

/** 선택 카드에 한 줄로 서는 경기. 누르면 그 경기의 기록으로 화면이 바뀐다. */
function pickRow(match, { active = false, onClick = null } = {}) {
  const tone = pickerBadge(match);
  const kind = match.kind === 'practice' ? '팀 연습' : match.match_type === 'scrimmage' ? '자체전' : '매칭';
  return h(
    'button',
    {
      class: `v12-pick${active ? ' is-active' : ''}`,
      type: 'button',
      'aria-pressed': active ? 'true' : 'false',
      onclick: onClick || undefined,
    },
    h('span', { class: 'dt' }, fmt.formatMonthDay(match.kickoff_at)),
    h(
      'div',
      { class: 'main' },
      h(
        'b',
        null,
        match.title || '경기',
        h('i', { class: `tag${match.match_type === 'scrimmage' ? ' is-mine' : ''}` }, kind),
      ),
      h('span', null, [fmt.formatClock(match.kickoff_at), match.pitch_name || '구장 미정'].filter(Boolean).join(' · ')),
    ),
    tone ? badge(tone.text, tone.tone) : null,
    active ? icon('check', { size: 17, className: 'ok' }) : icon('chevron', { size: 15, className: 'chev' }),
  );
}

/**
 * 기록 탭 첫 카드. 제목의 초록 브리드(v12-glow)는 CSS가 숨쉬듯 밝아졌다 어두워진다
 * (prefers-reduced-motion에서는 멈춘다).
 */
function matchPickerCard({ matches, selection, onPick, onClear }) {
  const picked = selection.kind !== 'recent';
  return h(
    'section',
    { class: 'card v12-picker', 'aria-label': '경기 선택' },
    h(
      'div',
      { class: 'v12-picker-head' },
      h('h2', { class: 'v12-glow' }, '어떤 경기를 선택하시겠습니까?'),
      h(
        'p',
        null,
        picked
          ? '고른 경기의 기록만 보입니다. 다른 경기는 눌러서 바꿀 수 있어요.'
          : '등록된 경기를 고르면 그 경기의 기록·히트맵을 바로 엽니다.',
      ),
    ),
    matches.length
      ? h(
          'div',
          { class: 'list v12-picker-list' },
          ...matches.map((match) =>
            pickRow(match, {
              active: selection.kind === 'match' && selection.matchId === match.id,
              onClick: () => onPick(match.id),
            }),
          ),
        )
      : h(
          'p',
          { class: 'hint-box' },
          '아직 등록된 경기가 없습니다. 아래 [다른 경기가 있어요.]로 플랩·용병 기록을 남길 수 있어요.',
        ),
    selection.kind === 'label'
      ? h(
          'div',
          { class: 'v12-picked' },
          icon('flag', { size: 15 }),
          h('div', { class: 'main' }, h('b', null, selection.label), h('span', null, '등록된 경기가 아닌 기록')),
          h('span', { class: 'on' }, '보는 중'),
        )
      : null,
    h(
      'button',
      { class: 'v12-other', type: 'button', onclick: () => onPick('other') },
      h('span', { class: 'tt' }, '다른 경기가 있어요.'),
      h('span', { class: 'sub' }, '플랩 · 용병 · 기타'),
      icon('chevron', { size: 15, className: 'chev' }),
    ),
    picked
      ? h(
          'button',
          {
            class: 'v12-clear',
            type: 'button',
            onclick: onClear,
          },
          '선택 해제하고 전체 기록 보기',
        )
      : null,
  );
}

/** 플랩 · 용병 · 기타(직접 입력) 고르기. */
function openPracticeSheet({ current = null, onPick } = {}) {
  let chosen = PRACTICE_KINDS.some((kind) => kind.label === current) ? current : current ? 'custom' : null;
  let customText = current && !PRACTICE_KINDS.some((kind) => kind.label === current) ? current : '';

  openSheet({
    title: '다른 경기가 있어요.',
    subtitle: '플랩 · 용병 · 기타',
    render: (body, { close }) => {
      const customField = h('div', { class: 'field', hidden: chosen !== 'custom' });
      const customInput = h('input', {
        class: 'input',
        type: 'text',
        placeholder: '예: 동호회 친선전',
        maxlength: '24',
        value: customText,
      });
      const optionButtons = h('div', { class: 'stack v12-practice' });

      function drawOptions() {
        optionButtons.replaceChildren(
          ...PRACTICE_KINDS.map((kind) =>
            h(
              'button',
              {
                class: `v12-practice-opt${chosen === kind.id || (kind.id === 'custom' && chosen === 'custom') ? ' is-active' : ''}`,
                type: 'button',
                onclick: () => {
                  chosen = kind.id;
                  customField.hidden = kind.id !== 'custom';
                  drawOptions();
                  if (kind.id !== 'custom') {
                    close();
                    onPick?.(practiceLabelFor(kind.id));
                  } else {
                    customInput.focus();
                  }
                },
              },
              h('b', null, kind.label),
              h('span', null, kind.hint),
              icon('chevron', { size: 15, className: 'chev' }),
            ),
          ),
        );
      }

      const confirmButton = button('이 이름으로 보기', {
        block: true,
        kind: 'primary',
        onClick: () => {
          const label = practiceLabelFor('custom', customInput.value);
          if (!label) {
            toast('경기 이름을 입력해 주세요.', { kind: 'error' });
            return;
          }
          close();
          onPick?.(label);
        },
      });

      customInput.addEventListener('input', () => {
        customText = customInput.value;
      });
      customField.append(h('span', { class: 'field-label' }, '경기 이름'), customInput, h('span', { class: 'field-hint' }, '24자까지. 예: 수요 정기전, ○○팀 용병'), confirmButton);

      drawOptions();
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h(
            'p',
            { class: 'hint-box' },
            '등록된 경기에 없는 기록은 경기 대신 이름표로 묶입니다. 나중에 같은 이름으로 다시 고르면 기록이 한곳에 모입니다.',
          ),
          optionButtons,
          customField,
        ),
      );
    },
  });
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

async function build(root, ctx) {
  const team = currentTeam();
  const header = appHeader({
    title: '기록',
    subtitle: team ? `${team.name} · 내 퍼포먼스` : '내 기록',
    onSubtitleTap: team ? () => openTeamSwitcher(() => ctx.render()) : null,
    right: [
      iconButton('share', '워치 기록 올리기', () => openWatchUpload(ctx, { matchId: ctx.route?.match || null })),
      iconButton('refresh', '새로고침', () => ctx.render()),
    ],
  });
  const content = h('div', { class: 'content' });
  const screen = h('div', { class: 'screen' }, header, content);

  if (state.teams.length) {
    await Promise.all([loadMembers(), loadMatches()]);
  }

  // 쿼터 타이머는 팀이 없어도, 기록이 하나도 없어도 쓸 수 있다(개인 연습).
  const timerCard = quarterTimerSection(ctx);

  if (!state.teams.length) {
    content.appendChild(timerCard);
    content.appendChild(
      button('+ 워치 기록 올리기', {
        block: true,
        kind: 'soft',
        iconName: 'share',
        onClick: () => openWatchUpload(ctx),
      }),
    );
    content.appendChild(
      noTeamState({
        iconName: 'chart',
        title: '기록을 쌓아 보세요',
        body: '폰·워치 앱에서 경기를 기록하거나, 애플워치 GPX를 올리면 거리·속도·쿼터 지표가 여기에 모입니다.',
        onDone: () => ctx.render(),
      }),
    );
    return screen;
  }

  const userId = state.profile.id;
  const allSessions = (await sessionsApi.mine(userId)) || [];
  // 쿼터 행은 내 세션 전체에 대해 한 번만 받는다 — 고른 경기의 지표와 아래 '내 세션'이
  // 같은 값을 쓰고, 경기를 골라도 요청이 늘지 않는다.
  const allQuarterRows = allSessions.length
    ? await sessionsApi.quartersFor(allSessions.slice(0, 30).map((session) => session.id))
    : [];
  const bySession = quartersBySession(allQuarterRows);

  // 어떤 경기를 볼지: 해시의 match/label → 없으면 가장 최근 기록.
  const selection = focusSessions(allSessions, {
    matchId: ctx.route?.match || null,
    label: ctx.route?.label || null,
  });
  const scoped = selection.rows;
  const picked = selection.kind !== 'recent';

  const goMatch = (matchId) => {
    window.location.hash = `#/records?match=${encodeURIComponent(matchId)}`;
  };
  const goLabel = (label) => {
    window.location.hash = `#/records?label=${encodeURIComponent(label)}`;
  };

  content.appendChild(
    matchPickerCard({
      matches: pickerMatches(state.matches || [], Date.now(), { limit: 6 }),
      selection,
      onPick: (value) => {
        if (value === 'other') {
          openPracticeSheet({
            current: selection.kind === 'label' ? selection.label : null,
            onPick: (label) => {
              if (label) goLabel(label);
              else window.location.hash = '#/records';
            },
          });
          return;
        }
        goMatch(value);
      },
      onClear: () => {
        window.location.hash = '#/records';
      },
    }),
  );

  // 선택한 경기의 기록이 아직 없으면 — 저장할 곳을 바로 준다.
  if (picked && !scoped.length) {
    const title = selection.kind === 'match' ? matchTitle(selection.matchId) : selection.label;
    content.appendChild(
      h(
        'div',
        { class: 'card v12-norecord' },
        h('span', { class: 'v12-empty-icon' }, icon('chart', { size: 20 })),
        h(
          'div',
          { class: 'v12-empty-main' },
          h('b', null, `${title} 기록이 아직 없어요`),
          h('span', null, '폰·워치로 뛴 기록이 있으면 GPX를 올려 쿼터별 거리·히트맵으로 남깁니다.'),
        ),
        h(
          'div',
          { class: 'v12-empty-actions' },
          button('워치 기록 올리기', {
            kind: 'primary',
            size: 'sm',
            iconName: 'share',
            onClick: () =>
              openWatchUpload(ctx, {
                matchId: selection.kind === 'match' ? selection.matchId : null,
                practiceLabel: selection.kind === 'label' ? selection.label : null,
              }),
          }),
        ),
      ),
    );
    content.appendChild(timerCard);

    if (allSessions.length) {
      content.appendChild(sessionListSection(allSessions, bySession, () => ctx.render()));
    }
    content.appendChild(await teamSharedSection(ctx));
    return screen;
  }

  if (!allSessions.length) {
    content.appendChild(timerCard);
    content.appendChild(
      emptyState({
        iconName: 'chart',
        title: '아직 내 기록이 없습니다',
        body: '폰 단독 또는 워치로 경기를 기록하거나, 애플워치 GPX를 올리면 여기에 나타납니다. 기록은 저장·열람·공유 모두 무료입니다.',
        actionLabel: '워치 기록 올리기',
        onAction: () =>
          openWatchUpload(ctx, {
            matchId: selection.kind === 'match' ? selection.matchId : null,
            practiceLabel: selection.kind === 'label' ? selection.label : null,
          }),
      }),
    );
    content.appendChild(await teamSharedSection(ctx));
    return screen;
  }

  const sessions = scoped;

  const totals = sessions.reduce(
    (acc, session) => {
      const sum = fmt.sumQuarters(bySession.get(session.id));
      acc.distance += sum.distance_m;
      acc.quarters += sum.quarters;
      acc.sprints += sum.sprint_count;
      acc.seconds += sum.active_seconds;
      acc.top = Math.max(acc.top, sum.top_speed_kmh);
      return acc;
    },
    { distance: 0, quarters: 0, sprints: 0, seconds: 0, top: 0 },
  );

  // 쿼터별 비교: 한 세션이 쿼터 하나인 경우(워치 GPX를 쿼터마다 올림)가 흔하다.
  // 그래서 칩은 세션 날짜가 아니라 1Q~6Q로 붙이고, 차트에는 지금 고른 경기의 모든
  // 쿼터를 세운다. 칩을 고르면 그 쿼터의 히트맵·수치·공유 설정이 따라 바뀐다.
  const focusMatchId = sessions[0]?.match_id || null;
  const focusLabel = normalizeLabel(sessions[0]?.match_label);
  const focusSessionsRows =
    selection.kind === 'recent' && !focusMatchId && !focusLabel
      ? sessions.filter(
          (session) => kstDayKey(session.started_at) === kstDayKey(sessions[0].started_at),
        )
      : sessions;
  const focusRows = [];
  for (const session of focusSessionsRows) {
    for (const row of bySession.get(session.id) || []) focusRows.push({ session, row });
  }
  focusRows.sort((a, b) => Number(a.row.quarter) - Number(b.row.quarter));

  // 같은 쿼터 번호가 두 번 올라왔으면 가장 최근 세션 것을 쓴다.
  const quarterEntries = [];
  const seenQuarters = new Set();
  for (const entry of focusRows) {
    const key = String(entry.row.quarter);
    if (seenQuarters.has(key)) continue;
    seenQuarters.add(key);
    quarterEntries.push(entry);
  }

  const latestEntry = quarterEntries[quarterEntries.length - 1] || null;
  let selectedQuarter = latestEntry ? String(latestEntry.row.quarter) : 'all';

  const focusTitle = matchTitle(focusMatchId) || focusLabel || '개인 연습';
  const sessionChips = h('div', { class: 'chip-row' });
  const chartHolder = h('div', { class: 'stack' });
  const shareHolder = h('div');
  const heatHolder = h('div');

  const heat = heatmapPanel({
    quarters: focusRows.map((entry) => entry.row),
    initial: selectedQuarter,
    share: {
      title: focusTitle,
      subtitle: fmt.formatDateTime(sessions[0].started_at),
    },
    onSelect: (key) => {
      selectedQuarter = key;
      paintChart();
      paintShare();
    },
  });
  mount(heatHolder, heat);

  function entryFor(key) {
    return quarterEntries.find((entry) => String(entry.row.quarter) === String(key)) || latestEntry;
  }

  function paintChart() {
    sessionChips.replaceChildren(
      ...quarterEntries.map((entry) => {
        const row = entry.row;
        const key = String(row.quarter);
        return chip(row.is_rest ? `${row.quarter}Q 휴식` : `${row.quarter}Q`, {
          active: key === String(selectedQuarter),
          onClick: () => {
            selectedQuarter = key;
            heat.setSelection?.(key);
            paintChart();
            paintShare();
          },
        });
      }),
    );
    mount(
      chartHolder,
      barChart(
        quarterEntries.map((entry) => {
          const row = entry.row;
          return {
            label: `${row.quarter}Q`,
            value: row.is_rest ? 0 : Number(row.distance_m) || 0,
            display: row.is_rest ? '휴식' : fmt.formatMeters(row.distance_m),
            rest: row.is_rest,
            active: String(row.quarter) === String(selectedQuarter),
          };
        }),
        { emptyLabel: '이 경기의 쿼터 기록이 아직 없습니다.' },
      ),
    );
  }

  function paintShare() {
    const session = entryFor(selectedQuarter)?.session || sessions[0];
    mount(
      shareHolder,
      h(
        'div',
        { class: 'share-row' },
        h(
          'div',
          { class: 'share-row-main' },
          h('span', { class: 'share-title' }, '팀원에게 공유'),
          h('span', { class: 'share-sub' }, '켜면 같은 경기의 팀원이 집계 지표를 볼 수 있어요. 기본은 비공개예요.'),
        ),
        switchToggle({
          checked: Boolean(session.share_with_team),
          label: '팀 공유',
          onChange: async (next) => {
            try {
              await sessionsApi.setShare(session.id, next);
              session.share_with_team = next;
              toast(next ? '팀원에게 공유합니다.' : '공유를 껐습니다.', { kind: 'ok' });
            } catch (error) {
              toast(error.message, { kind: 'error', ms: 4000 });
              paintShare();
            }
          },
        }),
      ),
    );
  }

  paintChart();
  paintShare();

  // -------------------------------------------------------------------------
  // 대시보드 / 쿼터별 / 히트맵 — 지금 고른 경기의 기록으로 그린다.
  // -------------------------------------------------------------------------
  const segViews = [
    { id: 'dashboard', label: '대시보드' },
    { id: 'quarters', label: '쿼터별' },
    { id: 'heatmap', label: '히트맵' },
  ];
  let activeSeg = segViews.some((view) => view.id === ctx.route?.seg) ? ctx.route.seg : 'dashboard';
  const segBar = h('div', { class: 'v3-seg', role: 'tablist', 'aria-label': '기록 보기' });
  const segBody = h('div', { class: 'stack v3-seg-body' });
  const heatSlotDash = h('div', { class: 'heat-slot' });
  const heatSlotHeat = h('div', { class: 'heat-slot' });

  function quarterStrip() {
    const peak = quarterEntries.reduce(
      (best, entry) => (Number(entry.row.distance_m) > Number(best?.row?.distance_m || 0) ? entry : best),
      null,
    );
    const max = Math.max(1, ...quarterEntries.map((entry) => Number(entry.row.distance_m) || 0));
    return h(
      'div',
      { class: 'card v3-qstrip' },
      h(
        'div',
        { class: 'qtop' },
        h('b', null, '쿼터별 거리'),
        peak ? h('span', null, `최고 ${peak.row.quarter}Q · ${fmt.formatMeters(peak.row.distance_m)}`) : null,
      ),
      h(
        'div',
        { class: 'qbars' },
        ...quarterEntries.map((entry) => {
          const row = entry.row;
          const km = row.is_rest ? 0 : Number(row.distance_m) || 0;
          return h(
            'div',
            { class: `qbar${String(row.quarter) === String(selectedQuarter) ? ' on' : ''}` },
            h('i', { style: { height: `${Math.max(4, Math.round((km / max) * 44))}px` } }),
            h('span', null, row.is_rest ? `${row.quarter}Q 휴식` : `${row.quarter}Q`),
          );
        }),
      ),
    );
  }

  const dashView = h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'card v3-sum' },
      h(
        'div',
        { class: 'sum-top' },
        h('b', null, `${focusTitle} · ${fmt.formatMonthDay(sessions[0].started_at)}`),
        h('span', null, `${sessions.length}건 · ${quarterEntries.length}쿼터`),
      ),
      h(
        'div',
        { class: 'sumgrid' },
        h('div', { class: 'sumcell' }, h('b', null, fmt.formatMeters(totals.distance)), h('span', null, '총 거리')),
        h('div', { class: 'sumcell' }, h('b', null, fmt.formatNumber(totals.top, 1)), h('span', null, '최고 속도 km/h')),
        h('div', { class: 'sumcell' }, h('b', null, fmt.formatNumber(totals.sprints)), h('span', null, '스프린트 회')),
        h('div', { class: 'sumcell' }, h('b', null, fmt.formatDuration(totals.seconds)), h('span', null, '활동 시간')),
      ),
    ),
    h(
      'div',
      { class: 'card heat-card v3-heat-card' },
      h(
        'div',
        { class: 'v3-card-head' },
        h('div', { class: 't' }, '3D 입체 히트맵', h('s', null, '3D')),
        h('div', { class: 'sub' }, focusTitle),
      ),
      heatSlotDash,
      h(
        'div',
        { class: 'v3-heat-actions' },
        button('워치 기록 올리기', {
          kind: 'soft',
          size: 'sm',
          iconName: 'share',
          onClick: () =>
            openWatchUpload(ctx, {
              matchId: focusMatchId,
              practiceLabel: focusMatchId ? null : focusLabel || null,
            }),
        }),
      ),
    ),
    quarterStrip(),
    timerCard,
  );

  const quartersView = h(
    'div',
    { class: 'stack' },
    section(
      '쿼터별 비교',
      h('span', { class: 'section-note' }, `${focusTitle} · ${fmt.formatMonthDay(sessions[0].started_at)}`),
      h('div', { class: 'card' }, sessionChips, chartHolder, shareHolder),
    ),
    h(
      'p',
      { class: 'foot-note' },
      '워치 GPX를 쿼터마다 올리면 1Q부터 차례로 붙습니다. 칩을 고르면 그 쿼터의 히트맵·수치로 바뀝니다.',
    ),
  );

  const heatView = h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'card heat-card v3-heat-card' },
      h(
        'div',
        { class: 'v3-card-head' },
        h('div', { class: 't' }, '입체 히트맵'),
        h('div', { class: 'sub' }, '드래그해 각도를 돌려보세요'),
      ),
      heatSlotHeat,
    ),
    h('p', { class: 'foot-note' }, '2D/3D 토글, 1Q~6Q 칩, 히트맵 카드 공유는 카드 안에서 그대로 쓸 수 있습니다.'),
  );

  function paintSeg() {
    for (const item of segViews) {
      const node = segBar.querySelector(`[data-seg="${item.id}"]`);
      node?.classList.toggle('is-active', item.id === activeSeg);
      node?.setAttribute('aria-selected', item.id === activeSeg ? 'true' : 'false');
    }
    const target = activeSeg === 'heatmap' ? heatSlotHeat : heatSlotDash;
    target.appendChild(heatHolder);
    mount(segBody, activeSeg === 'quarters' ? quartersView : activeSeg === 'heatmap' ? heatView : dashView);
    if (history.replaceState) {
      const base = ctx.route?.match
        ? `#/records?match=${encodeURIComponent(ctx.route.match)}`
        : ctx.route?.label
          ? `#/records?label=${encodeURIComponent(ctx.route.label)}`
          : '#/records';
      const hash = activeSeg === 'dashboard' ? base : `${base}&seg=${activeSeg}`;
      if (window.location.hash !== hash) history.replaceState(null, '', hash);
    }
  }

  mount(
    segBar,
    ...segViews.map((item) =>
      h(
        'button',
        {
          class: 'is-active',
          type: 'button',
          role: 'tab',
          dataset: { seg: item.id },
          onclick: () => {
            activeSeg = item.id;
            paintSeg();
            // 숨겨져 있던 카드로 캔버스가 옮겨진 직후 폭을 다시 잰다.
            window.setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
          },
        },
        item.label,
      ),
    ),
  );

  content.appendChild(segBar);
  content.appendChild(segBody);
  paintSeg();

  content.appendChild(sessionListSection(allSessions, bySession, () => ctx.render()));

  content.appendChild(await teamSharedSection(ctx));

  content.appendChild(
    h(
      'p',
      { class: 'foot-note' },
      '공유를 켠 기록만 팀원에게 보입니다. 원본 GPS 좌표는 본인만 볼 수 있습니다.',
    ),
  );

  return screen;
}

/** 내 세션 목록 — 고른 경기와 무관하게 내 기록 전부(최근 순). */
function sessionListSection(allSessions, bySession, onChanged) {
  return section(
    '내 세션',
    h('span', { class: 'section-note' }, `${allSessions.length}건`),
    h(
      'div',
      { class: 'list' },
      ...allSessions.map((session) => {
        const quarters = bySession.get(session.id) || [];
        const sum = fmt.sumQuarters(quarters);
        const quarterLabel = !quarters.length
          ? ''
          : quarters.length === 1
            ? `${quarters[0].is_rest ? `${quarters[0].quarter}Q 휴식` : `${quarters[0].quarter}Q`}`
            : fmt.formatQuarterSpan(quarters);
        const title = sessionTitle(session, matchTitle(session.match_id));
        return h(
          'div',
          { class: 'session-row' },
          h(
            'button',
            {
              class: 'session-main',
              type: 'button',
              onclick: () => openSessionSheet(session, quarters, onChanged),
            },
            h(
              'div',
              { class: 'session-top' },
              h('span', { class: 'session-title' }, title, h('span', { class: 'session-quarter' }, quarterLabel)),
              h('span', { class: 'session-date' }, fmt.formatMonthDay(session.started_at)),
            ),
            h('div', { class: 'session-meta' }, sessionSub(session)),
            h(
              'div',
              { class: 'session-stats' },
              h('span', null, fmt.formatMeters(sum.distance_m)),
              h('span', null, fmt.formatDuration(sum.active_seconds)),
              sum.top_speed_kmh ? h('span', null, `${fmt.formatNumber(sum.top_speed_kmh, 1)} km/h`) : null,
              sum.sprint_count ? h('span', null, `스프린트 ${fmt.formatNumber(sum.sprint_count)}`) : null,
            ),
          ),
          session.share_with_team ? badge('팀 공유', 'primary') : null,
          icon('chevron', { size: 16, className: 'chev' }),
        );
      }),
    ),
  );
}

export async function renderRecords(root, ctx) {
  root.classList.remove('auth-screen');
  await renderScreen(root, ctx, () => build(root, ctx));
}
