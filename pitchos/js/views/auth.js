// 로그인 / 회원가입. 이메일 로그인만 실제로 동작하고, 소셜 4종은 콘솔 키가
// 아직 없어서 안내만 한다. 회원가입은 바텀시트에서 약관 3종과 함께 처리한다.

import { auth } from '../api.js';
import { APP_VERSION } from '../config.js';
import {
  h,
  input,
  checkbox,
  button,
  openSheet,
  toast,
  icon,
  mount,
  readPrefs,
  writePrefs,
  wordmark,
  appIcon,
} from '../ui.js';

const LAST_EMAIL_KEY = 'lastEmail';

/** 마지막으로 로그인한 이메일과 '로그인 유지' 선택(기본 ON)을 기억한다. */
function memoryOfLogin() {
  const prefs = readPrefs();
  const keep = prefs.rememberLogin !== false;
  return {
    keep,
    email: keep && typeof prefs[LAST_EMAIL_KEY] === 'string' ? prefs[LAST_EMAIL_KEY] : '',
  };
}

function rememberLogin(email, keep) {
  writePrefs({
    rememberLogin: Boolean(keep),
    [LAST_EMAIL_KEY]: keep ? String(email || '').trim() : '',
  });
}

const PROVIDERS = [
  // 2026-11-22: 카카오 디벨로퍼스 비즈 앱 전환 + account_email 필수 동의 설정을
  // 마쳐 KOE205(이메일 동의항목 권한 없음)가 해소됐다. Supabase provider의
  // redirect URL은 https://zsmoaipnnsqiwvqninzw.supabase.co/auth/v1/callback.
  { id: 'kakao', label: '카카오', action: '카카오로 계속하기', className: 'kakao', enabled: true },
  { id: 'naver', label: '네이버', action: '네이버로 계속하기', className: 'naver', enabled: true },
  { id: 'google', label: '구글', action: 'Google로 계속하기', className: 'google', enabled: true },
  // Apple은 Apple Developer 계정과 Supabase Apple provider 키가 등록되어야 열린다.
  {
    id: 'apple',
    label: 'Apple',
    action: 'Apple로 계속하기',
    className: 'apple',
    enabled: false,
    pending: 'Apple 로그인은 준비 중입니다. 다른 방법으로 로그인해 주세요.',
  },
];

/** 소셜 버튼 왼쪽의 브랜드 로고. 텍스트는 버튼 색에 맞춰 currentColor를 쓴다. */
const SVG_NS = 'http://www.w3.org/2000/svg';

function logo(paths, { viewBox = '0 0 24 24', fill = 'currentColor' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', fill);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [d, color] of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    if (color) path.setAttribute('fill', color);
    svg.appendChild(path);
  }
  return svg;
}

function providerLogo(id) {
  if (id === 'naver') {
    return h('span', { class: 'social-n', 'aria-hidden': 'true' }, 'N');
  }
  if (id === 'google') {
    return logo(
      [
        [
          'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z',
          '#EA4335',
        ],
        [
          'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z',
          '#4285F4',
        ],
        [
          'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z',
          '#FBBC05',
        ],
        [
          'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z',
          '#34A853',
        ],
      ],
      { viewBox: '0 0 48 48' },
    );
  }
  if (id === 'kakao') {
    return logo([
      [
        'M12 3.2c-5.04 0-9.12 3.14-9.12 7.01 0 2.45 1.63 4.61 4.09 5.87-.18.63-.65 2.3-.74 2.66-.11.43.16.42.33.31.14-.09 2.2-1.49 3.09-2.09.77.11 1.56.17 2.35.17 5.04 0 9.12-3.14 9.12-7.01S17.04 3.2 12 3.2z',
      ],
    ]);
  }
  return logo([
    [
      'M16.36 12.9c.02 2.6 2.28 3.47 2.31 3.48-.02.06-.36 1.24-1.19 2.45-.72 1.05-1.47 2.09-2.65 2.11-1.16.02-1.53-.69-2.86-.69-1.32 0-1.73.67-2.83.71-1.14.04-2.01-1.13-2.73-2.17-1.57-2.27-2.77-6.42-1.16-9.23.8-1.39 2.23-2.28 3.78-2.3 1.12-.02 2.17.75 2.86.75.68 0 1.97-.93 3.32-.79.56.02 2.14.23 3.16 1.71-.08.05-1.88 1.1-1.86 3.27M14.3 4.7c.6-.73 1.01-1.75.9-2.76-.87.04-1.93.58-2.56 1.31-.56.65-1.05 1.69-.92 2.68.97.08 1.97-.49 2.58-1.23',
    ],
  ]);
}

