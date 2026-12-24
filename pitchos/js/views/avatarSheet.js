// 마이 탭 > 프로필 변경 시트 (web-0.20.4 — 최소 리디자인 + 단색 탭).
//
// 화면은 세 덩어리만 둔다.
//   · 상단 한 줄: 뒤로(<) · 제목 · 저장 알약 버튼(고른 것이 없으면 잠김)
//   · 가운데 큰 원형 미리보기 + 오른쪽 아래 카메라 배지(누르면 사진첩)
//   · 캡슐 탭: 단색 | 캐릭터 | 숫자 (같은 폭)
//       단색   — 큐레이션 14색 원형 스와치 + 무지개 링 직접 색상 타일(5열 3행, 'solid:<키>' · 'solid:#rrggbb')
//       캐릭터 — 기본(족발 로고) + 족발 캐릭터 9종을 5열 원형 그리드로
//       숫자   — 0~99 한가운데 입력 + 자주 쓰는 번호 12개(원형 배지, 'num:<숫자>')
// 사진은 카메라 배지로 고르면 탭 자리에 원형 크롭(끌어서 위치, 슬라이더로 확대)이 열린다.
// 사진을 이미 쓰고 있으면 미리보기 아래 작은 '사진 삭제' 글자만 둔다.
//
// 고르는 동안에는 저장하지 않고 미리보기만 바꾼 뒤, 오른쪽 위 '저장'을 눌러 한 번에 저장한다.
// 저장 값은 그대로 profiles.avatar_path(사진) / avatar_preset(단색 'solid:…' 0038·0042 · 캐릭터 10종 · 'num:0'~'num:99' 0037).

import { h, icon, openSheet, setChildren, toast } from '../ui.js';
import { profiles, avatars } from '../api.js';
import { state, loadMembers } from '../store.js';
import {
  AVATAR_NUMBER_MAX,
  AVATAR_NUMBER_MIN,
  AVATAR_PRESETS,
  AVATAR_SIZE,
  AVATAR_SOLIDS,
  AVATAR_MAX_BYTES,
  CROP_VIEW,
  CROP_MIN_ZOOM,
  CROP_MAX_ZOOM,
  avatarNumber,
  avatarSrc,
  cropDrawArgs,
  cropLayout,
  hasPhoto,
  normalizeAvatarNumber,
  normalizeSolidToken,
  numberAvatarSrc,
  numberPresetKey,
  parseSolidPreset,
  presetMeta,
  presetOf,
  presetSrc,
  solidAvatarSrc,
  solidInk,
  solidMeta,
  solidPresetKey,
} from '../lib/avatar.js';

/** 숫자 탭에 바로 누를 수 있게 세워 두는 자주 쓰는 번호 — 나머지 0~99는 가운데 칸에 직접 입력. */
export const QUICK_NUMBER_PICKS = [1, 7, 8, 9, 10, 11, 14, 17, 19, 22, 23, 99];

/** 단색 미리보기 한 줄 설명 — '단색 · 그린' 또는 '단색 · #E85D3F'. */
export function solidSubtitle(token) {
  const meta = solidMeta(token);
  return meta ? `단색 · ${meta.label}` : '단색';
}

