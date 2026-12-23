// 구장 화면 — 고르기(내 팀·전국 검색·직접 입력) · 경기 상세의 구장 카드 · 현장 팁 · 사진.
//
// 데이터 경계(0020 마이그레이션과 같은 원칙)
//   * 카탈로그(venues)는 이미 저장된 구장이다. 검색은 `venue_cards`만 읽는다.
//   * 카카오 검색은 Edge Function(`venue-lookup`)이 대신 호출하고 응답을 저장하지 않는다.
//     사용자가 고른 뒤에만 `find_or_create_venue`로 이름·주소·좌표가 저장된다.
//   * 사진은 직접 찍은 것만 올린다(동의 체크). 사진이 없으면 우리가 그린 기본 코트
//     일러스트를 "기본 이미지"라고 표시해 보여 준다 — 실제 구장 사진인 척하지 않는다.
//   * 길찾기는 저장된 좌표만 쓴다(lib/venueLinks.js). API 키도 쿼터도 필요 없다.

import { matches as matchesApi, pitches as pitchesApi, venues as venuesApi } from '../api.js';
import { state, currentTeam } from '../store.js';
import * as fmt from '../lib/format.js';
import { addressText, directionsOptions, hasCoords, openDirections } from '../lib/venueLinks.js';
import {
  candidateSubtitle,
  collapseVenueDuplicates,
  filterCatalog,
  manualVenuePayload,
  mergeCandidates,
  venueFormValue,
  venuePayload,
} from '../lib/venueSearch.js';
import { calibrationSummary, photoCountText, photoOwnerLabel } from '../lib/venueShare.js';
import {
  h,
  badge,
  button,
  icon,
  input,
  mount,
  openSheet,
  spinner,
  switchToggle,
  toast,
} from '../ui.js';

const MODE_LABEL = { soccer: '축구', futsal: '풋살' };

function relativeKo(iso) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const diff = Date.now() - time;
  if (diff < 60_000) return '방금 전';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}분 전`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}시간 전`;
  if (diff < 7 * 86_400_000) return `${Math.round(diff / 86_400_000)}일 전`;
  return fmt.formatMonthDay(iso);
}

