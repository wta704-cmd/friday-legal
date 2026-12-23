// 마이 탭 > 프로필 사진 시트.
//
// 세 가지를 한 시트에서 한다.
//   1) 기본 + 캐릭터 — 기본 축구 필드 이미지와 족발 캐릭터 9종(자세 4 + 클로즈업·앵글·공·장갑·축구화 5)을
//      탭 한 번으로.
//   2) 숫자 — 0~99 숫자 하나를 피치 그린 원형 배지('num:<숫자>')로.
//   3) 내 사진 — 파일을 고르면 원형 크롭 위에서 끌어 위치를, 슬라이더로 확대를 맞추고
//      256×256 JPEG로 저장한다(원 안에 보이는 구도 그대로).
// 저장은 profiles.avatar_path / avatar_preset 두 값만 바꾼다(0015, 0016, 숫자 0037).

import { h, icon, openSheet, setChildren, toast } from '../ui.js';
import { profiles, avatars } from '../api.js';
import { state, loadMembers } from '../store.js';
import {
  AVATAR_NUMBER_MAX,
  AVATAR_NUMBER_MIN,
  AVATAR_PRESETS,
  AVATAR_SIZE,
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
  numberAvatarSrc,
  numberPresetKey,
  presetOf,
  presetSrc,
} from '../lib/avatar.js';

