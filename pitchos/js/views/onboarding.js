// 첫 로그인 전체 화면 — 본인 정보 설정 (web-0.20.6).
//
// 바텀시트가 아니라 화면 전체를 채우는 한 페이지다.
//   · 큰 원형 프로필 미리보기(이름 옆에 이름이 바로 바뀐다)
//   · 이름(닉네임) 입력(1~24자)
//   · 프로필 간편 선택 — 프로필 변경 시트(PR #132)와 같은 캡슐 탭·5열 원형 그리드
//       단색 | 캐릭터
//   · [저장하고 시작하기] → profiles PATCH(display_name + avatar_preset) →
//       이 기기에 완료 표시(profileSetupFor) → 홈(또는 열려 있던 초대 링크 #/join/CODE)로
//
// 저장 뒤 화면 이동은 app.js가 맡는다(onDone). 뒤로가기 히스토리는 쌓지 않는다.

import { h, mount, input, toast, icon, replaceRoute } from '../ui.js';
import { profiles } from '../api.js';
import { state } from '../store.js';
import {
  AVATAR_PRESETS,
  AVATAR_SOLIDS,
  parseSolidPreset,
  presetOf,
  presetSrc,
  solidAvatarSrc,
  solidInk,
  solidPresetKey,
} from '../lib/avatar.js';
import { profileSetupPatch } from '../lib/onboarding.js';

/** 미리보기와 저장에 쓸 아바타 값 — 'solid:<키>' 또는 캐릭터 키. */
function initialAvatar(profile) {
  const solid = parseSolidPreset(profile?.avatar_preset);
  if (solid) return { tab: 'solid', preset: `solid:${solid}` };
  return { tab: 'character', preset: presetOf(profile) };
}

function previewSrc(preset) {
  if (parseSolidPreset(preset)) return solidAvatarSrc(preset) || presetSrc('default');
  return presetSrc(presetOf({ avatar_preset: preset }));
}