async function copyToClipboard(text, label = '주소') {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label}를 복사했습니다.`, { kind: 'ok' });
  } catch {
    toast(text, { kind: 'info', ms: 4200 });
  }
}

/** 사진이 없을 때 보여 주는 우리 기본 코트 그림(권리가 우리에게 있다). */
export function courtVisual(venue, { className = '' } = {}) {
  const mode = venue?.mode === 'soccer' ? 'soccer' : 'futsal';
  const indoor = venue?.is_indoor ? ' is-indoor' : '';
  return h(
    'div',
    { class: `venue-visual is-${mode}${indoor} ${className}`.trim(), 'aria-hidden': 'true' },
    h('span', { class: 'venue-visual-line' }),
    h('span', { class: 'venue-visual-circle' }),
    h('span', { class: 'venue-visual-box left' }),
    h('span', { class: 'venue-visual-box right' }),
  );
}

// ---------------------------------------------------------------------------
// 구장 카드 (경기 상세)
// ---------------------------------------------------------------------------

function directionButtons(venue) {
  const options = directionsOptions(venue);
  return h(
    'div',
    { class: 'venue-directions' },
    ...options.map((option) =>
      h(
        'button',
        {
          class: 'venue-direction',
          type: 'button',
          title: option.label,
          onclick: () => openDirections(option),
        },
        icon(option.key === 'tmap' ? 'flag' : 'pin', { size: 16 }),
        option.label,
      ),
    ),
  );
}

function noteRow(note, { onRemoved }) {
  const mine = note.created_by && note.created_by === state.profile?.id;
  const author = state.members.find((member) => member.user_id === note.created_by)?.display_name || '팀원';
  return h(
    'li',
    { class: 'venue-note' },
    h('span', { class: 'venue-note-body' }, note.body),
    h(
      'span',
      { class: 'venue-note-meta' },
      `${mine ? '나' : author} · ${relativeKo(note.created_at)}`,
      mine
        ? h(
            'button',
            {
              class: 'venue-note-remove',
              type: 'button',
              'aria-label': '팁 삭제',
              onclick: async () => {
                try {
                  await venuesApi.removeNote(note.id);
                  onRemoved?.();
                } catch (error) {
                  toast(error.message, { kind: 'error' });
                }
              },
            },
            icon('x', { size: 12 }),
          )
        : null,
    ),
  );
}

function noteComposer(venue, { onAdded }) {
  const field = h('input', {
    class: 'input',
    type: 'text',
    placeholder: '주차·입구·샤워 등 현장 팁 한 줄',
    maxlength: 300,
    'aria-label': '현장 팁',
  });
  const add = async () => {
    const body = field.value.trim();
    if (!body) return;
    try {
      await venuesApi.addNote(venue.id, body);
      field.value = '';
      toast('현장 팁을 남겼습니다.', { kind: 'ok' });
      onAdded?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  };
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void add();
    }
  });
  return h(
    'div',
    { class: 'venue-note-add' },
    field,
    h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: add }, '남기기'),
  );
}

/** 휴대폰 사진을 1600px JPEG로 줄인다(원본을 그대로 올리지 않는다). */
async function compressPhoto(file, maxSide = 1600, quality = 0.82) {
  if (!(file instanceof Blob)) throw new Error('사진을 읽지 못했습니다.');
  if (typeof document === 'undefined') return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob((value) => resolve(value), 'image/jpeg', quality));
  return blob || file;
}

function photoUploader(venue, { onUploaded }) {
  const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: { display: 'none' } });
  let agreed = false;

  const consent = h(
    'label',
    { class: 'venue-consent' },
    h('input', {
      type: 'checkbox',
      onchange: (event) => {
        agreed = event.currentTarget.checked;
      },
    }),
    h('span', null, '내가 직접 찍은 사진이며, 이 구장을 쓰는 모든 팀에 보이게 하는 데 동의합니다.'),
  );

  picker.addEventListener('change', async () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    if (!agreed) {
      toast('사진을 올리려면 동의를 먼저 체크해 주세요.', { kind: 'info', ms: 3600 });
      return;
    }
    try {
      toast('사진을 올리는 중…', { kind: 'info', ms: 1600 });
      const blob = await compressPhoto(file);
      await venuesApi.uploadPhoto(venue.id, blob, { license: 'self' });
      toast('사진을 올렸습니다.', { kind: 'ok' });
      onUploaded?.();
    } catch (error) {
      toast(error.message, { kind: 'error', ms: 4200 });
    }
  });

  return h(
    'div',
    { class: 'venue-photo-add' },
    consent,
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => picker.click() }, icon('plus', { size: 15 }), '사진 추가'),
    picker,
  );
}

/**
 * 경기 상세 맨 위 요약 카드 아래에 붙는 구장 카드.
 * `venue_id`가 없으면(예전 경기) 이름만 보여 주고, 운영진에게 '구장 연결'을 준다.
 */
export function venueCard(match, { onChanged = null, canLink = true } = {}) {
  const holder = h('div', { class: 'venue-card-holder' });

  async function draw() {
    mount(holder, spinner('구장 정보를 불러오는 중…'));
    let venue = null;
    if (match.venue_id) {
      try {
        venue = await venuesApi.get(match.venue_id);
      } catch {
        venue = null;
      }
    }
    if (!venue) {
      mount(
        holder,
        h(
          'div',
          { class: 'card venue-card is-bare' },
          h(
            'div',
            { class: 'venue-card-head' },
            h('h3', { class: 'card-title' }, '구장'),
            badge(match.pitch_name ? '지도 연결 전' : '미정', 'muted'),
          ),
          h(
            'div',
            { class: 'venue-bare-row' },
            h('span', { class: 'venue-bare-name' }, match.pitch_name || '구장을 아직 정하지 않았습니다'),
            match.pitch_name
              ? h(
                  'button',
                  {
                    class: 'btn btn-ghost btn-sm',
                    type: 'button',
                    onclick: () => openDirections({ key: 'kakao', label: '카카오맵', web: `https://map.kakao.com/link/search/${encodeURIComponent(match.pitch_name)}`, scheme: `kakaomap://search?q=${encodeURIComponent(match.pitch_name)}` }),
                  },
                  icon('pin', { size: 15 }),
                  '지도에서 찾기',
                )
              : null,
          ),
          match.pitch_name
            ? h(
                'p',
                { class: 'field-hint' },
                '주소와 좌표를 연결하면 카카오맵·네이버지도·티맵으로 바로 길찾기를 넘길 수 있습니다.',
              )
            : null,
          canLink
            ? h(
                'button',
                {
                  class: 'btn btn-soft btn-sm',
                  type: 'button',
                  onclick: () =>
                    pickVenue({
                      mode: match.mode,
                      initial: null,
                      onPick: async (selection) => {
                        try {
                          await patchMatchVenue(match, selection);
                          match.venue_id = selection.id;
                          match.pitch_name = selection.name;
                          toast('구장을 연결했습니다.', { kind: 'ok' });
                          onChanged?.();
                          void draw();
                        } catch (error) {
                          toast(error.message, { kind: 'error', ms: 4200 });
                        }
                      },
                    }),
                },
                icon('search', { size: 15 }),
                '전국 구장에서 찾기',
              )
            : null,
        ),
      );
      return;
    }

    const [photos, notes, shared] = await Promise.all([
      venuesApi.photos(venue.id).catch(() => []),
      venuesApi.notes(venue.id).catch(() => []),
      // 다른 팀이 같은 구장에 등록해 둔 4점(0023). 있으면 이 구장을 처음 쓰는 팀도
      // 네 꼭짓점을 다시 찍지 않아도 된다.
      pitchesApi.sharedForVenues([venue.id]).catch(() => []),
    ]);
    const primary = photos.find((photo) => photo.is_primary) || photos[0] || null;
    const calibration = (shared || [])[0] || null;
    const address = addressText(venue);

    mount(
      holder,
      h(
        'div',
        { class: 'card venue-card' },
        primary
          ? h('img', {
              class: 'venue-photo',
              src: venuesApi.photoUrl(primary.storage_path),
              alt: `${venue.name} 사진`,
              loading: 'lazy',
            })
          : h(
              'div',
              { class: 'venue-photo is-default' },
              courtVisual(venue),
              h(
                'span',
                { class: 'venue-photo-note' },
                '이 구장을 쓰는 누구나 사진을 올리면 모두에게 보입니다',
              ),
            ),
        h(
          'div',
          { class: 'venue-card-head' },
          h('h3', { class: 'card-title' }, venue.name),
          h(
            'span',
            { class: 'venue-chips' },
            badge(MODE_LABEL[venue.mode] || venue.mode, 'muted'),
            venue.is_indoor ? badge('실내', 'ok') : badge('야외', 'muted'),
            venue.source === 'public_data' ? badge('공공데이터', 'muted') : null,
            calibration ? badge('구장 크기 공유', 'ok') : null,
          ),
        ),
        venue.access_note ? h('p', { class: 'venue-access' }, venue.access_note) : null,
        calibration
          ? h(
              'p',
              { class: 'venue-access' },
              `이 구장의 크기: ${calibrationSummary(calibration, { formatDate: fmt.formatMonthDay })} — 구장 크기 등록에서 그대로 불러옵니다.`,
            )
          : null,
        address
          ? h(
              'div',
              { class: 'venue-address-row' },
              icon('pin', { size: 15 }),
              h('span', { class: 'venue-address' }, address),
              h(
                'button',
                {
                  class: 'icon-btn',
                  type: 'button',
                  'aria-label': '주소 복사',
                  onclick: () => copyToClipboard(address),
                },
                icon('copy', { size: 15 }),
              ),
            )
          : h('p', { class: 'field-hint' }, '주소가 아직 없습니다. 지도 버튼으로 이름 검색이 됩니다.'),
        directionButtons(venue),
        h(
          'div',
          { class: 'venue-notes' },
          h(
            'div',
            { class: 'venue-notes-head' },
            h('span', { class: 'venue-notes-title' }, '현장 팁'),
            h('span', { class: 'venue-notes-count' }, `${notes.length}개`),
          ),
          notes.length
            ? h('ul', { class: 'venue-note-list' }, ...notes.slice(0, 6).map((note) => noteRow(note, { onRemoved: draw })))
            : h('p', { class: 'field-hint' }, '아직 팁이 없습니다. 주차·입고·샤워를 아는 사람이 한 줄 남겨 주세요.'),
          noteComposer(venue, { onAdded: draw }),
        ),
        photos.length
          ? h(
              'div',
              { class: 'venue-photo-grid' },
              h(
                'div',
                { class: 'venue-photos' },
                ...photos.slice(0, 6).map((photo) => photoTile(photo, venue, { onChanged: draw })),
              ),
              h(
                'p',
                { class: 'field-hint' },
                '사진은 이 구장을 쓰는 모든 팀이 함께 봅니다. 대표 사진은 한 장을 골라 바꿀 수 있습니다.',
              ),
            )
          : null,
        photoUploader(venue, { onUploaded: draw }),
      ),
    );
  }

  void draw();
  return holder;
}