export function openAvatarSheet({ onSaved } = {}) {
  const profile = state.profile || {};
  let tab = hasPhoto(profile) ? 'photo' : avatarNumber(profile) !== null ? 'number' : 'character';
  let preset = presetOf(profile);
  let photo = null; // { source, width, height, url }
  let zoom = CROP_MIN_ZOOM;
  let offset = { x: 0, y: 0 };
  let busy = false;
  let sheet = null;

  // 지금 아바타(맨 위 미리보기) — 선택에 따라 그림과 설명이 바로 바뀐다.
  const previewSlot = h('div', { class: 'avatar-current-slot' });
  const previewNote = h('span', { class: 'avatar-current-note' }, '기본 축구 필드·캐릭터·숫자 배지를 고르거나 내 사진을 올립니다.');
  const previewName = h('b', { class: 'avatar-current-title' }, profile.display_name || '내 프로필');

  function setPreview(src, note) {
    previewSlot.replaceChildren(h('img', { class: 'avatar-current-img', src, alt: '' }));
    if (note) previewNote.textContent = note;
  }

  const segCharacter = h(
    'button',
    { class: 'seg-btn', type: 'button', role: 'tab', onclick: () => setTab('character') },
    icon('ball', { size: 15 }),
    '캐릭터',
  );
  const segNumber = h(
    'button',
    { class: 'seg-btn', type: 'button', role: 'tab', onclick: () => setTab('number') },
    icon('award', { size: 15 }),
    '숫자',
  );
  const segPhoto = h(
    'button',
    { class: 'seg-btn', type: 'button', role: 'tab', onclick: () => setTab('photo') },
    icon('user', { size: 15 }),
    '내 사진',
  );
  const seg = h('div', { class: 'seg avatar-seg', role: 'tablist' }, segCharacter, segNumber, segPhoto);
  const panel = h('div', { class: 'avatar-panel' });

  setPreview(avatarSrc(profile));

  const body = h(
    'div',
    { class: 'avatar-sheet' },
    h('div', { class: 'avatar-current' }, previewSlot, h('div', { class: 'avatar-current-main' }, previewName, previewNote)),
    seg,
    panel,
  );

  function markTabs() {
    segCharacter.classList.toggle('is-active', tab === 'character');
    segCharacter.setAttribute('aria-selected', tab === 'character' ? 'true' : 'false');
    segNumber.classList.toggle('is-active', tab === 'number');
    segNumber.setAttribute('aria-selected', tab === 'number' ? 'true' : 'false');
    segPhoto.classList.toggle('is-active', tab === 'photo');
    segPhoto.setAttribute('aria-selected', tab === 'photo' ? 'true' : 'false');
  }

  function setTab(next) {
    if (tab === next) return;
    tab = next;
    markTabs();
    render();
  }

  /** 프로필 두 값을 바꾸고 화면 전체가 새 아바타로 다시 그려지게 한다. */
  async function save({ presetKey = null, photoPath = null, dropOldPhoto = null, message = '' } = {}) {
    if (busy) return false;
    busy = true;
    try {
      state.profile = await profiles.update({ avatar_preset: presetKey, avatar_path: photoPath });
      if (dropOldPhoto) await avatars.remove(dropOldPhoto);
      await loadMembers().catch(() => undefined);
      toast(message || (photoPath ? '프로필 사진을 저장했습니다.' : '캐릭터를 바꿨습니다.'), { kind: 'ok' });
      sheet?.close();
      onSaved?.();
      return true;
    } catch (error) {
      const code = String(error?.code || error?.body?.code || '');
      const message =
        code === '23514'
          ? '지금은 숫자 프로필을 저장할 수 없어요. 잠시 후 다시 시도해 주세요.'
          : error?.message || '저장하지 못했습니다.';
      if (code === '23514') {
        // 기술 상세는 콘솔에만 남긴다(0037 이전 서버: CHECK 제약이 숫자 프리셋을 받지 않는다).
        console.warn('[jokbal] 숫자 프로필 저장 실패(0037 이전 서버?)', code, error?.message || '');
      }
      toast(message, { kind: 'error', ms: 4200 });
      return false;
    } finally {
      busy = false;
    }
  }

  // -------------------------------------------------------------------------
  // 1) 기본 축구 필드 + 캐릭터 9종
  // -------------------------------------------------------------------------
  function characterPanel() {
    const tiles = AVATAR_PRESETS.map((meta) => {
      const art = h('img', { src: presetSrc(meta.key), alt: '', loading: 'lazy', decoding: 'async' });
      const tile = h(
        'button',
        {
          class: `avatar-tile${meta.key === preset ? ' is-active' : ''}`,
          type: 'button',
          title: `${meta.label} · ${meta.sub}`,
          'aria-label': `${meta.label} — ${meta.sub}`,
          'aria-pressed': meta.key === preset ? 'true' : 'false',
          onclick: async () => {
            if (busy) return;
            preset = meta.key;
            grid.querySelectorAll('.avatar-tile').forEach((node) => {
              const on = node === tile;
              node.classList.toggle('is-active', on);
              node.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            setPreview(presetSrc(meta.key), `${meta.label} · ${meta.sub}`);
            await save({ presetKey: meta.key, photoPath: null, dropOldPhoto: profile.avatar_path || null });
          },
        },
        h('span', { class: 'avatar-tile-art' }, art),
        h('span', { class: 'avatar-tile-label' }, meta.label),
        h('span', { class: 'avatar-tile-check' }, icon('check', { size: 12 })),
      );
      return tile;
    });
    const grid = h('div', { class: 'avatar-grid' }, ...tiles);
    return h(
      'div',
      { class: 'stack' },
      h('p', { class: 'avatar-hint' }, '기본 축구 필드나 캐릭터 9종 중 하나를 고르면 바로 저장됩니다.'),
      grid,
      h('p', { class: 'hint-box' }, '사진을 올리지 않으면 기본 축구 필드나 고른 캐릭터가 팀원 목록·참석자·게시판 작성자 자리에 함께 보입니다.'),
    );
  }

  // -------------------------------------------------------------------------
  // 2) 숫자 배지 — 0~99 숫자 하나를 원형 배지로
  // -------------------------------------------------------------------------
  function numberPanel() {
    const existing = avatarNumber(profile);
    const input = h('input', {
      class: 'avatar-number-input',
      id: 'avatarNumberInput',
      type: 'text',
      inputmode: 'numeric',
      pattern: '[0-9]*',
      maxlength: '2',
      autocomplete: 'off',
      placeholder: `${AVATAR_NUMBER_MIN}~${AVATAR_NUMBER_MAX}`,
      value: existing !== null ? String(existing) : '',
      'aria-label': '숫자 프로필 번호',
    });
    const stage = h('div', { class: 'avatar-number-stage' });
    const error = h(
      'p',
      { class: 'avatar-number-error', hidden: true },
      `${AVATAR_NUMBER_MIN}부터 ${AVATAR_NUMBER_MAX} 사이 숫자 1~2자리로 입력해 주세요.`,
    );
    const saveButton = h(
      'button',
      { class: 'btn btn-primary btn-lg btn-block', type: 'button' },
      icon('check', { size: 18 }),
      '이 숫자로 설정',
    );

    function paint() {
      const n = normalizeAvatarNumber(input.value);
      if (n === null) {
        stage.replaceChildren(h('span', { class: 'avatar-number-empty' }, '#'));
        saveButton.disabled = true;
        error.hidden = String(input.value).trim() === '';
        if (!error.hidden) setPreview(avatarSrc(profile), `${AVATAR_NUMBER_MIN}~${AVATAR_NUMBER_MAX} 사이 숫자를 입력해 주세요.`);
        return;
      }
      error.hidden = true;
      saveButton.disabled = busy;
      const src = numberAvatarSrc(n);
      stage.replaceChildren(h('img', { class: 'avatar-number-img', src, alt: '' }));
      setPreview(src, `숫자 ${n} · 숫자 배지`);
    }

    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^\d]/g, '').slice(0, 2);
      paint();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveButton.click();
      }
    });
    saveButton.addEventListener('click', async () => {
      const n = normalizeAvatarNumber(input.value);
      if (n === null || busy) {
        error.hidden = false;
        return;
      }
      saveButton.disabled = true;
      const ok = await save({
        presetKey: numberPresetKey(n),
        photoPath: null,
        dropOldPhoto: profile.avatar_path || null,
        message: `숫자 ${n} 프로필로 바꿨습니다.`,
      });
      if (!ok) saveButton.disabled = false;
    });

    paint();

    return h(
      'div',
      { class: 'stack' },
      h('p', { class: 'avatar-hint' }, '등번호처럼 0~99 숫자 하나를 피치 그린 원형 배지로 씁니다.'),
      h(
        'div',
        { class: 'avatar-number-row' },
        stage,
        h(
          'div',
          { class: 'avatar-number-main' },
          h('label', { class: 'avatar-number-label', for: 'avatarNumberInput' }, '숫자'),
          input,
          error,
        ),
      ),
      saveButton,
      h(
        'p',
        { class: 'hint-box' },
        '고른 숫자는 팀원 목록·참석자·게시판 작성자 자리에 이 배지로 보입니다. 사진·캐릭터는 사라지고, 언제든 다시 바꿀 수 있습니다.',
      ),
    );
  }

  // -------------------------------------------------------------------------
  // 3) 내 사진 (원형 크롭)
  // -------------------------------------------------------------------------
  function photoPanel() {
    const fileInput = h('input', {
      type: 'file',
      accept: 'image/*',
      hidden: true,
      onchange: () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (file) void readPhoto(file);
      },
    });

    const pickMain = h('span', { class: 'avatar-upload-main' }, photo ? '다른 사진 고르기' : '내 사진 고르기');
    const pick = h(
      'button',
      { class: 'avatar-upload', type: 'button', onclick: () => fileInput.click() },
      h('span', { class: 'avatar-upload-icon' }, icon('user', { size: 20 })),
      pickMain,
      h('span', { class: 'avatar-upload-sub' }, '휴대폰 사진첩에서 고르면 원 안에 보일 구도를 맞출 수 있습니다.'),
    );

    const crop = h('div', { class: 'avatar-crop' });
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

    const saveButton = h(
      'button',
      { class: 'btn btn-primary btn-lg btn-block', type: 'button' },
      icon('check', { size: 18 }),
      '이 사진으로 설정',
    );
    saveButton.addEventListener('click', async () => {
      if (!photo || busy) return;
      saveButton.disabled = true;
      const label = saveButton.lastChild;
      if (label) label.textContent = '저장 중…';
      try {
        const blob = await renderCropBlob();
        const path = await avatars.upload(blob, { uid: state.profile?.id });
        await save({ presetKey: null, photoPath: path, dropOldPhoto: profile.avatar_path || null });
      } catch (error) {
        toast(error?.message || '사진을 저장하지 못했습니다.', { kind: 'error', ms: 4200 });
        saveButton.disabled = false;
        if (label) label.textContent = '이 사진으로 설정';
      }
    });

    const dropButton = h(
      'button',
      {
        class: 'btn btn-ghost btn-block',
        type: 'button',
        onclick: () => {
          photo = null;
          zoom = CROP_MIN_ZOOM;
          offset = { x: 0, y: 0 };
          mountStage();
        },
      },
      '사진 빼기',
    );

    const actions = h('div', { class: 'stack', hidden: !photo }, saveButton, dropButton);
    const stage = h(
      'div',
      { class: 'avatar-stage' },
      crop,
      h(
        'div',
        { class: 'avatar-zoom-row' },
        h('span', { class: 'avatar-zoom-edge' }, '확대'),
        zoomInput,
        zoomLabel,
      ),
      h('p', { class: 'avatar-hint' }, '원 안에 보일 부분을 손가락으로 끌어 맞추고, 슬라이더로 확대합니다.'),
      actions,
    );

    let cropImg = null;

    function applyCrop() {
      if (!photo || !cropImg) return null;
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
      return layout;
    }

    function mountStage() {
      stage.hidden = !photo;
      actions.hidden = !photo;
      zoomInput.value = String(zoom);
      zoomLabel.textContent = `${zoom.toFixed(2).replace(/0$/, '')}×`;
      pickMain.textContent = photo ? '다른 사진 고르기' : '내 사진 고르기';
      if (!photo) {
        cropImg = null;
        setChildren(crop);
        return;
      }
      cropImg = h('img', { class: 'avatar-crop-img', src: photo.url, alt: '', draggable: 'false' });
      setChildren(crop, cropImg);
      applyCrop();
    }

    // 끌어서 위치 이동(터치·마우스 공통). 크롭 원 밖으로는 계산에서 잘라 낸다.
    let drag = null;
    crop.addEventListener('pointerdown', (event) => {
      if (!photo) return;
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

    mountStage();

    return h(
      'div',
      { class: 'stack' },
      fileInput,
      pick,
      stage,
      hasPhoto(profile)
        ? h(
            'button',
            {
              class: 'avatar-photo-clear',
              type: 'button',
              onclick: () => void save({ presetKey: preset, photoPath: null, dropOldPhoto: profile.avatar_path || null, message: '사진을 지웠습니다.' }),
            },
            icon('trash', { size: 15 }),
            '사진 지우고 캐릭터로 돌아가기',
          )
        : null,
      h('p', { class: 'hint-box' }, '저장하면 256×256으로 줄여 앱 저장소(avatars)에 올라가고, 같은 팀원에게 이 사진이 보입니다.'),
    );
  }

  // 원 안에 보이는 구도 그대로 256×256 JPEG를 만든다.
  async function renderCropBlob() {
    const layout = applyCropLayout();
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

  let applyCropLayout = () => cropLayout({ imgW: photo.width, imgH: photo.height, view: CROP_VIEW, zoom, offsetX: offset.x, offsetY: offset.y });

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
      setPreview(photo.url, '원 안에 보일 구도를 맞춘 뒤 저장하세요.');
      setChildren(panel, photoPanel());
    } catch {
      toast('사진을 열지 못했습니다. 다른 사진으로 시도해 주세요.', { kind: 'error', ms: 4200 });
    }
  }

  function render() {
    const current = state.profile || profile;
    const currentNumber = avatarNumber(current);
    previewNote.textContent = hasPhoto(current)
      ? '지금은 내 사진을 쓰고 있습니다.'
      : currentNumber !== null
        ? `숫자 ${currentNumber} · 숫자 배지`
        : '기본 축구 필드·캐릭터·숫자 배지를 고르거나 내 사진을 올립니다.';
    setChildren(panel, tab === 'character' ? characterPanel() : tab === 'number' ? numberPanel() : photoPanel());
  }

  markTabs();
  render();

  sheet = openSheet({
    title: '프로필 사진',
    subtitle: '기본 축구 필드·캐릭터·숫자 배지를 고르거나, 내 사진을 원형으로 잘라 쓸 수 있습니다.',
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
