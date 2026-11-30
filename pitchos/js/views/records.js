// 기록 탭: 핵심 지표, 쿼터별 비교, 공유 토글, 팀원 공유 기록.
//
// 이 웹은 GPS를 직접 기록하지 않는다. 폰·워치 앱이 남긴 세션을 읽고, 애플워치
// 피트니스 기록(GPX)은 여기서 올려 거리·속도·스프린트·쿼터 지표로 바꿔 저장한다.

import { matches as matchesApi, sessions as sessionsApi } from '../api.js';
import { state, loadMatches, loadMembers, currentTeam, canManage, memberMap } from '../store.js';
import * as fmt from '../lib/format.js';
import { analyzeGpx, GpxError } from '../lib/gpx.js';
import {
  TARGET_PRESETS,
  formatClockSeconds,
  formatStopwatch,
  timerSummary,
} from '../lib/quarterTimer.js';
import { getQuarterTimer, primeQuarterAlarm, playQuarterWhistle } from '../quarterTimerStore.js';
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
import { appHeader, teamSwitcher, renderScreen, iconButton, noTeamState } from './common.js';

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

function sessionSub(session) {
  const parts = [fmt.formatDateTime(session.started_at)];
  if (session.is_indoor) parts.push('실내');
  parts.push(session.record_source === 'watch' ? '워치' : session.record_source === 'both' ? '워치+폰' : '폰');
  return parts.join(' · ');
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
            statTile({ label: '이동 거리', value: fmt.formatMeters(totals.distance_m), iconName: 'activity' }),
            statTile({ label: '쿼터', value: String(totals.quarters), unit: '개', iconName: 'flag', tone: 'green' }),
            statTile({ label: '최고 속도', value: fmt.formatNumber(totals.top_speed_kmh, 1), unit: 'km/h', iconName: 'clock' }),
            statTile({ label: '스프린트', value: fmt.formatNumber(totals.sprint_count), unit: '회', iconName: 'trophy', tone: 'amber' }),
          ),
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
          h('p', { class: 'hint-box' }, '히트맵·리플레이는 폰·워치 앱에서 볼 수 있습니다. 웹에서는 쿼터 지표와 공유 설정을 확인합니다.'),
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