/** 경기의 구장 연결을 PATCH 한다(운영진 — matches_update RLS가 판단). */
export async function patchMatchVenue(match, selection) {
  const form = venueFormValue(selection);
  const patch = { venue_id: form.venueId, pitch_name: form.pitchName };
  if (typeof selection?.is_indoor === 'boolean') patch.is_indoor = selection.is_indoor;
  const rows = await matchesApi.update(match.id, patch);
  return Array.isArray(rows) ? rows[0] || null : null;
}

// ---------------------------------------------------------------------------
// 구장 고르기 (시트)
// ---------------------------------------------------------------------------

function tabButton(label, active, onClick) {
  return h(
    'button',
    { class: `venue-tab${active ? ' is-active' : ''}`, type: 'button', onclick: onClick },
    label,
  );
}

function candidateRow(candidate, { onPick, busy }) {
  const title = candidate?.name || '이름 없는 구장';
  const subtitle = candidateSubtitle(candidate);
  // 다른 팀이 이미 올린 사진이 있으면 고르기 전에 보여 준다(사진은 구장 단위로 공유된다).
  const photo = candidate?.primary_photo ? venuesApi.photoUrl(candidate.primary_photo) : null;
  const photoText = photoCountText(candidate);
  return h(
    'button',
    {
      class: 'venue-candidate',
      type: 'button',
      disabled: busy || null,
      onclick: () => onPick(candidate),
    },
    photo
      ? h('img', { class: 'venue-candidate-photo', src: photo, alt: '', loading: 'lazy' })
      : icon('pin', { size: 16, className: 'venue-candidate-icon' }),
    h(
      'span',
      { class: 'venue-candidate-main' },
      h('span', { class: 'venue-candidate-name' }, title),
      subtitle ? h('span', { class: 'venue-candidate-sub' }, subtitle) : null,
    ),
    photoText
      ? h('span', { class: 'venue-candidate-tag' }, photoText)
      : candidate.external
        ? h('span', { class: 'venue-candidate-tag' }, '지도')
        : null,
  );
}

