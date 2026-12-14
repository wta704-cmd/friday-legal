// 홈 상단 광고 배너 — 순수 로직(설정 해석 · 노출 판단 · 링크 목적지).
//
// 홈 맨 위(다가오는 경기 카드 위)에 표준 모바일 배너 한 칸을 둔다. 지금은 자체
// 배너(config.js의 HOME_AD_BANNER)를 쓰고, 나중에 외부 광고(Google AdSense 등)를
// 꽂을 때는 같은 컨테이너(`#home-ad-slot`)에 스크립트만 넣으면 되도록 자리와
// 크기를 고정해 두었다. 문구·이미지·링크는 config.js 한 곳에서 바꾼다.
//
// 개인정보: 배너를 눌렀을 때 이동만 한다. 어떤 기록·팀 정보도 배너로 넘기지 않는다.

/** 외부 광고를 꽂을 자리(컨테이너 id). 화면·문서·테스트가 같은 값을 본다. */
export const HOME_AD_SLOT_ID = 'home-ad-slot';

/** 표준 모바일 배너 높이(px). CSS의 min/max-height와 같은 값이다. */
export const HOME_AD_HEIGHT = { min: 72, max: 90 };

/** 설정 기본값 — config.js가 일부만 채워도 화면이 그려진다. */
export const HOME_AD_DEFAULTS = {
  enabled: false,
  badge: 'AD',
  sponsor: '',
  title: '',
  subtitle: '',
  ctaLabel: '',
  imageUrl: '',
  href: '',
  hideForPaidTeam: false,
};

export function normalizeAdConfig(config) {
  if (!config || typeof config !== 'object') return null;
  return {
    ...HOME_AD_DEFAULTS,
    ...config,
    enabled: Boolean(config.enabled),
    badge: String(config.badge ?? (HOME_AD_DEFAULTS.badge || 'AD')).slice(0, 8),
    sponsor: String(config.sponsor ?? '').slice(0, 20),
    title: String(config.title ?? '').slice(0, 40),
    subtitle: String(config.subtitle ?? '').slice(0, 60),
    ctaLabel: String(config.ctaLabel ?? '').slice(0, 12),
    imageUrl: String(config.imageUrl ?? ''),
    href: String(config.href ?? ''),
  };
}

/**
 * 이 배너를 지금 보여 줄까.
 *   · enabled가 꺼져 있으면 안 보인다(외부 광고로 바꾸기 전 기본값).
 *   · hideForPaidTeam이면 유료 플랜 팀(team.plan !== 'free')에는 안 보인다.
 *   · 제목도 이미지도 없으면 빈 칸만 남으므로 그리지 않는다.
 */
export function shouldShowHomeAd(config, { team = null } = {}) {
  const ad = normalizeAdConfig(config);
  if (!ad || !ad.enabled) return false;
  if (ad.hideForPaidTeam && team?.plan && team.plan !== 'free') return false;
  if (!ad.title && !ad.imageUrl) return false;
  return true;
}

const EXTERNAL_RE = /^(https?:)?\/\//i;

/** 링크 목적지: 외부(http)면 새 탭, 내부 해시(#/…)면 앱 안 이동. 없으면 none. */
export function adTarget(href) {
  const value = String(href ?? '').trim();
  if (!value) return { kind: 'none', url: '' };
  if (EXTERNAL_RE.test(value)) return { kind: 'external', url: value };
  if (value.startsWith('#')) return { kind: 'internal', url: value };
  return { kind: 'none', url: '' };
}

/**
 * 내부 해시가 앱의 어느 화면을 여는지. 스토어는 시트라서 해시 대신 화면 함수가
 * 열어야 하므로 'store'로 따로 알려 준다(views/home.js가 처리).
 */
export function internalAdRoute(href) {
  const target = adTarget(href);
  if (target.kind !== 'internal') return null;
  const path = target.url.replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '');
  if (!path) return null;
  if (path === 'store') return { route: 'store', hash: '#/store' };
  return { route: path, hash: target.url };
}
