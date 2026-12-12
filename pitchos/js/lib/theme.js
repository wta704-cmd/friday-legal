// 테마(라이트 · 다크 · 시스템) — 저장값 해석, 실제 테마 결정, 문서에 적용.
//
// 화면 코드는 `html[data-theme="light|dark"]`만 본다. 사용자가 고른 값은
// 'light' | 'dark' | 'system' 세 가지이고, 'system'은 폰의 다크 모드 설정을 그대로
// 따른다(바뀌는 순간에도 다시 칠한다). 선택은 기기별 취향이라 localStorage에 남긴다.

export const THEME_KEY = 'jokbal.theme';
export const THEME_PREFS = ['light', 'dark', 'system'];
export const THEME_LABEL = { light: '라이트', dark: '다크', system: '시스템' };
export const THEME_DESC = {
  light: '밝은 바탕 — 낮·실외에서 잘 보입니다.',
  dark: '어두운 바탕 — 밤·실내에서 눈이 편합니다.',
  system: '폰 설정을 따라 자동으로 바뀝니다.',
};

/** 저장값·입력값을 세 가지 중 하나로 정리한다. 모르는 값은 'system'. */
export function normalizeTheme(value) {
  const text = String(value ?? '').trim().toLowerCase();
  return THEME_PREFS.includes(text) ? text : 'system';
}

/** 고른 값 + 시스템 다크 여부 → 실제로 칠할 테마. */
export function resolveTheme(pref, prefersDark) {
  const choice = normalizeTheme(pref);
  if (choice === 'system') return prefersDark ? 'dark' : 'light';
  return choice;
}

/** 저장된 선택을 읽는다. 저장소가 없거나 막혀 있으면 'system'. */
export function readTheme(storage) {
  try {
    return normalizeTheme(storage?.getItem(THEME_KEY));
  } catch {
    return 'system';
  }
}

/** 선택을 저장한다(실패해도 화면은 계속 동작한다). 정리된 값을 돌려준다. */
export function writeTheme(storage, pref) {
  const choice = normalizeTheme(pref);
  try {
    storage?.setItem(THEME_KEY, choice);
  } catch {
    /* 사파리 프라이빗 모드 등 — 저장 실패는 무시한다. */
  }
  return choice;
}

/** 문서에 테마를 칠한다. 상태바 색(theme-color)도 같은 값으로 맞춘다. */
export function applyTheme(doc, pref, prefersDark) {
  if (!doc?.documentElement) return null;
  const theme = resolveTheme(pref, prefersDark);
  const root = doc.documentElement;
  root.dataset.theme = theme;
  try {
    root.style.colorScheme = theme;
  } catch {
    /* 오래된 엔진 — dataset만으로도 동작한다. */
  }
  const meta = doc.querySelector?.('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0B0F14' : '#F5F6F8');
  return theme;
}

/**
 * 앱 시작 때 한 번 부른다. 시스템 설정이 바뀌면 지금 고른 값이 'system'일 때만
 * 따라 칠하고, `set()`으로 바꾼 선택은 즉시 저장·적용한다.
 */
export function initTheme({ doc = globalThis.document, storage = safeStorage(), media = null } = {}) {
  const query = media || (globalThis.matchMedia ? globalThis.matchMedia('(prefers-color-scheme: dark)') : null);
  const prefersDark = () => Boolean(query?.matches);
  let pref = readTheme(storage);

  const paint = () => applyTheme(doc, pref, prefersDark());
  paint();

  const onChange = () => {
    if (pref === 'system') paint();
  };
  try {
    query?.addEventListener?.('change', onChange);
  } catch {
    /* matchMedia가 없는 환경(테스트·구형 브라우저) */
  }

  return {
    get pref() {
      return pref;
    },
    get theme() {
      return resolveTheme(pref, prefersDark());
    },
    set(next) {
      pref = writeTheme(storage, next);
      return paint();
    },
    /** 시스템 설정 변경을 다시 반영한다(앱이 앞으로 나올 때). */
    refresh() {
      return paint();
    },
  };
}

function safeStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