/**
 * 구장 카드의 사진 한 장. 같은 구장 사진은 모든 사용자에게 보이므로 "누구 사진인지"와
 * "대표인지"만 표시하고, 대표는 누구나 한 장을 골라 바꿀 수 있다(0023 RPC).
 * 삭제는 사진을 올린 사람만 할 수 있다(서버 RLS — 화면은 삭제 버튼을 두지 않는다).
 */
function photoTile(photo, venue, { onChanged }) {
  const myId = state.profile?.id;
  return h(
    'figure',
    { class: `venue-photo-item${photo.is_primary ? ' is-primary' : ''}` },
    h(
      'div',
      { class: 'venue-photo-frame' },
      h('img', {
        class: 'venue-thumb',
        src: venuesApi.photoUrl(photo.storage_path),
        alt: `${venue.name} 사진`,
        loading: 'lazy',
      }),
      photo.is_primary
        ? h('span', { class: 'venue-photo-badge' }, '대표')
        : h(
            'button',
            {
              class: 'venue-photo-badge is-action',
              type: 'button',
              'aria-label': '이 사진을 대표로',
              onclick: async (event) => {
                const target = event.currentTarget;
                target.disabled = true;
                try {
                  await venuesApi.setPrimaryPhoto(photo.id);
                  toast('대표 사진을 바꿨습니다.', { kind: 'ok' });
                  onChanged?.();
                } catch (error) {
                  toast(error.message, { kind: 'error', ms: 4200 });
                  target.disabled = false;
                }
              },
            },
            '대표로',
          ),
    ),
    h('figcaption', { class: 'venue-photo-meta' }, h('span', null, photoOwnerLabel(photo, myId))),
  );
}

