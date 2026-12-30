// 홈: ① 다가오는 경기(자체전은 '내 경기'로 강조) ② 다른 팀 매치 결과
// ③ 게시판 요약보기 ④ 스토어 — 네 구역만 둔다(2026-12-14 요청).
//
// 라인업·지난경기·구장은 홈에서 빠져 팀 탭의 팀 상세(팀원·라인업·지난경기·구장)
// 로 갔다. 그 화면들이 쓰는 라인업 카드·경기 행·경기 상세 시트는 이 파일에서
// 내보내고(export) 팀 상세가 그대로 가져다 쓴다 — 라인업 저장·공개 규칙이 두
// 벌이 되지 않게.
//
// 쓰기는 모두 네이티브 앱과 같은 RPC(create_match, upsert_rsvp, finalize_rsvp,
// replace_lineup)로 보낸다. 소유권·마감 시각 판단은 서버가 한다.

import {
  matches as matchesApi,
  teams as teamsApi,
  board as boardApi,
  pitches as pitchesApi,
  venues as venuesApi,
  sessions as sessionsApi,
  matchPreMemberRsvps,
  teamPreMembers,
} from '../api.js';
import { HOME_AD_BANNER, KAKAO_JS_KEY } from '../config.js';
import { state, loadMatches, loadMembers, currentTeam, canManage, canBuildScrimmageTeams, memberMap, selectTeam } from '../store.js';
import * as fmt from '../lib/format.js';
import { draftLineup, PER_SIDE, lineupTeams, rotationGrid, benchPlayers, myQuarters, bibToneForQuarter, normalizePosition } from '../lib/lineup.js';
import { lineupReveal, countdownText } from '../lib/lineupReveal.js';
import { findMyTeam, markTeamPopupSeen } from '../lib/activeMatch.js';
import { buildMatchPatch, autoTitle, defaultDeadline } from '../lib/matchEdit.js';
import { addressText, directionsOptions, openDirections } from '../lib/venueLinks.js';
import { shareMatch as shareMatchAction, matchShareUrl, appBaseUrl, directionsUrl, copyToClipboard } from '../lib/share.js';
import { calibrationPrefill, calibrationSummary } from '../lib/venueShare.js';
import { PITCH_CORNERS, shortEdges, edgeWarningText, pitchDiagramSvg } from '../lib/pitchGuide.js';
import {
  TEAM_PALETTE,
  applyScrimmageSummary,
  buildTeams,
  checkTeamRules,
  defaultTeamColor,
  describeOverlap,
  describeRecentOverlap,
  describeSpread,
  hydrateTeams,
  normalizeConstraints,
  normalizePlayers,
  overlapSummary,
  paletteFor,
  recentScrimmageTeams,
  recolorTeam,
  swapPlayers,
  teamBalance,
  teamColorsFor,
  tierMix,
} from '../lib/scrimmage.js';
import {
  addRuleGroup,
  loadScrimmageRules,
  quickSeparateLowest,
  removeRuleGroup,
  sanitizeRules,
  saveScrimmageRules,
} from '../lib/scrimmageRules.js';
import {
  WIZARD_STEPS,
  canProceed,
  clampStep,
  nextStep,
  prevStep,
  stepLabel,
  wizardFooter,
} from '../lib/scrimmageWizard.js';
import { kitForTeam, kitGridColumns, kitPosition, kitTabLabel, renderKits } from '../lib/kit.js';
import {
  buildScrimmageRoster,
  checkRosterFile,
  downloadRosterTemplate,
  planRosterUpdates,
  readRosterFile,
  summarizeRoster,
} from '../lib/rosterImport.js';
import { tierOf } from '../lib/positions.js';
import { canSeeTier } from '../lib/tiers.js';
import {
  combineRsvpRows,
  describePreRsvpCounts,
  preMemberChecklist,
  preRsvpPlayerRows,
} from '../lib/preRsvps.js';
import { matchTiming } from '../lib/quarters.js';
import {
  HOME_SECTIONS,
  boardSummaryRows,
  isScrimmageMatch,
  matchKindLabel,
  myMatchBadge,
  otherResultsMode,
  otherTeamResults,
  resultBadge,
  splitMatches,
} from '../lib/homeFeed.js';
import { STORE_STATUS, formatPrice, homeStoreVisible, storeHighlights, storeByGroup } from '../lib/storeCatalog.js';
import {
  HOME_AD_HEIGHT,
  HOME_AD_SLOT_ID,
  adTarget,
  internalAdRoute,
  normalizeAdConfig,
  shouldShowHomeAd,
} from '../lib/homeAd.js';
import {
  h,
  badge,
  matchStatusBadge,
  button,
  icon,
  crest,
  personAvatar,
  openSheet,
  confirmDialog,
  toast,
  emptyState,
  section,
  card,
  spinner,
  mount,
  input,
  switchToggle,
  pitchBoard,
  avatarStack,
} from '../ui.js';
import { uxGroup, uxAccordion } from '../lib/ux.js';
import { appHeader, openTeamSwitcher, renderScreen, iconButton, noTeamState } from './common.js';
import { openCreateTeam, openJoinTeam } from './teamForms.js';
import { openVenueBrowser, venueCard, venuePicker, pickVenue, courtVisual } from './venues.js';
import { openWatchUpload } from './records.js';
import { matchReviewCard, matchPraiseCard } from './reviewPraise.js';

const rsvpCache = new Map();
// 0043: 경기별 가입 전 팀원 참석 투표(match_pre_member_rsvp_directory) 캐시.
// 0043 이전 서버면 api가 빈 배열을 돌려주므로 화면은 가입 팀원 투표만 그린다.
const preRsvpCache = new Map();

// 경기별 내 기록 요약(거리·최고속도·스프린트·활동시간). 홈의 '지난 경기' 카드와
// 경기 상세 한 줄 지표가 같은 값을 쓴다 — 한 번 읽으면 기억한다.
const sessionSummaryCache = new Map();

// 경기별 내 뛴 거리 — 세션 목록 1번 + 쿼터 행 1번으로 모든 경기의 거리를 만든다.
// (경기마다 따로 물으면 목록이 길어질수록 요청이 늘어나므로 한 번에 모은다.)
let distanceMapPromise = null;
/** 경기별 내 뛴 거리(미터). 팀 상세의 '지난경기' 탭도 이 값을 쓴다. */
export async function matchDistances() {
  if (distanceMapPromise) return distanceMapPromise;
  distanceMapPromise = (async () => {
    const map = new Map();
    try {
      const mine = (await sessionsApi.mine(state.profile.id)) || [];
      if (!mine.length) return map;
      const rows = await sessionsApi.quartersFor(mine.map((row) => row.id));
      const perSession = new Map();
      for (const row of rows) {
        perSession.set(row.session_id, (perSession.get(row.session_id) || 0) + (Number(row.distance_m) || 0));
      }
      for (const session of mine) {
        if (!session.match_id) continue;
        map.set(session.match_id, (map.get(session.match_id) || 0) + (perSession.get(session.id) || 0));
      }
    } catch {
      /* 거리 없이 목록만 */
    }
    return map;
  })();
  return distanceMapPromise;
}

export async function matchSessionSummary(matchId) {
  if (!matchId) return null;
  if (sessionSummaryCache.has(matchId)) return sessionSummaryCache.get(matchId);
  let summary = null;
  try {
    const mine = ((await sessionsApi.mine(state.profile.id)) || []).filter((row) => row.match_id === matchId);
    if (mine.length) {
      const rows = await sessionsApi.quartersFor(mine.map((row) => row.id));
      const sum = fmt.sumQuarters(rows);
      summary = {
        distance_m: sum.distance_m,
        top_speed_kmh: sum.top_speed_kmh,
        sprint_count: sum.sprint_count,
        active_seconds: sum.active_seconds,
        quarters: rows.length,
        sessions: mine.length,
      };
    }
  } catch {
    summary = null;
  }
  sessionSummaryCache.set(matchId, summary);
  return summary;
}

// 경기 생성은 쿼터 수를 묻지 않는다(2026-11-30 요청). 표준값으로 만들고, 실제
// 경기가 끝나면 경기 상세·기록 화면에서 '+ 쿼터'로 늘려 저장한다.
const DEFAULT_QUARTERS = 4;
const DEFAULT_QUARTER_MINUTES = 12;

/** 팀 연습 / 자체전 / 매칭 */
function isScrimmage(match) {
  return isScrimmageMatch(match);
}

function matchTypeLabel(match) {
  if (!match || match.kind === 'practice') return '팀 연습';
  return match.match_type === 'scrimmage' ? '자체전' : '매칭';
}

function matchTypeTone(match) {
  if (!match || match.kind === 'practice') return 'muted';
  return match.match_type === 'scrimmage' ? 'warn' : 'ok';
}

export async function loadRsvps(matchId, force = false) {
  if (!force && rsvpCache.has(matchId)) return rsvpCache.get(matchId);
  const rows = (await matchesApi.rsvps(matchId)) || [];
  rsvpCache.set(matchId, rows);
  return rows;
}

/** 0043: 가입 전 팀원 투표 — 서버에 0043이 없으면 빈 배열(화면은 가입 팀원 투표만). */
export async function loadPreRsvps(matchId, force = false) {
  if (!force && preRsvpCache.has(matchId)) return preRsvpCache.get(matchId);
  const rows = (await matchPreMemberRsvps.list(matchId).catch(() => [])) || [];
  preRsvpCache.set(matchId, rows);
  return rows;
}

function counts(rows) {
  const out = { going: 0, late: 0, maybe: 0, declined: 0, no_response: 0 };
  for (const row of rows || []) out[row.status] = (out[row.status] || 0) + 1;
  return out;
}

function attending(rows) {
  return (rows || []).filter((row) => row.status === 'going' || row.status === 'late');
}

function myRow(rows) {
  const uid = state.profile?.id;
  return (rows || []).find((row) => row.user_id === uid) || null;
}

/** 투표에 참여한 인원(미응답 제외) — "6/9명 참석"의 분모. */
function rsvpsTotal(rows) {
  const c = counts(rows);
  return c.going + c.late + c.maybe + c.declined;
}

function isClosed(match) {
  return fmt.deadlineState(match.rsvp_deadline_at).closed;
}

function dday(kickoff) {
  const p = fmt.kstParts(kickoff);
  const now = fmt.kstParts(new Date());
  if (!p) return { text: '—', today: false };
  const a = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  const b = Date.UTC(Number(now.year), Number(now.month) - 1, Number(now.day));
  const diff = Math.round((a - b) / 86_400_000);
  if (diff === 0) return { text: 'D-DAY', today: true };
  return { text: diff > 0 ? `D-${diff}` : `D+${-diff}`, today: false };
}

function opponentName(match) {
  if (match.opponent_name) return match.opponent_name;
  const title = String(match.title || '').replace(/^vs\s*/i, '').trim();
  return title || '상대 팀';
}

const VOTE_CHOICES = [
  { status: 'going', label: '참석', tone: 'ok', iconName: 'check' },
  { status: 'late', label: '지각', tone: 'warn', iconName: 'clock' },
  { status: 'maybe', label: '미정', tone: 'muted', iconName: 'help' },
  { status: 'declined', label: '불참', tone: 'bad', iconName: 'x' },
];

function askLateMinutes(match, current, onChange) {
  const options = [5, 10, 15, 20, 30, 45, 60];
  const sheet = openSheet({
    title: '몇 분 늦나요?',
    subtitle: '지각 시간은 팀원에게 함께 표시됩니다.',
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h(
            'div',
            { class: 'eta-grid', style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' } },
            ...options.map((minutes) =>
              h(
                'button',
                {
                  class: `btn ${current === minutes ? 'btn-primary' : 'btn-ghost'}`,
                  type: 'button',
                  style: { minHeight: '46px' },
                  onclick: async () => {
                    try {
                      await matchesApi.setRsvp(match.id, 'late', minutes);
                      rsvpCache.delete(match.id);
                      toast(`지각 ${minutes}분으로 투표했습니다.`, { kind: 'ok' });
                      sheet.close();
                      onChange?.();
                    } catch (error) {
                      toast(error.message, { kind: 'error', ms: 4000 });
                    }
                  },
                },
                `${minutes}분`,
              ),
            ),
          ),
          h('p', { class: 'hint-box' }, '마감 전에는 언제든 다시 눌러 바꿀 수 있습니다.'),
        ),
      );
    },
  });
}

function voteControl(match, rows, onChange) {
  const mine = myRow(rows);
  const closed = isClosed(match);

  const buttons = VOTE_CHOICES.map((choice) => {
    const active = mine?.status === choice.status;
    const label =
      choice.status === 'late' && active && mine?.late_eta_min
        ? `지각 ${mine.late_eta_min}분`
        : choice.label;
    return h(
      'button',
      {
        class: `vote-btn vote-${choice.tone}${active ? ' is-active' : ''}`,
        type: 'button',
        disabled: closed || null,
        onclick: async () => {
          if (closed) return;
          if (choice.status === 'late') {
            askLateMinutes(match, mine?.status === 'late' ? mine.late_eta_min : null, onChange);
            return;
          }
          if (active) return;
          try {
            await matchesApi.setRsvp(match.id, choice.status, null);
            rsvpCache.delete(match.id);
            toast(`${choice.label}으로 투표했습니다.`, { kind: 'ok' });
            onChange?.();
          } catch (error) {
            toast(error.message, { kind: 'error', ms: 4000 });
          }
        },
      },
      icon(choice.iconName, { size: 16 }),
      label,
    );
  });

  return h(
    'div',
    { class: 'vote-block', style: { display: 'flex', flexDirection: 'column', gap: '9px' } },
    h('div', { class: 'vote-seg' }, ...buttons),
    h(
      'p',
      { class: 'vote-note' },
      closed
        ? '투표가 마감되었습니다.'
        : mine
          ? h('span', null, '내 투표 ', h('b', null, fmt.lateText(mine.status, mine.late_eta_min)), ` · ${fmt.deadlineState(match.rsvp_deadline_at).text}`)
          : '아직 투표하지 않았습니다.',
    ),
  );
}

function attendanceBlock(rows, onOpen) {
  const c = counts(rows);
  const total = c.going + c.late + c.maybe + c.declined;
  if (!total) {
    return h('p', { class: 'hint-box' }, '아직 투표한 팀원이 없습니다. 먼저 참석 여부를 남겨 보세요.');
  }
  const pct = (value) => `${Math.round((value / total) * 100)}%`;
  return h(
    'div',
    { class: 'attend' },
    h(
      'div',
      { class: 'attend-bar' },
      c.going ? h('span', { class: 'attend-seg ok', style: { width: pct(c.going) } }) : null,
      c.late ? h('span', { class: 'attend-seg warn', style: { width: pct(c.late) } }) : null,
      c.maybe ? h('span', { class: 'attend-seg muted', style: { width: pct(c.maybe) } }) : null,
      c.declined ? h('span', { class: 'attend-seg bad', style: { width: pct(c.declined) } }) : null,
    ),
    onOpen
      ? h(
          'button',
          { class: 'attend-foot', type: 'button', onclick: onOpen },
          h(
            'span',
            { class: 'row', style: { gap: '8px' } },
            avatarStack(attending(rows), { max: 4 }),
            h(
              'span',
              { class: 'attend-figure' },
              h('b', null, String(c.going + c.late)),
              h('span', { class: 'attend-figure-label' }, '명 참석'),
              h('span', { class: 'attend-figure-total' }, `/ ${total}명`),
            ),
          ),
          icon('chevron', { size: 14, className: 'chev' }),
        )
      : null,
    h(
      'div',
      { class: 'attend-legend' },
      h('span', null, h('i', { class: 'legend-dot ok' }), `참석 ${c.going}`),
      c.late ? h('span', null, h('i', { class: 'legend-dot warn' }), `지각 ${c.late}`) : null,
      h('span', null, h('i', { class: 'legend-dot muted' }), `미정 ${c.maybe}`),
      h('span', null, h('i', { class: 'legend-dot bad' }), `불참 ${c.declined}`),
    ),
  );
}

/**
 * 0043: 운영진용 — 가입 전 팀원(계정 없음)의 참석 상태를 대신 체크하는 카드.
 *   · 이름을 누르면 참석/지각/미정/불참/미응답(지우기)을 고르는 시트가 열린다.
 *   · 저장은 matchPreMemberRsvps.save(운영진 RLS + 같은 팀 guard 트리거).
 *   · 일반 팀원에게는 이 카드를 그리지 않는다 — 읽기 전용 현황은 합산 인원과 투표 현황 목록이다.
 *   · 티어는 이 카드에 그리지 않는다(0040).
 */