export function openLegal(name, title) {
  openSheet({
    title,
    render: async (body) => {
      body.appendChild(h('div', { class: 'legal-loading' }, '문서를 불러오는 중…'));
      try {
        const url = new URL(`../../legal/${name}.html`, import.meta.url);
        const response = await fetch(url, { cache: 'no-cache' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const htmlText = await response.text();
        body.replaceChildren();
        const wrapper = document.createElement('div');
        wrapper.innerHTML = htmlText;
        wrapper.addEventListener('click', (event) => {
          const link = event.target.closest('a[href$="privacy.html"]');
          if (!link) return;
          event.preventDefault();
          openLegal('privacy', '개인정보처리방침');
        });
        body.appendChild(wrapper);
      } catch {
        body.replaceChildren(
          h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, '문서를 불러오지 못했습니다')),
          h('p', { class: 'empty-body' }, '인터넷 연결을 확인하고 다시 열어 주세요.'),
        );
      }
    },
  });
}

function legalLink(name, title) {
  return h(
    'button',
    {
      class: 'link-btn',
      type: 'button',
      onclick: (event) => {
        event.preventDefault();
        openLegal(name, title);
      },
    },
    '보기',
  );
}

export function renderAuth(root, { onSignedIn, notice = '' }) {
  root.classList.add('auth-screen');
  let busy = false;
  const remembered = memoryOfLogin();

  const errorSlot = h('div', { class: 'form-error', hidden: true });
  const emailField = input({
    label: '이메일',
    type: 'email',
    value: remembered.email,
    placeholder: 'you@example.com',
    inputmode: 'email',
    autocomplete: 'username',
    required: true,
  });
  const passwordField = input({
    label: '비밀번호',
    type: 'password',
    placeholder: '6자 이상',
    autocomplete: 'current-password',
    required: true,
  });
  const keepLogin = checkbox({
    label: '로그인 유지',
    checked: remembered.keep,
    hint: '이 기기에서 로그인과 이메일을 기억합니다. 공용 기기에서는 끄세요.',
  });

  const submitButton = h(
    'button',
    { class: 'btn btn-primary btn-lg btn-block', type: 'submit' },
    '로그인',
  );

  function showError(message) {
    errorSlot.textContent = message;
    errorSlot.hidden = false;
  }

  if (notice) showError(notice);

  const form = h(
    'form',
    { class: 'auth-card', novalidate: true },
    emailField.el,
    passwordField.el,
    keepLogin.el,
    errorSlot,
    submitButton,
    h(
      'div',
      { class: 'row', style: { justifyContent: 'space-between', marginTop: '2px' } },
      h(
        'button',
        { class: 'link-btn', type: 'button', onclick: () => openResetPassword(emailField.value) },
        '비밀번호를 잊으셨나요?',
      ),
      h(
        'button',
        { class: 'link-btn', type: 'button', onclick: () => openSignUp({ onSignedIn, onNeedConfirm: showConfirmSent }) },
        '이메일로 회원가입',
      ),
    ),
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    errorSlot.hidden = true;
    if (!emailField.value.trim() || !passwordField.value) {
      showError('이메일과 비밀번호를 입력해 주세요.');
      return;
    }
    busy = true;
    submitButton.disabled = true;
    submitButton.textContent = '로그인 중…';
    const keep = keepLogin.checked;
    try {
      await auth.signIn(emailField.value, passwordField.value, { persist: keep });
      rememberLogin(emailField.value, keep);
      await onSignedIn();
    } catch (error) {
      showError(error.message);
    } finally {
      busy = false;
      submitButton.disabled = false;
      submitButton.textContent = '로그인';
    }
  });

  function showConfirmSent(email) {
    mount(
      root,
      h(
        'div',
        { class: 'auth-wrap', style: { justifyContent: 'center' } },
        h('div', { class: 'auth-mark' }, icon('mail', { size: 28 })),
        h('h1', { class: 'auth-title' }, '가입 확인 메일을 보냈습니다'),
        h(
          'p',
          { class: 'auth-sub' },
          `${email} 주소로 인증 메일을 보냈습니다. 메일의 인증 링크를 누른 뒤 로그인해 주세요.`,
        ),
        h(
          'p',
          { class: 'hint-box' },
          '메일이 보이지 않으면 스팸함도 확인해 주세요. 기본 메일 서버라 발송 한도(시간당 2통)가 있습니다.',
        ),
        button('로그인 화면으로', {
          block: true,
          size: 'lg',
          kind: 'ghost',
          onClick: () => renderAuth(root, { onSignedIn }),
        }),
      ),
    );
  }

  mount(
    root,
    h(
      'div',
      { class: 'auth-wrap' },
      h(
        'div',
        { class: 'auth-hero' },
        h(
          'div',
          { class: 'auth-hero-top' },
          appIcon(50),
          h('h1', { class: 'auth-title' }, wordmark({ large: true })),
        ),
        h(
          'p',
          { class: 'auth-hero-line' },
          '일정·투표·라인업부터 ',
          h('b', null, '경기 기록'),
          '까지, 한 손에.',
        ),
        h(
          'p',
          { class: 'auth-hero-sub' },
          '아마추어 풋살·축구 팀 운영 앱. 워치 기록까지 한 곳에.',
        ),
      ),
      form,
      h(
        'div',
        { class: 'social-block' },
        h('div', { class: 'social-head' }, h('div', { class: 'divider' }, h('span', null, '또는 소셜 계정으로 계속'))),
        h(
          'div',
          { class: 'social-row' },
          ...PROVIDERS.map((provider) =>
            h(
              'button',
              {
                class: `social-btn ${provider.className}`,
                type: 'button',
                'aria-label': provider.enabled
                  ? `${provider.label} 로그인`
                  : `${provider.label} 로그인 (준비 중)`,
                onclick: async (event) => {
                  if (!provider.enabled) {
                    toast(provider.pending || '준비 중입니다.', { ms: 3600 });
                    return;
                  }
                  const button = event.currentTarget;
                  button.disabled = true;
                  try {
                    await auth.startSocial(provider.id);
                  } catch (error) {
                    button.disabled = false;
                    showError(error?.message || '소셜 로그인을 시작하지 못했습니다.');
                  }
                },
              },
              h('span', { class: 'social-logo' }, providerLogo(provider.id)),
              h('span', { class: 'social-label' }, provider.action),
            ),
          ),
        ),
        h(
          'p',
          { class: 'social-note' },
          '카카오·네이버·구글 계정으로 로그인할 수 있습니다. Apple 로그인은 준비 중입니다.',
        ),
      ),
      h('p', { class: 'auth-foot' }, `웹 버전 ${APP_VERSION} · Safari 공유 → [홈 화면에 추가]로 앱처럼 사용하세요.`),
    ),
  );
}