export function renderProfileSetup(root, { profile = state.profile, onDone } = {}) {
  root.classList.add('setup-screen');
  const initial = initialAvatar(profile);
  let tab = initial.tab;
  let preset = initial.preset;
  let busy = false;

  const previewImg = h('img', { class: 'av-hero-img setup-preview-img', src: previewSrc(preset), alt: '' });
  const previewName = h('b', { class: 'av-name setup-preview-name' }, profile?.display_name || '내 이름');
  const previewSub = h('span', { class: 'av-sub setup-preview-sub' }, '프로필 미리보기');

  const nameField = input({
    label: '이름(닉네임)',
    value: profile?.display_name || '',
    placeholder: '팀에서 보일 이름',
    autocomplete: 'nickname',
    maxlength: 24,
    hint: '1~24자. 팀원 목록·라인업·기록에 이 이름이 보입니다.',
    required: true,
  });
  nameField.input.addEventListener('input', () => {
    previewName.textContent = nameField.value.trim() || '내 이름';
  });

  const errorBox = h('p', { class: 'form-error setup-error', role: 'alert', hidden: true });
  function showError(message) {
    errorBox.textContent = message || '';
    errorBox.hidden = !message;
  }

  const tabs = h('div', { class: 'av-tabs setup-avatar-tabs', role: 'tablist', 'aria-label': '프로필 종류' });
  const panel = h('div', { class: 'av-panel setup-avatar-panel' });

  function paintTabs() {
    tabs.replaceChildren(
      ...[
        { key: 'solid', label: '단색' },
        { key: 'character', label: '캐릭터' },
      ].map((item) =>
        h(
          'button',
          {
            class: `av-tab${tab === item.key ? ' is-active' : ''}`,
            type: 'button',
            role: 'tab',
            'aria-selected': tab === item.key ? 'true' : 'false',
            onclick: () => {
              tab = item.key;
              paintTabs();
              paintPanel();
            },
          },
          item.label,
        ),
      ),
    );
  }

  function paintPanel() {
    if (tab === 'solid') {
      const active = parseSolidPreset(preset);
      panel.replaceChildren(
        h(
          'div',
          { class: 'av-solid-grid', role: 'group', 'aria-label': '단색 고르기' },
          ...AVATAR_SOLIDS.map((meta) =>
            h(
              'button',
              {
                class: `av-solid${active === meta.key ? ' is-active' : ''}`,
                type: 'button',
                title: meta.label,
                'aria-label': `${meta.label} 단색`,
                'aria-pressed': active === meta.key ? 'true' : 'false',
                dataset: { solid: meta.key },
                onclick: () => {
                  preset = solidPresetKey(meta.key);
                  paint();
                },
              },
              h(
                'span',
                { class: 'av-solid-dot', style: { background: meta.color, color: solidInk(meta.color) } },
                h('span', { class: 'av-solid-check' }, icon('check', { size: 18, strokeWidth: 3 })),
              ),
            ),
          ),
        ),
      );
      return;
    }
    const active = parseSolidPreset(preset) ? null : preset;
    panel.replaceChildren(
      h(
        'div',
        { class: 'av-char-grid', role: 'group', 'aria-label': '캐릭터 고르기' },
        ...AVATAR_PRESETS.map((meta) =>
          h(
            'button',
            {
              class: `av-char${active === meta.key ? ' is-active' : ''}`,
              type: 'button',
              title: `${meta.label} · ${meta.sub}`,
              'aria-label': `${meta.label} — ${meta.sub}`,
              'aria-pressed': active === meta.key ? 'true' : 'false',
              onclick: () => {
                preset = meta.key;
                paint();
              },
            },
            h('span', { class: 'av-char-circle' }, h('img', { src: presetSrc(meta.key), alt: '', loading: 'lazy', decoding: 'async' })),
            h('span', { class: 'av-char-label' }, meta.label),
          ),
        ),
      ),
    );
  }

  function paint() {
    previewImg.src = previewSrc(preset);
    paintPanel();
  }

  const saveButton = h(
    'button',
    { class: 'btn btn-primary btn-lg btn-block setup-save', type: 'button' },
    '저장하고 시작하기',
  );

  saveButton.addEventListener('click', async () => {
    if (busy) return;
    showError('');
    const checked = profileSetupPatch({ name: nameField.value, avatarPreset: preset });
    if (!checked.ok) {
      showError(checked.message);
      nameField.input.focus();
      return;
    }
    busy = true;
    saveButton.disabled = true;
    saveButton.textContent = '저장 중…';
    try {
      state.profile = await profiles.update(checked.patch);
      toast('프로필을 저장했습니다.', { kind: 'ok' });
      // 열려 있던 초대 링크(#/join/CODE)가 있으면 그대로 둔다 — 저장 뒤 가입 시트로 이어진다.
      const hash = String(window.location.hash || '');
      if (!hash || hash === '#/auth') replaceRoute('#/home');
      onDone?.(state.profile);
    } catch (error) {
      showError(error?.message || '프로필을 저장하지 못했습니다.');
      toast(error?.message || '프로필을 저장하지 못했습니다.', { kind: 'error', ms: 4200 });
      busy = false;
      saveButton.disabled = false;
      saveButton.textContent = '저장하고 시작하기';
    }
  });

  paintTabs();
  paint();

  mount(
    root,
    h(
      'div',
      { class: 'screen setup-page' },
      h(
        'div',
        { class: 'setup-inner' },
        h(
          'header',
          { class: 'setup-head' },
          h('span', { class: 'setup-kicker' }, '처음 시작'),
          h('h1', { class: 'setup-title' }, '내 정보를 알려 주세요'),
          h(
            'p',
            { class: 'setup-sub' },
            '팀원 목록·라인업·기록에 이 이름과 프로필이 보여요. 나중에 [마이]에서 바꿀 수 있어요.',
          ),
        ),
        h(
          'section',
          { class: 'av-hero setup-hero' },
          h('div', { class: 'av-hero-ring' }, h('div', { class: 'av-hero-face' }, previewImg)),
          previewName,
          previewSub,
        ),
        h('div', { class: 'setup-form' }, nameField.el),
        h(
          'section',
          { class: 'setup-avatar' },
          h('span', { class: 'field-label' }, '프로필 간편 선택'),
          tabs,
          panel,
        ),
        errorBox,
        saveButton,
        h(
          'p',
          { class: 'foot-note setup-note' },
          '프로필 사진은 저장 뒤 [마이 → 프로필 사진]에서 올릴 수 있어요. 다음 단계에서 팀을 만들거나 초대코드로 참여합니다.',
        ),
      ),
    ),
  );
  return { root };
}