function preMemberAttendanceCard(match, preMembers, preRsvps, { onChanged } = {}) {
  const list = preMemberChecklist(preMembers, preRsvps, state.members);
  if (!list.length) return null;
  const answered = list.filter((item) => item.status).map((item) => ({ status: item.status, is_pre_member: true }));
  const summary = describePreRsvpCounts(answered) || '아직 체크한 팀원이 없습니다';
  const saving = new Set();

  const openStatusSheet = (item) => {
    const sheet = openSheet({
      title: `${item.name} 참석 상태`,
      subtitle: '가입 전 팀원 — 운영진이 대신 체크합니다.',
      render: (body) => {
        body.appendChild(
          h(
            'div',
            { class: 'stack' },
            h(
              'div',
              { class: 'vote-seg' },
              ...VOTE_CHOICES.map((choice) =>
                h(
                  'button',
                  {
                    class: `vote-btn vote-${choice.tone}${item.status === choice.status ? ' is-active' : ''}`,
                    type: 'button',
                    onclick: async (event) => {
                      const target = event.currentTarget;
                      if (saving.has(item.preMemberId)) return;
                      saving.add(item.preMemberId);
                      target.disabled = true;
                      try {
                        await matchPreMemberRsvps.save(match.id, item.preMemberId, choice.status);
                        preRsvpCache.delete(match.id);
                        toast(`${item.name}님을 ${choice.label}으로 체크했습니다.`, { kind: 'ok' });
                        sheet.close();
                        onChanged?.();
                      } catch (error) {
                        saving.delete(item.preMemberId);
                        target.disabled = false;
                        toast(error.message, { kind: 'error', ms: 4200 });
                      }
                    },
                  },
                  icon(choice.iconName, { size: 16 }),
                  choice.label,
                ),
              ),
            ),
            item.status
              ? button('미응답으로 지우기', {
                  kind: 'ghost',
                  block: true,
                  iconName: 'x',
                  onClick: async () => {
                    if (saving.has(item.preMemberId)) return;
                    saving.add(item.preMemberId);
                    try {
                      await matchPreMemberRsvps.clear(match.id, item.preMemberId);
                      preRsvpCache.delete(match.id);
                      toast(`${item.name}님의 체크를 지웠습니다.`, { kind: 'ok' });
                      sheet.close();
                      onChanged?.();
                    } catch (error) {
                      saving.delete(item.preMemberId);
                      toast(error.message, { kind: 'error', ms: 4200 });
                    }
                  },
                })
              : null,
            h(
              'p',
              { class: 'hint-box' },
              '가입 전 팀원의 참석 체크는 자체전 팀 배정(티어 포함)과 참석 인원 합산에 바로 반영됩니다.',
            ),
          ),
        );
      },
    });
  };

  return card(
    h(
      'div',
      { class: 'card-head' },
      h('h3', { class: 'card-title' }, '가입 전 팀원 참석'),
      h('span', { class: 'card-sub' }, `${list.length}명`),
    ),
    h('p', { class: 'field-hint' }, `${summary}. 이름을 누르면 참석 상태를 바꿀 수 있습니다.`),
    h(
      'div',
      { class: 'list premem-rsvp-list' },
      ...list.map((item) =>
        h(
          'button',
          {
            class: 'member-row premem-rsvp-row',
            type: 'button',
            dataset: { preMember: item.preMemberId },
            onclick: () => openStatusSheet(item),
          },
          personAvatar(item.preMember, { size: 34 }),
          h(
            'div',
            { class: 'member-main' },
            h('span', { class: 'member-name' }, item.name),
            h(
              'span',
              { class: 'member-meta' },
              [item.position || '포지션 미지정', item.rsvp ? '운영진 체크' : '미응답'].join(' · '),
            ),
          ),
          badge(
            item.status ? fmt.lateText(item.status, null) : '미응답',
            item.status ? fmt.RSVP_TONE[item.status] || 'muted' : 'muted',
          ),
          icon('chevron', { size: 16, className: 'chev' }),
        ),
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// Hero card
// ---------------------------------------------------------------------------

function heroAttendance(rows, onOpen) {
  const c = counts(rows);
  const total = c.going + c.late + c.maybe + c.declined;
  if (!total) {
    return h(
      'div',
      { class: 'hero-attend' },
      h('span', null, '아직 투표한 팀원이 없습니다'),
    );
  }
  return h(
    'div',
    { class: 'hero-attend' },
    h('div', { class: 'avs' }, avatarStack(attending(rows), { max: 5, size: 23 })),
    h('span', null, h('b', null, String(c.going + c.late)), `/${total}명 참석`),
    onOpen
      ? h(
          'button',
          { class: 'lk', type: 'button', onclick: onOpen },
          c.maybe ? `미정 ${c.maybe}` : '투표 현황',
          icon('chevron', { size: 11 }),
        )
      : null,
  );
}

/**
 * 다음 경기 히어로 — v3: 구장 사진 위에 D-day·시간·장소·투표만.
 * 사진이 없는 구장은 우리가 그린 코트 그림(기본 이미지)을 깔고 배지를 단다.
 * 장소 알약은 오른쪽 아래에서 시간 숫자와 같은 바닥선에 앉는다(margin-bottom:6px).
 */
function heroCard(
  match,
  team,
  { rows = [], venue = null, onEdit = null, onVote = null, onOpen = null, onShare = null, myBadge = null } = {},
) {
  const d = dday(match.kickoff_at);
  const dl = fmt.deadlineState(match.rsvp_deadline_at);
  const photo = venue?.primary_photo ? venuesApi.photoUrl(venue.primary_photo) : null;
  const venueName = match.pitch_name || venue?.name || '구장 미정';
  return h(
    'section',
    { class: 'hero hero-v3' },
    h(
      'div',
      { class: 'hero-photo' },
      photo
        ? h('img', { src: photo, alt: `${venueName} 구장 사진`, loading: 'lazy' })
        : courtVisual({ mode: venue?.mode || team.mode, is_indoor: match.is_indoor ?? venue?.is_indoor }),
    ),
    h('div', { class: 'hero-shade' }),
    h(
      'div',
      { class: 'hero-inner' },
      h(
        'div',
        { class: 'hero-top' },
        match.status === 'live'
          ? h('span', { class: 'badge badge-live' }, 'LIVE')
          : h('span', { class: `dday${d.today ? ' is-today' : ''}` }, d.text),
        myBadge ? h('span', { class: 'hero-mine' }, icon('sparkles', { size: 12 }), myBadge) : null,
        h('span', { class: 'hero-kind' }, matchTypeLabel(match)),
        h(
          'span',
          { class: 'hero-deadline' },
          dl.closed ? '투표 마감' : [icon('clock', { size: 12 }), dl.text],
        ),
        onShare
          ? h(
              'button',
              { class: 'hero-edit', type: 'button', 'aria-label': '경기 공유', onclick: onShare },
              icon('share', { size: 14 }),
            )
          : null,
        onEdit
          ? h(
              'button',
              { class: 'hero-edit', type: 'button', 'aria-label': '경기 수정', onclick: onEdit },
              icon('edit', { size: 14 }),
            )
          : null,
      ),
      h(
        'div',
        { class: 'hero-body' },
        h(
          'div',
          { class: 'hero-hmain', dataset: { audit: 'hero-row' } },
          h(
            'div',
            null,
            h('div', { class: 'hero-dt' }, fmt.formatMonthDay(match.kickoff_at)),
            h('div', { class: 'hero-time' }, fmt.formatClock(match.kickoff_at)),
          ),
          h(
            'div',
            { class: 'hero-venue', title: venueName },
            icon('pin', { size: 13 }),
            h('span', null, venueName),
          ),
        ),
        voteControl(match, rows, onVote),
        heroAttendance(rows, onOpen),
      ),
    ),
  );
}

/** v3 빠른 실행 3칸 — 경기 만들기 · 워치 올리기 · 팀 초대. */
function quickDock(ctx) {
  const go = (hash) => {
    window.location.hash = hash;
  };
  const tile = (iconName) => h('span', { class: 'tile' }, icon(iconName, { size: 21 }));
  return h(
    'div',
    { class: 'v3-dock' },
    h(
      'button',
      {
        type: 'button',
        onclick: () => (canManage() ? openCreateMatch(ctx) : toast('경기 만들기는 운영진만 할 수 있습니다.')),
      },
      tile('calendar'),
      '경기 만들기',
    ),
    h('button', { type: 'button', onclick: () => openWatchUpload(ctx) }, tile('share'), '워치 올리기'),
    h('button', { type: 'button', onclick: () => go('#/team') }, tile('users'), '팀 초대'),
  );
}

/** v3 한 줄 지난 경기 — 왼쪽 날짜(+종류), 오른쪽 뛴 거리. 두 블록 높이 36px. */
function lastMatchCard(match, summary, onOpen) {
  const kind = `${matchTypeLabel(match)} · ${match.quarter_count}쿼터`;
  return h(
    'div',
    { class: 'v3-lmg' },
    h(
      'div',
      { class: 'r1' },
      h('div', { class: 'tt' }, h('u'), '지난 경기'),
      h('button', { class: 'go', type: 'button', onclick: onOpen }, '자세히 보기', icon('chevron', { size: 11 })),
    ),
    h(
      'div',
      { class: 'r2', dataset: { audit: 'lmg-row' } },
      h('div', { class: 'dt' }, fmt.formatMonthDay(match.kickoff_at), h('span', null, kind)),
      h(
        'div',
        { class: 'km' },
        h('b', null, summary ? fmt.formatNumber(summary.distance_m / 1000, 1) : '—', summary ? h('i', null, 'km') : null),
        h('span', null, '뛴 거리'),
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// Lineup board — 플랩풋볼식 조끼 팀 + "경기 시작 10분 전 공개"
// ---------------------------------------------------------------------------
//
// 플랩풋볼은 매치 시작 60분 전에 팀을 정해 조끼 색(초록·빨강·파랑)과 내 팀을
// 보여 주고, 쿼터·키퍼 순서를 함께 공개한다. JOKBAL.L은 우리 팀 로테이션이라
// **쿼터 = 조끼 팀**으로 읽고, 공개 시점만 경기 10분 전으로 잡았다. 그 전에는
// 일반 팀원에게 실제 명단 대신 잠금 카드(공개 시각 + 살아 있는 카운트다운)를
// 보여 주고, 운영진은 미리 보고 고칠 수 있다(0022가 서버 쪽도 막아 준다).

const POSITION_RANK = { GK: 0, DF: 1, MF: 2, FW: 3 };

function positionRank(value) {
  return POSITION_RANK[normalizePosition(value)] ?? 4;
}

/** 잠금 카드: 일반 팀원이 경기 10분 전까지 보는 화면. 1초마다 남은 시간이 줄고,
 *  0이 되면 화면을 다시 그려 실제 라인업으로 바꾼다. */
function lockedLineupCard({ match, rows, showTitle = true, reveal, onReveal }) {
  const going = attending(rows);
  const holder = h('div', { class: 'card lineup is-locked' });
  const clock = h('b', { class: 'lu-timer-value', role: 'timer' }, countdownText(reveal.remainingMs));
  const revealText = reveal.revealAt ? fmt.formatClock(reveal.revealAt) : '경기 시작 10분 전';

  holder.append(
    ...[
      showTitle
        ? h(
            'div',
            { class: 'lineup-top' },
            h('h3', { class: 'card-title' }, '라인업'),
            h(
              'span',
              { class: 'card-sub' },
              `${match.quarter_count}쿼터 · ${PER_SIDE[match.mode] || 5}:${PER_SIDE[match.mode] || 5}`,
            ),
          )
        : null,
      h(
        'div',
        { class: 'lu-lock' },
        h('div', { class: 'lu-lock-top' }, h('span', { class: 'lu-lock-icon' }, icon('lock', { size: 17 })), '경기 10분 전 공개'),
        h('p', { class: 'lu-lock-title' }, '라인업은 경기 시작 10분 전에 공개됩니다'),
        h(
          'p',
          { class: 'lu-lock-sub' },
          h('b', null, revealText),
          ' 공개 · 경기 ',
          fmt.formatClock(match.kickoff_at),
        ),
        h('div', { class: 'lu-timer' }, h('span', { class: 'lu-timer-label' }, '공개까지'), clock, h('span', { class: 'lu-timer-unit' }, '남음')),
        h(
          'div',
          { class: 'lu-lock-meta' },
          `${going.length}명 참석 · ${match.quarter_count}쿼터 · ${PER_SIDE[match.mode] || 5}:${PER_SIDE[match.mode] || 5}`,
        ),
      ),
    ].filter(Boolean),
  );

  const timerId = setInterval(() => {
    if (!holder.isConnected) {
      clearInterval(timerId);
      return;
    }
    const left = reveal.revealAt - Date.now();
    if (left <= 0) {
      clearInterval(timerId);
      if (onReveal) onReveal();
      return;
    }
    clock.textContent = countdownText(left);
  }, 1000);

  return holder;
}

/** 운영진 배너: "팀원에게는 10분 전(HH:MM) 공개" + (0022) 지금 공개 토글. */
function lineupRevealBanner({ match, reveal, onChanged }) {
  if (!canManage()) return null;
  // 시작했거나 끝난 경기에는 공개 시점을 안내할 이유가 없다.
  if (match.status !== 'scheduled' || (reveal.kickoffMs && Date.now() >= reveal.kickoffMs)) return null;
  const open = reveal.manual;
  const at = reveal.revealAt ? fmt.formatClock(reveal.revealAt) : null;
  return h(
    'div',
    { class: `lu-banner${open ? ' is-open' : ''}` },
    icon(open ? 'check' : 'clock', { size: 15 }),
    h(
      'span',
      { class: 'lu-banner-text' },
      open
        ? [h('b', null, '팀원에게 공개됨'), ' · 지금 바로 보입니다']
        : at
          ? [h('b', null, '팀원에게는'), ` 10분 전(${at}) 공개`]
          : [h('b', null, '팀원에게는'), ' 경기 시작 10분 전 공개'],
    ),
    h(
      'button',
      {
        class: 'lu-banner-btn',
        type: 'button',
        onclick: async (event) => {
          const target = event.currentTarget;
          target.disabled = true;
          const next = open ? 'auto' : 'now';
          try {
            await matchesApi.revealLineup(match.id, next);
            toast(next === 'now' ? '지금 공개했습니다. 팀원에게 바로 보입니다.' : '경기 10분 전 자동 공개로 되돌렸습니다.', {
              kind: 'ok',
              ms: 3600,
            });
            onChanged?.(next);
          } catch (error) {
            toast(error.message, { kind: 'error', ms: 4400 });
          } finally {
            target.disabled = false;
          }
        },
      },
      open ? '자동으로' : '지금 공개',
    ),
  );
}

export function lineupCard({ match, rows, saved, onSaved, onReveal, showTitle = true }) {
  const names = memberMap();
  const nameOf = (userId) => names.get(userId)?.display_name || '팀원';
  const rsvpById = new Map((rows || []).map((row) => [row.user_id, row]));
  let draft = null;
  let quarter = 1;
  let balanceOpen = false;
  let revealMode = match.lineup_reveal_mode || 'auto';
  let revealedAt = match.lineup_revealed_at || null;

  const revealState = () =>
    lineupReveal({
      kickoffAt: match.kickoff_at,
      canManage: canManage(),
      revealMode,
      revealedAt,
    });

  const first = revealState();
  if (first.locked) {
    return lockedLineupCard({ match, rows, showTitle, reveal: first, onReveal: onReveal || onSaved });
  }

  const holder = h('div', { class: 'card lineup' });

  function quarterRows() {
    const source = draft || saved || [];
    return source.filter((row) => Number(row.quarter) === quarter);
  }

  function draw() {
    const manager = canManage();
    const going = attending(rows);
    const placed = quarterRows();
    const source = draft || saved || [];
    const teams = lineupTeams(source, match.quarter_count);
    const tabs = h(
      'div',
      { class: 'lu-quarters', role: 'tablist', 'aria-label': '쿼터' },
      ...teams.map((team) =>
        h(
          'button',
          {
            class: `lu-q${quarter === team.quarter ? ' is-active' : ''}`,
            type: 'button',
            role: 'tab',
            'aria-selected': quarter === team.quarter ? 'true' : 'false',
            style: `--bib:${team.tone.color};--bib-soft:${team.tone.soft};--bib-ink:${team.tone.ink}`,
            onclick: () => {
              quarter = team.quarter;
              draw();
            },
          },
          h('i', { class: 'lu-q-dot' }),
          h('b', null, `${team.quarter}Q`),
          h('span', null, `${team.count}명`),
        ),
      ),
    );

    const bench = benchPlayers(going, placed);
    const meId = state.profile?.id || null;

    /** 플랩풋볼식 명단 행: 아바타 · 이름 · 포지션 알약 · 나 배지. */
    const rosterRows = (list) => {
      const ordered = [...list].sort(
        (a, b) =>
          positionRank(a.position) - positionRank(b.position) ||
          nameOf(a.user_id).localeCompare(nameOf(b.user_id), 'ko'),
      );
      return h(
        'div',
        { class: 'lu-roster' },
        ...ordered.map((row) => {
          const person = rsvpById.get(row.user_id);
          const position = normalizePosition(row.position);
          return h(
            'div',
            { class: `lu-row${row.user_id === meId ? ' is-me' : ''}` },
            personAvatar(person || { display_name: nameOf(row.user_id) }, { size: 28 }),
            h(
              'span',
              { class: 'lu-name' },
              person?.display_name || nameOf(row.user_id),
              row.user_id === meId ? h('em', { class: 'lu-me' }, '나') : null,
            ),
            position
              ? h('span', { class: `lu-pos pos-${position.toLowerCase()}` }, position)
              : h('span', { class: 'lu-pos is-none' }, '포지션 미정'),
            row.is_starter ? h('span', { class: 'lu-tag' }, '선발') : null,
          );
        }),
      );
    };

    const benchLine = (list) =>
      h(
        'div',
        { class: 'lu-bench' },
        h('span', { class: 'lu-bench-label' }, '대기'),
        ...list.slice(0, 4).map((row) => h('span', { class: 'lu-bench-name' }, row.display_name || nameOf(row.user_id))),
        list.length > 4 ? h('span', { class: 'lu-bench-more' }, `+${list.length - 4}`) : null,
      );

    /** 내 조끼 색 — 플랩의 '내 팀 색·등번호 확인'을 우리 쿼터 문법으로. */
    const mineBanner = () => {
      if (!meId) return null;
      const mine = myQuarters(source, meId);
      if (!mine.length) {
        if (!going.some((row) => row.user_id === meId)) return null;
        return h(
          'div',
          { class: 'lu-mine is-bench' },
          icon('users', { size: 15 }),
          h('span', null, '이번 라인업에는 들어가지 않았어요'),
          h('b', null, '대기'),
        );
      }
      const tones = mine.map((value) => bibToneForQuarter(value));
      const toneText = [...new Set(tones.map((tone) => tone.name))].join('·');
      return h(
        'div',
        { class: 'lu-mine' },
        h('span', { class: 'lu-mine-dots' }, ...tones.map((tone) => h('i', { style: `background:${tone.color}` }))),
        h('b', null, `내 조끼 ${toneText}`),
        h('span', { class: 'lu-mine-when' }, `${mine.map((value) => `${value}Q`).join(' · ')} 출전`),
      );
    };

    /** 출전 균형 표 — 선수 × 쿼터. 플랩의 로테이션 확인을 한 눈에. */
    const balanceGrid = () => {
      const grid = rotationGrid(source, match.quarter_count);
      if (!grid.players.length || grid.quarters.length < 2) return null;
      return h(
        'div',
        { class: `lu-bal${balanceOpen ? ' is-open' : ''}` },
        h(
          'button',
          {
            class: 'lu-bal-toggle',
            type: 'button',
            'aria-expanded': balanceOpen ? 'true' : 'false',
            onclick: () => {
              balanceOpen = !balanceOpen;
              draw();
            },
          },
          h('span', null, '쿼터별 출전'),
          h('span', { class: 'lu-bal-hint' }, `${grid.players.length}명 · ${grid.quarters.length}쿼터`),
          icon('chevronDown', { size: 14 }),
        ),
        balanceOpen
          ? h(
              'div',
              { class: 'lu-bal-body' },
              h(
                'div',
                { class: 'lu-bal-head' },
                h('span', null, '선수'),
                ...grid.quarters.map((value) =>
                  h('i', { style: `--bib:${bibToneForQuarter(value).color}` }, `${value}Q`),
                ),
                h('b', null, '출전'),
              ),
              ...grid.players.map((player) =>
                h(
                  'div',
                  { class: `lu-bal-row${player.user_id === meId ? ' is-me' : ''}` },
                  h('span', null, nameOf(player.user_id), player.user_id === meId ? h('em', { class: 'lu-me' }, '나') : null),
                  ...player.cells.map((on, index) =>
                    h('i', {
                      class: `lu-bal-cell${on ? ' is-on' : ''}`,
                      style: `--bib:${bibToneForQuarter(index + 1).color}`,
                    }),
                  ),
                  h('b', { class: 'lu-bal-count' }, `${player.played}/${grid.quarters.length}`),
                ),
              ),
            )
          : null,
      );
    };

    /** 참석·지각 인원으로 초안을 만든다(전술판 위 버튼과 아래 버튼이 같이 쓴다). */
    function runAuto() {
      draft = draftLineup({
        quarterCount: match.quarter_count,
        perSide: PER_SIDE[match.mode] || 5,
        players: going.map((row) => ({
          user_id: row.user_id,
          position: names.get(row.user_id)?.position || null,
        })),
      });
      quarter = 1;
      draw();
    }

    const parts = [
      showTitle
        ? h(
            'div',
            { class: 'lineup-top' },
            h('h3', { class: 'card-title' }, '라인업'),
            h(
              'span',
              { class: 'card-sub' },
              `${match.quarter_count}쿼터 · ${PER_SIDE[match.mode] || 5}:${PER_SIDE[match.mode] || 5}`,
            ),
          )
        : null,
      lineupRevealBanner({
        match,
        reveal: revealState(),
        onChanged: (next) => {
          revealMode = next;
          revealedAt = next === 'now' ? new Date().toISOString() : null;
          draw();
        },
      }),
      tabs,
      pitchBoard({
        rows: placed,
        nameOf,
        mode: match.mode,
        empty: {
          // 라인업이 비어도 전술판은 그대로 그린다. 운영진은 피치 위에서 바로 배분한다.
          title: '라인업이 아직 없어요',
          body: manager
            ? going.length
              ? `참석·지각 ${going.length}명으로 포지션을 나눠 배치해요.`
              : '참석·지각으로 투표한 팀원이 있어야 만들 수 있어요.'
            : '운영진이 라인업을 짜면 여기에 표시돼요.',
          action: manager && going.length ? { label: draft ? '다시 배분' : '자동 배분', onClick: runAuto } : null,
        },
      }),
    ];

    if (placed.length) {
      parts.push(
        h(
          'div',
          { class: 'lu-sec' },
          h(
            'div',
            { class: 'lu-sec-head' },
            h('span', { class: 'lu-sec-title' }, `${quarter}Q 명단`),
            h(
              'span',
              { class: 'lu-sec-meta' },
              `${placed.length}명 출전${bench.length ? ` · 대기 ${bench.length}명` : ''}`,
            ),
          ),
          rosterRows(placed),
        ),
      );
      if (bench.length) parts.push(benchLine(bench));
    }

    parts.push(mineBanner(), balanceGrid());

    if (draft) {
      parts.push(h('p', { class: 'hint-box' }, `초안 ${draft.length}개 배치 — 저장하면 기존 라인업을 대체합니다.`));
    }

    if (manager) {
      // 빈 라인업의 '자동 배분'은 전술판 위 버튼이 맡는다. 여기에는 초안이 있을 때만
      // 저장(또는 이미 짜인 라인업을 다시 배분) 버튼을 둔다.
      const actions = [];
      if (draft) {
        actions.push(
          button('다시 배분', { kind: 'ghost', iconName: 'sparkles', onClick: runAuto }),
          button('라인업 저장', {
            iconName: 'check',
            onClick: async (event) => {
              const target = event.currentTarget;
              target.disabled = true;
              try {
                const savedCount = await matchesApi.saveLineup(match.id, draft);
                toast(`${savedCount}개 배치를 저장했습니다.`, { kind: 'ok' });
                draft = null;
                onSaved?.();
              } catch (error) {
                toast(error.message, { kind: 'error', ms: 4200 });
              } finally {
                target.disabled = false;
              }
            },
          }),
        );
      } else if (placed.length) {
        actions.push(button('다시 배분', { kind: 'ghost', iconName: 'sparkles', onClick: runAuto }));
      }
      if (actions.length) parts.push(h('div', { class: 'lineup-actions' }, ...actions));
    }

    holder.replaceChildren(...parts.filter(Boolean));
  }

  draw();
  return holder;
}

// ---------------------------------------------------------------------------
// Match detail sheet
// ---------------------------------------------------------------------------

function infoRow(label, value) {
  return h(
    'div',
    { class: 'info-row' },
    h('span', { class: 'info-label' }, label),
    h('span', { class: 'info-value' }, value),
  );
}

function summaryLine(iconName, text) {
  return h(
    'div',
    { class: 'match-summary-line' },
    icon(iconName, { size: 16 }),
    h('span', null, text),
  );
}

/**
 * 경기 상세 맨 위의 요약 카드 — 핏치처럼 1px 그린 테두리 하나로 감싸고,
 * 팀·D-day·일시·장소·방식을 테이블 없이 아이콘 + 한 줄로 보여 준다.
 */
function matchSummaryCard(match) {
  const d = dday(match.kickoff_at);
  const practice = match.kind === 'practice';
  const scrimmage = isScrimmage(match);
  const team = currentTeam();
  const matchup = practice
    ? '자체 연습'
    : scrimmage
      ? `${team?.name || '우리 팀'} 자체전`
      : `${team?.name || '우리 팀'} vs ${opponentName(match)}`;
  return h(
    'div',
    { class: 'match-summary' },
    h(
      'div',
      { class: 'match-summary-top' },
      h('span', { class: 'match-summary-kind' }, matchTypeLabel(match)),
      h(
        'span',
        { class: `match-summary-dday${d.today ? ' is-today' : ''}${match.status !== 'scheduled' ? ' is-past' : ''}` },
        match.status !== 'scheduled' ? (match.status === 'canceled' ? '취소' : '지난 경기') : d.text,
      ),
    ),
    h('h3', { class: 'match-summary-title' }, matchup),
    h(
      'div',
      { class: 'match-summary-lines' },
      summaryLine('calendar', fmt.formatKickoff(match.kickoff_at)),
      summaryLine('pin', match.pitch_name || '구장 미정'),
      summaryLine(
        'flag',
        `${match.quarter_count}쿼터 × ${match.quarter_minutes}분 · ${match.is_indoor ? '실내' : '야외 GPS'}`,
      ),
    ),
  );
}

/**
 * 경기 하나를 공유한다 — 카톡 공유 카드(키가 있을 때) → Web Share → 링크 복사.
 * 카드에는 `?match={id}`(참석 투표 딥링크)와 카카오맵 길찾기 두 링크가 함께 들어간다.
 * 구장 좌표가 없으면 이름으로 검색하는 길찾기 링크를 쓴다.
 */
async function shareMatchCard(match) {
  const team = currentTeam();
  let venue = null;
  if (match.venue_id) {
    try {
      venue = await venuesApi.get(match.venue_id);
    } catch {
      venue = null;
    }
  }
  const payload = {
    match,
    teamName: team?.name || '',
    shareUrl: matchShareUrl(appBaseUrl(window.location.href), match.id),
    mapUrl: directionsUrl(venue, match.pitch_name),
  };
  const result = await shareMatchAction(payload, { kakaoKey: KAKAO_JS_KEY });
  if (result.channel === 'copy') {
    toast('참석 투표·길찾기 링크를 복사했습니다. 카톡 방에 붙여 넣으세요.', { kind: 'ok', ms: 4200 });
  } else if (result.channel === 'failed') {
    toast(`공유 창을 열지 못했습니다. 이 링크를 복사해 쓰세요: ${payload.shareUrl}`, { kind: 'error', ms: 6000 });
  } else if (result.channel === 'kakao' || result.channel === 'share') {
    toast('공유 창을 열었습니다.', { kind: 'ok' });
  }
}

export async function openMatchSheet(match, ctx) {
  const sheet = openSheet({
    title: match.title,
    subtitle: fmt.formatKickoff(match.kickoff_at),
    render: async (body) => {
      async function draw() {
        mount(body, spinner('경기 정보를 불러오는 중…'));
        const manager = canManage();
        const [rsvps, preRsvps, lineups, scrimmageSummary] = await Promise.all([
          loadRsvps(match.id, true),
          loadPreRsvps(match.id, true),
          matchesApi.lineups(match.id),
          // 0040: 일반 팀원에게는 남의 개인 티어가 NULL로 내려온다 — 팀 비율·평균·밸런스는
          // 서버 집계(scrimmage_team_summary)로 그린다. 운영진·자체전이 아니면 부르지 않는다.
          !manager && isScrimmage(match) && match.scrimmage_teams
            ? matchesApi.scrimmageSummary(match.id).catch(() => null)
            : Promise.resolve(null),
        ]);
        // 0043: 가입 팀원 투표 + 가입 전 팀원 투표(운영진 대리 체크)를 합산한다.
        // 활동 중인 팀원 계정에 이미 연결된 가입 전 명단 행은 중복이므로 빠진다.
        const attendance = combineRsvpRows(rsvps, preRsvps, state.members);
        // 운영진에게는 가입 전 팀원 명단(체크 대상)도 읽는다. 0043 이전 서버면 available()이 false라
        // 카드를 숨기고, 0032가 없으면 빈 목록이 된다.
        let preMembers = [];
        const team = currentTeam();
        if (manager && team?.id && matchPreMemberRsvps.available()) {
          try {
            preMembers = (await teamPreMembers.list(team.id)) || [];
          } catch {
            preMembers = [];
          }
          if (!preMembers.length && preRsvps.length) {
            preMembers = preRsvps.map((row) => ({
              id: row.pre_member_id,
              name: row.name,
              position: row.position,
              linked_user_id: row.linked_user_id,
            }));
          }
        }
        const closed = isClosed(match);
        const rows = [...attendance].sort((a, b) => {
          const order = { going: 0, late: 1, maybe: 2, declined: 3, no_response: 4 };
          return (order[a.status] ?? 5) - (order[b.status] ?? 5);
        });

        mount(
          body,
          h(
            'div',
            { class: 'stack' },
            matchSummaryCard(match),
            // 공유: 참석 투표 딥링크(?match=)와 구장 길찾기를 함께 보낸다. 카톡 SDK가
            // 없으면 Web Share/링크 복사로 넘어간다(lib/share.js).
            h(
              'div',
              { class: 'match-share' },
              button('카톡으로 공유', {
                kind: 'ghost',
                block: true,
                iconName: 'share',
                onClick: () => void shareMatchCard(match),
              }),
              h('p', { class: 'field-hint' }, '참석 투표 링크와 구장 길찾기를 함께 보냅니다. 카톡이 없으면 공유·복사로 넘어갑니다.'),
            ),
            // 구장 카드: 주소·길찾기·현장 팁·사진. 구장이 연결되지 않은 예전 경기는
            // 이름만 보여 주고 '전국 구장에서 찾기'로 연결한다(0020).
            venueCard(match, {
              onChanged: () => {
                void draw();
                void ctx.render();
              },
              canLink: manager,
            }),
            lineupCard({ match, rows: rsvps, saved: lineups || [], onSaved: draw }),
            card(
              h('h3', { class: 'card-title' }, '내 투표'),
              voteControl(match, rsvps, draw),
              attendanceBlock(attendance),
            ),
            manager && preMembers.length
              ? preMemberAttendanceCard(match, preMembers, preRsvps, {
                  onChanged: () => {
                    draw();
                    void ctx.render();
                  },
                })
              : null,
            quarterCard(match, { onChanged: () => draw() }),
            isScrimmage(match)
              ? scrimmageCard(match, rsvps, {
                  onSaved: () => {
                    draw();
                    void ctx.render();
                  },
                  summary: scrimmageSummary,
                  preRows: preRsvps,
                })
              : null,
            // 경기 리뷰(별점 + 한줄 의견, 운영진 전용 토글) · 칭찬 카드(익명 배지 + 내가 받은 칭찬).
            // 둘 다 서버 0031이 없으면 "서버 준비(0031) 후" 안내만 그리고 나머지는 그대로 쓴다.
            matchReviewCard(match),
            matchPraiseCard(match),
            section(
              '투표 현황',
              h('span', { class: 'section-note' }, `${attendance.length}명`),
              h(
                'div',
                { class: 'list' },
                ...(rows.length
                  ? rows.map((row) =>
                      h(
                        'div',
                        { class: 'member-row' },
                        personAvatar(row, { size: 34 }),
                        h(
                          'div',
                          { class: 'member-main' },
                          h(
                            'span',
                            { class: 'member-name' },
                            row.display_name,
                            row.user_id === state.profile?.id ? h('span', { class: 'me-tag' }, '나') : null,
                            row.is_pre_member ? h('span', { class: 'me-badge is-guest' }, '가입 전') : null,
                          ),
                          h(
                            'span',
                            { class: 'member-meta' },
                            [fmt.ROLE_LABEL[row.role] || row.role, row.position].filter(Boolean).join(' · '),
                          ),
                        ),
                        badge(fmt.lateText(row.status, row.late_eta_min), fmt.RSVP_TONE[row.status] || 'muted'),
                      ),
                    )
                  : [h('p', { class: 'muted small pad' }, '아직 투표한 팀원이 없어요.')]),
              ),
            ),
            manager || (manager && match.status === 'scheduled')
              ? h(
                  'div',
                  { class: 'match-admin' },
                  manager && match.status === 'scheduled'
                    ? button(closed ? '투표 마감하고 미응답자 불참 처리' : '투표 마감', {
                        kind: closed ? 'ghost' : 'ghost',
                        block: true,
                        disabled: !closed,
                        iconName: 'lock',
                        onClick: async () => {
                          const ok = await confirmDialog({
                            title: '투표를 지금 마감할까요?',
                            message: '마감하면 응답하지 않은 팀원은 불참으로 기록되고, 이후 투표를 바꿀 수 없습니다.',
                            confirmLabel: '마감',
                          });
                          if (!ok) return;
                          try {
                            const inserted = await matchesApi.finalize(match.id);
                            toast(`마감했습니다. 미응답 ${inserted}명을 불참으로 기록했습니다.`, { kind: 'ok', ms: 4000 });
                            await draw();
                            void ctx.render();
                          } catch (error) {
                            toast(error.message, { kind: 'error', ms: 4200 });
                          }
                        },
                      })
                    : null,
                  manager
                    ? button('경기 수정', {
                        kind: 'ghost',
                        block: true,
                        iconName: 'edit',
                        onClick: () => {
                          sheet.close();
                          openEditMatch(ctx, match);
                        },
                      })
                    : null,
                )
              : null,
          ),
        );
      }
      try {
        await draw();
      } catch (error) {
        mount(
          body,
          h(
            'div',
            { class: 'empty' },
            h('p', { class: 'empty-title' }, '불러오지 못했습니다'),
            h('p', { class: 'empty-body' }, error.message),
          ),
        );
      }
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// Create match
// ---------------------------------------------------------------------------

function nextSaturdayEvening() {
  const now = new Date();
  const kstNow = fmt.kstParts(now);
  const base = new Date(`${kstNow.year}-${kstNow.month}-${kstNow.day}T20:00:00+09:00`);
  const day = new Date(`${kstNow.year}-${kstNow.month}-${kstNow.day}T12:00:00+09:00`).getUTCDay();
  const add = (6 - day + 7) % 7 || 7;
  base.setDate(base.getDate() + add);
  return fmt.toLocalInput(base.toISOString());
}

export function openCreateMatch(ctx) {
  const team = currentTeam();
  let indoor = false;
  let kind = 'match'; // 'match' | 'scrimmage' | 'practice'
  let venueSel = null;

  // 1단 3지선다: 매칭 / 자체전 / 팀 연습 — 예전 2단 세그(종류 + 경기 구분)를 하나로.
  const KINDS = [
    { value: 'match', label: '매칭' },
    { value: 'scrimmage', label: '자체전' },
    { value: 'practice', label: '팀 연습' },
  ];

  const kickoffInput = h('input', {
    class: 'ux-fieldinput ux-fieldinput-dt',
    type: 'datetime-local',
    value: nextSaturdayEvening(),
    'aria-label': '경기 일시',
  });
  const opponentInput = h('input', {
    class: 'ux-fieldinput',
    type: 'text',
    placeholder: '예: 화이트울브스',
    maxlength: 40,
    'aria-label': '상대 팀 이름',
  });

  const seg = h('div', { class: 'v3-seg ux-seg3', role: 'tablist', 'aria-label': '경기 종류' });

  const kickoffRow = h(
    'label',
    { class: 'ux-row ux-fieldrow' },
    h('span', { class: 'ux-label' }, '경기 일시'),
    kickoffInput,
  );
  const opponentRow = h(
    'label',
    { class: 'ux-row ux-fieldrow' },
    h('span', { class: 'ux-label' }, '상대 팀 이름'),
    opponentInput,
  );

  // 구장: 1줄 행 → 누르면 구장 고르기 시트(pickVenue).
  const venueVal = h('span', { class: 'ux-val is-empty' });
  const venueRow = h(
    'button',
    { class: 'ux-row', type: 'button', 'aria-label': '구장 고르기', onclick: () => openVenuePick() },
    h('span', { class: 'ux-label' }, '구장'),
    venueVal,
  );

  function paintVenue() {
    if (!venueSel) {
      venueVal.className = 'ux-val is-empty';
      venueVal.replaceChildren('구장 선택', icon('chevronDown', { size: 16, className: 'ux-chev' }));
      return;
    }
    venueVal.className = 'ux-val';
    venueVal.replaceChildren(
      h('span', { class: 'ux-val-txt' }, venueSel.name || '구장'),
      icon('chevronDown', { size: 16, className: 'ux-chev' }),
    );
  }

  function openVenuePick() {
    pickVenue({
      mode: team.mode,
      initial: venueSel,
      onPick: (venue) => {
        venueSel = venue;
        // 구장이 실내/야외를 알고 있으면 그 값을 따르고 [실내 구장] 스위치는 숨긴다.
        if (typeof venue?.is_indoor === 'boolean') indoor = venue.is_indoor;
        paintVenue();
        syncSummary();
        if (indoorRow) indoorRow.hidden = typeof venue?.is_indoor === 'boolean';
        if (indoorToggle) {
          indoorToggle.classList.toggle('is-on', indoor);
          indoorToggle.setAttribute('aria-checked', String(indoor));
        }
      },
    });
  }

  // 고급 설정(접기): 실내 구장 스위치 + 기본값으로 쓰는 투표 마감·쿼터 안내.
  let indoorRow = null;
  let indoorToggle = null;
  const advSummary = h('span', { class: 'sum' });
  function syncSummary() {
    advSummary.textContent = `투표 마감 48h 전 · ${DEFAULT_QUARTERS}쿼터×${DEFAULT_QUARTER_MINUTES}분 · ${indoor ? '실내' : '야외'}`;
  }

  indoorRow = h(
    'div',
    { class: 'ux-row', hidden: typeof venueSel?.is_indoor === 'boolean' },
    h(
      'div',
      { class: 'ux-row-main' },
      h('span', { class: 'ux-row-title' }, '실내 구장'),
      h('span', { class: 'ux-row-sub' }, 'GPS 없이 시간·심박만 기록합니다.'),
    ),
    (indoorToggle = switchToggle({
      checked: false,
      label: '실내 구장',
      onChange: (next) => {
        indoor = next;
        syncSummary();
      },
    })),
  );
  syncSummary();

  const advBody = [
    indoorRow,
    h(
      'div',
      { class: 'ux-row' },
      h('span', { class: 'ux-label' }, '투표 마감'),
      h('span', { class: 'ux-val' }, '경기 48시간 전 22:00'),
    ),
    h(
      'div',
      { class: 'ux-row' },
      h('span', { class: 'ux-label' }, '쿼터'),
      h('span', { class: 'ux-val' }, `${DEFAULT_QUARTERS}쿼터 × ${DEFAULT_QUARTER_MINUTES}분`),
    ),
  ];
  const advHead = h(
    'button',
    {
      class: 'ux-row ux-adv',
      type: 'button',
      'aria-expanded': 'false',
      onclick: () => {
        const next = advHead.getAttribute('aria-expanded') !== 'true';
        advHead.setAttribute('aria-expanded', next ? 'true' : 'false');
        advBodyEl.hidden = !next;
      },
    },
    h('span', { class: 'ux-label' }, icon('chevronDown', { size: 15, className: 'ux-chev ux-adv-chev' }), '고급 설정'),
    advSummary,
  );
  const advBodyEl = h('div', { class: 'ux-adv-body', hidden: true }, advBody);
  const adv = h('div', { class: 'ux-adv-wrap' }, advHead, advBodyEl);

  const typeHint = h('p', { class: 'ux-cap ux-cap-first' });

  function syncFields() {
    opponentRow.hidden = kind !== 'match';
    typeHint.textContent =
      kind === 'practice'
        ? '팀 연습은 참석 투표와 라인업만 씁니다.'
        : kind === 'scrimmage'
          ? '자체전은 우리 팀을 둘·셋으로 나눠 경기해요. 팀은 경기 상세에서 자동으로 짤 수 있습니다.'
          : '매칭은 상대 팀 이름을 적으면 제목이 자동으로 정해져요.';
  }

  function drawSeg() {
    seg.replaceChildren(
      ...KINDS.map((option) =>
        h(
          'button',
          {
            class: kind === option.value ? 'is-active' : '',
            type: 'button',
            role: 'tab',
            'aria-selected': kind === option.value ? 'true' : 'false',
            onclick: () => {
              if (kind === option.value) return;
              kind = option.value;
              drawSeg();
              syncFields();
            },
          },
          option.label,
        ),
      ),
    );
  }
  drawSeg();
  syncFields();
  paintVenue();

  const createButton = button('경기 만들기', {
    block: true,
    size: 'lg',
    iconName: 'plus',
    onClick: async (event) => {
      const target = event.currentTarget;
      const iso = fmt.fromLocalInput(kickoffInput.value);
      if (!iso) {
        toast('경기 일시를 선택해 주세요.', { kind: 'error' });
        return;
      }
      if (new Date(iso).getTime() < Date.now() - 60_000) {
        toast('지난 시각으로는 만들 수 없습니다.', { kind: 'error' });
        return;
      }
      const practice = kind === 'practice';
      const scrimmage = kind === 'scrimmage';
      target.disabled = true;
      try {
        await matchesApi.create({
          teamId: team.id,
          kind: practice ? 'practice' : 'match',
          matchType: practice ? null : scrimmage ? 'scrimmage' : 'match',
          kickoff: iso,
          pitchName: venueSel?.name || '',
          venueId: venueSel?.id || null,
          indoor: typeof venueSel?.is_indoor === 'boolean' ? venueSel.is_indoor : indoor,
          quarterCount: DEFAULT_QUARTERS,
          quarterMinutes: DEFAULT_QUARTER_MINUTES,
          opponent: scrimmage ? '' : opponentInput.value.trim(),
        });
        toast(
          practice
            ? '팀 연습을 만들었습니다.'
            : scrimmage
              ? '자체전을 만들었습니다. 팀은 경기 상세에서 짜세요.'
              : '경기를 만들었습니다.',
          { kind: 'ok', ms: 3600 },
        );
        sheet.close();
        rsvpCache.clear();
        ctx.render();
      } catch (error) {
        toast(error.message, { kind: 'error', ms: 4200 });
      } finally {
        target.disabled = false;
      }
    },
  });

  const sheet = openSheet({
    title: '경기 만들기',
    subtitle: `${team.name} · ${fmt.MODE_LABEL[team.mode] || team.mode}`,
    sheetClass: 'ux-match-sheet',
    footer: createButton,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          seg,
          uxGroup(kickoffRow, opponentRow, venueRow, adv),
          typeHint,
        ),
      );
    },
  });
}

// ---------------------------------------------------------------------------
// Edit match
// ---------------------------------------------------------------------------

/** 두 개·세 개 중 하나를 고르는 가로 세그먼트. 경기 생성 시트와 같은 모양. */
function segmentField(label, options, value, onChange) {
  let current = value;
  const row = h('div', {
    class: 'vote-seg seg-field',
    style: { gridTemplateColumns: `repeat(${options.length}, 1fr)` },
  });
  function draw() {
    row.replaceChildren(
      ...options.map((option) =>
        h(
          'button',
          {
            class: `vote-btn${current === option.value ? ' is-active' : ''}`,
            type: 'button',
            'aria-pressed': current === option.value ? 'true' : 'false',
            style: { height: '44px', flexDirection: 'row', gap: '5px' },
            onclick: () => {
              if (current === option.value) return;
              current = option.value;
              draw();
              onChange(option.value);
            },
          },
          option.label,
        ),
      ),
    );
  }
  draw();
  return { el: h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), row), get value() { return current; } };
}

/**
 * 기존 경기 수정 시트. 팀 운영진만 열 수 있고, 저장은 `matches` PATCH 한 번이다
 * (권한은 matches_update RLS가 판단). 어떤 열이 나가는지는 lib/matchEdit가 정한다.
 * 저장되면 갱신된 경기 행을 돌려준다(닫기만 하면 null).
 */
export function openEditMatch(ctx, match, { onSaved = null } = {}) {
  return new Promise((resolve) => {
    const previousAuto = autoTitle(match.kind, match.opponent_name, match.match_type);
    let indoor = Boolean(match.is_indoor);
    let deadlineTouched = false;
    let saved = false;
    let indoorRow = null;

    const title = input({ label: '경기 이름', value: match.title, maxlength: 60, required: true });
    const kickoff = input({
      label: '경기 일시',
      type: 'datetime-local',
      value: fmt.toLocalInput(match.kickoff_at),
      hint: '투표 마감은 경기 48시간 전 22시(한국시간)가 기본입니다.',
    });
    const opponent = input({
      label: '상대 팀 이름',
      value: match.opponent_name || '',
      placeholder: '예: 화이트울브스',
      maxlength: 40,
    });
    const venue = venuePicker({
      mode: match.mode,
      initial: match.pitch_name
        ? { id: match.venue_id || null, name: match.pitch_name, is_indoor: match.is_indoor }
        : null,
      onChange: (selection) => {
        const known = typeof selection?.is_indoor === 'boolean';
        if (known) indoor = selection.is_indoor;
        if (indoorRow) indoorRow.hidden = known;
      },
    });
    // 저장된 구장이면 주소·좌표까지 보여 준다(카드 모양).
    if (match.venue_id) {
      venuesApi
        .get(match.venue_id)
        .then((venueRow) => venueRow && venue.set(venueRow))
        .catch(() => undefined);
    }
    const deadline = input({
      label: '투표 마감',
      type: 'datetime-local',
      value: fmt.toLocalInput(match.rsvp_deadline_at),
    });
    deadline.input.addEventListener('input', () => {
      deadlineTouched = true;
    });

    const kindField = segmentField(
      '종류',
      [
        { value: 'match', label: '경기' },
        { value: 'practice', label: '팀 연습' },
      ],
      match.kind === 'practice' ? 'practice' : 'match',
      () => {
        syncTypeDisplay();
        followAutoTitle();
      },
    );
    const modeField = segmentField(
      '경기 유형',
      [
        { value: 'futsal', label: '풋살' },
        { value: 'soccer', label: '축구' },
      ],
      match.mode === 'soccer' ? 'soccer' : 'futsal',
      () => undefined,
    );

    // 제목이 자동 제목(예: 'vs 화이트울브스')이면 종류·상대를 바꿀 때 같이 바꾼다.
    // 손으로 고친 제목은 절대 건드리지 않는다.
    function followAutoTitle() {
      if (title.input.value.trim() !== previousAuto) return;
      title.input.value = autoTitle(kindField.value, opponent.input.value, typeField.value);
    }
    opponent.input.addEventListener('input', followAutoTitle);

    const typeField = segmentField(
      '경기 구분',
      [
        { value: 'scrimmage', label: '자체전' },
        { value: 'match', label: '매칭' },
      ],
      match.kind === 'practice' ? 'match' : match.match_type === 'scrimmage' ? 'scrimmage' : 'match',
      () => {
        syncTypeDisplay();
        followAutoTitle();
      },
    );

    // 종류(경기/팀 연습)와 구분(자체전/매칭)에 따라 상대 팀 입력을 보이거나 숨긴다.
    // 쿼터 수는 여기서 묻지 않는다 — 경기 상세·기록 화면에서 늘려 저장한다.
    function syncTypeDisplay() {
      const practice = kindField.value === 'practice';
      typeField.el.hidden = practice;
      opponent.el.style.display = practice || typeField.value === 'scrimmage' ? 'none' : '';
    }
    syncTypeDisplay();
    function syncDeadlineFromKickoff() {
      if (deadlineTouched) return;
      const iso = fmt.fromLocalInput(kickoff.input.value);
      if (!iso) return;
      deadline.input.value = fmt.toLocalInput(defaultDeadline(iso));
    }
    kickoff.input.addEventListener('input', syncDeadlineFromKickoff);

    const deadlineAuto = h(
      'button',
      {
        class: 'link-btn',
        type: 'button',
        onclick: () => {
          deadlineTouched = false;
          const iso = fmt.fromLocalInput(kickoff.input.value);
          deadline.input.value = iso ? fmt.toLocalInput(defaultDeadline(iso)) : '';
        },
      },
      '48시간 전 22시로',
    );

    let updatedRow = null;
    const saveButton = button('수정 저장', {
      block: true,
      size: 'lg',
      iconName: 'check',
      onClick: async (event) => {
        const target = event.currentTarget;
        const { patch, errors, unchanged } = buildMatchPatch(
          match,
          {
            title: title.input.value,
            kind: kindField.value,
            matchType: typeField.value,
            mode: modeField.value,
            kickoff: fmt.fromLocalInput(kickoff.input.value),
            opponent: opponent.input.value,
            pitchName: venue.value?.name || '',
            venueId: venue.value?.id || null,
            indoor,
            quarterCount: match.quarter_count,
            quarterMinutes: match.quarter_minutes,
            deadline: deadline.input.value ? fmt.fromLocalInput(deadline.input.value) : '',
          },
          { followKickoff: !deadlineTouched },
        );
        if (errors.length) {
          toast(errors[0], { kind: 'error', ms: 4200 });
          return;
        }
        if (unchanged) {
          toast('바뀐 내용이 없습니다.', { kind: 'info' });
          return;
        }
        target.disabled = true;
        try {
          const rows = await matchesApi.update(match.id, patch);
          updatedRow = Array.isArray(rows) && rows.length ? rows[0] : { ...match, ...patch };
          saved = true;
          rsvpCache.clear();
          toast('경기를 수정했습니다.', { kind: 'ok' });
          sheet.close();
          onSaved?.(updatedRow);
          void ctx.render();
        } catch (error) {
          toast(error.message, { kind: 'error', ms: 4200 });
        } finally {
          target.disabled = false;
        }
      },
    });

    const sheet = openSheet({
      title: '경기 수정',
      subtitle: `${match.title} · ${fmt.formatKickoff(match.kickoff_at)}`,
      footer: saveButton,
      onClose: () => resolve(saved ? updatedRow : null),
      render: (body) => {
        body.appendChild(
          h(
            'div',
            { class: 'stack' },
            title.el,
            h('div', { class: 'field-row' }, kindField.el, modeField.el),
            typeField.el,
            kickoff.el,
            opponent.el,
            h(
              'div',
              { class: 'field' },
              h('span', { class: 'field-label' }, '구장'),
              venue.el,
            ),
            h(
              'div',
              { class: 'field' },
              h('span', { class: 'field-label' }, '투표 마감'),
              deadline.input,
              h(
                'span',
                { class: 'field-hint' },
                '비우면 마감 없음. 경기 일시를 바꾸면 48시간 전 22시로 다시 계산됩니다.',
              ),
              h('div', { class: 'plan-note' }, deadlineAuto),
            ),
            (indoorRow = h(
              'div',
              { class: 'share-row', hidden: typeof venue.value?.is_indoor === 'boolean' },
              h(
                'div',
                { class: 'share-row-main' },
                h('span', { class: 'share-title' }, '실내 구장'),
                h('span', { class: 'share-sub' }, 'GPS 없이 시간·심박만 기록합니다.'),
              ),
              switchToggle({ checked: indoor, label: '실내 구장', onChange: (next) => (indoor = next) }),
            )),
          ),
        );
      },
    });
  });
}

// ---------------------------------------------------------------------------
// Pitches (4-point calibration)
// ---------------------------------------------------------------------------

function geoPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('이 브라우저에서는 위치를 가져올 수 없습니다.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(position.coords),
      (error) => {
        const message =
          error.code === 1
            ? '위치 권한이 꺼져 있습니다. iPhone 설정 → Safari → 위치에서 허용해 주세요.'
            : error.code === 2
              ? '위치를 확인하지 못했습니다. 야외에서 다시 시도해 주세요.'
              : '위치를 가져오는 데 시간이 너무 오래 걸립니다.';
        reject(new Error(message));
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  });
}

export function openPitchForm(ctx) {
  const team = currentTeam();
  const defaults = team.mode === 'soccer' ? { w: '105', h: '68' } : { w: '40', h: '20' };

  const name = input({ label: '구장 이름', placeholder: '예: 강남 풋살파크 A', maxlength: 60, required: true });
  // 4점 보정 구장을 카탈로그 구장과 연결해 둔다(0020 pitches.venue_id).
  // 연결하면 이 구장 줄에 주소와 길찾기가 함께 뜨고, 같은 곳을 다시 등록하지 않아도 된다.
  const venue = venuePicker({
    mode: team.mode,
    onChange: (selection) => {
      if (selection?.name && !name.value.trim()) name.input.value = selection.name;
      // 같은 구장의 4점을 다른 팀이 이미 등록해 두었으면 그 값을 채워 둔다(0023).
      void prefillFromVenue(selection);
    },
  });
  const width = input({ label: '폭 (m)', type: 'number', value: defaults.w, min: 10, max: 130, step: '0.5' });
  const height = input({ label: '길이 (m)', type: 'number', value: defaults.h, min: 10, max: 100, step: '0.5' });
  let indoor = false;
  let widthTouched = false;
  let heightTouched = false;
  width.input.addEventListener('input', () => {
    widthTouched = true;
  });
  height.input.addEventListener('input', () => {
    heightTouched = true;
  });
  const indoorToggle = switchToggle({ checked: false, label: '실내 구장', onChange: (next) => (indoor = next) });
  const sharedNote = h('p', { class: 'field-hint', hidden: true });
  let venuePrefillToken = 0;

  // 네 점이 다 찍혔는데 이웃한 변이 너무 짧으면(풋살 10m·축구 20m 미만) 저장은 막지 않고
  // 경고만 보여 준다 — 어느 꼭짓점을 잘못 찍었는지(1.7m 납작한 구장) 바로 알아채도록.
  const warnBox = h('div', { class: 'pg-warn', role: 'status', hidden: true });
  const cornerFields = PITCH_CORNERS.map((corner, index) => {
    const lat = input({ label: '위도', type: 'number', step: '0.000001', inputmode: 'decimal', placeholder: '37.5…' });
    const lon = input({ label: '경도', type: 'number', step: '0.000001', inputmode: 'decimal', placeholder: '127.0…' });
    // 1줄 코너 행에 보이는 상태(아직 / ✓ 좌표). 위도·경도 입력칸 자체는 접기 안에 있다.
    const stateEl = h('span', { class: 'ux-corner-state' }, '아직');
    function syncState() {
      const a = lat.input.value.trim();
      const b = lon.input.value.trim();
      const set = Boolean(a && b);
      const n = Number(a);
      const m = Number(b);
      stateEl.classList.toggle('is-set', set);
      stateEl.textContent = set && Number.isFinite(n) && Number.isFinite(m) ? `✓ ${n.toFixed(5)}, ${m.toFixed(5)}` : set ? '✓ 입력됨' : '아직';
    }
    // 꼭짓점 버튼 — 바로 위치를 찍지 않고, 어느 자리인지 구장 도면 팝업을 먼저 띄운다.
    const here = button('위치 찍기', {
      kind: 'soft',
      size: 'sm',
      iconName: 'pin',
      onClick: () => openCornerGuide(index),
    });
    lat.input.addEventListener('input', () => {
      syncState();
      syncEdgeWarning();
    });
    lon.input.addEventListener('input', () => {
      syncState();
      syncEdgeWarning();
    });
    syncState();
    return { ...corner, lat, lon, here, stateEl, syncState };
  });

  /** 지금 입력칸에 있는 네 좌표(PITCH_CORNERS 순서, 빈 칸은 null). */
  function currentCorners() {
    return cornerFields.map((corner) => {
      const a = corner.lat.input.value.trim();
      const b = corner.lon.input.value.trim();
      const lat = Number(a);
      const lon = Number(b);
      return a && b && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    });
  }

  function syncEdgeWarning() {
    const text = edgeWarningText(shortEdges(currentCorners(), team.mode));
    warnBox.hidden = !text;
    warnBox.textContent = text;
  }

  /** 꼭짓점 [위치 찍기] 팝업 — 구장 도면에서 어느 자리인지 보여 주고 그 자리에서 찍는다. */
  function openCornerGuide(index) {
    const corner = cornerFields[index];
    const doneKeys = cornerFields
      .filter((item) => item.lat.input.value.trim() && item.lon.input.value.trim())
      .map((item) => item.key);
    const already = doneKeys.includes(corner.key);

    const gpsLine = h('p', { class: 'pg-gps', role: 'status' }, '현재 위치 확인 중…');
    const errorLine = h('p', { class: 'pg-error', hidden: true });
    const captureBtn = button('지금 이 지점 찍기', {
      kind: 'primary',
      size: 'lg',
      iconName: 'pin',
      onClick: () => void capture(),
    });
    let closeFn = null;
    let locating = false;

    function showGps(coords) {
      const acc = Math.round(Number(coords.accuracy) || 0);
      gpsLine.classList.remove('is-warn', 'is-ok');
      errorLine.hidden = true;
      if (acc > 20) {
        gpsLine.classList.add('is-warn');
        gpsLine.textContent = `GPS 정확도 ±${acc}m · 정확도가 낮아요. 잠시 서서 기다렸다 다시 찍어 보세요.`;
      } else {
        gpsLine.classList.add('is-ok');
        gpsLine.textContent = `GPS 정확도 ±${acc}m · 이 자리에서 찍을 수 있어요.`;
      }
    }
    function showGpsError(message) {
      gpsLine.classList.remove('is-warn', 'is-ok');
      gpsLine.textContent = '위치를 확인하지 못했어요.';
      errorLine.hidden = false;
      errorLine.textContent = message;
    }

    async function locate() {
      if (locating) return;
      locating = true;
      try {
        showGps(await geoPosition());
      } catch (error) {
        showGpsError(error.message);
      } finally {
        locating = false;
      }
    }

    async function capture() {
      if (captureBtn.disabled) return;
      captureBtn.disabled = true;
      errorLine.hidden = true;
      try {
        const coords = await geoPosition();
        corner.lat.input.value = coords.latitude.toFixed(6);
        corner.lon.input.value = coords.longitude.toFixed(6);
        corner.syncState();
        syncEdgeWarning();
        toast(`${corner.label} 위치를 정확도 ±${Math.round(coords.accuracy)}m로 기록했습니다.`, { kind: 'ok', ms: 3200 });
        closeFn?.();
      } catch (error) {
        showGpsError(error.message);
        captureBtn.disabled = false;
      }
    }

    const pop = openSheet({
      title: corner.label,
      sheetClass: 'pg-sheet',
      render: (body, { close }) => {
        closeFn = close;
        body.appendChild(
          h(
            'div',
            { class: 'pg-body' },
            h('div', { class: 'pg-diagram', html: pitchDiagramSvg({ activeKey: corner.key, doneKeys }) }),
            h('p', { class: 'pg-lead' }, '여기에 서서 찍어 주세요'),
            h('p', { class: 'pg-desc' }, corner.desc),
            already ? h('p', { class: 'pg-note' }, '이미 찍힌 지점이에요. 다시 찍으면 새 위치로 바뀝니다.') : null,
            gpsLine,
            errorLine,
            h(
              'div',
              { class: 'pg-actions' },
              button('취소', { kind: 'ghost', size: 'lg', onClick: () => close() }),
              captureBtn,
            ),
          ),
        );
        void locate();
      },
    });
    pop.overlay.classList.add('pg-overlay');
  }

  /**
   * 같은 구장에 이미 등록된 4점(다른 팀 포함)을 빈 칸에만 채운다. 사용자가 입력한 값은
   * 덮지 않는다. 값이 있어 채웠으면 true.
   */
  function applyCalibration(row) {
    const prefill = calibrationPrefill(row);
    const complete = prefill.corners.every((corner) => corner.lat !== null && corner.lon !== null);
    if (!complete) return false;
    const empty = cornerFields.every((corner) => !corner.lat.value.trim() && !corner.lon.value.trim());
    if (!empty) return false;
    cornerFields.forEach((corner, index) => {
      corner.lat.input.value = String(prefill.corners[index].lat);
      corner.lon.input.value = String(prefill.corners[index].lon);
    });
    cornerFields.forEach((corner) => corner.syncState());
    syncEdgeWarning();
    if (!widthTouched && prefill.width !== null) width.input.value = String(prefill.width);
    if (!heightTouched && prefill.height !== null) height.input.value = String(prefill.height);
    if (prefill.isIndoor !== null) {
      indoor = prefill.isIndoor;
      indoorToggle.classList.toggle('is-on', indoor);
      indoorToggle.setAttribute('aria-checked', String(indoor));
    }
    return true;
  }

  async function prefillFromVenue(selection) {
    sharedNote.hidden = true;
    sharedNote.textContent = '';
    if (!selection?.id) return;
    const token = ++venuePrefillToken;
    const rows = await pitchesApi.sharedForVenues([selection.id]).catch(() => []);
    if (token !== venuePrefillToken) return;
    const row = (rows || [])[0] || null;
    if (!row) return;
    const applied = applyCalibration(row);
    const summary = calibrationSummary(row, { formatDate: fmt.formatMonthDay });
    sharedNote.hidden = false;
    sharedNote.textContent = applied
      ? `이 구장은 이미 구장 크기가 등록돼 있어 불러왔습니다${summary ? ` (${summary})` : ''}. 그대로 저장하면 우리 팀 구장으로도 남습니다.`
      : `이 구장에는 이미 등록된 구장 크기가 있습니다${summary ? ` (${summary})` : ''}. 네 꼭짓점 칸을 비우면 그 값을 불러옵니다.`;
  }

  const sheet = openSheet({
    title: '구장 크기 등록',
    subtitle: '골대 뒤 왼쪽부터 ①②③④ 순서로 네 꼭짓점을 찍습니다.',
    sheetClass: 'ux-pitch-sheet',
    render: (body) => {
      // 좌표 8칸(위도·경도)은 보통 [위치 찍기] 팝업으로 채우므로 접기 안에 둔다.
      const coordsAcc = uxAccordion({
        label: '좌표 직접 입력',
        summary: '구장 크기 · 위도·경도 8칸',
        content: h(
          'div',
          { class: 'ux-adv-pad' },
          ...cornerFields.map((corner) =>
            h(
              'div',
              { class: 'corner-card' },
              h('div', { class: 'corner-head' }, h('span', { class: 'corner-title' }, corner.label)),
              h('div', { class: 'field-row' }, corner.lat.el, corner.lon.el),
            ),
          ),
        ),
      });
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          h('p', { class: 'ux-cap ux-cap-first' }, '내 골대 뒤 왼쪽부터 ①②③④ 순서예요. 각 줄의 [위치 찍기]를 누르면 어느 꼭짓점인지 구장 그림 팝업으로 알려 줘요.'),
          name.el,
          h(
            'div',
            { class: 'field' },
            h('span', { class: 'field-label' }, '전국 구장 연결 (선택)'),
            venue.el,
            sharedNote,
          ),
          h('div', { class: 'field-row' }, width.el, height.el),
          h(
            'div',
            { class: 'share-row' },
            h(
              'div',
              { class: 'share-row-main' },
              h('span', { class: 'share-title' }, '실내 구장'),
              h('span', { class: 'share-sub' }, '실내면 GPS 대신 시간·심박으로 기록합니다.'),
            ),
            indoorToggle,
          ),
          uxGroup(
            ...cornerFields.map((corner) =>
              h(
                'div',
                { class: 'ux-row ux-corner-row' },
                h(
                  'div',
                  { class: 'ux-row-main' },
                  h('span', { class: 'ux-row-title' }, corner.label),
                  corner.stateEl,
                ),
                corner.here,
              ),
            ),
            coordsAcc.el,
          ),
          warnBox,
          button('구장 저장', {
            block: true,
            size: 'lg',
            iconName: 'check',
            onClick: async (event) => {
              const target = event.currentTarget;
              const title = name.value.trim();
              const w = Number(width.value);
              const hgt = Number(height.value);
              if (!title) return toast('구장 이름을 입력해 주세요.', { kind: 'error' });
              if (!(w >= 10 && w <= 130)) return toast('폭은 10~130m 사이여야 합니다.', { kind: 'error' });
              if (!(hgt >= 10 && hgt <= 100)) return toast('길이는 10~100m 사이여야 합니다.', { kind: 'error' });

              const row = {
                team_id: team.id,
                name: title,
                mode: team.mode,
                width_m: w,
                height_m: hgt,
                is_indoor: indoor,
                venue_id: venue.value?.id || null,
                created_by: state.profile.id,
                calibration: { source: 'web', corners: 'near_left,near_right,far_right,far_left' },
              };
              for (const corner of cornerFields) {
                const lat = Number(corner.lat.value);
                const lon = Number(corner.lon.value);
                if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
                  return toast(`${corner.label} 좌표를 입력하거나 [위치 찍기]를 눌러 주세요.`, { kind: 'error', ms: 4200 });
                }
                if (lat < -90 || lat > 90) return toast(`${corner.label} 위도가 범위를 벗어났습니다.`, { kind: 'error' });
                if (lon < -180 || lon > 180) return toast(`${corner.label} 경도가 범위를 벗어났습니다.`, { kind: 'error' });
                row[`corner_${corner.key}_lat`] = lat;
                row[`corner_${corner.key}_lon`] = lon;
              }

              target.disabled = true;
              try {
                await pitchesApi.create(row);
                toast('구장을 등록했습니다.', { kind: 'ok' });
                sheet.close();
                ctx.render();
              } catch (error) {
                toast(error.message, { kind: 'error', ms: 4200 });
              } finally {
                target.disabled = false;
              }
            },
          }),
        ),
      );
    },
  });
}

// ---------------------------------------------------------------------------
// Schedule rows
// ---------------------------------------------------------------------------

function dateBlock(value) {
  const p = fmt.kstParts(value);
  if (!p) return h('span', { class: 'date-block' }, '—');
  return h(
    'span',
    { class: 'date-block', 'aria-hidden': 'true' },
    h('b', null, String(Number(p.month))),
    h('span', null, `${Number(p.day)}일`),
  );
}

export function matchRow(match, rows, onOpen, { past = false, onEdit = null, distance = null } = {}) {
  const mine = myRow(rows);
  const d = dday(match.kickoff_at);
  const children = [
    dateBlock(match.kickoff_at),
    h(
      'div',
      { class: 'member-main' },
      h(
        'span',
        { class: 'member-name' },
        match.title,
        match.kind === 'practice'
          ? null
          : h(
              'span',
              { class: `type-chip${isScrimmage(match) ? ' is-scrimmage' : ''}` },
              matchTypeLabel(match),
            ),
        !past && isScrimmage(match) ? h('span', { class: 'me-tag is-mine' }, '내 경기') : null,
        !past && d.text ? h('span', { class: 'me-tag' }, d.text) : null,
      ),
      h(
        'span',
        { class: 'member-meta' },
        `${fmt.formatKickoff(match.kickoff_at)} · ${match.pitch_name || '구장 미정'}`,
      ),
    ),
    past && Number(distance) > 0
      ? h('span', { class: 'mrow-km' }, fmt.formatNumber(Number(distance) / 1000, 1), h('i', null, 'km'))
      : null,
    past
      ? badge(
          match.status === 'canceled' ? '취소' : match.status === 'scheduled' ? '지난 경기' : '완료',
          match.status === 'canceled' ? 'bad' : 'muted',
        )
      : mine
        ? badge(fmt.lateText(mine.status, mine.late_eta_min), fmt.RSVP_TONE[mine.status])
        : badge('미응답', 'muted'),
  ];

  if (!onEdit) {
    return h('button', { class: 'member-row', type: 'button', onclick: onOpen }, ...children, icon('chevron', { size: 17, className: 'chev' }));
  }

  // 운영진에게는 행 안에 수정 버튼을 둔다. 버튼 안에 버튼을 넣을 수 없어서
  // 행은 div + role=button으로 두고, 수정 버튼은 클릭을 멈춘다(stopPropagation).
  return h(
    'div',
    {
      class: 'member-row',
      role: 'button',
      tabindex: '0',
      onclick: onOpen,
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      },
    },
    ...children,
    h(
      'button',
      {
        class: 'icon-btn member-edit',
        type: 'button',
        'aria-label': `${match.title} 수정`,
        onclick: (event) => {
          event.stopPropagation();
          onEdit();
        },
      },
      icon('edit', { size: 16 }),
    ),
    icon('chevron', { size: 17, className: 'chev' }),
  );
}

// ---------------------------------------------------------------------------
// Quarters (경기 후 추가 쿼터)
// ---------------------------------------------------------------------------

/**
 * 경기 상세의 쿼터 카드. 운영진은 − / + 로 실제 쿼터 수를 늘리거나 줄여
 * 저장한다(0017 set_match_quarters). 생성 시트에서는 더 이상 쿼터 수를 묻지 않고,
 * 경기가 끝난 뒤 이곳이나 기록(GPX) 화면에서 맞춘다.
 */
function quarterCard(match, { onChanged = null } = {}) {
  const manager = canManage();
  let count = Number(match.quarter_count) || DEFAULT_QUARTERS;
  const minutes = Number(match.quarter_minutes) || DEFAULT_QUARTER_MINUTES;
  let busy = false;

  const figure = h('b', { class: 'quarter-value' }, String(count));
  const unit = h('span', { class: 'quarter-unit' }, '쿼터');
  const summary = h('span', { class: 'card-sub' });
  const minus = h(
    'button',
    { class: 'quarter-step', type: 'button', 'aria-label': '쿼터 줄이기' },
    icon('minus', { size: 18 }),
  );
  function paint({ bump = false } = {}) {
    figure.textContent = String(count);
    const timing = matchTiming({ quarters: count, quarterMinutes: minutes });
    summary.textContent = `${minutes}분 × ${count} · 총 ${timing.elapsedMinutes}분`;
    minus.disabled = busy || count <= 1;
    if (bump) {
      figure.classList.remove('is-bump');
      void figure.offsetWidth;
      figure.classList.add('is-bump');
    }
  }

  async function commit(next) {
    if (!manager || busy) return;
    const value = Math.min(20, Math.max(1, Number(next) || 1));
    if (value === count) return;
    const previous = count;
    busy = true;
    count = value;
    paint({ bump: true });
    try {
      await matchesApi.setQuarters(match.id, value);
      match.quarter_count = value;
      toast(`${value}쿼터로 저장했습니다.`, { kind: 'ok', ms: 2200 });
      // 라인업 쿼터 탭·기록 화면도 같은 경기 값을 쓰므로 조금 뒤 화면을 다시 그린다.
      if (onChanged) window.setTimeout(() => onChanged(value), 520);
    } catch (error) {
      count = previous;
      paint();
      toast(error.message, { kind: 'error', ms: 4200 });
    } finally {
      busy = false;
      paint();
    }
  }

  minus.addEventListener('click', () => commit(count - 1));
  paint();

  const plus = h(
    'button',
    { class: 'quarter-step', type: 'button', 'aria-label': '쿼터 늘리기', onclick: () => commit(count + 1) },
    icon('plus', { size: 18 }),
  );

  return h(
    'div',
    { class: `card quarter-card${manager ? ' is-manager' : ''}` },
    h(
      'div',
      { class: 'quarter-top' },
      h('div', { class: 'quarter-main' }, h('h3', { class: 'card-title' }, '쿼터'), summary),
      manager
        ? h('div', { class: 'quarter-stepper' }, minus, h('div', { class: 'quarter-figure' }, figure, unit), plus)
        : h('div', { class: 'quarter-figure' }, figure, unit),
    ),
    h(
      'p',
      { class: 'quarter-hint' },
      manager
        ? '경기가 끝난 뒤 실제 쿼터 수로 맞춰 두면 라인업·기록이 그대로 따라가요.'
        : '쿼터 수는 운영진이 경기 후에 맞춰요.',
    ),
  );
}

// ---------------------------------------------------------------------------
// Scrimmage teams (자체전 자동 팀 짜기)
// ---------------------------------------------------------------------------

/**
 * 투표 행 + 팀원 정보(티어·넓은 포지션)를 자동 배분 입력으로.
 * 0043: 가입 전 팀원의 참석 투표(preRows)도 함께 넣는다 — 이 팀에 아직 가입하지 않았어도
 * 티어(뷰가 0040 규칙으로 내려준 값: 운영진은 실제 값, 일반 팀원은 NULL)와 포지션으로
 * 자동 팀 배정·스왑·비율 막대·밸런스 계산에 들어간다. 선수 id는 가입 전 명단 id다.
 */
function scrimmagePlayers(match, rows, preRows = []) {
  const members = memberMap();
  const memberPlayers = normalizePlayers(rows, {
    includeLate: true,
    tierOf: (userId) => members.get(userId)?.tier,
    positionOf: (row) => members.get(row.user_id)?.position || row.position,
  });
  const prePlayers = normalizePlayers(preRsvpPlayerRows(preRows, { members: state.members }), {
    includeLate: true,
  });
  return [...memberPlayers, ...prePlayers];
}

function tierBadge(player) {
  if (!player.tier) return h('span', { class: 'tier-badge is-empty' }, '티어');
  const meta = tierOf(player.tier);
  return h('span', { class: `tier-badge t-${player.tier}` }, meta?.label || player.tier);
}

/** 0043: 자체전 선수 이름 옆 표시 — CSV로 올린 용병, 또는 계정 없이 운영진이 체크한 가입 전 팀원. */
function playerKindBadge(player) {
  if (player?.guest) return h('span', { class: 'me-badge is-guest' }, '용병');
  if (player?.is_pre_member) return h('span', { class: 'me-badge is-guest' }, '가입 전');
  return null;
}

function jerseyDot(color) {
  return h('span', { class: 'jersey-dot', style: { background: color } });
}

// ---------------------------------------------------------------------------
// 플랩식 팀 현황 — 티어 비율 막대 · 팀 평균 · 밸런스 편차 (web-0.20.6)
// ---------------------------------------------------------------------------

function positionKey(position) {
  const key = String(position || '').trim().toUpperCase();
  return ['GK', 'DF', 'MF', 'FW'].includes(key) ? key.toLowerCase() : 'none';
}

function positionBadge(position) {
  const key = String(position || '').trim().toUpperCase();
  const label = ['GK', 'DF', 'MF', 'FW'].includes(key) ? key : '미지정';
  return h('span', { class: `plab-pos is-${positionKey(position)}` }, label);
}

function avgText(value) {
  return Number(value || 0).toFixed(1);
}

/** 티어 누적 가로 비율 막대 — 조각의 flex-grow가 인원 비율이다. */
function tierMixBar(mix, { compact = false } = {}) {
  if (!mix?.items?.length) return h('div', { class: 'tier-mix-bar is-empty' }, h('span', null, '티어 정보 없음'));
  return h(
    'div',
    {
      class: `tier-mix-bar${compact ? ' is-compact' : ''}`,
      role: 'img',
      'aria-label': mix.items.map((item) => `${item.label} ${item.count}명 ${item.pct}%`).join(', '),
    },
    ...mix.items.map((item) =>
      h('span', {
        class: `tier-mix-seg t-${item.value}`,
        style: { flexGrow: String(item.count) },
        title: `${item.label} ${item.count}명 (${item.pct}%)`,
        dataset: { tier: item.value, pct: String(item.pct) },
      }),
    ),
  );
}

/** 막대 아래 티어별 인원 수 요약 — 1티어 2명 33% · 3티어 1명 17% … */
function tierMixLegend(mix) {
  if (!mix?.items?.length) return null;
  return h(
    'div',
    { class: 'tier-mix-legend' },
    ...mix.items.map((item) =>
      h(
        'span',
        { class: `tier-mix-legend-item t-${item.value}` },
        h('i', { class: `tier-mix-dot t-${item.value}`, 'aria-hidden': 'true' }),
        h('b', null, item.label),
        h('span', null, `${item.count}명`),
        h('em', null, `${item.pct}%`),
      ),
    ),
  );
}

/** 팀 명단 한 줄 — 포지션 배지 + 이름 + 티어 배지(0040: 운영진·본인만). */
function plabRosterList(team, { compact = false } = {}) {
  if (!team.members.length) return h('p', { class: 'muted small pad' }, '이 팀에 선수가 없습니다.');
  const manager = canManage();
  const myId = state.profile?.id;
  return h(
    'div',
    { class: `plab-roster${compact ? ' is-compact' : ''}` },
    ...team.members.map((player) =>
      h(
        'div',
        { class: 'plab-roster-row', dataset: { user: player.user_id || '' } },
        positionBadge(player.position),
        h(
          'span',
          { class: 'plab-roster-name' },
          player.name,
          playerKindBadge(player),
        ),
        // 0040: 일반 팀원은 자기 줄에만 티어 배지를 본다(남의 줄·팀 비율은 그대로).
        canSeeTier(player, { canManage: manager, myUserId: myId }) ? tierBadge(player) : null,
      ),
    ),
  );
}

/** 저장된 자체전 팀 카드 — 명단·티어 비율 막대·팀 평균을 한 카드에. */
function plabTeamSummaryCard(team, { mine = false, compact = false } = {}) {
  // 0040: 일반 팀원은 개인 티어가 NULL이라 서버 집계로 만든 team.mix를 쓴다(운영진은 기존처럼 tierMix).
  const mix = team.mix || tierMix(team.members);
  return h(
    'div',
    {
      class: `plab-team-card${mine ? ' is-mine' : ''}${compact ? ' is-compact' : ''}`,
      style: { '--team-color': team.color },
    },
    h(
      'div',
      { class: 'plab-team-head' },
      jerseyDot(team.color),
      h(
        'span',
        { class: 'plab-team-name' },
        team.name,
        mine ? h('span', { class: 'me-badge' }, '내 팀') : null,
      ),
      h('span', { class: 'plab-team-avg' }, `평균 ${avgText(team.avg)}`),
      h('span', { class: 'plab-team-count' }, `${team.count}명`),
    ),
    tierMixBar(mix, { compact }),
    tierMixLegend(mix),
    plabRosterList(team, { compact }),
  );
}

/** 팀별 평균 티어 점수·밸런스 편차 비교 — 팀 교환(스왑) 때마다 다시 그린다. */
function plabBalanceCard(teams) {
  const balance = teamBalance(teams);
  if (!balance.teams.some((team) => team.count > 0)) return null;
  return h(
    'div',
    { class: `plab-balance is-${balance.tone}` },
    h(
      'div',
      { class: 'plab-balance-head' },
      h('b', null, '팀 밸런스 비교'),
      h('span', { class: `plab-balance-chip is-${balance.tone}` }, `균형 ${balance.label}`),
    ),
    h(
      'div',
      { class: 'plab-balance-rows' },
      ...balance.teams.map((team) =>
        h(
          'div',
          { class: 'plab-balance-row', dataset: { team: team.key || '' } },
          jerseyDot(team.color || '#94a3b8'),
          h('span', { class: 'plab-balance-name' }, team.name),
          h('span', { class: 'plab-balance-avg' }, `평균 ${avgText(team.avg)}`),
          h(
            'span',
            { class: 'plab-balance-bar', 'aria-hidden': 'true' },
            h('i', { style: { width: `${Math.min(100, Math.max(0, (team.avg / 6) * 100))}%` } }),
          ),
          h('span', { class: 'plab-balance-total' }, `${team.total}점`),
        ),
      ),
    ),
    h(
      'p',
      { class: 'plab-balance-note' },
      `평균 차이 ${balance.avgGap.toFixed(1)}점 · 팀 점수 차이 ${balance.totalGap}점`
    ),
  );
}

/** 자체전 팀 카드의 상태 배지 — 예정/확정 + 경기 10분 전 공개 규칙. */
function scrimmageStatusBadges({ saved, reveal }) {
  const revealLabel = reveal?.locked
    ? '경기 10분 전 공개'
    : reveal?.reason === 'manager'
      ? '경기 10분 전 공개'
      : '공개됨';
  return h(
    'span',
    { class: 'plab-status-row' },
    h('span', { class: `plab-status${saved ? ' is-confirmed' : ''}` }, saved ? '확정' : '예정'),
    h('span', { class: `plab-status is-reveal${reveal?.locked ? '' : ' is-open'}` }, revealLabel),
  );
}

function teamSummaryRow(team, { mine = false } = {}) {
  const rows = team.members.map((member) => member.row).filter(Boolean);
  return h(
    'div',
    { class: `scrimmage-row${mine ? ' is-mine' : ''}` },
    jerseyDot(team.color),
    h(
      'div',
      { class: 'scrimmage-main' },
      h(
        'span',
        { class: 'scrimmage-name' },
        team.name,
        mine ? h('span', { class: 'me-badge' }, '내 팀') : null,
      ),
      h('span', { class: 'scrimmage-meta' }, `${team.count}명 · 평균 ${team.avg}`),
    ),
    rows.length ? avatarStack(rows, { max: 4, size: 24 }) : null,
  );
}

/** 최근 자체전 편성(전주·전전주) — 이 경기보다 먼저 열린 자체전만 본다. */
function recentScrimmagesFor(match) {
  return recentScrimmageTeams(state.matches, { matchId: match.id, kickoffAt: match.kickoff_at });
}

function rsvpStatusOf(rows, userId) {
  return (rows || []).find((row) => row.user_id === userId)?.status || null;
}

/** '전주 대비 겹침 N쌍' 배지 문구 — 최근 기록이 없으면 빈 문자열. */
function overlapHeadline(overlap) {
  const first = overlap?.items?.[0];
  return first ? `${first.label} 대비 겹침 ${first.count}쌍` : '';
}

function overlapLine(overlap) {
  const text = describeOverlap(overlap);
  return text ? h('p', { class: 'scrimmage-overlap' }, icon('refresh', { size: 14 }), h('span', null, text)) : null;
}

/** 팀 카드 안의 포지션 분포(GK 1 · DF 3 …). */
function positionDistribution(team) {
  const counts = team.counts || {};
  const items = ['GK', 'DF', 'MF', 'FW']
    .map((key) => ({ key, count: counts[key] || 0 }))
    .filter((item) => item.count > 0);
  if (!items.length) return null;
  return h(
    'div',
    { class: 'scrimmage-dist' },
    ...items.map((item) => h('span', { class: `scrimmage-dist-item is-${item.key.toLowerCase()}` }, `${item.key} ${item.count}`)),
  );
}

/** 양식 CSV 내려받기 — 서버 요청 없이 브라우저가 만든 텍스트 한 장. */
function downloadRosterTemplateFile() {
  const result = downloadRosterTemplate();
  toast(
    result.ok ? '기본 양식(CSV)을 내려받았습니다. 엑셀·구글시트에서 열어 이름·티어·포지션을 채워 주세요.' : result.reason || '양식을 만들지 못했습니다.',
    { kind: result.ok ? 'ok' : 'error', ms: 3600 },
  );
}

/** 경기 상세의 자체전 팀 카드. 저장된 편성이 있으면 팀원 누구나 자기 조끼를 본다. */
function scrimmageCard(match, rows, { onSaved, summary = null, preRows = [] } = {}) {
  // 2026-12-30(0046): 팀 짜기·편집 보드는 회장·부회장만. 다른 운영진(주장·코치·서기)·선수는 저장된 편성 읽기 전용.
  const builder = canBuildScrimmageTeams();
  const players = scrimmagePlayers(match, rows, preRows);
  // 0040: 일반 팀원은 남의 티어가 NULL이므로, 서버 집계(summary)를 얹어 팀 비율·평균·밸런스를 유지한다.
  const saved = applyScrimmageSummary(hydrateTeams(match.scrimmage_teams, players), summary);
  const recent = recentScrimmagesFor(match);
  const overlap = saved ? overlapSummary(saved.teams, recent) : null;
  const myId = state.profile?.id;
  const myTeam = saved?.teams.find((team) => team.members.some((member) => member.user_id === myId));
  // 자체전 팀도 '누가 어느 조끼를 입는가'라서 라인업과 같은 규칙으로 잠근다
  // (0022가 서버에 올라가기 전에도, 팀 짜기 권한이 없는 사람은 경기 10분 전까지 팀 편성을 못 본다).
  const reveal = lineupReveal({
    kickoffAt: match.kickoff_at,
    canManage: builder,
    revealMode: match.lineup_reveal_mode,
    revealedAt: match.lineup_revealed_at,
  });
  const hidden = !builder && reveal.locked;
  const revealText = reveal.revealAt ? fmt.formatClock(reveal.revealAt) : '경기 시작 10분 전';
  const headline = overlapHeadline(overlap);

  return card(
    h(
      'div',
      { class: 'card-head' },
      h(
        'div',
        { class: 'plab-card-title' },
        h('h3', { class: 'card-title' }, '자체전 팀'),
        scrimmageStatusBadges({ saved: Boolean(saved), reveal }),
      ),
      h('span', { class: 'card-sub' }, recent.length ? `${players.length}명 참석 · ${recent[0].label} 이력 반영` : `${players.length}명 참석`),
    ),
    hidden
      ? h(
          'p',
          { class: 'hint-box' },
          h('b', null, `팀 편성은 ${revealText}에 공개됩니다`),
          h('br'),
          '그때 내 조끼 색과 팀, 팀원 명단을 볼 수 있어요.',
        )
      : saved
        ? builder
          ? h(
              'div',
              { class: 'stack plab-board' },
              plabBalanceCard(saved.teams),
              h(
                'div',
                { class: 'plab-team-list' },
                ...saved.teams.map((team) => plabTeamSummaryCard(team, { mine: team === myTeam, compact: true })),
              ),
              overlapLine(overlap),
            )
          : savedScrimmageStage(match, rows, preRows, summary, {
              hint: '회장·부회장이 팀을 짜면 여기에서 내 조끼 색과 팀원 명단을 볼 수 있습니다.',
            })
        : h(
            'p',
            { class: 'hint-box' },
            builder
              ? '참석 인원의 티어와 포지션으로 두세 팀을 자동으로 나눠 보세요. 엑셀 양식으로 명단을 올리면 용병까지 함께 짤 수 있어요.'
              : '회장·부회장이 팀을 짜면 여기에서 내 조끼 색과 팀원 명단을 볼 수 있습니다.',
          ),
    hidden ? null : myTeam
      ? h(
          'div',
          { class: 'my-team-banner' },
          jerseyDot(myTeam.color),
          h('span', { class: 'my-team-text' }, h('b', null, myTeam.name)),
          h('span', { class: 'my-team-sub' }, `내 팀 · ${myTeam.count}명`),
        )
      : null,
    builder && !hidden
      ? h(
          'div',
          { class: 'scrimmage-tools' },
          button('양식 받기(CSV)', { kind: 'ghost', iconName: 'download', onClick: downloadRosterTemplateFile }),
          button('명단 올리기(CSV)', {
            kind: 'soft',
            iconName: 'upload',
            onClick: () => openRosterImportSheet(match, rows, { onSaved, preRows }),
          }),
        )
      : null,
    builder
      ? button('팀 짜기', {
          kind: saved ? 'soft' : 'primary',
          block: true,
          iconName: 'sparkles',
          disabled: players.length < 2,
          onClick: () => openScrimmageSheet(match, rows, { onSaved, preRows }),
        })
      : null,
    builder && headline ? h('p', { class: 'field-hint' }, `${headline}. 팀원에게는 ${revealText}에 공개됩니다.`) : null,
  );
}

/**
 * 명단 올리기(CSV) — 파일은 서버로 보내지 않고 브라우저에서만 읽는다.
 * 미리보기(인원·티어·포지션·경고) → 확인하면 ① 팀원 티어·포지션 일괄 반영,
 * ② 용병까지 포함한 자동 팀 짜기 시트를 바로 연다.
 */
function openRosterImportSheet(match, rows, { onSaved, preRows = [] } = {}) {
  const team = currentTeam();
  const teamId = team?.id;
  if (!teamId) return;
  let parsed = null;
  let plan = null;
  let busy = false;
  let sourceName = '';

  const summary = h('div', { class: 'roster-summary' }, h('p', { class: 'field-hint' }, '아직 파일을 고르지 않았습니다.'));
  const warnBox = h('div', { class: 'roster-warn' });
  const applyButton = button('이 명단으로 팀 짜기', { block: true, size: 'lg', iconName: 'sparkles', disabled: true });
  const fileInput = h('input', {
    type: 'file',
    accept: '.csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values',
    hidden: true,
    onchange: () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) void handleFile(file);
    },
  });

  function tierText(tiers) {
    const parts = ['1', '2', '3', '4', '5', '6']
      .filter((key) => tiers[key])
      .map((key) => `${key}티어 ${tiers[key]}`);
    if (tiers.none) parts.push(`미지정 ${tiers.none}`);
    return parts.join(' · ') || '—';
  }

  function groupText(groups) {
    const parts = ['GK', 'DF', 'MF', 'FW'].filter((key) => groups[key]).map((key) => `${key} ${groups[key]}`);
    if (groups.none) parts.push(`미지정 ${groups.none}`);
    return parts.join(' · ') || '—';
  }

  function drawPreview() {
    if (!parsed) return;
    const counts = summarizeRoster(parsed);
    summary.replaceChildren(
      ...[
        h(
          'div',
          { class: 'roster-head' },
          h('span', { class: 'roster-file' }, sourceName || '명단'),
          h('span', { class: `badge ${counts.errors ? 'badge-bad' : 'badge-ok'}` }, `${counts.total}명`),
        ),
        h('p', { class: 'roster-line' }, `티어 ${tierText(counts.tiers)}`),
        h('p', { class: 'roster-line' }, `포지션 ${groupText(counts.groups)}`),
        plan
          ? h(
              'p',
              { class: 'roster-line' },
              `팀원 ${plan.matchedCount}명과 이름이 맞았고, 새 이름 ${plan.mercenaryCount}명은 용병으로 함께 짭니다.`,
            )
          : null,
        plan && plan.changedCount
          ? h('p', { class: 'roster-line is-ok' }, `티어·포지션을 새로 반영할 팀원 ${plan.changedCount}명`)
          : null,
      ].filter(Boolean),
    );
    const messages = [...parsed.errors.map((item) => `${item.line}행: ${item.message}`), ...parsed.warnings.map((item) => `${item.line}행: ${item.message}`)];
    warnBox.replaceChildren(
      ...(messages.length
        ? [
            h('p', { class: 'roster-warn-title' }, `확인이 필요한 줄 ${messages.length}개`),
            ...messages.slice(0, 6).map((message) => h('p', { class: 'roster-warn-item' }, message)),
            messages.length > 6 ? h('p', { class: 'roster-warn-item' }, `외 ${messages.length - 6}개`) : null,
          ].filter(Boolean)
        : []),
    );
    applyButton.disabled = busy || !parsed.validCount;
  }

  async function handleFile(file) {
    const check = checkRosterFile(file);
    if (!check.ok) {
      toast(check.message, { kind: 'error', ms: 4400 });
      return;
    }
    sourceName = file.name;
    try {
      parsed = await readRosterFile(file);
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4400 });
      return;
    }
    plan = planRosterUpdates(parsed, state.members, { mode: team?.mode });
    if (!parsed.validCount) toast(parsed.errors[0]?.message || '읽을 수 있는 명단이 없습니다.', { kind: 'error', ms: 4400 });
    drawPreview();
  }

  applyButton.addEventListener('click', async () => {
    if (busy || !parsed || !plan) return;
    busy = true;
    applyButton.disabled = true;
    applyButton.textContent = '반영 중…';
    try {
      const targets = canManage() ? plan.updates.filter((update) => update.changed) : [];
      for (const update of targets) {
        await teamsApi.setProfile(teamId, update.user_id, { tier: update.tier, soccer: update.soccer, futsal: update.futsal });
      }
      if (targets.length) await loadMembers(teamId);
      const players = buildScrimmageRoster(plan, { statusOf: (userId) => rsvpStatusOf(rows, userId) });
      sheet.close();
      openScrimmageSheet(match, rows, { onSaved, imported: players, preRows });
      toast(
        targets.length
          ? `${targets.length}명의 티어·포지션을 반영했습니다. 이 명단으로 팀을 짜세요.`
          : '명단을 읽었습니다. 이 명단으로 팀을 짰습니다.',
        { kind: 'ok', ms: 3600 },
      );
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4400 });
      busy = false;
      applyButton.textContent = '이 명단으로 팀 짜기';
      drawPreview();
    }
  });

  const sheet = openSheet({
    title: '📋 명단 올리기(CSV)',
    subtitle: `${match.title} · ${team?.name || '팀'} 명단`,
    footer: applyButton,
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack roster-import' },
          h(
            'div',
            { class: 'roster-drop' },
            h('p', { class: 'roster-drop-title' }, '엑셀에서 [다른 이름으로 저장 → CSV]로 저장한 명단을 올려 주세요.'),
            h('p', { class: 'roster-drop-sub' }, '.csv · .tsv · .txt만 됩니다(매크로·실행 파일 차단, 최대 1MB·200명). 파일은 서버로 보내지 않고 이 브라우저 안에서만 읽습니다.'),
            h(
              'div',
              { class: 'roster-drop-actions' },
              button('파일 선택', { kind: 'soft', iconName: 'upload', onClick: () => fileInput.click() }),
              button('양식 받기', { kind: 'ghost', iconName: 'download', onClick: downloadRosterTemplateFile }),
            ),
            fileInput,
          ),
          summary,
          warnBox,
        ),
      );
    },
  });
}