// ---------------------------------------------------------------------------
// 회원가입 시트
// ---------------------------------------------------------------------------

function openSignUp({ onSignedIn, onNeedConfirm }) {
  const remembered = memoryOfLogin();
  const nameField = input({
    label: '이름(닉네임)',
    placeholder: '팀에서 보일 이름',
    autocomplete: 'nickname',
    maxlength: 24,
    hint: '1~24자. 팀원 목록과 라인업에 이 이름이 보입니다.',
    required: true,
  });
  const emailField = input({
    label: '이메일',
    type: 'email',
    value: remembered.email,
    placeholder: 'you@example.com',
    inputmode: 'email',
    autocomplete: 'email',
    required: true,
  });
  const passwordField = input({
    label: '비밀번호',
    type: 'password',
    placeholder: '6자 이상',
    autocomplete: 'new-password',
    hint: '6자 이상. 가입 후 인증 메일이 발송됩니다.',
    required: true,
  });

  const terms = checkbox({ label: '[필수] 이용약관 동의', onChange: () => syncAll() });
  const privacy = checkbox({ label: '[필수] 개인정보 수집·이용 동의', onChange: () => syncAll() });
  const location = checkbox({ label: '[필수] 위치정보 수집·이용 동의', onChange: () => syncAll() });
  const agreeAll = h('input', {
    type: 'checkbox',
    onchange: () => {
      const next = agreeAll.checked;
      terms.input.checked = next;
      privacy.input.checked = next;
      location.input.checked = next;
      syncAll();
    },
  });

  const errorSlot = h('div', { class: 'form-error', hidden: true });
  const submit = h('button', { class: 'btn btn-primary btn-lg btn-block', type: 'submit', disabled: true }, '가입하고 시작하기');

  function allChecked() {
    return terms.checked && privacy.checked && location.checked;
  }
  function syncAll() {
    agreeAll.checked = allChecked();
    submit.disabled = !allChecked();
  }

  const form = h(
    'form',
    { class: 'stack', novalidate: true },
    nameField.el,
    emailField.el,
    passwordField.el,
    h(
      'div',
      { class: 'agreements' },
      h('label', { class: 'check check-all' }, agreeAll, h('span', null, h('span', { class: 'check-label' }, '전체 동의'))),
      h('div', { class: 'agree-row' }, terms.el, legalLink('terms', '이용약관')),
      h('div', { class: 'agree-row' }, privacy.el, legalLink('privacy', '개인정보처리방침')),
      h('div', { class: 'agree-row' }, location.el, legalLink('location', '위치정보 수집·이용 동의')),
    ),
    errorSlot,
    submit,
  );

  const sheet = openSheet({
    title: '회원가입',
    subtitle: '이메일로 시작하면 팀원을 초대하고 바로 투표를 열 수 있습니다.',
    render: (body) => {
      body.appendChild(form);
    },
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorSlot.hidden = true;
    const name = nameField.value.trim();
    if (!name) {
      errorSlot.textContent = '이름(닉네임)을 입력해 주세요.';
      errorSlot.hidden = false;
      return;
    }
    if (!emailField.value.includes('@')) {
      errorSlot.textContent = '이메일 주소를 확인해 주세요.';
      errorSlot.hidden = false;
      return;
    }
    if (passwordField.value.length < 6) {
      errorSlot.textContent = '비밀번호는 6자 이상이어야 합니다.';
      errorSlot.hidden = false;
      return;
    }
    if (!allChecked()) {
      errorSlot.textContent = '약관·개인정보·위치정보 동의 3가지를 모두 체크해 주세요.';
      errorSlot.hidden = false;
      return;
    }

    submit.disabled = true;
    submit.textContent = '가입 중…';
    try {
      const result = await auth.signUp(emailField.value, passwordField.value, name, {
        persist: remembered.keep,
      });
      rememberLogin(emailField.value, remembered.keep);
      sheet.close();
      if (result.needsConfirm) onNeedConfirm?.(result.email);
      else await onSignedIn();
    } catch (error) {
      errorSlot.textContent = error.message;
      errorSlot.hidden = false;
      toast(error.message, { kind: 'error', ms: 4600 });
    } finally {
      submit.disabled = !allChecked();
      submit.textContent = '가입하고 시작하기';
    }
  });
}