/**
 * 구장 고르기 시트. 고르면 `find_or_create_venue`로 저장하고 카탈로그 행을 돌려준다.
 * @param {{mode?:string, initial?:object|null, onPick:(venue:object)=>void}} options
 */
export function pickVenue({ mode = 'futsal', initial = null, onPick } = {}) {
  let tab = 'team';
  let query = '';
  let busy = false;
  let local = [];
  let remote = [];
  let remoteError = null;

  const sheet = openSheet({
    title: '구장 고르기',
    subtitle: '내 팀 구장 · 전국 검색 · 직접 입력',
    render: (body) => {
      const tabs = h('div', { class: 'venue-tabs' });
      const panel = h('div', { class: 'venue-panel' });

      function setTab(next) {
        tab = next;
        draw();
      }

      function select(venue) {
        onPick?.(venue);
        sheet.close();
      }

      async function choose(candidate) {
        if (busy) return;
        if (candidate.id && !candidate.external) {
          select(candidate);
          return;
        }
        busy = true;
        draw();
        try {
          const id = await venuesApi.findOrCreate(venuePayload(candidate, { mode }));
          const saved = (await venuesApi.get(id)) || {
            id,
            name: candidate.name,
            address_road: candidate.road_address || candidate.address || null,
            lat: candidate.lat,
            lng: candidate.lng,
            mode: venuePayload(candidate, { mode }).p_mode,
          };
          toast('구장을 추가했습니다.', { kind: 'ok' });
          select(saved);
        } catch (error) {
          busy = false;
          toast(error.message, { kind: 'error', ms: 4200 });
          draw();
        }
      }

      async function chooseManual(values) {
        if (busy) return;
        busy = true;
        draw();
        try {
          const payload = manualVenuePayload(values);
          if (!payload.p_name) throw new Error('구장 이름을 입력해 주세요.');
          const id = await venuesApi.findOrCreate(payload);
          const saved = (await venuesApi.get(id)) || {
            id,
            name: payload.p_name,
            address_road: payload.p_address_road,
            lat: payload.p_lat,
            lng: payload.p_lng,
            mode: payload.p_mode,
            is_indoor: payload.p_is_indoor,
          };
          toast('구장을 추가했습니다.', { kind: 'ok' });
          select(saved);
        } catch (error) {
          busy = false;
          toast(error.message, { kind: 'error', ms: 4200 });
          draw();
        }
      }

      // ---- 내 팀 구장 ---------------------------------------------------
      async function teamPanel() {
        const team = currentTeam();
        const ids = new Set();
        const recent = (state.matches || [])
          .filter((row) => row.venue_id)
          .sort((a, b) => Date.parse(b.kickoff_at) - Date.parse(a.kickoff_at))
          .slice(0, 8)
          .map((row) => {
            if (ids.has(row.venue_id)) return null;
            ids.add(row.venue_id);
            return row.venue_id;
          })
          .filter(Boolean);

        const [pitches, cards] = await Promise.all([
          pitchesApi.list(team?.id).catch(() => []),
          venuesApi.cards(recent).catch(() => []),
        ]);
        const pitchVenueIds = new Map((pitches || []).filter((row) => row.venue_id).map((row) => [row.venue_id, row]));
        const extra = [...pitchVenueIds.keys()].filter((id) => !ids.has(id));
        const extraCards = extra.length ? await venuesApi.cards(extra).catch(() => []) : [];
        const all = [...cards, ...extraCards];

        if (!all.length) {
          return h(
            'div',
            { class: 'venue-empty' },
            h('p', { class: 'venue-empty-title' }, '아직 저장된 팀 구장이 없습니다'),
            h('p', { class: 'venue-empty-body' }, '전국 검색에서 구장을 고르면 다음부터 여기에 바로 뜹니다.'),
            h('button', { class: 'btn btn-soft btn-sm', type: 'button', onclick: () => setTab('search') }, '전국 검색으로'),
          );
        }
        return h(
          'div',
          { class: 'venue-candidates' },
          ...all.map((venue) => candidateRow({ ...venue, external: false }, { onPick: choose, busy })),
        );
      }

      // ---- 전국 검색 ----------------------------------------------------
      function searchPanel() {
        const field = h('input', {
          class: 'input',
          type: 'search',
          placeholder: '구장 이름 또는 동네 (예: 송도 풋살)',
          value: query,
          maxlength: 50,
          'aria-label': '구장 검색',
        });
        let timer = null;
        let requestId = 0;

        const runCatalog = async () => {
          const id = ++requestId;
          try {
            const rows = await venuesApi.search(query);
            if (id !== requestId) return;
            // 같은 구장이 두 행으로 보이면(시드 중복) 하나로 접어, 모두가 같은 행을 고르게 한다.
            local = collapseVenueDuplicates(filterCatalog(rows, query, { limit: 20 }));
            drawResults();
          } catch {
            local = [];
            drawResults();
          }
        };

        field.addEventListener('input', () => {
          query = field.value;
          remote = [];
          remoteError = null;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (query.trim().length) void runCatalog();
            else {
              local = [];
              drawResults();
            }
          }, 260);
        });

        const results = h('div', { class: 'venue-results' });

        const findOnMap = h(
          'button',
          {
            class: 'btn btn-ghost btn-sm',
            type: 'button',
            onclick: async () => {
              const text = query.trim();
              if (text.length < 2) {
                toast('두 글자 이상 입력해 주세요.', { kind: 'info' });
                return;
              }
              findOnMap.disabled = true;
              try {
                remote = await venuesApi.lookup(text);
                remoteError = null;
              } catch (error) {
                remote = [];
                if (error?.status === 404 || error?.status === 500) {
                  console.warn('[jokbal] venue lookup 실패(venue-lookup 미배포?)', error?.status, error?.message || '');
                }
                remoteError =
                  error?.status === 404 || error?.status === 500
                    ? '지금은 지도 검색을 이용할 수 없어요. 카탈로그에 없는 구장은 직접 입력으로 추가할 수 있어요.'
                    : error.message;
              } finally {
                findOnMap.disabled = false;
                drawResults();
              }
            },
          },
          icon('search', { size: 15 }),
          '카카오 지도에서 찾기',
        );

        function drawResults() {
          const merged = mergeCandidates(local, remote);
          mount(
            results,
            ...(merged.length
              ? merged.map((candidate) => candidateRow(candidate, { onPick: choose, busy }))
              : [
                  h(
                    'p',
                    { class: 'field-hint' },
                    query.trim()
                      ? '카탈로그에 없습니다. [카카오 지도에서 찾기]를 누르거나 직접 입력으로 추가하세요.'
                      : '구장 이름을 입력하면 저장된 구장이 먼저 나옵니다.',
                  ),
                ]),
            remoteError ? h('p', { class: 'venue-warn' }, remoteError) : null,
          );
        }

        drawResults();
        if (query.trim().length) void runCatalog();

        return h(
          'div',
          { class: 'venue-search' },
          h('div', { class: 'venue-search-row' }, field, findOnMap),
          results,
          h(
            'p',
            { class: 'field-hint' },
            '지도 검색 결과는 저장하지 않고, 고른 구장의 이름·주소·좌표만 팀 구장으로 저장합니다.',
          ),
        );
      }

      // ---- 직접 입력 ----------------------------------------------------
      function manualPanel() {
        const name = input({ label: '구장 이름', placeholder: '예: 송도 풋살파크 A구장', maxlength: 60, required: true });
        const address = input({ label: '주소 (선택)', placeholder: '예: 인천 연수구 송도동 123', maxlength: 200 });
        let indoor = null;
        let coords = null;
        const located = h('span', { class: 'field-hint' }, '좌표 없이 저장하면 이름으로 지도 검색만 됩니다.');

        const locate = button('현재 위치', {
          kind: 'ghost',
          size: 'sm',
          iconName: 'pin',
          onClick: () => {
            if (!navigator.geolocation) {
              toast('이 브라우저에서는 위치를 쓸 수 없습니다.', { kind: 'error' });
              return;
            }
            located.textContent = '위치를 확인하는 중…';
            navigator.geolocation.getCurrentPosition(
              (position) => {
                coords = { lat: position.coords.latitude, lng: position.coords.longitude };
                located.textContent = `좌표 저장됨 (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`;
                toast('구장 위치를 찍었습니다.', { kind: 'ok' });
              },
              () => {
                coords = null;
                located.textContent = '위치를 받지 못했습니다. 구장에 와 있을 때 다시 눌러 주세요.';
              },
              { enableHighAccuracy: true, timeout: 12_000 },
            );
          },
        });

        return h(
          'div',
          { class: 'venue-manual stack' },
          name.el,
          address.el,
          h(
            'div',
            { class: 'share-row' },
            h(
              'div',
              { class: 'share-row-main' },
              h('span', { class: 'share-title' }, '실내 구장'),
              h('span', { class: 'share-sub' }, '실내면 GPS 대신 시간·심박으로 기록합니다.'),
            ),
            switchToggle({ checked: false, label: '실내 구장', onChange: (next) => (indoor = next) }),
          ),
          h('div', { class: 'venue-locate' }, locate, located),
          h(
            'p',
            { class: 'hint-box' },
            '구장에 도착했을 때 [현재 위치]를 누르면 정확한 좌표가 저장되어 길찾기가 정확해집니다.',
          ),
          button('이 구장으로 정하기', {
            block: true,
            size: 'lg',
            iconName: 'check',
            disabled: busy,
            onClick: () =>
              chooseManual({
                name: name.value,
                address: address.value,
                lat: coords?.lat ?? null,
                lng: coords?.lng ?? null,
                mode: mode === 'soccer' ? 'soccer' : 'futsal',
                indoor,
              }),
          }),
        );
      }

      function draw() {
        mount(
          tabs,
          tabButton('내 팀 구장', tab === 'team', () => setTab('team')),
          tabButton('전국 검색', tab === 'search', () => setTab('search')),
          tabButton('직접 입력', tab === 'manual', () => setTab('manual')),
        );
        if (tab === 'team') {
          mount(panel, spinner('팀 구장을 불러오는 중…'));
          teamPanel()
            .then((node) => {
              if (tab === 'team') mount(panel, node);
            })
            .catch((error) => mount(panel, h('p', { class: 'field-hint' }, error.message)));
        } else if (tab === 'search') mount(panel, searchPanel());
        else mount(panel, manualPanel());
      }

      mount(
        body,
        h(
          'div',
          { class: 'stack' },
          initial
            ? h(
                'div',
                { class: 'venue-current' },
                h('span', { class: 'venue-current-label' }, '지금 구장'),
                h('span', { class: 'venue-current-name' }, initial.name || '구장'),
              )
            : null,
          tabs,
          panel,
        ),
      );
      draw();
    },
  });
  return sheet;
}