// ---------------------------------------------------------------------------
// v4 뉴모피즘 유니폼 보드 부품 (web-0.24.0) — lib/kit.js 의 SVG 위에 화면을 조립한다.
// ---------------------------------------------------------------------------

function isMyPlayer(player, myId) {
  if (!myId) return false;
  return Boolean(player) && (player.user_id === myId || player.linked_user_id === myId);
}

/** 유니폼 한 벌을 담는 [data-kit] 노드 — renderKits 가 그 안에 SVG 를 끼운다. */
function kitNode(kitKey, spec, player, { size = 134, withPosition = true, label = '' } = {}) {
  const dataset = {
    kit: kitKey,
    name: player.name || '',
    size: String(size),
    label: label || `${player.name} ${spec.name} 유니폼`,
  };
  if (withPosition) dataset.pos = kitPosition(player.position) || '';
  return h('span', { class: 'nm-kit-wrap', dataset });
}

/** 안쪽 팀 탭 — 뉴모피즘 세그먼트(오목 트랙 + 고른 팀 컬러 돌출 필). 예: 옐로우 6 | 주황 6 | 검정 5 */
function neumorphTeamTabs(teams, { activeIndex = 0, withCounts = true, hasPick = () => false, onSelect = null } = {}) {
  return h(
    'div',
    { class: 'nm-segment', role: 'tablist', 'aria-label': '팀별 라인업 보기' },
    ...(teams || []).map((team, index) => {
      const spec = kitForTeam(team);
      const on = index === activeIndex;
      const count = team.members?.length ?? team.count ?? 0;
      return h(
        'button',
        {
          class: `nm-tab${on ? ' is-active' : ''}${hasPick(index) ? ' has-pick' : ''}`,
          type: 'button',
          role: 'tab',
          'aria-selected': on ? 'true' : 'false',
          dataset: { team: String(index), kit: spec.key },
          style: {
            '--nm-pill-light': spec.pillLight,
            '--nm-pill-body': spec.pillBody || spec.body,
            '--nm-pill-deep': spec.pillDeep,
            '--nm-pill-ink': spec.pillText,
          },
          onclick: () => onSelect?.(index),
        },
        h('span', { class: 'nm-tab-label' }, kitTabLabel(team)),
        withCounts ? h('span', { class: 'nm-tab-count' }, String(count)) : null,
      );
    }),
  );
}

