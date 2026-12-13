// 경기 공유 — 카카오톡 공유 카드(피드 템플릿)와 그 폴백(Web Share → 링크 복사).
//
// 왜 이 파일이 따로 있나
// ---------------------
// 카톡 단톡방에 "이번 주 경기 투표해 주세요"를 붙이는 일이 팀 운영의 시작이다. 그때
// 필요한 것은 ① 경기 정보 ② **[참석 투표]** 로 바로 들어오는 링크(`?match={id}`)
// ③ **[구장 길찾기]** 링크 세 가지다. 만드는 문자열은 순수 함수로 두고(테스트 가능),
// 실제로 띄우는 일(카카오 SDK → Web Share → 클립보드)만 아래 `shareMatch`가 한다.
//
// 카카오 SDK
// ----------
// 카카오 JavaScript SDK는 **JavaScript 키 + 등록된 웹 도메인**만 있으면 되고, 카카오
// 로그인·액세스 토큰·사용 권한 신청은 필요 없다(카카오 공식 문서 「카카오톡 공유」,
// 2026-12-12 확인 — `research/jokbal/kakao-bot-solapi-research.md` 1장).
// 키는 `config.js`의 `KAKAO_JS_KEY`에 넣는다. 비어 있으면 SDK를 받지 않고 바로
// Web Share/클립보드로 간다 — 키가 없다고 공유가 막히지 않는다.
//
// 개인정보: 공유 카드에는 팀 이름·경기 일시·구장 이름만 넣는다. 팀원 명단·투표 현황·
// 기록은 넣지 않는다(투표는 링크를 연 팀원이 앱에서 직접 한다).

import * as fmt from './format.js';
import { kakaoLinks } from './venueLinks.js';

/** 카카오 JS SDK 주소(2.x). 버전은 카카오 문서의 현재 배포본을 따른다. */
export const KAKAO_SDK_URL = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js';

/** 공유 카드 배경 이미지. 카카오 피드 템플릿은 이미지가 필수다(공개 HTTPS URL). */
export const SHARE_IMAGE_URL =
  'https://wta704-cmd.github.io/friday-legal/pitchos/icons/icon-512.png';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `?match=` 값이 경기 id(uuid) 모양인지. 이상한 값은 딥링크로 쓰지 않는다. */