export function openAvatarSheet({ onSaved } = {}) {
  const profile = state.profile || {};
  const savedPreset = presetOf(profile);
  const savedNumber = avatarNumber(profile);
  const savedSolid = parseSolidPreset(profile.avatar_preset);
  const savedPhoto = hasPhoto(profile);

  let tab = savedNumber !== null ? 'number' : savedSolid !== null ? 'solid' : 'character';
  let preset = savedPreset;
  let solid = savedSolid;
  // 직접 고른 색(#rrggbb) — 이미 저장된 직접 색이 있으면 그것으로 시작한다.
  let customHex = savedSolid && savedSolid.startsWith('#') ? savedSolid : '#e85d3f';
  let numberText = savedNumber !== null ? String(savedNumber) : '';
  let photo = null; // { source, width, height, url } — 새로 고른 사진(아직 저장 전)
  let photoDropped = false; // 이미 저장된 사진을 지우기로 함
  // 이 탭에서 사용자가 직접 고른 적이 있는지 — 없으면 미리보기는 지금 저장된 모습 그대로다.
  const picked = { solid: false, character: false, number: false };
  let zoom = CROP_MIN_ZOOM;
  let offset = { x: 0, y: 0 };
  let busy = false;
  let sheet = null;

  const name = profile.display_name || '내 프로필';
  const heroFace = h('div', { class: 'av-hero-face' });
  const heroSub = h('span', { class: 'av-sub' });
  const note = h('p', { class: 'av-note', role: 'status', hidden: true });

  const fileInput = h('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    'aria-label': '내 사진 고르기',
    onchange: () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) void readPhoto(file);
    },
  });

  const cameraButton = h(
    'button',
    {
      class: 'av-cam',
      type: 'button',
      'aria-label': '내 사진 올리기',
      title: '내 사진 올리기',
      onclick: () => fileInput.click(),
    },
    icon('camera', { size: 20 }),
  );

  // 이미 올린 사진이 있을 때만 보이는 작은 글자 링크 — 사진을 빼고 캐릭터·숫자로 돌아간다.
  const photoClear = h(
    'button',
    {
      class: 'av-photo-clear',
      type: 'button',
      hidden: true,
      onclick: () => {
        photoDropped = true;
        picked.solid = false;
        picked.character = false;
        picked.number = false;
        if (tab === 'number' && normalizeAvatarNumber(numberText) === null) tab = 'character';
        note.hidden = true;
        renderPanel();
      },
    },
    '사진 삭제',
  );

  const hero = h(
    'div',
    { class: 'av-hero' },
    h('div', { class: 'av-hero-ring' }, heroFace, cameraButton),
    h('b', { class: 'av-name' }, name),
    heroSub,
    photoClear,
  );

  const saveButton = h('button', { class: 'av-save', type: 'button', disabled: true, onclick: () => void save() }, '저장');

  const tabSolid = h(
    'button',
    {
      class: 'av-tab',
      type: 'button',
      role: 'tab',
      'aria-selected': 'false',
      onclick: () => setTab('solid'),
    },
    '단색',
  );
  const tabCharacter = h(
    'button',
    {
      class: 'av-tab',
      type: 'button',
      role: 'tab',
      'aria-selected': 'false',
      onclick: () => setTab('character'),
    },
    '캐릭터',
  );
  const tabNumber = h(
    'button',
    {
      class: 'av-tab',
      type: 'button',
      role: 'tab',
      'aria-selected': 'false',
      onclick: () => setTab('number'),
    },
    '숫자',
  );
  const segWrap = h(
    'div',
    { class: 'av-tabs', role: 'tablist', 'aria-label': '프로필 종류' },
    tabSolid,
    tabCharacter,
    tabNumber,
  );
  const panel = h('div', { class: 'av-panel' });

  const body = h('div', { class: 'av-sheet' }, hero, segWrap, panel, note, fileInput);

  function setTab(next) {
    if (tab === next) return;
    tab = next;
    note.hidden = true;
    renderPanel();
  }

  // -------------------------------------------------------------------------
  // 미리보기 · 저장 가능 상태
  // -------------------------------------------------------------------------

  function savedFallback() {
    if (savedPhoto && !photoDropped) return { src: avatarSrc(profile), sub: '내 사진' };
    if (savedNumber !== null) return { src: numberAvatarSrc(savedNumber), sub: `숫자 ${savedNumber}` };
    if (savedSolid !== null) return { src: solidAvatarSrc(savedSolid), sub: solidSubtitle(savedSolid) };
    return { src: presetSrc(savedPreset), sub: presetMeta(savedPreset).sub };
  }

  function previewState() {
    if (photo) return { src: photo.url, sub: '내 사진' };
    if (!picked[tab]) return savedFallback();
    if (tab === 'solid') return solid ? { src: solidAvatarSrc(solid), sub: solidSubtitle(solid) } : { src: null, sub: '단색' };
    if (tab === 'character') return { src: presetSrc(preset), sub: presetMeta(preset).sub };
    const n = normalizeAvatarNumber(numberText);
    if (n !== null) return { src: numberAvatarSrc(n), sub: `숫자 ${n}` };
    return { src: null, sub: '숫자 배지' };
  }

  function isDirty() {
    if (photo) return true;
    if (savedPhoto && photoDropped && !picked[tab]) return true;
    if (!picked[tab]) return false;
    if (tab === 'solid') return savedPhoto || savedNumber !== null || savedSolid !== solid;
    if (tab === 'character') return savedPhoto || savedNumber !== null || savedSolid !== null || preset !== savedPreset;
    const n = normalizeAvatarNumber(numberText);
    return n !== null && (savedPhoto || savedNumber !== n || savedSolid !== null);
  }

  function canSave() {
    if (busy) return false;
    if (!isDirty()) return false;
    if (!photo && tab === 'number' && picked.number && normalizeAvatarNumber(numberText) === null) return false;
    if (!photo && tab === 'solid' && picked.solid && !solid) return false;
    return true;
  }

  function paint() {
    const view = previewState();
    if (view.src) setChildren(heroFace, h('img', { class: 'av-hero-img', src: view.src, alt: '' }));
    else setChildren(heroFace, h('span', { class: 'av-hero-empty', 'aria-hidden': 'true' }, '#'));
    heroSub.textContent = view.sub;
    photoClear.hidden = !(savedPhoto && !photoDropped && !photo);
    tabSolid.classList.toggle('is-active', tab === 'solid');
    tabSolid.setAttribute('aria-selected', tab === 'solid' ? 'true' : 'false');
    tabCharacter.classList.toggle('is-active', tab === 'character');
    tabCharacter.setAttribute('aria-selected', tab === 'character' ? 'true' : 'false');
    tabNumber.classList.toggle('is-active', tab === 'number');
    tabNumber.setAttribute('aria-selected', tab === 'number' ? 'true' : 'false');
    saveButton.disabled = !canSave();
  }

  function renderPanel() {
    segWrap.hidden = Boolean(photo);
    setChildren(
      panel,
      photo ? photoPanel() : tab === 'solid' ? solidPanel() : tab === 'character' ? characterPanel() : numberPanel(),
    );
    paint();
  }

  // -------------------------------------------------------------------------
  // 저장 — 오른쪽 위 '저장'을 누를 때 한 번에
  // -------------------------------------------------------------------------
  async function save() {
    if (!canSave()) return;
    busy = true;
    saveButton.disabled = true;
    saveButton.textContent = '저장 중…';
    note.hidden = true;
    try {
      let presetKey = null;
      let photoPath = null;
      let message = '';
      if (photo) {
        const blob = await renderCropBlob();
        photoPath = await avatars.upload(blob, { uid: state.profile?.id });
        presetKey = null;
        message = '프로필 사진을 저장했습니다.';
      } else if (tab === 'solid') {
        const key = solidPresetKey(solid);
        if (!key) return;
        presetKey = key;
        message = '단색 프로필로 바꿨습니다.';
      } else if (tab === 'number') {
        const n = normalizeAvatarNumber(numberText);
        if (n === null) return;
        presetKey = numberPresetKey(n);
        message = `숫자 ${n} 프로필로 바꿨습니다.`;
      } else {
        presetKey = preset;
        message = '캐릭터를 바꿨습니다.';
      }
      state.profile = await profiles.update({ avatar_preset: presetKey, avatar_path: photoPath });
      if (savedPhoto && profile.avatar_path) await avatars.remove(profile.avatar_path).catch(() => undefined);
      await loadMembers().catch(() => undefined);
      toast(message, { kind: 'ok' });
      sheet?.close();
      onSaved?.();
    } catch (error) {
      const code = String(error?.code || error?.body?.code || '');
      const kind = !photo && tab === 'solid' ? '단색' : !photo && tab === 'number' ? '숫자' : '';
      const what = kind ? `${kind} 프로필` : '프로필';
      const message =
        code === '23514'
          ? `지금은 ${what}을 저장할 수 없어요. 잠시 후 다시 시도해 주세요.`
          : error?.message || '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.';
      if (code === '23514') {
        // 기술 상세는 콘솔에만 남긴다(0037·0038·0042 이전 서버: CHECK 제약이 이 프리셋을 받지 않는다).
        console.warn('[jokbal] 프로필 프리셋 저장 실패(0037/0038/0042 이전 서버?)', code, error?.message || '');
      }
      note.textContent = message;
      note.hidden = false;
      toast(message, { kind: 'error', ms: 4200 });
    } finally {
      busy = false;
      saveButton.textContent = '저장';
      saveButton.disabled = !canSave();
    }
  }

  // -------------------------------------------------------------------------
  // 1) 단색 — 큐레이션 14색 + 무지개 링 직접 색상 타일, 5열 원형 스와치(5 × 3) (0038 → 0042)
  // -------------------------------------------------------------------------
  function activeSolidKey() {
    if (picked.solid) return solid;
    if (!(savedPhoto && !photoDropped) && savedNumber === null) return savedSolid;
    return null;
  }

  function solidPanel() {
    const colorInput = h('input', {
      class: 'av-solid-color',
      type: 'color',
      value: customHex,
      tabindex: '-1',
      'aria-label': '직접 색상 고르기',
      oninput: () => {
        const token = normalizeSolidToken(colorInput.value);
        if (token) applySolid(token);
      },
    });
    colorInput.value = customHex;

    const customFace = h('span', { class: 'av-solid-custom-face' });

    function applySolid(token) {
      if (busy) return;
      solid = token;
      picked.solid = true;
      if (token.startsWith('#')) customHex = token;
      note.hidden = true;
      syncSolidTiles();
      paint();
    }

    const tiles = AVATAR_SOLIDS.map((meta) =>
      h(
        'button',
        {
          class: 'av-solid',
          type: 'button',
          title: meta.label,
          'aria-label': `${meta.label} 단색`,
          'aria-pressed': 'false',
          dataset: { solid: meta.key },
          onclick: () => applySolid(meta.key),
        },
        h(
          'span',
          { class: 'av-solid-dot', style: { background: meta.color, color: solidInk(meta.color) } },
          h('span', { class: 'av-solid-check' }, icon('check', { size: 18, strokeWidth: 3 })),
        ),
      ),
    );

    // 직접 색상 — 무지개 링 안에 플러스를 두고, 누르면 <input type="color">가 열린다.
    // 색을 고르면 타일 안이 그 색과 체크로 바뀌고 미리보기·저장 값은 'solid:#rrggbb'가 된다.
    const customTile = h(
      'button',
      {
        class: 'av-solid av-solid-custom',
        type: 'button',
        title: '직접 색상 고르기',
        'aria-label': '직접 색상 고르기',
        'aria-pressed': 'false',
        onclick: () => {
          if (busy) return;
          colorInput.value = customHex;
          colorInput.click();
        },
      },
      h('span', { class: 'av-solid-dot av-solid-custom-dot' }, customFace),
    );

    const grid = h(
      'div',
      { class: 'av-solid-grid', role: 'group', 'aria-label': '단색 고르기' },
      ...tiles,
      customTile,
    );

    function syncSolidTiles() {
      const active = picked.solid ? solid : activeSolidKey();
      grid.querySelectorAll('.av-solid:not(.av-solid-custom)').forEach((node) => {
        const on = node.dataset.solid === active;
        node.classList.toggle('is-active', on);
        node.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      const customOn = typeof active === 'string' && active.startsWith('#');
      customTile.classList.toggle('is-active', customOn);
      customTile.setAttribute('aria-pressed', customOn ? 'true' : 'false');
      customTile.dataset.solid = customOn ? active : 'custom';
      if (customOn) {
        customFace.style.background = active;
        customFace.style.color = solidInk(active);
        setChildren(customFace, icon('check', { size: 18, strokeWidth: 3 }));
      } else {
        customFace.style.background = '';
        customFace.style.color = '';
        setChildren(customFace, icon('plus', { size: 22, strokeWidth: 2.5 }));
      }
    }

    syncSolidTiles();
    return h('div', { class: 'av-solid-wrap' }, grid, colorInput);
  }

  // -------------------------------------------------------------------------
  // 2) 캐릭터 — 기본(족발 로고) + 족발 캐릭터 9종, 5열 원형 그리드
  // ---------------------------------------------------------------------------
  function activeCharKey() {
    if (picked.character) return preset;
    if (!(savedPhoto && !photoDropped) && savedNumber === null && savedSolid === null) return savedPreset;
    return null;
  }

  function characterPanel() {
    const active = activeCharKey();
    const tiles = AVATAR_PRESETS.map((meta) => {
      const art = h('img', { src: presetSrc(meta.key), alt: '', loading: 'lazy', decoding: 'async' });
      const tile = h(
        'button',
        {
          class: `av-char${meta.key === active ? ' is-active' : ''}`,
          type: 'button',
          title: `${meta.label} · ${meta.sub}`,
          'aria-label': `${meta.label} — ${meta.sub}`,
          'aria-pressed': meta.key === active ? 'true' : 'false',
          onclick: () => {
            if (busy) return;
            preset = meta.key;
            picked.character = true;
            note.hidden = true;
            grid.querySelectorAll('.av-char').forEach((node) => {
              const on = node === tile;
              node.classList.toggle('is-active', on);
              node.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            paint();
          },
        },
        h('span', { class: 'av-char-circle' }, art),
        h('span', { class: 'av-char-label' }, meta.label),
      );
      return tile;
    });
    const grid = h('div', { class: 'av-char-grid', role: 'group', 'aria-label': '캐릭터 고르기' }, ...tiles);
    return grid;
  }

  // -------------------------------------------------------------------------
  // 3) 숫자 — 0~99 한가운데 입력 + 자주 쓰는 번호 12개 (0037)
  // -------------------------------------------------------------------------
  function numberPanel() {
    const input = h('input', {
      class: 'av-num-input',
      id: 'avatarNumberInput',
      type: 'text',
      inputmode: 'numeric',
      pattern: '[0-9]*',
      maxlength: '2',
      autocomplete: 'off',
      placeholder: `${AVATAR_NUMBER_MIN}~${AVATAR_NUMBER_MAX}`,
      value: numberText,
      'aria-label': '숫자 프로필 번호',
    });

    const picks = QUICK_NUMBER_PICKS.map((n) =>
      h(
        'button',
        {
          class: 'av-pick',
          type: 'button',
          dataset: { n: String(n) },
          'aria-label': `숫자 ${n}`,
          'aria-pressed': 'false',
          onclick: () => {
            if (busy) return;
            numberText = String(n);
            input.value = String(n);
            picked.number = true;
            note.hidden = true;
            syncPicks();
            paint();
          },
        },
        String(n),
      ),
    );

    function syncPicks() {
      const current = normalizeAvatarNumber(numberText);
      picks.forEach((chip) => {
        const on = current !== null && Number(chip.dataset.n) === current;
        chip.classList.toggle('is-active', on);
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^\d]/g, '').slice(0, 2);
      numberText = input.value;
      picked.number = true;
      note.hidden = true;
      syncPicks();
      paint();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (canSave()) void save();
      }
    });

    syncPicks();

    return h(
      'div',
      { class: 'av-num' },
      input,
      h('div', { class: 'av-picks', role: 'group', 'aria-label': '자주 쓰는 번호' }, ...picks),
    );
  }

  // -------------------------------------------------------------------------
  // 4) 내 사진 — 카메라 배지로 고르면 탭 자리에 원형 크롭이 열린다
  // -------------------------------------------------------------------------
  function discardPhoto() {
    if (photo?.url?.startsWith('blob:')) URL.revokeObjectURL(photo.url);
    photo = null;
    zoom = CROP_MIN_ZOOM;
    offset = { x: 0, y: 0 };
    renderPanel();
  }

  function photoPanel() {
    const crop = h('div', { class: 'avatar-crop' });
    const cropImg = h('img', { class: 'avatar-crop-img', src: photo.url, alt: '', draggable: 'false' });
    setChildren(crop, cropImg);

    const zoomLabel = h('span', { class: 'avatar-zoom-value' }, `${zoom.toFixed(2).replace(/0$/, '')}×`);
    const zoomInput = h('input', {
      class: 'avatar-zoom',
      type: 'range',
      min: String(CROP_MIN_ZOOM),
      max: String(CROP_MAX_ZOOM),
      step: '0.05',
      value: String(zoom),
      'aria-label': '사진 확대',
      oninput: () => {
        zoom = Number(zoomInput.value);
        zoomLabel.textContent = `${zoom.toFixed(2).replace(/0$/, '')}×`;
        applyCrop();
      },
    });

    function applyCrop() {
      if (!photo) return;
      const layout = cropLayout({
        imgW: photo.width,
        imgH: photo.height,
        view: CROP_VIEW,
        zoom,
        offsetX: offset.x,
        offsetY: offset.y,
      });
      offset = { x: layout.offsetX, y: layout.offsetY };
      cropImg.style.width = `${layout.width}px`;
      cropImg.style.height = `${layout.height}px`;
      cropImg.style.left = `calc(50% + ${layout.offsetX.toFixed(2)}px)`;
      cropImg.style.top = `calc(50% + ${layout.offsetY.toFixed(2)}px)`;
    }

    // 끌어서 위치 이동(터치·마우스 공통). 크롭 원 밖으로는 계산에서 잘라 낸다.
    let drag = null;
    crop.addEventListener('pointerdown', (event) => {
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
      crop.setPointerCapture?.(event.pointerId);
      crop.classList.add('is-dragging');
      event.preventDefault();
    });
    crop.addEventListener('pointermove', (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      offset = { x: drag.ox + (event.clientX - drag.x), y: drag.oy + (event.clientY - drag.y) };
      applyCrop();
    });
    const endDrag = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      drag = null;
      crop.classList.remove('is-dragging');
    };
    crop.addEventListener('pointerup', endDrag);
    crop.addEventListener('pointercancel', endDrag);

    applyCrop();

    return h(
      'div',
      { class: 'av-photo' },
      crop,
      h('div', { class: 'avatar-zoom-row' }, h('span', { class: 'avatar-zoom-edge' }, '확대'), zoomInput, zoomLabel),
      h('button', { class: 'av-photo-clear is-inline', type: 'button', onclick: discardPhoto }, '사진 빼기'),
    );
  }

  // 원 안에 보이는 구도 그대로 256×256 JPEG를 만든다.
  async function renderCropBlob() {
    const layout = cropLayout({
      imgW: photo.width,
      imgH: photo.height,
      view: CROP_VIEW,
      zoom,
      offsetX: offset.x,
      offsetY: offset.y,
    });
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    const args = cropDrawArgs(layout, CROP_VIEW, AVATAR_SIZE);
    context.drawImage(photo.source, 0, 0, photo.width, photo.height, args.dx, args.dy, args.dw, args.dh);
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('사진을 저장 형식으로 바꾸지 못했습니다.'))),
        'image/jpeg',
        0.86,
      );
    });
  }

  async function readPhoto(file) {
    if (file.size > AVATAR_MAX_BYTES) {
      toast('사진은 20MB 이하로 올려 주세요.', { kind: 'error' });
      return;
    }
    if (file.type && !file.type.startsWith('image/')) {
      toast('사진 파일을 골라 주세요.', { kind: 'error' });
      return;
    }
    try {
      const loaded = await decodePhoto(file);
      if (photo?.url?.startsWith('blob:')) URL.revokeObjectURL(photo.url);
      photo = loaded;
      zoom = CROP_MIN_ZOOM;
      offset = { x: 0, y: 0 };
      note.hidden = true;
      renderPanel();
    } catch {
      toast('사진을 열지 못했습니다. 다른 사진으로 시도해 주세요.', { kind: 'error', ms: 4200 });
    }
  }

  renderPanel();

  sheet = openSheet({
    title: '프로필 변경',
    sheetClass: 'avatar-min-sheet',
    customHead: ({ close }) =>
      h(
        'div',
        { class: 'av-head' },
        h('button', { class: 'av-back', type: 'button', 'aria-label': '닫기', onclick: close }, icon('back', { size: 20 })),
        h('h2', { class: 'av-title' }, '프로필 변경'),
        saveButton,
      ),
    onClose: () => {
      if (photo?.url?.startsWith('blob:')) URL.revokeObjectURL(photo.url);
    },
    render: (target) => target.appendChild(body),
  });
  return sheet;
}

/** 사진 파일 → 그릴 수 있는 원본. iOS는 <img>가 EXIF 회전을 적용해 준다(from-image). */
async function decodePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    if (img.decode) await img.decode();
    else
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error('empty image');
    return { source: img, width, height, url };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