/**
 * 3열 유니폼 그리드 — 6칸 트랙에 칸마다 2칸씩(grid-column start/span 2).
 * 마지막 줄이 2명이면 두 칸을 2·4열에 놓아 정확히 가운데 정렬한다(시안 보정 ①: 5명 3+2).
 * 배경 카드 박스 없음 — 유니폼만 무대 위에 직접 뜬다. 등번호·티어·점수는 그리지 않는다.
 */
function neumorphKitGrid(team, { kitKey = null, myId = null, interactive = false, picked = () => false, onPick = null } = {}) {
  const spec = kitForTeam(team);
  const key = kitKey || spec.key;
  const members = team.members || [];
  const cols = kitGridColumns(members.length);
  const grid = h('div', {
    class: 'nm-kit-grid',
    role: interactive ? 'group' : 'list',
    'aria-label': `${team.name} 유니폼 ${members.length}벌`,
  });
  if (!members.length) {
    grid.appendChild(h('p', { class: 'nm-empty' }, '이 팀에 선수가 없습니다.'));
    return grid;
  }
  grid.append(
    ...members.map((player, index) => {
      const pos = kitPosition(player.position);
      const me = isMyPlayer(player, myId);
      const isPicked = picked(player);
      const label = `${player.name}${pos ? `, ${pos}` : ''}${me ? ', 나' : ''}`;
      const wrap = kitNode(key, spec, player, { withPosition: true, label: `${player.name} ${spec.name} 유니폼` });
      const style = { gridColumn: `${cols[index] || 1} / span 2` };
      if (!interactive) {
        return h(
          'div',
          { class: `nm-kit-cell${me ? ' is-me' : ''}`, style, role: 'listitem', 'aria-label': label },
          wrap,
          me ? h('span', { class: 'nm-me-pill', 'aria-hidden': 'true' }, '나') : null,
        );
      }
      return h(
        'button',
        {
          class: `nm-kit-cell${isPicked ? ' is-picked' : ''}${me ? ' is-me' : ''}`,
          type: 'button',
          'aria-pressed': isPicked ? 'true' : 'false',
          'aria-label': label,
          dataset: { user: player.user_id || '' },
          style,
          onclick: () => onPick?.(player),
        },
        wrap,
        me ? h('span', { class: 'nm-me-pill', 'aria-hidden': 'true' }, '나') : null,
      );
    }),
  );
  return grid;
}