export function isMatchId(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

/**
 * `?match=` 가 붙은 주소에서 경기 id를 꺼낸다. 없거나 모양이 틀리면 null.
 * @param {string} search `location.search`(예: '?match=...&code=...')
 */
export function matchIdFromSearch(search) {
  if (!search) return null;
  try {
    const id = new URLSearchParams(search).get('match');
    return id && isMatchId(id) ? id.trim() : null;
  } catch {
    return null;
  }
}

/**
 * 앱 기본 주소. 배포 경로가 `/pitchos/`든 루트든 끝에 `/`를 붙여 돌려준다.
 * @param {string} href `location.href`
 */
export function appBaseUrl(href) {
  try {
    const url = new URL(href || 'https://wta704-cmd.github.io/friday-legal/pitchos/');
    url.hash = '';
    url.search = '';
    if (!url.pathname.endsWith('/')) {
      const last = url.pathname.split('/').pop() || '';
      // `index.html`처럼 파일로 끝나면 그 조각을 지우고, 디렉터리 이름이면 `/`만 붙인다.
      url.pathname = last.includes('.') ? url.pathname.slice(0, -last.length) : `${url.pathname}/`;
    }
    return url.href;
  } catch {
    return 'https://wta704-cmd.github.io/friday-legal/pitchos/';
  }
}

/** 경기 상세·참석 투표로 바로 들어오는 딥링크. */
export function matchShareUrl(baseUrl, matchId) {
  const base = appBaseUrl(baseUrl);
  return `${base}?match=${encodeURIComponent(String(matchId ?? '').trim())}`;
}

/** 구장 길찾기 URL(카카오맵). 좌표가 있으면 그 지점으로, 없으면 이름 검색으로. */
export function directionsUrl(venue, fallbackName = '') {
  const name = String(venue?.name || fallbackName || '').trim();
  const hasCoords =
    venue?.lat !== null && venue?.lat !== undefined && venue?.lng !== null && venue?.lng !== undefined &&
    Number.isFinite(Number(venue.lat)) && Number.isFinite(Number(venue.lng));
  if (!hasCoords && !name) return null;
  const links = kakaoLinks(hasCoords ? venue : { name });
  return links.web || links.view || null;
}

/** 공유 카드 제목: `[족발FS] 12.20 (토) 20:00 경기` */
export function shareTitle({ match, teamName }) {
  const when = `${fmt.formatMonthDay(match?.kickoff_at)} ${fmt.formatClock(match?.kickoff_at)}`;
  const team = String(teamName || '').trim();
  return team ? `[${team}] ${when} 경기` : `${when} 경기`;
}

/** 공유 카드 설명: `풋살파크 · 4쿼터 × 12분 · 참석 투표를 열어 주세요` */
export function shareDescription({ match, venueName }) {
  const place = String(venueName || match?.pitch_name || '구장 미정').trim();
  const quarters = `${Number(match?.quarter_count) || 4}쿼터 × ${Number(match?.quarter_minutes) || 12}분`;
  return `${place} · ${quarters} · 참석 투표를 열어 주세요`;
}

/**
 * 문자·메신저에 붙일 본문(Web Share·복사 폴백).
 * `[참석 투표]`와 `[구장 길찾기]` 두 링크가 항상 함께 들어간다.
 */
export function shareText({ match, teamName, shareUrl, mapUrl }) {
  const lines = [
    shareTitle({ match, teamName }),
    shareDescription({ match, venueName: match?.pitch_name }),
    '',
    `[참석 투표] ${shareUrl}`,
  ];
  if (mapUrl) lines.push(`[구장 길찾기] ${mapUrl}`);
  lines.push('', 'JOKBAL.L — 팀 일정·참석 투표·경기 기록');
  return lines.join('\n');
}

/**
 * 카카오 `Kakao.Share.sendDefault`에 넘기는 피드 템플릿.
 * 버튼은 두 개까지이고, 첫 버튼이 [참석 투표](딥링크), 둘째가 [구장 길찾기]다.
 * 길찾기 URL이 없으면(구장 이름·좌표 모두 없음) 버튼을 하나만 둔다.
 */
export function kakaoFeedTemplate({ match, teamName, shareUrl, mapUrl, imageUrl = SHARE_IMAGE_URL }) {
  const link = { webUrl: shareUrl, mobileWebUrl: shareUrl };
  const buttons = [{ title: '참석 투표', link: { ...link } }];
  if (mapUrl) buttons.push({ title: '구장 길찾기', link: { webUrl: mapUrl, mobileWebUrl: mapUrl } });
  return {
    objectType: 'feed',
    content: {
      title: shareTitle({ match, teamName }),
      description: shareDescription({ match, venueName: match?.pitch_name }),
      imageUrl,
      link: { ...link },
    },
    buttons,
  };
}

/**
 * 한 경기를 공유한다. 위에서부터 되는 것을 쓴다.
 *   ① 카카오 SDK(키가 설정돼 있고 SDK가 실렸을 때) — 카톡 선택 창이 뜬다
 *   ② `navigator.share`(아이폰 Safari·안드로이드 Chrome)
 *   ③ 링크 복사(`navigator.clipboard`)
 * @returns {Promise<{ channel: 'kakao'|'share'|'copy'|'cancelled'|'failed', text: string }>}
 */
export async function shareMatch(
  payload,
  { kakaoKey = '', global = globalThis, navigatorRef = globalThis.navigator, loadSdk = loadKakaoSdk } = {},
) {
  const text = shareText(payload);
  const canKakao = Boolean(kakaoKey) && payload?.shareUrl;
  if (canKakao) {
    try {
      const kakao = await loadSdk(kakaoKey, global);
      if (kakao?.Share?.sendDefault) {
        kakao.Share.sendDefault(kakaoFeedTemplate(payload));
        return { channel: 'kakao', text };
      }
    } catch {
      /* 키/도메인 문제 등 — 폴백으로 내려간다 */
    }
  }

  const nav = navigatorRef;
  if (nav?.share) {
    try {
      // 본문에 두 링크가 다 들어 있다. `url`을 따로 주면 아이폰 공유 시트가 본문을 줄이고
      // 링크 미리보기 하나로 바꾸는 경우가 있어, 길찾기 링크가 있을 때는 본문만 보낸다.
      await nav.share({
        title: shareTitle(payload),
        text,
        ...(payload.mapUrl ? {} : { url: payload.shareUrl }),
      });
      return { channel: 'share', text };
    } catch (error) {
      // 사용자가 공유 시트를 닫은 경우(AbortError)는 실패가 아니다.
      if (error?.name === 'AbortError') return { channel: 'cancelled', text };
    }
  }

  try {
    await copyToClipboard(text, nav);
    return { channel: 'copy', text };
  } catch {
    return { channel: 'failed', text };
  }
}

/** 클립보드에 넣는다. 오래된 브라우저는 textarea + execCommand로 대신한다. */
export async function copyToClipboard(text, nav = globalThis.navigator, doc = globalThis.document) {
  if (nav?.clipboard?.writeText) {
    await nav.clipboard.writeText(text);
    return true;
  }
  if (!doc?.body) throw new Error('clipboard unavailable');
  const area = doc.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', 'readonly');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  doc.body.appendChild(area);
  area.select();
  const ok = doc.execCommand?.('copy');
  area.remove();
  if (!ok) throw new Error('copy failed');
  return true;
}

/**
 * 카카오 SDK를 한 번만 받아 `Kakao.init(key)`까지 끝낸 객체를 돌려준다.
 * 이미 실려 있으면 다시 받지 않는다. 도메인 등록이 안 된 키면 SDK가 예외를 던지고
 * `shareMatch`가 폴백으로 내려간다.
 */
let kakaoLoadPromise = null;
export function loadKakaoSdk(key, global = globalThis) {
  if (global.Kakao?.Share?.sendDefault) {
    try {
      if (!global.Kakao.isInitialized?.()) global.Kakao.init(key);
    } catch {
      /* init 실패는 아래 폴백 */
    }
    return Promise.resolve(global.Kakao);
  }
  if (kakaoLoadPromise) return kakaoLoadPromise;
  kakaoLoadPromise = new Promise((resolve, reject) => {
    if (typeof global.document === 'undefined') {
      reject(new Error('no document'));
      return;
    }
    const script = global.document.createElement('script');
    script.src = KAKAO_SDK_URL;
    script.async = true;
    script.onload = () => {
      try {
        if (!global.Kakao) throw new Error('kakao sdk missing');
        if (!global.Kakao.isInitialized?.()) global.Kakao.init(key);
        resolve(global.Kakao);
      } catch (error) {
        reject(error);
      }
    };
    script.onerror = () => reject(new Error('kakao sdk load failed'));
    global.document.head.appendChild(script);
  }).catch((error) => {
    kakaoLoadPromise = null; // 다음 시도에서 다시 받는다
    throw error;
  });
  return kakaoLoadPromise;
}