// ---------------------------------------------------------------------------
// 경기 만들기·수정에 넣는 구장 입력
// ---------------------------------------------------------------------------

/**
 * 폼에 들어가는 구장 입력. `value`는 `{ id, name, is_indoor, ... }` 또는 null.
 * 시트를 닫으면 값이 정해지고 `onChange`가 불린다(실내 토글을 숨기는 데 쓴다).
 *
 * @param {{mode?:string, initial?:object|null, onChange?:(venue:object|null)=>void}} options
 */
export function venuePicker({ mode = 'futsal', initial = null, onChange = null } = {}) {
  let selection = initial;
  const holder = h('div', { class: 'venue-picker' });

  function draw() {
    if (!selection) {
      mount(
        holder,
        h(
          'div',
          { class: 'venue-picker-empty' },
          h(
            'div',
            { class: 'venue-picker-empty-main' },
            h('span', { class: 'venue-picker-empty-title' }, '구장 미정'),
            h('span', { class: 'venue-picker-empty-sub' }, '내 팀 구장에서 고르거나 전국에서 검색하세요.'),
          ),
          button('구장 고르기', {
            kind: 'soft',
            size: 'sm',
            iconName: 'search',
            onClick: () =>
              pickVenue({
                mode,
                initial: null,
                onPick: (venue) => {
                  selection = venue;
                  onChange?.(venue);
                  draw();
                },
              }),
          }),
        ),
      );
      return;
    }

    const address = addressText(selection);
    mount(
      holder,
      h(
        'div',
        { class: 'venue-picker-card' },
        h('span', { class: 'venue-picker-icon' }, icon('pin', { size: 17 })),
        h(
          'div',
          { class: 'venue-picker-main' },
          h('span', { class: 'venue-picker-name' }, selection.name || '구장'),
          h(
            'span',
            { class: 'venue-picker-sub' },
            [address, selection.is_indoor ? '실내' : null].filter(Boolean).join(' · ') || '주소 없음',
          ),
        ),
        h(
          'button',
          {
            class: 'btn btn-ghost btn-sm',
            type: 'button',
            onclick: () =>
              pickVenue({
                mode,
                initial: selection,
                onPick: (venue) => {
                  selection = venue;
                  onChange?.(venue);
                  draw();
                },
              }),
          },
          '변경',
        ),
        hasCoords(selection)
          ? h(
              'button',
              {
                class: 'icon-btn',
                type: 'button',
                'aria-label': '길찾기',
                onclick: () => {
                  const primary = directionsOptions(selection)[0];
                  openDirections(primary);
                },
              },
              icon('link', { size: 16 }),
            )
          : null,
      ),
    );
  }

  draw();
  return {
    el: holder,
    get value() {
      return selection;
    },
    set(venue) {
      selection = venue;
      draw();
    },
  };
}