// ---------------------------------------------------------------------------
// 자체전 팀 짜기 — 4단계 슬라이드 위저드 (web-0.26.0 · 2026-12-30)
//
// 2026-12-30 요청: "회장만 팀 짤 수 있는 권한을 만들고, 팀 짜기 누르면 한페이지씩 슬라이드로
// 나와서 설정하게" → 회장(president)·부회장(vice_president) 전용 + 4단계 위저드로 확정.
//   · 1 / 4 팀 수(2팀·3팀 큰 선택 카드) · 지각 포함 토글 · 참석 인원 요약
//   · 2 / 4 묶기(같은 팀) — 이름 칩 톡톡 → 2~N명 묶음 추가·삭제
//   · 3 / 4 분리(다른 팀) — '하위 티어 3명 분리'(3팀일 때만) + 직접 추가·삭제 + 사유 즉시 표시
//   · 4 / 4 결과 확인 · 스왑 · 저장 — v4 뉴모피즘 3열 유니폼 그리드 · 조끼 색 · 지난 2주 중복 N쌍
// 상단 단계 표시(1 / 4 + 4개 점) + 닫기(✕, openSheet 기본 헤더) · 하단 [이전]/[다음]
// (4단계는 [다시 짜기]/[이대로 저장]).
// 규칙은 종전과 같은 localStorage 키(jokbal:scrimmageRules:<matchId>), 저장 payload도 종전과
// 100% 같다(save_scrimmage_teams RPC · 서버 0046이 회장·부회장만 허용하는지 다시 검증).
// 0040: 이 화면은 회장·부회장에게만 열린다 — 주장·코치·서기·선수 화면에는 규칙·티어·평균·점수가 없다.
// ---------------------------------------------------------------------------