// ---------------------------------------------------------------------------
// 비밀번호 재설정 시트
// ---------------------------------------------------------------------------

function openResetPassword(initialEmail = '') {
  const email = input({
    label: '가입한 이메일',
    type: 'email',
    inputmode: 'email',
    placeholder: 'you@example.com',
    value: initialEmail,
  });
  const sheet = openSheet({
    title: '비밀번호 재설정',
    subtitle: '입력한 주소로 재설정 메일을 보냅니다.',
    render: (body) => {
      body.appendChild(
        h(
          'div',
          { class: 'stack' },
          email.el,
          h('p', { class: 'hint-box' }, '메일 발송 한도(시간당 2통)에 걸리면 잠시 뒤 다시 시도해 주세요.'),
          button('메일 보내기', {
            block: true,
            size: 'lg',
            onClick: async (event) => {
              const target = event.currentTarget;
              if (!email.value.includes('@')) {
                toast('이메일 주소를 확인해 주세요.', { kind: 'error' });
                return;
              }
              target.disabled = true;
              try {
                await auth.recover(email.value);
                toast('재설정 메일을 보냈습니다. 받은편지함을 확인해 주세요.', { kind: 'ok', ms: 4200 });
                sheet.close();
              } catch (error) {
                toast(error.message, { kind: 'error', ms: 4000 });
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