function openWatchUpload(ctx) {
  // 쿼터 타이머가 남긴 시간표가 있으면 그 구간으로 나누는 것이 기본이다.
  const timerService = getQuarterTimer(state.profile?.id || 'guest');
  const timerRows = timerService.ranges;
  const timerMatches = timerService.state.matchId
    ? state.matches.find((row) => row.id === timerService.state.matchId)
    : null;
  const first =
    timerMatches ||
    [...state.matches].sort((a, b) => new Date(b.kickoff_at) - new Date(a.kickoff_at))[0] ||
    null;
  let matchId = first?.id || '';
  let gpxText = '';
  let analysis = null;
  let shareWithTeam = false;
  let busy = false;
  let useTimer = timerRows.length > 0;

  const matchField = select({
    label: '어느 경기의 기록인가요?',
    options: matchOptions(),
    value: matchId,
    hint: '경기의 쿼터 수에 맞춰 거리를 나눕니다. 경기 없이 올리면 개인 연습으로 저장됩니다.',
  });
  const quarterField = stepper({
    label: '쿼터 수',
    value: useTimer ? timerRows.length : first?.quarter_count || 4,
    min: 1,
    max: 20,
    step: 1,
    suffix: '쿼터',
    hint: '고른 경기의 쿼터 수가 기본값입니다. 실제 경기 쿼터 수로 맞추면 저장할 때 그 경기에도 반영됩니다.',
    onChange: () => {
      if (gpxText) parse();
    },
  });

  matchField.input.addEventListener('change', () => {
    matchId = matchField.value;
    const match = state.matches.find((row) => row.id === matchId);
    if (match?.quarter_count) quarterField.set(match.quarter_count, { silent: true });
    if (gpxText) parse();
  });

  // 타이머 시간표를 쓰면 쿼터 수는 시간표가 정한다(쿼터 스텝퍼는 숨긴다).
  const timerToggle = timerRows.length
    ? switchToggle({
        checked: useTimer,
        label: '타이머 시간표 적용',
        onChange: (next) => {
          useTimer = next;
          quarterField.el.hidden = useTimer;
          if (gpxText) parse();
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
    hidden: true,
    onchange: (event) => {
      const file = event.target.files?.[0];
      if (file) void readFile(file);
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
      if (!analysis || busy) return;
      const target = event.currentTarget;
      busy = true;
      target.disabled = true;
      target.textContent = '저장 중…';
      try {
        const result = await sessionsApi.uploadWatch({
          matchId: matchId || null,
          analysis,
          shareWithTeam,
        });
        // 기록에서 맞춘 쿼터 수가 그 경기의 값과 다르면 경기에도 저장한다(0017).
        // 추가 쿼터(예: 4 → 5)는 여기서 넣는 것이 기본 동선이다.
        const recordMatch = state.matches.find((row) => row.id === matchId) || null;
        const quarters = analysis.quarters.length;
        const usedTimer = Boolean(analysis.rangeApplied);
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
          `${result.quarterCount}쿼터 기록을 저장했습니다.${synced ? ` 경기도 ${quarters}쿼터로 맞췄습니다.` : ''}`,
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
        toast(error.message, { kind: 'error', ms: 4400 });
        busy = false;
        target.disabled = false;
        target.textContent = '이 기록 저장하기';
      }
    },
  });

  async function readFile(file) {
    fileNameEl.textContent = file.name;
    if (!/\.gpx$/i.test(file.name)) {
      toast('확장자가 .gpx인 파일을 선택해 주세요.', { kind: 'error', ms: 3600 });
    }
    try {
      gpxText = await file.text();
      parse();
    } catch {
      gpxText = '';
      preview.replaceChildren(h('p', { class: 'hint-box' }, '파일을 읽지 못했습니다. 다른 파일로 다시 시도해 주세요.'));
    }
  }

  function parse() {
    try {
      const options =
        useTimer && timerRows.length ? { quarterRanges: timerRows } : { quarterCount: quarterField.value };
      analysis = analyzeGpx(gpxText, options);
      drawPreview();
      drawSteps();
      saveButton.disabled = !analysis || (analysis.rangeApplied && analysis.pointCount === 0);
    } catch (error) {
      analysis = null;
      drawSteps();
      saveButton.disabled = true;
      mount(
        preview,
        h(
          'p',
          { class: 'hint-box' },
          error instanceof GpxError ? error.message : 'GPX를 분석하지 못했습니다. 파일을 확인해 주세요.',
        ),
      );
    }
  }

  function drawPreview() {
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

  const fileDrop = h(
    'div',
    {
      class: 'file-row',
      ondragover: (event) => event.preventDefault(),
      ondrop: (event) => {
        event.preventDefault();
        const file = event.dataTransfer?.files?.[0];
        if (file) void readFile(file);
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
            h('span', { class: 'field-hint' }, '.gpx 파일만 올릴 수 있습니다. 파일은 브라우저에서만 읽고 원본은 서버에 보내지 않습니다.'),
          ),
          matchField.el,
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
          '경기 중 폰에서 쿼터 시작·종료만 눌러 두세요. 워치 GPX를 올릴 때 이 시간표로 정확히 나눠 저장됩니다. 오른쪽 위 [휘슬 테스트]로 소리를 미리 확인할 수 있습니다.',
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

async function build(root, ctx) {
  const team = currentTeam();
  const header = appHeader({
    title: '기록',
    subtitle: team ? `${team.name} · 내 퍼포먼스` : '내 기록',
    right: [
      iconButton('share', '워치 기록 올리기', () => openWatchUpload(ctx)),
      iconButton('refresh', '새로고침', () => ctx.render()),
    ],
  });
  const content = h('div', { class: 'content' });
  const screen = h('div', { class: 'screen' }, header, content);

  if (state.teams.length) {
    content.appendChild(teamSwitcher(() => ctx.render()));
    await Promise.all([loadMembers(), loadMatches()]);
  }

  // 쿼터 타이머는 팀이 없어도, 기록이 하나도 없어도 쓸 수 있다(개인 연습).
  content.appendChild(quarterTimerSection(ctx));

  if (!state.teams.length) {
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
  const sessions = (await sessionsApi.mine(userId)) || [];
  const quarterRows = sessions.length
    ? await sessionsApi.quartersFor(sessions.slice(0, 30).map((session) => session.id))
    : [];
  const bySession = quartersBySession(quarterRows);

  if (!sessions.length) {
    content.appendChild(
      emptyState({
        iconName: 'chart',
        title: '아직 내 기록이 없습니다',
        body: '폰 단독 또는 워치로 경기를 기록하거나, 애플워치 GPX를 올리면 여기에 나타납니다. 기록은 저장·열람·공유 모두 무료입니다.',
        actionLabel: '워치 기록 올리기',
        onAction: () => openWatchUpload(ctx),
      }),
    );
    content.appendChild(await teamSharedSection(ctx));
    return screen;
  }

  content.appendChild(
    button('+ 워치 기록 올리기', {
      block: true,
      kind: 'soft',
      iconName: 'share',
      onClick: () => openWatchUpload(ctx),
    }),
  );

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

  content.appendChild(
    h(
      'div',
      { class: 'kpi-grid' },
      statTile({ label: '총 거리', value: fmt.formatMeters(totals.distance), iconName: 'activity' }),
      statTile({ label: '최고 속도', value: fmt.formatNumber(totals.top, 1), unit: 'km/h', iconName: 'clock', tone: 'green' }),
      statTile({ label: '스프린트', value: fmt.formatNumber(totals.sprints), unit: '회', iconName: 'trophy', tone: 'amber' }),
      statTile({ label: '활동 시간', value: fmt.formatDuration(totals.seconds), iconName: 'heart', tone: 'red' }),
    ),
  );

  // 쿼터별 비교: 최근 세션을 기본으로, 다른 세션은 칩으로 전환.
  let selectedSession = sessions[0];
  const sessionChips = h('div', { class: 'chip-row' });
  const chartHolder = h('div', { class: 'stack' });
  const shareHolder = h('div');

  function drawChart() {
    const quarters = bySession.get(selectedSession.id) || [];
    sessionChips.replaceChildren(
      ...sessions.slice(0, 6).map((session) =>
        chip(fmt.formatMonthDay(session.started_at), {
          active: session.id === selectedSession.id,
          onClick: () => {
            selectedSession = session;
            drawChart();
          },
        }),
      ),
    );
    mount(
      chartHolder,
      barChart(
        quarters.map((row) => ({
          label: `${row.quarter}Q`,
          value: row.is_rest ? 0 : Number(row.distance_m) || 0,
          display: row.is_rest ? '휴식' : fmt.formatMeters(row.distance_m),
          rest: row.is_rest,
        })),
        { emptyLabel: '이 경기의 쿼터 기록이 없습니다.' },
      ),
    );
    mount(
      shareHolder,
      h(
        'div',
        { class: 'share-row' },
        h(
          'div',
          { class: 'share-row-main' },
          h('span', { class: 'share-title' }, '팀원에게 공유'),
          h('span', { class: 'share-sub' }, '켜면 같은 경기의 팀원이 집계 지표를 볼 수 있습니다. 기본은 비공개입니다.'),
        ),
        switchToggle({
          checked: Boolean(selectedSession.share_with_team),
          label: '팀 공유',
          onChange: async (next) => {
            try {
              await sessionsApi.setShare(selectedSession.id, next);
              selectedSession.share_with_team = next;
              toast(next ? '팀원에게 공유합니다.' : '공유를 껐습니다.', { kind: 'ok' });
            } catch (error) {
              toast(error.message, { kind: 'error', ms: 4000 });
              drawChart();
            }
          },
        }),
      ),
    );
  }
  drawChart();

  content.appendChild(
    section(
      '쿼터별 비교',
      h('span', { class: 'section-note' }, fmt.formatMonthDay(selectedSession.started_at)),
      h(
        'div',
        { class: 'card' },
        sessionChips,
        chartHolder,
        h('p', { class: 'hint-box' }, '쿼터별 이동 거리입니다. 휴식 쿼터는 빗금으로 표시됩니다.'),
        shareHolder,
      ),
    ),
  );

  content.appendChild(
    section(
      '내 세션',
      h('span', { class: 'section-note' }, `${sessions.length}건`),
      h(
        'div',
        { class: 'list' },
        ...sessions.map((session) => {
          const quarters = bySession.get(session.id) || [];
          const sum = fmt.sumQuarters(quarters);
          return h(
            'div',
            { class: 'session-row' },
            h(
              'button',
              {
                class: 'session-main',
                type: 'button',
                onclick: () => openSessionSheet(session, quarters, () => ctx.render()),
              },
              h(
                'div',
                { class: 'session-top' },
                h('span', { class: 'session-title' }, matchTitle(session.match_id)),
                h('span', { class: 'session-date' }, fmt.formatMonthDay(session.started_at)),
              ),
              h('div', { class: 'session-meta' }, sessionSub(session)),
              h(
                'div',
                { class: 'session-stats' },
                h('span', null, fmt.formatMeters(sum.distance_m)),
                h('span', null, `${sum.quarters}쿼터`),
                sum.top_speed_kmh ? h('span', null, `${fmt.formatNumber(sum.top_speed_kmh, 1)} km/h`) : null,
                sum.sprint_count ? h('span', null, `스프린트 ${fmt.formatNumber(sum.sprint_count)}`) : null,
              ),
            ),
            switchToggle({
              checked: session.share_with_team,
              label: '팀 공유',
              onChange: async (next) => {
                try {
                  await sessionsApi.setShare(session.id, next);
                  session.share_with_team = next;
                  toast(next ? '팀원에게 공유합니다.' : '공유를 껐습니다.', { kind: 'ok' });
                } catch (error) {
                  toast(error.message, { kind: 'error', ms: 4000 });
                  ctx.render();
                }
              },
            }),
          );
        }),
      ),
    ),
  );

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

export async function renderRecords(root, ctx) {
  root.classList.remove('auth-screen');
  await renderScreen(root, ctx, () => build(root, ctx));
}