function createScrimmageWizard(match, rows, { onSaved = null, imported = null, preRows = [], onRequestClose = null, onStepChange = null } = {}) {
  const all = scrimmagePlayers(match, rows, preRows);
  const recent = recentScrimmagesFor(match);
  const savedPayload = match.scrimmage_teams || null;
  const myId = state.profile?.id || null;
  let includeLate = savedPayload?.includeLate !== false;
  // 이 경기의 묶기(같은 팀)·분리(다른 팀) 규칙 — DB 변경 없이 이 기기(localStorage)에만 둔다(2026-12-29 키 그대로).
  let rules = loadScrimmageRules(match.id);
  let teamCount = Number(savedPayload?.teamCount) === 3 ? 3 : 2;
  // 저장된 편성 없이 다시 열었는데 분리 그룹이 3명이면 3팀으로 시작해야 규칙이 맞는다(그렇지 않으면 2팀이라 사유가 난다).
  if (!savedPayload && rules.mustSeparate.some((group) => group.length >= 3)) teamCount = 3;
  let variant = 0;
  let selection = null;
  let saving = false;
  let teamKeys = null; // 팀 자리별로 고른 조끼 색 key — 다시 짜기·팀 수 변경에도 유지한다
  let activeTeam = 0; // 안쪽 팀 탭(지금 보고 있는 팀 index)
  let step = 1; // 1 팀 수 · 2 묶기 · 3 분리 · 4 결과·저장
  let pairSelected = [];
  let separateSelected = [];
  let pairError = '';
  let separateError = '';

  function roster() {
    if (imported) return imported;
    return includeLate ? all : all.filter((player) => player.status === 'going');
  }

  const nameOf = (id) => roster().find((player) => String(player.user_id) === String(id))?.name || id;
  const namesOf = (ids) => ids.map(nameOf).join(' · ');

  /** 지금 팀 목록의 색 key를 자리별로 기억한다. */
  function rememberTeamKeys(teams) {
    teamKeys = (teams || []).map((team, index) => paletteFor(team)?.key || defaultTeamColor(index).key);
  }

  function split() {
    return buildTeams(roster(), { teamCount, variant, recentTeams: recent, teamKeys, constraints: rules });
  }

  function myIndexOf(teams) {
    if (!myId) return -1;
    return (teams || []).findIndex((team) => (team.members || []).some((member) => isMyPlayer(member, myId)));
  }

  /** 팀 하나의 조끼 색을 바꾼다 — 8색 팔레트, 고르는 즉시 그 팀의 유니폼·탭 색이 바뀌고 저장할 때 새 색이 실린다. */
  function changeTeamColor(teamIndex, key) {
    const preset = paletteFor(key);
    if (!preset || !result.teams[teamIndex]) return;
    const current = teamKeys || result.teams.map((team, index) => paletteFor(team)?.key || defaultTeamColor(index).key);
    const nextKeys = [...current];
    while (nextKeys.length < result.teams.length) nextKeys.push(defaultTeamColor(nextKeys.length).key);
    nextKeys[teamIndex] = preset.key;
    teamKeys = nextKeys;
    result = { ...result, teams: recolorTeam(result.teams, teamIndex, preset.key) };
    draw();
  }

  /** 저장 제한 사유 — 서버는 참석(참석·지각) 투표한 팀원만 편성에 넣는다. */
  function saveBlockReason() {
    const list = roster();
    if (list.some((player) => player.guest)) return '명단에 미가입 용병이 있어 서버에는 저장할 수 없어요. 참석 투표한 팀원만 저장되니, 이 편성은 화면으로 공유해 주세요.';
    if (list.some((player) => player.status !== 'going' && player.status !== 'late')) {
      return '참석 투표하지 않은 팀원이 있어 저장할 수 없어요. 투표를 받은 뒤 이대로 저장해 주세요.';
    }
    return '';
  }

  /** 저장된 편성이 지금 참석자와 정확히 같으면 그대로 이어서 보여 준다. */
  function restoredSplit() {
    const saved = hydrateTeams(savedPayload, roster());
    if (!saved) return null;
    const savedIds = new Set(saved.teams.flatMap((team) => team.members.map((member) => member.user_id)));
    const current = roster();
    if (!current.length || !current.every((player) => savedIds.has(player.user_id))) return null;
    const totals = saved.teams.map((team) => team.total);
    const overlap = overlapSummary(saved.teams, recent);
    const check = normalizeConstraints(current, rules, { teamCount: saved.teams.length });
    const violations = check.ok
      ? checkTeamRules(saved.teams, { pairGroups: check.pairGroups, separateGroups: check.separateGroups, recentTeams: recent })
      : [check.error];
    return {
      teams: saved.teams,
      teamCount: saved.teams.length,
      playerCount: savedIds.size,
      spread: totals.length ? Math.max(...totals) - Math.min(...totals) : 0,
      overlap,
      overlapCount: overlap.total,
      overlapPrev: overlap.prev,
      recentOverlapPairs: overlap.total,
      exactMatchAvoided: recent.length > 0 && !violations.some((text) => text.includes('완전히 같은 팀')),
      ruleError: check.ok ? null : check.error,
      ruleViolations: violations,
      pairGroups: check.pairGroups,
      separateGroups: check.separateGroups,
    };
  }

  const restored = restoredSplit();
  if (restored) rememberTeamKeys(restored.teams);
  // 저장된 편성이 지금 참석자와 달라 새로 짜더라도, 예전에 고른 조끼 색은 같은 자리에 이어 쓴다.
  else if (Array.isArray(savedPayload?.teams) && savedPayload.teams.length === teamCount) rememberTeamKeys(savedPayload.teams);
  let result = restored || split();
  teamCount = result.teams.length;
  if (!teamKeys) teamKeys = teamColorsFor(teamCount).map((item) => item.key);
  const initialMine = myIndexOf(result.teams);
  activeTeam = initialMine >= 0 ? initialMine : 0;

  // -------------------------------------------------------------------------
  // DOM — 단계 표시 · 4개 패널 · 하단 버튼
  // -------------------------------------------------------------------------

  const dotsHost = h('div', { class: 'wz-dots', role: 'list', 'aria-label': '팀 짜기 4단계' });

  // 1단계 — 팀 수 · 지각 포함
  const teamCards = h('div', { class: 'wz-team-cards', role: 'radiogroup', 'aria-label': '팀 수' });
  const lateToggle = h(
    'div',
    { class: 'nm-late wz-late' },
    h('span', { class: 'nm-late-label wz-late-label' }, '지각 포함'),
    switchToggle({
      checked: includeLate,
      label: '지각 포함',
      onChange: (next) => setIncludeLate(next),
    }),
  );
  const attendanceLabel = h('p', { class: 'wz-attendance', dataset: { attendance: '' } });

  // 2단계 — 묶기 (같은 팀)
  const pairChipsHost = h('div', { class: 'rule-chips wz-chips', role: 'group', 'aria-label': '묶을 선수 고르기' });
  const pairAddBtn = button('', { block: true, kind: 'soft' });
  const pairErrorBox = h('p', { class: 'rule-error wz-error', role: 'alert', hidden: true });
  const pairGroupsHost = h('div', { class: 'rule-groups wz-groups' });
  pairAddBtn.addEventListener('click', addPair);

  // 3단계 — 분리 (다른 팀)
  const quickBtn = h(
    'button',
    { class: 'rule-quick-btn wz-quick-btn', type: 'button', dataset: { action: 'lowest-three-separate' }, onclick: addLowestThree },
    icon('sparkles', { size: 14 }),
    h('span', null, '하위 티어 3명 분리'),
  );
  const quickNote = h('span', { class: 'rule-quick-note wz-quick-note' });
  const separateChipsHost = h('div', { class: 'rule-chips wz-chips', role: 'group', 'aria-label': '분리할 선수 고르기' });
  const separateAddBtn = button('', { block: true, kind: 'soft' });
  const separateErrorBox = h('p', { class: 'rule-error wz-error', role: 'alert', hidden: true });
  const separateGroupsHost = h('div', { class: 'rule-groups wz-groups' });
  separateAddBtn.addEventListener('click', addSeparate);

  // 4단계 — 결과 확인 · 스왑 · 저장 (어두운 무대 · v4 뉴모피즘 유니폼)
  const tabsHost = h('div', { class: 'nm-tabs-host' });
  const swatchRow = h('div', { class: 'team-color-picker nm-swatches', role: 'group', 'aria-label': '조끼 색 고르기' });
  const gridHost = h('div', { class: 'nm-grid-host', role: 'tabpanel' });
  const summaryLabel = h('span', { class: 'section-note nm-summary' });
  const overlapLabel = h('div', { class: 'scrimmage-overlap-row nm-overlap' });
  const notice = h('p', { class: 'scrimmage-notice nm-notice' });
  const ruleWarn = h('p', { class: 'scrimmage-notice nm-notice nm-rule-warn', hidden: true });
  const backLink = h('button', { class: 'wz-back-link', type: 'button', dataset: { action: 'wizard-back' }, onclick: () => goStep(prevStep(step)) }, '← 이전');
  const importHint = imported
    ? h('p', { class: 'nm-hint' }, `올린 명단 ${imported.length}명으로 짜고 있어요. 참석 투표 명단으로 돌아가려면 시트를 닫고 [팀 짜기]를 누르세요.`)
    : null;

  const panels = {
    1: h(
      'section',
      { class: 'wz-step', dataset: { step: '1' }, 'aria-label': '1단계 팀 수 · 지각 포함' },
      h('h3', { class: 'wz-title' }, '몇 팀으로 나눌까요?'),
      h('p', { class: 'wz-sub' }, '팀 수와 지각 포함 여부를 먼저 고르세요.'),
      teamCards,
      lateToggle,
      attendanceLabel,
    ),
    2: h(
      'section',
      { class: 'wz-step', dataset: { step: '2' }, 'aria-label': '2단계 묶기' },
      h('h3', { class: 'wz-title' }, '묶기 · 같은 팀'),
      h('p', { class: 'rule-hint wz-hint' }, '같이 뛸 인원을 2명 이상 골라 한 팀으로 묶어요.'),
      pairChipsHost,
      pairAddBtn,
      pairErrorBox,
      pairGroupsHost,
    ),
    3: h(
      'section',
      { class: 'wz-step', dataset: { step: '3' }, 'aria-label': '3단계 분리' },
      h('h3', { class: 'wz-title' }, '분리 · 다른 팀'),
      h('p', { class: 'rule-hint wz-hint' }, '서로 다른 팀에 있어야 할 인원을 골라요.'),
      h('div', { class: 'rule-helper wz-helper' }, quickBtn, quickNote),
      separateChipsHost,
      separateAddBtn,
      separateErrorBox,
      separateGroupsHost,
    ),
    4: h(
      'section',
      { class: 'wz-step wz-step-result', dataset: { step: '4' }, 'aria-label': '4단계 결과 확인 · 저장' },
      h(
        'div',
        { class: 'nm-shell wz-stage' },
        h('div', { class: 'nm-board scrimmage-sheet' }, h('div', { class: 'nm-head' }, summaryLabel, backLink), importHint, tabsHost, swatchRow, gridHost, notice, overlapLabel, ruleWarn),
      ),
    ),
  };

  // 하단 내비게이션 — 1단계 [다음] / 2·3단계 [이전][다음] / 4단계 [다시 짜기][이대로 저장]
  const prevBtn = button('이전', { kind: 'ghost', onClick: () => goStep(prevStep(step)) });
  const nextBtn = button('다음', { kind: 'primary', size: 'lg', onClick: () => goStep(nextStep(step)) });
  const rerollBtn = button('다시 짜기', { kind: 'ghost', iconName: 'refresh', onClick: () => reroll() });
  const saveBtn = button('이대로 저장', { kind: 'primary', size: 'lg', iconName: 'check', onClick: () => void save() });
  const footer = h('div', { class: 'scrimmage-footer nm-footer wz-footer' }, prevBtn, rerollBtn, nextBtn, saveBtn);

  const el = h('div', { class: 'wz' }, dotsHost, panels[1], panels[2], panels[3], panels[4]);

  // -------------------------------------------------------------------------
  // 상태 변경
  // -------------------------------------------------------------------------

  function setTeamCount(nextCount) {
    const next = Number(nextCount) === 3 ? 3 : 2;
    if (next === teamCount) return;
    // 지금 고른 조끼 색은 자리별로 유지하고, 새로 생긴 팀은 기본 색을 준다.
    const kept = teamKeys || result.teams.map((team, index) => paletteFor(team)?.key || defaultTeamColor(index).key);
    teamKeys = teamColorsFor(next, kept).map((item) => item.key);
    teamCount = next;
    variant = 0;
    selection = null;
    activeTeam = 0;
    result = split();
    draw();
  }

  function setIncludeLate(next) {
    includeLate = Boolean(next);
    variant = 0;
    selection = null;
    activeTeam = 0;
    result = split();
    draw();
  }

  /** 규칙 변경 — 이 기기에 저장하고 그 규칙으로 다시 짠다(다시 짜기·팀 수 변경에도 유지). */
  function applyRules(nextRules) {
    rules = sanitizeRules(nextRules);
    saveScrimmageRules(match.id, rules);
    variant = 0;
    selection = null;
    activeTeam = 0;
    result = split();
  }

  function reroll() {
    variant += 1;
    selection = null;
    result = split();
    activeTeam = 0;
    draw();
  }

  function toggleChip(kind, id) {
    if (kind === 'pair') {
      pairSelected = pairSelected.includes(id) ? pairSelected.filter((item) => item !== id) : [...pairSelected, id];
      pairError = '';
    } else {
      separateSelected = separateSelected.includes(id) ? separateSelected.filter((item) => item !== id) : [...separateSelected, id];
      separateError = '';
    }
    draw();
  }

  /** 검증을 통과한 규칙만 적용한다 — 불가능한 규칙이면 사유를 보여 주고 그대로 둔다. */
  function commitRules(kind, next, errorText) {
    const check = normalizeConstraints(roster(), next, { teamCount });
    if (!check.ok) {
      if (kind === 'pair') pairError = check.error;
      else separateError = check.error;
      draw();
      return false;
    }
    if (kind === 'pair') {
      pairSelected = [];
      pairError = '';
    } else {
      separateSelected = [];
      separateError = '';
    }
    applyRules(next);
    draw();
    return true;
  }

  function addPair() {
    if (pairSelected.length < 2) return;
    const added = addRuleGroup(rules, 'pair', pairSelected);
    if (!added.added) {
      pairError = '같은 인원 구성이 이미 있어요.';
      draw();
      return;
    }
    commitRules('pair', added.rules);
  }

  function addSeparate() {
    if (separateSelected.length < 2) return;
    const added = addRuleGroup(rules, 'separate', separateSelected);
    if (!added.added) {
      separateError = '같은 인원 구성이 이미 있어요.';
      draw();
      return;
    }
    commitRules('separate', added.rules);
  }

  function removeRule(kind, index) {
    commitRules(kind, removeRuleGroup(rules, kind, index));
  }

  function addLowestThree() {
    const quick = quickSeparateLowest(rules, roster(), { teamCount, size: 3 });
    if (!quick.ok) {
      separateError = quick.error;
      draw();
      return;
    }
    separateSelected = [];
    commitRules('separate', quick.rules);
  }

  function sameSelection(teamIndex, player) {
    return selection && selection.teamIndex === teamIndex && selection.userId === player.user_id;
  }

  function pick(teamIndex, player) {
    if (!selection) {
      selection = { teamIndex, userId: player.user_id };
      draw();
      return;
    }
    if (selection.teamIndex === teamIndex) {
      selection = null;
      draw();
      return;
    }
    const teams = swapPlayers(result.teams, selection, { teamIndex, userId: player.user_id });
    const totals = teams.map((team) => team.total);
    const overlap = overlapSummary(teams, recent);
    // 수동 스왑 뒤 규칙 위반은 강제로 되돌리지 않고 경고 배지로만 보여 준다(운영진 최종 조정 허용).
    const violations = checkTeamRules(teams, {
      pairGroups: result.pairGroups || [],
      separateGroups: result.separateGroups || [],
      recentTeams: recent,
    });
    result = {
      ...result,
      teams,
      spread: totals.length ? Math.max(...totals) - Math.min(...totals) : 0,
      overlap,
      overlapCount: overlap.total,
      overlapPrev: overlap.prev,
      recentOverlapPairs: overlap.total,
      exactMatchAvoided: recent.length > 0 && !violations.some((text) => text.includes('완전히 같은 팀')),
      ruleViolations: violations,
    };
    selection = null;
    draw();
    const swapped = gridHost.querySelector('.nm-kit-grid');
    swapped?.classList.add('is-swapped');
    window.setTimeout(() => swapped?.classList.remove('is-swapped'), 420);
  }

  function goStep(target) {
    const at = clampStep(target);
    if (at === step) return;
    if (at > step && !canProceed(step, { playerCount: roster().length })) return;
    step = at;
    if (step === 4) {
      selection = null;
      if (!result) result = restoredSplit() || split();
      activeTeam = Math.max(0, Math.min(activeTeam, result.teams.length - 1));
      if (activeTeam === 0) {
        const mine = myIndexOf(result.teams);
        if (mine >= 0) activeTeam = mine;
      }
    }
    draw();
    onStepChange?.(step);
  }

  async function save() {
    if (saving) return;
    saving = true;
    draw();
    const payload = {
      teamCount: result.teams.length,
      includeLate,
      teams: result.teams.map((team) => ({
        key: team.key,
        name: team.name,
        color: team.color,
        soft: team.soft,
        text: team.text,
        members: team.members.map((member) => member.user_id),
      })),
    };
    try {
      const saved = await matchesApi.saveScrimmageTeams(match.id, payload);
      match.scrimmage_teams = saved || payload;
      toast('팀 편성을 저장했습니다. 팀원 모두가 내 조끼 색을 볼 수 있어요.', { kind: 'ok', ms: 3400 });
      onRequestClose?.();
      onSaved?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4400 });
      saving = false;
      draw();
    }
  }

  // -------------------------------------------------------------------------
  // 그리기
  // -------------------------------------------------------------------------

  function renderGroups(host, kind, groups, emptyText) {
    if (!groups.length) {
      mount(host, h('p', { class: 'rule-empty wz-empty' }, emptyText));
      return;
    }
    mount(
      host,
      ...groups.map((group, index) =>
        h(
          'div',
          { class: 'rule-group wz-group', dataset: { ruleGroup: String(index) } },
          h('span', { class: 'rule-group-names' }, namesOf(group)),
          h(
            'button',
            {
              class: 'rule-group-x',
              type: 'button',
              'aria-label': `${namesOf(group)} 삭제`,
              onclick: () => removeRule(kind, index),
            },
            icon('x', { size: 14 }),
          ),
        ),
      ),
    );
  }

  function renderChips(host, selected, kind, players) {
    mount(
      host,
      ...players.map((player) => {
        const id = String(player.user_id);
        const on = selected.includes(id);
        return h(
          'button',
          {
            class: `rule-chip${on ? ' is-selected' : ''}`,
            type: 'button',
            'aria-pressed': on ? 'true' : 'false',
            dataset: { rulePlayer: id },
            onclick: () => toggleChip(kind, id),
          },
          player.name,
        );
      }),
    );
  }

  function draw() {
    const at = clampStep(step);
    const players = roster();
    const emptyTeam = result.teams.some((team) => team.count === 0);
    const blockReason = saveBlockReason();
    const canSave = !emptyTeam && result.playerCount >= 2 && !blockReason;

    // 상단 — 4개 점 인디케이터(현재 단계 강조 · 지난 단계 체크 색)
    mount(
      dotsHost,
      ...WIZARD_STEPS.map((meta) =>
        h(
          'span',
          {
            class: `wz-dot-item${meta.step === at ? ' is-active' : ''}${meta.step < at ? ' is-done' : ''}`,
            role: 'listitem',
            'aria-current': meta.step === at ? 'step' : null,
            dataset: { step: String(meta.step) },
          },
          h('i', { class: 'wz-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'wz-dot-label' }, meta.short),
        ),
      ),
    );
    dotsHost.setAttribute('aria-label', `팀 짜기 ${stepLabel(at)}`);

    for (const [num, panel] of Object.entries(panels)) panel.hidden = Number(num) !== at;

    // 1단계
    mount(
      teamCards,
      ...[2, 3].map((n) =>
        h(
          'button',
          {
            class: `wz-team-card${teamCount === n ? ' is-active' : ''}`,
            type: 'button',
            role: 'radio',
            'aria-checked': teamCount === n ? 'true' : 'false',
            dataset: { teamCount: String(n) },
            onclick: () => setTeamCount(n),
          },
          h('b', { class: 'wz-team-card-num' }, `${n}팀`),
          h('span', { class: 'wz-team-card-sub' }, n === 2 ? '둘로 나눠요' : '셋으로 나눠요'),
        ),
      ),
    );
    attendanceLabel.textContent = `참석 ${players.length}명`;
    attendanceLabel.dataset.count = String(players.length);

    // 2단계 — 묶기
    renderChips(pairChipsHost, pairSelected, 'pair', players);
    pairAddBtn.textContent =
      pairSelected.length >= 2 ? `선택한 ${pairSelected.length}명 같은 팀 묶기` : '같은 팀으로 묶을 인원 고르기';
    pairAddBtn.disabled = pairSelected.length < 2;
    pairErrorBox.textContent = pairError;
    pairErrorBox.hidden = !pairError;
    renderGroups(pairGroupsHost, 'pair', rules.mustPair, '묶은 인원이 아직 없어요.');

    // 3단계 — 분리
    renderChips(separateChipsHost, separateSelected, 'separate', players);
    separateAddBtn.textContent =
      separateSelected.length >= 2 ? `선택한 ${separateSelected.length}명 다른 팀 분리` : '다른 팀으로 나눌 인원 고르기';
    separateAddBtn.disabled = separateSelected.length < 2;
    separateErrorBox.textContent = separateError;
    separateErrorBox.hidden = !separateError;
    quickBtn.disabled = !(teamCount === 3 && players.length >= 3);
    quickNote.textContent = teamCount === 3 ? '' : '3팀일 때 사용할 수 있어요';
    quickNote.hidden = teamCount === 3;
    renderGroups(separateGroupsHost, 'separate', rules.mustSeparate, '분리한 인원이 아직 없어요.');

    // 4단계 — 결과 확인 · 스왑 · 저장
    if (!result.teams[activeTeam]) activeTeam = 0;
    const current = result.teams[activeTeam] || result.teams[0];
    const kitSpec = kitForTeam(current);
    summaryLabel.textContent = `${result.playerCount}명 · ${result.teams.length}팀`;

    mount(
      tabsHost,
      neumorphTeamTabs(result.teams, {
        activeIndex: activeTeam,
        withCounts: true,
        hasPick: (index) => Boolean(selection && selection.teamIndex === index),
        onSelect: (index) => {
          if (index === activeTeam) return;
          activeTeam = index;
          draw();
        },
      }),
    );

    // 조끼 색 8색 — 지금 보고 있는 팀(activeTeam)의 색을 바꾼다.
    mount(
      swatchRow,
      ...TEAM_PALETTE.map((item) => {
        const preset = kitForTeam(item);
        const active = preset.key === kitSpec.key;
        return h(
          'button',
          {
            class: `team-swatch nm-swatch${active ? ' is-active' : ''}`,
            type: 'button',
            'aria-pressed': active ? 'true' : 'false',
            'aria-label': `${item.label} 조끼 (${item.name})`,
            style: { '--swatch': preset.body },
            dataset: { swatch: preset.key },
            onclick: () => changeTeamColor(activeTeam, item.key),
          },
          h('span', { class: 'team-swatch-dot nm-swatch-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'team-swatch-label' }, item.label),
        );
      }),
    );

    // 3열 그리드 — 지금 탭의 팀 유니폼만. 유니폼을 탭하면 선택, 다른 팀 탭의 선수를 탭하면 스왑.
    mount(
      gridHost,
      neumorphKitGrid(current, {
        kitKey: kitSpec.key,
        myId,
        interactive: true,
        picked: (player) => sameSelection(activeTeam, player),
        onPick: (player) => pick(activeTeam, player),
      }),
    );
    renderKits(gridHost);

    const recentStatus = describeRecentOverlap(result);
    overlapLabel.replaceChildren(
      ...(recentStatus
        ? [
            h('span', { class: 'scrimmage-overlap-badge' }, icon('refresh', { size: 14 }), recentStatus),
            result.overlap?.items?.length > 1
              ? h('span', { class: 'scrimmage-overlap-sub' }, describeOverlap(result.overlap))
              : null,
          ].filter(Boolean)
        : []),
    );
    const warnings = Array.isArray(result.ruleViolations) ? result.ruleViolations : [];
    const ruleMessage = result.ruleError || warnings[0] || '';
    ruleWarn.textContent = ruleMessage ? `규칙 확인: ${ruleMessage}` : '';
    ruleWarn.hidden = !ruleMessage;
    notice.textContent = selection
      ? '바꿀 상대 선수를 다른 팀 탭에서 고른 뒤 탭하세요.'
      : emptyTeam
        ? '팀마다 최소 1명이 필요해요. 팀 수를 줄이거나 참석 인원을 더 모아 주세요.'
        : blockReason || '유니폼을 탭한 뒤 다른 팀 탭에서 선수를 탭하면 서로 바뀝니다.';
    notice.classList.toggle('is-warn', (emptyTeam || Boolean(blockReason)) && !selection);

    // 하단 버튼 — 단계별로 보임·글자·비활성
    const nav = wizardFooter(at, { playerCount: players.length, saving, canSave });
    prevBtn.hidden = !nav.prev;
    nextBtn.hidden = !nav.next;
    rerollBtn.hidden = !nav.reroll;
    saveBtn.hidden = !nav.save;
    if (nav.prev) {
      prevBtn.textContent = nav.prev.label;
      prevBtn.disabled = nav.prev.disabled;
    }
    if (nav.next) {
      nextBtn.textContent = nav.next.label;
      nextBtn.disabled = nav.next.disabled;
    }
    if (nav.reroll) {
      rerollBtn.disabled = nav.reroll.disabled;
    }
    if (nav.save) {
      saveBtn.replaceChildren(icon('check', { size: 17 }), nav.save.label);
      saveBtn.disabled = nav.save.disabled;
    }
  }

  draw();
  return {
    el,
    footer,
    /** openSheet 헤더(부제목)가 준비된 뒤 현재 단계를 다시 알린다. */
    announce: () => onStepChange?.(step),
  };
}

/**
 * 자동 팀 짜기 시트 = 4단계 슬라이드 위저드 (web-0.26.0) — 회장·부회장 전용.
 * 저장은 save_scrimmage_teams RPC(운영진 중에서도 회장·부회장만, 서버 0046이 재검증).
 * 최근 자체전 편성이 있으면 같은 팀이었던 선수 쌍을 최대한 갈라 놓고, 겹친 쌍 수를 배지로 보여 준다.
 */
function openScrimmageSheet(match, rows, { onSaved, imported = null, preRows = [] } = {}) {
  let sheet = null;
  let subtitleEl = null;
  const suffix = imported ? ` · 올린 명단 ${imported.length}명` : '';
  const wizard = createScrimmageWizard(match, rows, {
    imported,
    preRows,
    onRequestClose: () => sheet?.close(),
    onSaved,
    onStepChange: (step) => {
      if (subtitleEl) subtitleEl.textContent = `${stepLabel(step)} · ${match.title}${suffix}`;
    },
  });
  sheet = openSheet({
    title: '⚽ 팀 짜기',
    subtitle: `${stepLabel(1)} · ${match.title}${suffix}`,
    sheetClass: 'scrimmage-wizard-sheet',
    footer: wizard.footer,
    render: (body) => {
      subtitleEl = body.closest('.sheet')?.querySelector('.sheet-titles p') || null;
      body.appendChild(wizard.el);
      wizard.announce();
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 팀 → 라인업 탭의 자체전 인라인 배분 보드 (web-0.22.1)
// ---------------------------------------------------------------------------

/** 공개 전 일반 팀원이 보는 잠금 카드 — 공개 시각·남은 시간이 1초마다 줄어든다. */
function lockedScrimmageNotice({ match, reveal, onReveal }) {
  const revealText = reveal.revealAt ? fmt.formatClock(reveal.revealAt) : '경기 시작 10분 전';
  const holder = h('div', { class: 'card lineup is-locked scrimmage-inline' });
  const clock = h('b', { class: 'lu-timer-value', role: 'timer' }, countdownText(reveal.remainingMs));
  holder.append(
    h(
      'div',
      { class: 'lu-lock' },
      h('div', { class: 'lu-lock-top' }, h('span', { class: 'lu-lock-icon' }, icon('lock', { size: 17 })), '경기 10분 전 공개'),
      h('p', { class: 'lu-lock-title' }, '자체전 팀 편성은 경기 시작 10분 전에 공개됩니다'),
      h('p', { class: 'lu-lock-sub' }, h('b', null, revealText), ' 공개 · 경기 ', fmt.formatClock(match.kickoff_at)),
      h(
        'div',
        { class: 'lu-timer' },
        h('span', { class: 'lu-timer-label' }, '공개까지'),
        clock,
        h('span', { class: 'lu-timer-unit' }, '남음'),
      ),
    ),
  );
  const timerId = setInterval(() => {
    if (!holder.isConnected) {
      clearInterval(timerId);
      return;
    }
    const left = reveal.revealAt - Date.now();
    if (left <= 0) {
      clearInterval(timerId);
      onReveal?.();
      return;
    }
    clock.textContent = countdownText(left);
  }, 1000);
  return holder;
}

/**
 * 저장된 자체전 편성의 읽기 전용 v4 뉴모피즘 무대 — 공개된 팀원·다른 운영진·회장·부회장이 같이 쓴다.
 * 안쪽 팀 탭 + 3열 유니폼 그리드(탭 이동만, 색·스왑·저장 없음). 등번호·티어 배지·점수·비율 막대 없음(0040).
 */
function savedScrimmageStage(match, rows, preRows, summary, { hint = '운영진이 팀을 짜면 여기에서 내 조끼 색과 팀원 명단을 볼 수 있습니다.' } = {}) {
  const players = scrimmagePlayers(match, rows, preRows);
  const saved = applyScrimmageSummary(hydrateTeams(match.scrimmage_teams, players), summary);
  if (!saved) {
    return h('div', { class: 'card scrimmage-inline' }, h('p', { class: 'hint-box' }, hint));
  }
  const myId = state.profile?.id || null;
  const myTeam = saved.teams.find((team) => myId && (team.members || []).some((member) => isMyPlayer(member, myId)));
  const myIndex = saved.teams.indexOf(myTeam);
  let activeTeam = myIndex >= 0 ? myIndex : 0;
  const tabsHost = h('div', { class: 'nm-tabs-host' });
  const gridHost = h('div', { class: 'nm-grid-host' });

  function draw() {
    if (!saved.teams[activeTeam]) activeTeam = 0;
    const team = saved.teams[activeTeam] || saved.teams[0];
    const spec = kitForTeam(team);
    mount(
      tabsHost,
      neumorphTeamTabs(saved.teams, {
        activeIndex: activeTeam,
        withCounts: true,
        onSelect: (index) => {
          if (index === activeTeam) return;
          activeTeam = index;
          draw();
        },
      }),
    );
    mount(gridHost, neumorphKitGrid(team, { kitKey: spec.key, myId, interactive: false }));
    renderKits(gridHost);
  }

  draw();
  const stage = h('div', { class: 'nm-shell nm-shell-readonly' }, h('div', { class: 'nm-board' }, tabsHost, gridHost));
  return h('div', { class: 'scrimmage-inline nm-inline' }, stage);
}

/**
 * 일반 팀원(그리고 팀 짜기 권한이 없는 주장·코치·서기)의 자체전 보기 — 공개 전에는 잠금,
 * 공개 후에는 저장된 팀을 어두운 무대(#11171F) 위 둥근 유니폼으로 보여 준다(읽기 전용).
 * 등번호·티어 배지·점수·비율 막대는 그리지 않는다(0040 타인 티어 비공개 원칙).
 */
function memberScrimmageBoard(match, rows, preRows, summary, { onRefresh = null } = {}) {
  const reveal = lineupReveal({
    kickoffAt: match.kickoff_at,
    canManage: false,
    revealMode: match.lineup_reveal_mode || 'auto',
    revealedAt: match.lineup_revealed_at || null,
  });
  if (reveal.locked) return lockedScrimmageNotice({ match, reveal, onReveal: onRefresh });
  return savedScrimmageStage(match, rows, preRows, summary);
}

/**
 * 팀 → 라인업 탭에서 자체전(`match_type === 'scrimmage'`) 경기를 고르면 1Q~4Q 쿼터 보드 대신
 * v4 뉴모피즘 유니폼 보드를 이 탭 안에 그린다 (web-0.24.0 → web-0.26.0 4단계 위저드).
 *   · 회장·부회장(0046): 상단 '팀원에게는 10분 전(HH:MM) 공개 + 지금 공개' 배너 + [팀 짜기] 버튼
 *     → 4단계 슬라이드 위저드 시트(openScrimmageSheet). 아래에는 저장된 편성을 읽기 전용으로 보여 준다.
 *   · 그 밖(주장·코치·서기·일반 팀원): 팀 짜기 버튼 없음 — 저장된 편성 읽기 전용(memberScrimmageBoard).
 */
export function scrimmageLineupBoard(match, rows, { preRows = [], summary = null, onSaved = null, onRefresh = null } = {}) {
  if (!canBuildScrimmageTeams()) return memberScrimmageBoard(match, rows, preRows, summary, { onRefresh });

  let revealMode = match.lineup_reveal_mode || 'auto';
  let revealedAt = match.lineup_revealed_at || null;
  const holder = h('div', { class: 'scrimmage-inline nm-inline' });

  function draw() {
    const reveal = lineupReveal({ kickoffAt: match.kickoff_at, canManage: true, revealMode, revealedAt });
    const banner = lineupRevealBanner({
      match,
      reveal,
      onChanged: (next) => {
        revealMode = next;
        revealedAt = next === 'now' ? new Date().toISOString() : null;
        draw();
      },
    });
    const startButton = button('팀 짜기', {
      kind: 'primary',
      block: true,
      size: 'lg',
      iconName: 'sparkles',
      onClick: () =>
        openScrimmageSheet(match, rows, {
          preRows,
          onSaved: () => {
            draw();
            onSaved?.();
          },
        }),
    });
    mount(
      holder,
      banner,
      startButton,
      savedScrimmageStage(match, rows, preRows, summary, {
        hint: '참석 인원의 티어와 포지션으로 두세 팀을 나눠 보세요. [팀 짜기]를 누르면 4단계로 안내해요.',
      }),
    );
  }

  draw();
  return holder;
}

// ---------------------------------------------------------------------------
// '오늘의 팀' 팝업 (web-0.24.0 · v4 뉴모피즘 유니폼)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// '오늘의 팀' 팝업 (web-0.22.0)
// ---------------------------------------------------------------------------

/**
 * '오늘의 팀' 바텀시트 (web-0.24.0 · v4 뉴모피즘 유니폼) — 경기 직전(킥오프 -10분 ~ +2시간,
 * 수동 공개면 그때부터)에 앱이 자동으로 띄우거나, 하단 '현재 매치 보기' 플로팅 바를 눌렀을 때 다시 연다.
 *
 *   · `오늘의 팀` + ✕ · `21:00 자체전 · 인하대 B구장` (실제 경기 정보)
 *   · 큰 둥근 뉴모피즘 내 팀 유니폼 히어로 1장 — 배경 박스·등번호·티어 없음, 내 이름 + ● 팀 이름
 *   · 안쪽 팀 탭(옐로우 | 주황 | 검정) + 같은 팀원 미니 둥근 유니폼 한 줄(이름만, 내 유니폼은 뺀다)
 *   · 운영진이면 편성 편집 시트(openScrimmageSheet)로 바로 이동
 *   · 팝업이 열려 있어도 하단 '현재 매치 보기' 플로팅 바를 그대로 둔다(body.today-teams-open)
 *
 * 닫으면 같은 경기의 자동 팝업을 다시 띄우지 않도록 localStorage
 * `jokbal:seenTeamPopup:<matchId>`에 기록한다(lib/activeMatch.js).
 */
export function openTodayTeamsSheet(match, ctx = null, { onChanged = null } = {}) {
  if (!match?.id) return null;
  let loaded = null; // 운영진 [편성 편집]이 그대로 쓰는 방금 읽은 투표 행
  const venue = String(match.pitch_name || '').trim() || '구장 미정';
  const subtitle = `${fmt.formatClock(match.kickoff_at)} ${matchKindLabel(match)} · ${venue}`;

  const sheet = openSheet({
    title: '오늘의 팀',
    subtitle,
    sheetClass: 'today-teams-sheet',
    onClose: () => {
      if (typeof document !== 'undefined') document.body?.classList.remove('today-teams-open');
      markTeamPopupSeen(match.id);
      onChanged?.();
    },
    render: async (body) => {
      mount(body, spinner('오늘의 팀을 불러오는 중…'));
      if (!state.members.length && state.teamId) await loadMembers(state.teamId).catch(() => []);
      // 2026-12-30(0046): 편성 편집 버튼은 회장·부회장만. 다른 운영진(주장·코치·서기)·팀원은 읽기 전용.
      const staff = canManage();
      const builder = canBuildScrimmageTeams();
      const [rsvps, preRsvps, summary] = await Promise.all([
        loadRsvps(match.id, true),
        loadPreRsvps(match.id, true),
        // 0040: 일반 팀원은 남의 개인 티어가 NULL이라 서버 집계로 팀 정보를 얹는다(화면에 티어는 안 그린다).
        !staff && match.scrimmage_teams
          ? matchesApi.scrimmageSummary(match.id).catch(() => null)
          : Promise.resolve(null),
      ]);
      loaded = { rsvps, preRsvps };
      const players = scrimmagePlayers(match, rsvps, preRsvps);
      const saved = applyScrimmageSummary(hydrateTeams(match.scrimmage_teams, players), summary);
      if (!saved) {
        mount(
          body,
          emptyState({
            iconName: 'users',
            title: '아직 팀 편성이 없어요',
            body: builder
              ? '경기 상세의 자체전 팀 카드에서 [팀 짜기]를 누르면 여기에 내 조끼 색과 팀원이 표시됩니다.'
              : '회장·부회장이 팀을 짜면 여기에서 내 조끼 색과 팀원 명단을 볼 수 있습니다.',
          }),
        );
        return;
      }
      const myId = state.profile?.id || null;
      const mine = findMyTeam(match, { userId: myId, preRows: preRsvps });
      const myIndex = mine ? mine.index : -1;
      const myTeam = myIndex >= 0 ? saved.teams[myIndex] : null;
      const myMember = myTeam ? (myTeam.members || []).find((member) => isMyPlayer(member, myId)) || null : null;
      let activeTeam = myIndex >= 0 ? myIndex : 0;

      const heroHost = h('div', { class: 'nm-hero' });
      const tabsHost = h('div', { class: 'nm-tabs-host' });
      const miniHost = h('div', { class: 'nm-mini-host' });

      function drawHero() {
        if (!myTeam) {
          mount(heroHost, h('p', { class: 'nm-hero-none' }, '팀 명단에 내 이름이 없어요'));
          return;
        }
        const spec = kitForTeam(myTeam);
        const name = myMember?.name || '';
        mount(
          heroHost,
          h('span', {
            class: 'nm-hero-kit',
            dataset: { kit: spec.key, name, size: '236', label: `${name ? `${name} ` : ''}${spec.name} 유니폼` },
          }),
          h(
            'div',
            { class: 'nm-hero-team' },
            h('span', { class: 'nm-hero-dot', style: { background: spec.body }, 'aria-hidden': 'true' }),
            myTeam.name,
          ),
        );
        renderKits(heroHost);
      }

      function drawMini() {
        if (!saved.teams[activeTeam]) activeTeam = 0;
        const team = saved.teams[activeTeam] || saved.teams[0];
        const spec = kitForTeam(team);
        mount(
          tabsHost,
          neumorphTeamTabs(saved.teams, {
            activeIndex: activeTeam,
            withCounts: false,
            onSelect: (index) => {
              if (index === activeTeam) return;
              activeTeam = index;
              drawMini();
            },
          }),
        );
        const isMine = activeTeam === myIndex;
        const others = (team.members || []).filter((member) => !(isMine && isMyPlayer(member, myId)));
        if (!others.length) {
          mount(miniHost, h('p', { class: 'nm-mini-none' }, '같은 팀원이 없어요'));
          return;
        }
        const six = others.length >= 6;
        const size = six ? 60 : 72;
        mount(
          miniHost,
          h(
            'div',
            { class: `nm-mini-row${six ? ' is-six' : ''}`, role: 'list', 'aria-label': `${team.name} 팀원 ${others.length}명` },
            ...others.map((member) =>
              h(
                'div',
                { class: 'nm-mini', role: 'listitem' },
                h('span', {
                  class: 'nm-mini-kit',
                  dataset: { kit: spec.key, size: String(size), label: `${member.name} ${spec.name} 유니폼` },
                }),
                h('span', { class: 'nm-mini-name' }, member.name),
              ),
            ),
          ),
        );
        renderKits(miniHost);
      }

      drawHero();
      drawMini();

      const adminButton = builder
        ? button('편성 편집', {
            kind: 'primary',
            block: true,
            size: 'lg',
            iconName: 'edit',
            onClick: () => {
              const snapshot = loaded || { rsvps: [], preRsvps: [] };
              sheet.close();
              openScrimmageSheet(match, snapshot.rsvps, {
                preRows: snapshot.preRsvps,
                onSaved: () => {
                  onChanged?.();
                  void ctx?.render?.();
                },
              });
            },
          })
        : null;

      mount(
        body,
        h(
          'div',
          { class: 'stack today-teams nm-popup' },
          heroHost,
          tabsHost,
          miniHost,
          builder
            ? h(
                'div',
                { class: 'today-teams-admin' },
                h('p', { class: 'nm-hint' }, '회장·부회장은 편성 편집에서 조끼 색·팀원을 바로 바꿀 수 있어요.'),
                adminButton,
              )
            : null,
        ),
      );
    },
  });
  // 팝업이 열려 있는 동안에는 body.sheet-open 이어도 하단 '현재 매치 보기' 바를 위로 띄운다.
  if (typeof document !== 'undefined') document.body?.classList.add('today-teams-open');
  return sheet;
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

// 홈 화면 — ① 다가오는 경기 ② 다른 팀 매치 결과 ③ 게시판 요약보기 ④ 스토어.
// 섹션 제목과 순서는 lib/homeFeed.js의 HOME_SECTIONS가 정본이다(테스트가 같다).
//
// web-0.20.7 첫 화면 정리: 빈 구역은 큰 빈 카드 대신 숨기거나 슬림 1줄 링크로 줄이고,
// 스토어는 정식 오픈(STORE_STATUS.open) 전까지 숨긴다. 섹션 제목도 테두리 박스 대신
// 인라인 타이포(.sec-inline)로 둔다.

/** 홈의 섹션 제목 — 카드 박스가 아닌 인라인 타이포 헤더(pitch-bg.css .sec-inline). */
function homeSection(title, action = null) {
  const el = section(title, action);
  el.classList.add('sec-inline');
  return el;
}

function homeSectionHead(id, note = null, action = null) {
  const meta = HOME_SECTIONS.find((item) => item.id === id);
  return homeSection(
    meta ? meta.title : id,
    note ? h('span', { class: 'section-note' }, note) : action,
  );
}

/** 팀 상세의 '지난경기' 탭과 홈이 같은 경기 행을 쓴다. */

/** ① 다가오는 경기 — 다음 경기 히어로 + 남은 일정. 없으면 만들기 안내. */
async function upcomingSection(team, content, ctx, upcoming) {
  const next = upcoming[0];
  const note = upcoming.length ? `${upcoming.length}건` : null;
  content.appendChild(homeSectionHead('upcoming', note));

  if (!next) {
    content.appendChild(
      emptyState({
        iconName: 'calendar',
        title: '다음 경기가 없어요',
        body: canManage()
          ? '경기를 만들면 팀원에게 참석 투표가 열리고, D-day 카드가 여기에 바로 뜹니다.'
          : '운영진이 경기를 만들면 여기에 D-day 카드와 투표가 표시됩니다.',
        actionLabel: canManage() ? '경기 만들기' : null,
        onAction: () => openCreateMatch(ctx),
      }),
    );
    content.appendChild(
      h(
        'div',
        { class: 'list' },
        h(
          'button',
          {
            class: 'list-row',
            type: 'button',
            onclick: async () => {
              const code = currentTeam()?.invite_code || '';
              if (!code) return;
              try {
                await navigator.clipboard.writeText(code);
                toast(`초대코드 ${code}를 복사했습니다.`, { kind: 'ok' });
              } catch {
                toast(`초대코드는 ${code}입니다.`, { kind: 'info' });
              }
            },
          },
          h('span', { class: 'list-row-icon' }, icon('key', { size: 17 })),
          h(
            'div',
            { class: 'list-row-main' },
            h('span', { class: 'list-row-title' }, '팀원 초대'),
            h('span', { class: 'list-row-sub' }, `초대코드 ${currentTeam()?.invite_code || ''} · 눌러서 복사`),
          ),
          icon('copy', { size: 17, className: 'chev' }),
        ),
      ),
    );
    return;
  }

  const rows = combineRsvpRows(rsvpCache.get(next.id) || [], preRsvpCache.get(next.id) || [], state.members);
  // 구장 사진이 있으면 히어로 배경으로 쓴다(없으면 코트 그림 + '기본 이미지').
  let nextVenue = null;
  if (next.venue_id) {
    try {
      nextVenue = await venuesApi.get(next.venue_id);
    } catch {
      nextVenue = null;
    }
  }
  content.appendChild(
    heroCard(next, team, {
      rows,
      venue: nextVenue,
      myBadge: myMatchBadge(next, rows, state.profile?.id),
      onEdit: canManage() ? () => openEditMatch(ctx, next) : null,
      onVote: () => ctx.render(),
      onOpen: () => openMatchSheet(next, ctx),
      onShare: () => void shareMatchCard(next),
    }),
  );
  content.appendChild(quickDock(ctx));

  if (upcoming.length > 1) {
    content.appendChild(
      h(
        'div',
        { class: 'list v12-upcoming' },
        ...upcoming.slice(1).map((match) =>
          matchRow(
            match,
            combineRsvpRows(rsvpCache.get(match.id) || [], preRsvpCache.get(match.id) || [], state.members),
            () => openMatchSheet(match, ctx),
            {
              onEdit: canManage() ? () => openEditMatch(ctx, match) : null,
            },
          ),
        ),
      ),
    );
  }
}

/** ② 다른 팀 매치 결과 — 내가 가입한 다른 팀의 지난 경기. 결과가 없으면 큰 빈 카드 대신
 * 다른 팀이 없을 때만 슬림 1줄 `팀 추가` 링크를 두고, 그 밖에는 구역을 숨긴다(null). */
function otherResultsSection(rows, ctx) {
  const mode = otherResultsMode({ rows, teams: state.teams, currentTeamId: state.teamId });
  if (mode === 'hidden') return null;
  if (mode === 'slim-add') {
    return h(
      'div',
      { class: 'v12-sec' },
      h(
        'button',
        {
          class: 'v12-slim',
          type: 'button',
          onclick: () => openJoinTeam({ onDone: () => ctx.render() }),
        },
        h('span', { class: 'ic' }, icon('plus', { size: 15 })),
        h('span', { class: 'tt' }, '팀 추가'),
        h('span', { class: 'sub' }, '다른 팀 경기 결과도 여기에 모여요'),
        icon('chevron', { size: 14, className: 'chev' }),
      ),
    );
  }
  const head = homeSection(
    '다른 팀 매치 결과',
    h('span', { class: 'section-note' }, `${rows.length}건`),
  );
  return h(
    'div',
    { class: 'v12-sec' },
    head,
    h(
      'div',
      { class: 'list v12-results' },
      ...rows.map(({ team, match }) => {
        const tone = resultBadge(match);
        return h(
          'button',
          {
            class: 'v12-result',
            type: 'button',
            onclick: () => void openOtherTeamResult(team, match, ctx),
          },
          crest(team.name, { size: 34, logoUrl: team.logo_url, color: team.crest_color }),
          h(
            'div',
            { class: 'main' },
            h('b', null, match.title || matchKindLabelSafe(match)),
            h('span', null, `${team.name} · ${fmt.formatMonthDay(match.kickoff_at)} · ${match.quarter_count}쿼터`),
          ),
          badge(tone.text, tone.tone),
          icon('chevron', { size: 15, className: 'chev' }),
        );
      }),
    ),
  );
}

function matchKindLabelSafe(match) {
  if (!match || match.kind === 'practice') return '팀 연습';
  return match.match_type === 'scrimmage' ? '자체전' : '매칭';
}

/** 다른 팀 결과를 누르면 그 팀으로 바꿔 경기 상세를 연다(그 팀 경기는 그 팀 권한으로만 보인다). */
async function openOtherTeamResult(team, match, ctx) {
  try {
    if (team.id !== state.teamId) {
      selectTeam(team.id);
      await Promise.all([loadMembers(team.id), loadMatches(team.id)]);
      toast(`${team.name} 팀으로 바꿨습니다.`, { kind: 'ok' });
    }
    await openMatchSheet(match, ctx);
    void ctx.render();
  } catch (error) {
    toast(error?.message || '경기를 열지 못했습니다.', { kind: 'error', ms: 4200 });
  }
}

/** ③ 게시판 요약보기 — 최근 글 몇 줄 + 게시판으로. 글이 없으면 큰 빈 카드 대신 슬림 1줄 안내. */
function boardSummarySection(rows, ctx) {
  const head = homeSection(
    '게시판 요약보기',
    h(
      'button',
      {
        class: 'section-link',
        type: 'button',
        onclick: () => {
          window.location.hash = '#/board';
        },
      },
      '전체 보기',
      icon('chevron', { size: 12 }),
    ),
  );
  if (!rows.length) {
    return h(
      'div',
      { class: 'v12-sec' },
      head,
      h(
        'button',
        {
          class: 'v12-slim',
          type: 'button',
          onclick: () => {
            window.location.hash = '#/board';
          },
        },
        h('span', { class: 'ic' }, icon('board', { size: 15 })),
        h('span', { class: 'tt' }, '아직 게시판 글이 없어요'),
        h('span', { class: 'sub' }, '인원 모집·매칭 글 올려 보기'),
        icon('chevron', { size: 14, className: 'chev' }),
      ),
    );
  }
  return h(
    'div',
    { class: 'v12-sec' },
    head,
    h(
      'div',
      { class: 'list v12-board' },
      ...rows.map((row) =>
        h(
          'button',
          {
            class: 'v12-post',
            type: 'button',
            onclick: () => {
              window.location.hash = '#/board';
            },
          },
          h(
            'div',
            { class: 'main' },
            h(
              'div',
              { class: 'top' },
              h('span', { class: `v12-post-cat${row.category ? ` is-${row.category}` : ''}` }, row.categoryLabel),
              h('b', null, row.title),
            ),
            h(
              'span',
              { class: 'meta' },
              [row.region, row.author, row.age].filter(Boolean).join(' · '),
            ),
          ),
          icon('chevron', { size: 15, className: 'chev' }),
        ),
      ),
    ),
  );
}

/** ④ 스토어 — 팀 장비 진열대(판매 준비 중). 정식 오픈 전에는 홈에 그리지 않는다. */
function storeSection(ctx) {
  if (!homeStoreVisible()) return null;
  const items = storeHighlights();
  return h(
    'div',
    { class: 'v12-sec' },
    homeSection(
      '스토어',
      h(
        'button',
        {
          class: 'section-link',
          type: 'button',
          onclick: () => openStoreSheet(ctx),
        },
        '전체 보기',
        icon('chevron', { size: 12 }),
      ),
    ),
    h(
      'div',
      { class: 'v12-store' },
      ...items.map((item) =>
        h(
          'button',
          { class: 'v12-item', type: 'button', onclick: () => openStoreSheet(ctx, item.id) },
          h('span', { class: 'ic' }, icon(item.iconName, { size: 19 })),
          item.badge ? h('span', { class: 'tag' }, item.badge) : null,
          h('b', null, item.name),
          h('span', { class: 'p' }, formatPrice(item.price)),
          h('span', { class: 'st' }, h('i', null), STORE_STATUS.label),
        ),
      ),
    ),
    h('p', { class: 'v12-store-note' }, STORE_STATUS.note),
  );
}

/** 스토어 전체 보기 — 그룹별 진열 + 준비 중 안내. 결제는 없다. */
let storeSheetOpen = false;

export function openStoreSheet(ctx, focusId = null) {
  // 배너 클릭과 `#/store` 해시가 겹쳐도 시트가 두 장 쌓이지 않게.
  if (storeSheetOpen) return;
  storeSheetOpen = true;
  const sheet = openSheet({
    title: 'JOKBAL.L 스토어',
    subtitle: STORE_STATUS.label,
    onClose: () => {
      storeSheetOpen = false;
    },
    render: (body) => {
      const groups = storeByGroup();
      body.appendChild(
        h(
          'div',
          { class: 'stack v12-store-sheet' },
          ...groups.map((group) =>
            h(
              'div',
              { class: 'stack' },
              h('div', { class: 'v3-sec' }, h('h3', null, group.label), h('span', null, `${group.items.length}개`)),
              ...group.items.map((item) =>
                h(
                  'div',
                  { class: `v12-item-row${focusId === item.id ? ' is-focus' : ''}` },
                  h('span', { class: 'ic' }, icon(item.iconName, { size: 18 })),
                  h(
                    'div',
                    { class: 'main' },
                    h('b', null, item.name, item.badge ? h('span', { class: 'tag' }, item.badge) : null),
                    h('span', null, item.blurb),
                  ),
                  h('span', { class: 'price' }, formatPrice(item.price), h('i', null, ` / ${item.unit}`)),
                ),
              ),
            ),
          ),
          h(
            'p',
            { class: 'hint-box' },
            '지금은 진열만 해 두었습니다. 정식 오픈하면 팀 단위로 주문·결제하고, 배송지와 세금계산서까지 앱 안에서 처리합니다.',
          ),
          h(
            'button',
            {
              class: 'btn btn-ghost btn-block',
              type: 'button',
              onclick: () => {
                // 시트를 닫고 그 항목을 마이 화면 해시로 바꿔치기한다(뒤로가기=홈).
                sheet.close({ to: '#/my' });
              },
            },
            '스토어 오픈 알림은 1:1 문의로 남겨 주세요',
          ),
        ),
      );
    },
  });
}

/**
 * 홈 상단 광고 배너 — 다가오는 경기 카드 바로 위.
 *
 * 자리는 `#home-ad-slot` 하나로 고정이다(표준 모바일 배너 높이 72~90px). 지금은
 * config.js의 HOME_AD_BANNER(자체 배너)를 그리고, 나중에 외부 광고로 바꿀 때는
 * enabled를 끄고 이 컨테이너에 광고 스크립트를 넣으면 된다. 누르면 외부 링크는
 * 새 탭, `#/…` 해시는 앱 안에서 열린다(`#/store`는 스토어 시트).
 */
export function homeAdBanner(team) {
  if (!shouldShowHomeAd(HOME_AD_BANNER, { team })) return null;
  const ad = normalizeAdConfig(HOME_AD_BANNER);
  const target = adTarget(ad.href);

  function open() {
    if (target.kind === 'external') {
      window.open(target.url, '_blank', 'noopener,noreferrer');
      return;
    }
    const route = internalAdRoute(ad.href);
    if (!route) return;
    if (route.route === 'store') {
      openStoreSheet(null);
      return;
    }
    window.location.hash = route.hash;
  }

  return h(
    'section',
    {
      class: 'v12-ad',
      id: HOME_AD_SLOT_ID,
      'data-ad-slot': 'home',
      'data-ad-heights': `${HOME_AD_HEIGHT.min}-${HOME_AD_HEIGHT.max}`,
      'aria-label': '광고',
    },
    h(
      'button',
      {
        class: `v12-ad-inner${ad.imageUrl ? ' has-image' : ''}`,
        type: 'button',
        onclick: open,
      },
      ad.imageUrl
        ? h('img', { class: 'v12-ad-img', src: ad.imageUrl, alt: '', loading: 'lazy' })
        : h('span', { class: 'v12-ad-art' }, icon('sparkles', { size: 18 })),
      h(
        'span',
        { class: 'v12-ad-body' },
        h(
          'span',
          { class: 'v12-ad-top' },
          h('span', { class: 'v12-ad-badge' }, ad.badge || 'AD'),
          ad.sponsor ? h('span', { class: 'v12-ad-sponsor' }, ad.sponsor) : null,
        ),
        h('b', { class: 'v12-ad-title' }, ad.title),
        ad.subtitle ? h('span', { class: 'v12-ad-sub' }, ad.subtitle) : null,
      ),
      ad.ctaLabel
        ? h('span', { class: 'v12-ad-cta' }, ad.ctaLabel, icon('chevron', { size: 12 }))
        : null,
    ),
  );
}

async function build(root, ctx) {
  const team = currentTeam();
  // 내 역할(운영진)은 팀원 목록에서 나오므로, 앱바의 [+ 경기]를 그리기 전에
  // 먼저 불러온다. 첫 화면에서도 권한이 있는 사람에게 버튼이 보이게.
  if (team) await loadMembers(team.id);

  const content = h('div', { class: 'content' });
  const screen = h(
    'div',
    { class: 'screen' },
    appHeader({
      title: '홈',
      brand: true,
      subtitle: team ? `${team.name} · ${fmt.MODE_LABEL[team.mode] || team.mode}` : '팀을 먼저 만들어 주세요',
      onSubtitleTap: team ? () => openTeamSwitcher(() => ctx.render()) : null,
      right: [
        canManage() ? iconButton('plus', '경기 만들기', () => openCreateMatch(ctx)) : null,
        iconButton('refresh', '새로고침', () => {
          rsvpCache.clear();
          preRsvpCache.clear();
          ctx.render();
        }),
      ],
    }),
    content,
  );

  if (!state.teams.length) {
    content.appendChild(
      noTeamState({
        iconName: 'whistle',
        title: '팀을 만들고 경기를 시작하세요',
        body: '6자리 초대코드로 팀원을 모으면 일정·참석 투표·라인업을 바로 쓸 수 있습니다.',
        onDone: () => ctx.render(),
      }),
    );
    return screen;
  }

  await loadMatches(team.id);
  const now = Date.now();
  const { upcoming } = splitMatches(state.matches, now, { isMine: (match) => isScrimmageMatch(match) });
  await Promise.all(
    upcoming.slice(0, 4).map((match) =>
      Promise.all([loadRsvps(match.id).catch(() => []), loadPreRsvps(match.id).catch(() => [])]),
    ),
  );

  // ⓪ 홈 맨 위 광고 배너(자체 배너 · 자리는 #home-ad-slot 고정).
  const ad = homeAdBanner(team);
  if (ad) content.appendChild(ad);

  // ① 다가오는 경기 — 자체전은 '내 경기'로 강조하고 맨 앞에 세운다.
  await upcomingSection(team, content, ctx, upcoming);

  // ② 다른 팀 매치 결과 — 내가 가입한 다른 팀의 지난 경기.
  const others = state.teams.filter((item) => item.id !== team.id);
  const byTeam = new Map();
  await Promise.all(
    others.map(async (item) => {
      const rows = await matchesApi.list(item.id).catch(() => []);
      byTeam.set(item.id, rows || []);
    }),
  );
  const otherSec = otherResultsSection(
    otherTeamResults({ teams: state.teams, currentTeamId: team.id, matchesByTeam: byTeam, now, limit: 4 }),
    ctx,
  );
  if (otherSec) content.appendChild(otherSec);

  // ③ 게시판 요약보기 — 최근 글 3개(한 번의 요청).
  let posts = [];
  try {
    posts = (await boardApi.list({}, { limit: 4 })) || [];
  } catch {
    posts = [];
  }
  content.appendChild(boardSummarySection(boardSummaryRows(posts, { limit: 3, now }), ctx));

  // ④ 스토어 — 정식 오픈 전에는 그리지 않는다(null).
  const storeSec = storeSection(ctx);
  if (storeSec) content.appendChild(storeSec);

  // `#/store`로 들어오면(광고 배너의 내부 링크·외부에서 붙여 넣은 주소) 스토어 시트를
  // 바로 연다. 스토어는 별도 탭이 아니라 이 화면의 시트라서 주소를 남기지 않는다.
  if (String(window.location.hash).startsWith('#/store')) {
    // 먼저 주소를 홈으로 바꾸고(replace) 스토어 시트를 연다(push) — 시트 뒤로가기 = 홈.
    if (history.replaceState) history.replaceState(history.state ?? null, '', '#/home');
    openStoreSheet(null);
  }

  return screen;
}

export async function renderHome(root, ctx) {
  root.classList.remove('auth-screen');
  await renderScreen(root, ctx, () => build(root, ctx));
}

/**
 * 공유 딥링크(`?match={id}`)로 들어왔을 때 그 경기 상세를 바로 연다.
 * 내 팀 중 어느 팀의 경기인지 찾고,다른 팀의 경기면 그 팀으로 바꿔서 연다.
 * 찾지 못하면(팀에 없거나 이미 지워졌거나 RLS가 막았을 때) 안내만 하고 false.
 */
export async function openMatchById(ctx, matchId) {
  if (!matchId) return false;
  const findIn = (rows) => (rows || []).find((row) => row.id === matchId) || null;

  if (!state.matches.length && state.teamId) await loadMatches(state.teamId).catch(() => []);
  let match = findIn(state.matches);

  if (!match && (state.teams || []).length > 1) {
    for (const team of state.teams) {
      if (team.id === state.teamId) continue;
      const rows = await matchesApi.list(team.id).catch(() => []);
      const found = findIn(rows);
      if (found) {
        selectTeam(team.id);
        state.matches = rows;
        match = found;
        break;
      }
    }
  }

  if (!match) {
    toast('공유된 경기를 찾지 못했습니다. 그 팀에 들어가 있는지 확인해 주세요.', { kind: 'error', ms: 4800 });
    return false;
  }

  // 딥링크로 들어온 화면을 홈으로 맞춘다 — 해시를 쌓지 않고(replaceState) 그린다.
  if (window.location.hash !== '#/home') {
    if (history.replaceState) history.replaceState(history.state ?? null, '', '#/home');
    await ctx.render?.();
  }
  await openMatchSheet(match, ctx);
  return true;
}