/**
 * 팀 구장 관리: 구장 섹션에서 여는 전국 검색·카드 보기.
 * 고른 구장은 경기와 연결되지 않지만, 팁·사진을 남기고 팀이 바로 쓸 수 있다.
 */
export function openVenueBrowser({ mode = 'futsal' } = {}) {
  let current = null;
  const sheet = openSheet({
    title: '전국 구장',
    subtitle: '찾은 구장에 현장 팁과 사진을 남겨 두면 다음 경기에서 바로 씁니다.',
    render: (body) => {
      const holder = h('div', { class: 'stack' });
      mount(
        holder,
        h('p', { class: 'field-hint' }, '검색해서 구장을 고르면 주소·길찾기·팁을 볼 수 있습니다.'),
        button('구장 검색', {
          block: true,
          kind: 'soft',
          iconName: 'search',
          onClick: () =>
            pickVenue({
              mode,
              initial: current,
              onPick: (venue) => {
                current = venue;
                draw();
              },
            }),
        }),
        h('div', { class: 'venue-browse-card' }),
      );
      function draw() {
        const slot = holder.querySelector('.venue-browse-card');
        if (!current || !slot) return;
        mount(slot, venueCard({ venue_id: current.id, mode, pitch_name: current.name, id: 'browse' }, { onChanged: draw, canLink: false }));
      }
      mount(body, holder);
    },
  });
  return sheet;
}
