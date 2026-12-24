// 프로필 아바타: 앱 공식 로고(기본) + 족발 캐릭터 자세 프리셋 + 숫자 배지 + 단색과 내 사진(원형 크롭) 계산.
//
// 서버에는 두 값만 둔다(0015, 캐릭터 10종으로 넓힌 0016, 숫자 배지 0037, 단색 0038, 단색 확장·직접 색 0042):
//   profiles.avatar_path   — 내가 올린 사진의 storage 경로 (avatars/{uid}/avatar-...jpg)
//   profiles.avatar_preset — 캐릭터 키 ('default' | 'kick' | 'celebrate' | 'keeper' | 'chill'
//                            | 'closeup' | 'angle' | 'ball' | 'gloves' | 'cleats')
//                            또는 숫자 배지 ('num:0' ~ 'num:99' — 0037이 CHECK 제약을 넓힌다)
//                            또는 단색 ('solid:<큐레이션 키>' 14색 — 0038의 8색을 포함해 0042가 넓힌다)
//                            또는 직접 고른 단색 ('solid:#rrggbb' — 소문자 hex, 0042)
// 사진이 있으면 사진이, 없으면 프리셋(숫자 배지 · 단색 · 캐릭터)이, 프리셋도 없으면 기본 로고가 보인다.
// 숫자 배지와 단색은 별도 파일 없이 여기서 만든 원형 SVG를 data URI로 그린다(모든 화면 공통).
// 기본(default)은 족발 캐릭터가 아니라 앱 공식 로고(web/icons/icon-512.png, 02C Dynamic Tilted Telstar)다
// — 가입 직후·사진을 아직 올리지 않은 팀원·가입 전 팀원이 모두 이 기본 프로필을 본다.
// 로고 PNG는 정사각형이고 로고 잉크가 원 안에 다 들어와(최대 반지름 224/256) 원형으로 잘라도 잘리지 않는다.
// 그래서 이 파일을 거치지 않고 아바타를 그리는 곳이 없도록 모든 화면이 여기의
// avatarSrc()/presetOf()를 쓴다.

import { SUPABASE_URL } from '../config.js';

/** 기본 프로필 이미지 — 앱 공식 로고(web/icons/icon-512.png). */
export const DEFAULT_AVATAR_SRC = './icons/icon-512.png';

/**
 * 기본(default) + 족발 캐릭터 9종. file은 web/ 기준 경로다.
 *
 * 기본은 앱 공식 로고(icon-512.png), 나머지는 web/icons/avatar-<key>.webp (320×320, 원형).
 * 캐릭터 중 앞의 넷은 자세(전신), 뒤의 다섯은 클로즈업·앵글·소품 컷이다.
 * 시트에는 label만 보이고 sub는 고른 뒤 위쪽 미리보기 설명으로 나온다.
 */
export const AVATAR_PRESETS = [
  { key: 'default', label: '기본', sub: '족발 로고', file: 'icons/icon-512.png' },
  { key: 'kick', label: '슈팅', sub: '공을 차는 순간', file: 'icons/avatar-kick.webp' },
  { key: 'celebrate', label: '세리머니', sub: '골 넣고 환호', file: 'icons/avatar-celebrate.webp' },
  { key: 'keeper', label: '골키퍼', sub: '공을 잡는 자세', file: 'icons/avatar-keeper.webp' },
  { key: 'chill', label: '휴식', sub: '경기 후 주장', file: 'icons/avatar-chill.webp' },
  { key: 'closeup', label: '얼굴', sub: '얼굴만 클로즈업', file: 'icons/avatar-closeup.webp' },
  { key: 'angle', label: '앵글', sub: '로우앵글 드리블', file: 'icons/avatar-angle.webp' },
  { key: 'ball', label: '공', sub: '잔디 위 축구공', file: 'icons/avatar-ball.webp' },
  { key: 'gloves', label: '장갑', sub: '골키퍼 장갑', file: 'icons/avatar-gloves.webp' },
  { key: 'cleats', label: '축구화', sub: '초록 축구화', file: 'icons/avatar-cleats.webp' },
];

export const DEFAULT_PRESET = 'default';
export const PRESET_KEYS = AVATAR_PRESETS.map((preset) => preset.key);

/** 숫자 프로필 배지 — 0~99, 저장 값은 'num:<숫자>' (0037). */
export const AVATAR_NUMBER_MIN = 0;
export const AVATAR_NUMBER_MAX = 99;
export const NUMBER_PRESET_PREFIX = 'num:';
const NUMBER_PRESET_RE = /^num:(0|[1-9]\d?)$/;

/** 저장용 아바타 크기(정사각, px)와 크롭 미리보기 원의 지름(px). */
export const AVATAR_SIZE = 256;
export const CROP_VIEW = 260;
export const CROP_MIN_ZOOM = 1;
export const CROP_MAX_ZOOM = 2.5;
/** 업로드 원본 상한 — 넘으면 읽기 전에 안내한다. */
export const AVATAR_MAX_BYTES = 20 * 1024 * 1024;

export function presetOf(row) {
  const key = row?.avatar_preset;
  return PRESET_KEYS.includes(key) ? key : DEFAULT_PRESET;
}

// ---------------------------------------------------------------------------
// 숫자 프로필(숫자 배지) — 'num:0' ~ 'num:99'
// ---------------------------------------------------------------------------

/** 숫자 입력(0~99, 1~2자리)을 정수로 다듬는다. 범위 밖·숫자가 아니면 null. */
export function normalizeAvatarNumber(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= AVATAR_NUMBER_MIN && value <= AVATAR_NUMBER_MAX ? value : null;
  }
  const text = String(value ?? '').trim();
  if (!/^\d{1,2}$/.test(text)) return null;
  const n = Number(text);
  return n >= AVATAR_NUMBER_MIN && n <= AVATAR_NUMBER_MAX ? n : null;
}

/** 저장용 프리셋 키('num:10'). 범위 밖이면 null. */
export function numberPresetKey(value) {
  const n = normalizeAvatarNumber(value);
  return n === null ? null : `${NUMBER_PRESET_PREFIX}${n}`;
}

/** avatar_preset 값에서 숫자 배지 번호를 읽는다. 숫자 프리셋이 아니면 null. */
export function parseNumberPreset(value) {
  if (typeof value !== 'string' || !NUMBER_PRESET_RE.test(value)) return null;
  const n = Number(value.slice(NUMBER_PRESET_PREFIX.length));
  return n >= AVATAR_NUMBER_MIN && n <= AVATAR_NUMBER_MAX ? n : null;
}

/** 행에 저장된 숫자 배지 번호(없으면 null). */
export function avatarNumber(row) {
  return parseNumberPreset(row?.avatar_preset);
}

export function isNumberPreset(value) {
  return parseNumberPreset(value) !== null;
}

/**
 * 숫자 배지 — 피치 그린 원 안에 흰 숫자를 원에 꽉 차게 그린다. 테마와 무관하게 같은 색이라
 * 라이트·다크 모두에서 읽힌다. 파일 없이 data URI로 모든 아바타 자리에 그린다.
 *
 * 숫자는 <text> 글꼴이 아니라 윤곽선(path)으로 그린다. data URI SVG는 <img> 안에서 그려져
 * 기기·브라우저마다 글꼴 대체가 달라졌고(세리프·가는 획으로 떨어지기도 했다), 원 안에 꽉 찬
 * 같은 모양을 어느 화면에서나 보장하려면 윤곽선이 확실하다. 윤곽선은 GNU FreeFont의
 * FreeSans Bold에서 0~9를 cap height=100 단위(y는 아래로, 좌표는 글리프 원점 기준)로 옮긴
 * 것이고, 굵기는 같은 색 stroke로 살짝 부풀렸다(글꼴 예외 조항으로 앱에 포함해 그려도 된다).
 *
 * 크기·자리는 viewBox 320 기준: 흰 링(반지름 137, 두께 8 → 안쪽 133) 안에
 * 한 자리는 높이 196(안쪽 지름의 73.7%), 두 자리는 144(54.1%)로 맞추고, 자간은 -0.04em,
 * 숫자 잉크의 경계 상자(둥근 숫자의 돌출까지 포함)를 원 중심에 맞춰 광학적으로 가운데 둔다.
 * 두 자리도 가장 넓은 조합(57 등)이 링 안쪽과 6px 이상 여유가 있어 잘리지 않는다.
 */
export const NUMBER_BADGE = {
  view: 320,
  ringRadius: 137,
  ringWidth: 8,
  stroke: 4.5,
  oneDigitCapHeight: 196,
  twoDigitCapHeight: 144,
  tracking: -5.49, // 단위 좌표(cap height=100)에서 -0.04em
  oneKern: -12, // '1'로 시작하는 두 자리 보정 — 1은 오른쪽 여백이 넓어 그대로 두면 '10'의 사이가 벌어져 보인다
};

/** 숫자 0~9 윤곽선(단위 좌표, cap height=100). d는 SVG path, 나머지는 잉크 경계와 한 자리 폭. */
const NUMBER_GLYPHS = {
  0: { d: 'M4 52Q4 27.2 11.5 13.9Q19.1 0.7 37.4 0.7Q47.1 0.7 53.7 4.3Q60.4 8 64.1 15.1Q67.8 22.2 69.3 31.3Q70.9 40.3 70.9 52.5Q70.9 63.5 69.4 72.1Q67.9 80.7 64.3 88Q60.8 95.3 54 99.2Q47.2 103.2 37.4 103.2Q27.7 103.2 21 99.2Q14.3 95.3 10.6 88.1Q7 80.8 5.5 72.1Q4 63.4 4 52ZM51.7 52.1Q51.7 32.2 48.1 24.2Q44.4 16.2 37.4 16.2Q29.8 16.2 26.5 23.9Q23.2 31.7 23.2 51.9Q23.2 65.8 25 73.7Q26.7 81.6 29.7 84.2Q32.6 86.7 37.4 86.7Q42.1 86.7 45.1 84.2Q48 81.8 49.9 73.9Q51.7 66 51.7 52.1Z', xmin: 3.98, xmax: 70.92, ytop: 0.69, ybot: 103.16, adv: 76.269 },
  1: { d: 'M32.6 32.9H9.3V20.2Q34.6 20.2 39.1 2.7H51.9V100H32.6Z', xmin: 9.33, xmax: 51.85, ytop: 2.74, ybot: 100.0, adv: 76.269 },
  2: { d: 'M70.6 31.6Q70.6 39.6 67.1 46.2Q63.6 52.8 58.3 57.3Q52.9 61.7 47.3 65.5Q41.7 69.3 36.5 73.7Q31.3 78.2 29.1 82.9H70.2V100H4.1Q4.8 86.6 9.5 78.7Q14.3 70.8 26.6 62.1Q42.7 50.9 47.1 45.5Q51.4 40.1 51.4 32Q51.4 24.7 47.8 20.5Q44.2 16.3 37.7 16.3Q31.1 16.3 27.5 20.9Q23.9 25.4 23.9 33.5V36.6H5.5Q5.3 35.1 5.3 33.2Q5.3 17.8 13.8 9.3Q22.2 0.7 37.3 0.7Q52.7 0.7 61.7 9.1Q70.6 17.4 70.6 31.6Z', xmin: 4.12, xmax: 70.64, ytop: 0.69, ybot: 100.0, adv: 76.269 },
  3: { d: 'M5.2 31.7Q5.2 24.1 7.3 18.4Q9.5 12.6 12.7 9.3Q15.9 6 20.3 4Q24.7 2.1 28.6 1.4Q32.5 0.7 36.8 0.7Q50.9 0.7 59.3 7.9Q67.6 15.1 67.6 27.2Q67.6 33.9 64.6 38.8Q61.6 43.6 54.9 47.9Q63.1 51.9 66.9 57.7Q70.8 63.5 70.8 72Q70.8 86.3 61.5 94.7Q52.3 103.2 36.8 103.2Q21.8 103.2 13 94.6Q4.1 86 4 71.5H22.6Q23.5 86.7 37.2 86.7Q43.5 86.7 47.5 82.6Q51.6 78.5 51.6 72Q51.6 66.7 48.7 62.8Q45.8 58.8 41 57.5Q37.2 56.5 29.8 56.5V43.6H31.4Q48.4 43.6 48.4 28.9Q48.4 22.9 45.3 19.5Q42.1 16.2 36.4 16.2Q28.8 16.2 26.1 20.4Q23.3 24.7 23 33.3H5.2Z', xmin: 3.98, xmax: 70.78, ytop: 0.69, ybot: 103.16, adv: 76.269 },
  4: { d: 'M71.6 62.6V78.5H61.5V100H42.2V78.5H3.3V62.3L38.8 2.7H61.5V62.6ZM42.2 62.6V21L16.9 62.6Z', xmin: 3.29, xmax: 71.6, ytop: 2.74, ybot: 100.0, adv: 76.269 },
  5: { d: 'M67.1 2.7V19.9H26.9L23.7 40.2Q31.6 34.3 40.6 34.3Q54 34.3 62.5 43.6Q70.9 52.9 70.9 67.9Q70.9 83.7 61.2 93.4Q51.4 103.2 35.8 103.2Q21.7 103.2 12.8 95.3Q4 87.4 3.7 74.6H22.6Q23.3 86.7 36.1 86.7Q43.3 86.7 47.5 81.8Q51.7 76.8 51.7 68.3Q51.7 59.5 47.5 54.5Q43.3 49.5 36.1 49.5Q26.9 49.5 23.7 56.9H6.4L15.1 2.7Z', xmin: 3.7, xmax: 70.92, ytop: 2.74, ybot: 103.16, adv: 76.269 },
  6: { d: 'M4.4 53.8Q4.4 0.7 40.3 0.7Q42.9 0.7 45.4 1Q47.9 1.2 52.1 2.6Q56.2 4 59.5 6.3Q62.7 8.6 65.6 13.4Q68.6 18.2 69.5 24.8H51.7Q49.8 20.2 47.1 18.2Q44.4 16.2 39.8 16.2Q35 16.2 31.8 18.2Q28.5 20.2 26.9 24.4Q25.2 28.7 24.6 33.2Q23.9 37.7 23.6 44.6Q28.1 39.9 32.5 37.9Q36.9 35.9 42.9 35.9Q55.4 35.9 63.3 44.7Q71.2 53.5 71.2 67.5Q71.2 83.4 62.2 93.3Q53.2 103.2 38.7 103.2Q31.4 103.2 25.7 101Q19.9 98.8 14.9 93.6Q9.9 88.3 7.1 78.3Q4.4 68.2 4.4 53.8ZM23.3 69.1Q23.3 76.8 27.4 81.8Q31.6 86.7 38.1 86.7Q44.6 86.7 48.8 81.6Q52.9 76.5 52.9 68.7Q52.9 60.6 49 55.8Q45 51 38.3 51Q31.6 51 27.4 56Q23.3 61 23.3 69.1Z', xmin: 4.39, xmax: 71.19, ytop: 0.69, ybot: 103.16, adv: 76.269 },
  7: { d: 'M72.4 2.7V17.8Q55.1 38.7 47.1 57.8Q39 77 37.6 100H18.2Q21.5 74.2 29.1 56.7Q36.8 39.1 52.4 19.9H4V2.7Z', xmin: 3.98, xmax: 72.43, ytop: 2.74, ybot: 100.0, adv: 76.269 },
  8: { d: 'M68.7 27Q68.7 34.7 65.4 39.3Q62 43.9 56.1 47.1Q64.5 51.6 68.2 57.5Q72 63.4 72 72Q72 85.7 62.4 94.4Q52.8 103.2 37.6 103.2Q22.2 103.2 12.6 94.5Q3 85.9 3 72Q3 63.4 6.8 57.5Q10.6 51.6 18.9 47.1Q12.3 43.5 9.3 38.8Q6.3 34.2 6.3 27.2Q6.3 15.6 15.2 8.2Q24 0.7 37.6 0.7Q51 0.7 59.9 8.2Q68.7 15.6 68.7 27ZM37.7 41.7Q44 41.7 48.1 38.1Q52.1 34.6 52.1 28.9Q52.1 23.3 48.1 19.8Q44.2 16.2 37.7 16.2Q31.3 16.2 27.2 19.7Q23.2 23.2 23.2 28.8Q23.2 34.4 27.2 38.1Q31.3 41.7 37.7 41.7ZM37.4 54.7Q30.6 54.7 26.4 59.1Q22.2 63.5 22.2 70.9Q22.2 78.2 26.3 82.4Q30.5 86.7 37.4 86.7Q44.4 86.7 48.6 82.4Q52.8 78.2 52.8 71.2Q52.8 63.6 48.7 59.2Q44.6 54.7 37.4 54.7Z', xmin: 3.02, xmax: 72.02, ytop: 0.69, ybot: 103.16, adv: 76.269 },
  9: { d: 'M70.8 49.2Q70.8 62.4 68.4 72.4Q66.1 82.4 62.6 88.2Q59.1 94 54.2 97.5Q49.2 101 44.7 102.1Q40.2 103.3 35 103.3Q22.4 103.3 13.9 96Q5.5 88.6 5.2 77.4H23.7Q24 81.6 27.2 84.2Q30.5 86.8 35.5 86.8Q51.6 86.8 51.6 59.1Q51.4 59.3 50.5 60.4Q49.5 61.6 48.9 62.2Q48.3 62.8 47.1 64Q45.8 65.2 44.5 65.8Q43.2 66.5 41.5 67.3Q39.8 68 37.6 68.4Q35.4 68.7 32.9 68.7Q20 68.7 11.9 59.4Q3.8 50.1 3.8 35Q3.8 19.8 13 10.2Q22.1 0.7 36.6 0.7Q41.3 0.7 45.5 1.7Q49.8 2.7 54.5 6Q59.3 9.2 62.8 14.3Q66.3 19.3 68.5 28.4Q70.8 37.4 70.8 49.2ZM36.1 16.3Q29.6 16.3 25.9 21.3Q22.1 26.3 22.1 34.7Q22.1 43.1 25.9 47.9Q29.8 52.8 36.4 52.8Q42.9 52.8 47.1 47.9Q51.2 42.9 51.2 35Q51.2 26.5 47.1 21.4Q43.1 16.3 36.1 16.3Z', xmin: 3.84, xmax: 70.78, ytop: 0.69, ybot: 103.29, adv: 76.269 },
};

export function numberAvatarSvg(value) {
  const n = normalizeAvatarNumber(value);
  if (n === null) return null;
  const glyphs = Array.from(String(n), (ch) => NUMBER_GLYPHS[ch]);
  const two = glyphs.length > 1;
  const scale = (two ? NUMBER_BADGE.twoDigitCapHeight : NUMBER_BADGE.oneDigitCapHeight) / 100;
  const kern = two && String(n)[0] === '1' ? NUMBER_BADGE.oneKern : 0;
  const advance = glyphs[0].adv + NUMBER_BADGE.tracking + kern;
  const xmin = two ? Math.min(glyphs[0].xmin, advance + glyphs[1].xmin) : glyphs[0].xmin;
  const xmax = two ? Math.max(glyphs[0].xmax, advance + glyphs[1].xmax) : glyphs[0].xmax;
  const ytop = two ? Math.min(glyphs[0].ytop, glyphs[1].ytop) : glyphs[0].ytop;
  const ybot = two ? Math.max(glyphs[0].ybot, glyphs[1].ybot) : glyphs[0].ybot;
  const half = NUMBER_BADGE.view / 2;
  const x = half - (scale * (xmin + xmax)) / 2; // 숫자 잉크 가로 가운데
  const y = half - (scale * (ytop + ybot)) / 2; // 숫자 잉크 세로 가운데
  const paths = glyphs
    .map((glyph, i) =>
      '<path transform="translate(' + (x + i * advance * scale).toFixed(2) + ' ' + y.toFixed(2) + ') scale(' + scale.toFixed(4) + ')" d="' + glyph.d + '"/>')
    .join('');
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" width="320" height="320" role="img" aria-label="' + n + ' 숫자 프로필">' +
    '<defs>' +
    '<linearGradient id="nbg" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#16A34A"/><stop offset="0.55" stop-color="#0E8A3D"/><stop offset="1" stop-color="#0A5F2B"/>' +
    '</linearGradient>' +
    '<radialGradient id="nlight" cx="0.5" cy="0.18" r="0.9">' +
    '<stop offset="0" stop-color="#ffffff" stop-opacity="0.26"/><stop offset="0.55" stop-color="#ffffff" stop-opacity="0"/>' +
    '<stop offset="1" stop-color="#03170c" stop-opacity="0.28"/>' +
    '</radialGradient>' +
    '</defs>' +
    '<rect width="320" height="320" fill="url(#nbg)"/>' +
    '<rect width="320" height="320" fill="url(#nlight)"/>' +
    '<circle cx="160" cy="160" r="' + NUMBER_BADGE.ringRadius + '" fill="none" stroke="#ffffff" stroke-opacity="0.9" stroke-width="' + NUMBER_BADGE.ringWidth + '"/>' +
    '<g fill="#ffffff" stroke="#ffffff" stroke-width="' + NUMBER_BADGE.stroke + '" stroke-linejoin="round" stroke-linecap="round">' + paths + '</g>' +
    '</svg>'
  );
}

/** 숫자 배지 data URI — <img src>에 그대로 넣는다. */
export function numberAvatarSrc(value) {
  const svg = numberAvatarSvg(value);
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null;
}

// ---------------------------------------------------------------------------
// 단색 프로필(단색 탭) — 'solid:<큐레이션 키>' 14색 + 'solid:#rrggbb' 직접 색 (0038 → 0042)
// ---------------------------------------------------------------------------

/**
 * 단색 탭에 세워 두는 14색 — 이름(label)과 색(color). 저장 값은 'solid:<key>'.
 * 0038의 8색(cream·sky·slate·mist·navy·green·rose·lavender)은 키·색 그대로 유지하고,
 * 파스텔·비비드·딥·뉴트럴이 고루 차도록 6색을 더했다. 5열 3행 그리드에 직접 색 타일까지 15칸.
 */
export const AVATAR_SOLIDS = [
  { key: 'cream', label: '크림', color: '#f6efc8' },
  { key: 'butter', label: '버터', color: '#f4d35e' },
  { key: 'coral', label: '코랄', color: '#ff8a65' },
  { key: 'rose', label: '로즈', color: '#e6a9c6' },
  { key: 'lavender', label: '라벤더', color: '#c8b4f0' },
  { key: 'mint', label: '민트', color: '#8fd9b6' },
  { key: 'sky', label: '스카이', color: '#b8dff8' },
  { key: 'slate', label: '슬레이트', color: '#7fa3b8' },
  { key: 'cobalt', label: '코발트', color: '#2f5fe0' },
  { key: 'violet', label: '바이올렛', color: '#7c5cdb' },
  { key: 'mist', label: '미스트', color: '#dfe3e0' },
  { key: 'green', label: '그린', color: '#0e8064' },
  { key: 'navy', label: '네이비', color: '#3c4257' },
  { key: 'charcoal', label: '차콜', color: '#2b303b' },
];

export const SOLID_PRESET_PREFIX = 'solid:';
export const SOLID_KEYS = AVATAR_SOLIDS.map((solid) => solid.key);
const SOLID_PRESET_RE = new RegExp(`^solid:(?:${SOLID_KEYS.join('|')})$`);
const SOLID_HEX_RE = /^#([0-9a-f]{6})$/i;
const SOLID_HEX_PRESET_RE = /^solid:#([0-9a-f]{6})$/i;

/**
 * 단색 토큰 — 큐레이션 키('green') 또는 직접 고른 색('#e85d3f', 소문자).
 * 저장 값('solid:green' · 'solid:#e85d3f')과 키·hex 어느 쪽이든 같은 토큰으로 맞춘다.
 * 목록에 없는 키·잘못된 hex는 null.
 */
export function normalizeSolidToken(value) {
  const text = String(value ?? '').trim();
  const parsed = parseSolidPreset(text);
  if (parsed !== null) return parsed;
  if (AVATAR_SOLIDS.some((solid) => solid.key === text)) return text;
  const hex = SOLID_HEX_RE.exec(text);
  return hex ? `#${hex[1].toLowerCase()}` : null;
}

/**
 * 단색 토큰의 목록 항목. 큐레이션 키면 그 항목 { key, label, color },
 * 직접 고른 hex면 { key: '#rrggbb', label: '#RRGGBB', color: '#rrggbb', custom: true }. 목록에 없으면 null.
 */
export function solidMeta(value) {
  const token = normalizeSolidToken(value);
  if (!token) return null;
  if (token.startsWith('#')) {
    return { key: token, label: token.toUpperCase(), color: token, custom: true };
  }
  return AVATAR_SOLIDS.find((solid) => solid.key === token) || null;
}

/** 저장용 프리셋 키('solid:green' · 'solid:#e85d3f'). 목록에 없는 키·잘못된 hex면 null. */
export function solidPresetKey(value) {
  const token = normalizeSolidToken(value);
  return token ? `${SOLID_PRESET_PREFIX}${token}` : null;
}

/**
 * avatar_preset 값에서 단색 토큰을 읽는다 — 큐레이션 키('green') 또는 직접 고른 색('#e85d3f', 소문자).
 * 단색 프리셋이 아니면 null. hex는 대문자로 저장돼 와도 소문자로 정규화한다.
 */
export function parseSolidPreset(value) {
  if (typeof value !== 'string') return null;
  if (SOLID_PRESET_RE.test(value)) return value.slice(SOLID_PRESET_PREFIX.length);
  const hex = SOLID_HEX_PRESET_RE.exec(value);
  return hex ? `#${hex[1].toLowerCase()}` : null;
}

export function isSolidPreset(value) {
  return parseSolidPreset(value) !== null;
}

/** 행에 저장된 단색 토큰(없으면 null). */
export function avatarSolid(row) {
  return parseSolidPreset(row?.avatar_preset);
}

function relativeLuminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex ?? ''));
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const f = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}

/** 두 색의 명도 대비(WCAG). 둘 다 #rrggbb만 받는다. */
export function contrastRatio(a, b) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * 단색 바탕 위에 올리는 체크 표시의 잉크 색 — 흰색(#ffffff)과 짙은 남색(#111827) 중
 * 대비가 큰 쪽. 큐레이션 14색은 모두 4.5:1 이상이다(가장 낮은 green 흰색 4.89:1).
 * 직접 고른 아무 색도 두 잉크 중 큰 쪽을 쓰므로, 중간 명도 색에서도 가장 읽기 좋은 쪽을 고른다.
 */
export function solidInk(color) {
  return contrastRatio(color, '#ffffff') >= contrastRatio(color, '#111827') ? '#ffffff' : '#111827';
}

/**
 * 단색 프로필 — 바탕색 원 하나에 얇은 안쪽 테두리만 둔 평평한 SVG를 data URI로 그린다.
 * 테마와 무관하게 같은 색이라 라이트·다크 모두에서 읽히고, 파일 없이 모든 아바타 자리에 쓰인다.
 * 인자는 큐레이션 키('green'), 저장 값('solid:green'), 직접 고른 색('#e85d3f' · 'solid:#e85d3f') 모두 받는다.
 */
export function solidAvatarSvg(value) {
  const meta = solidMeta(value);
  if (!meta) return null;
  const ink = solidInk(meta.color);
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" width="320" height="320" role="img" aria-label="' + meta.label + ' 단색 프로필">' +
    '<circle cx="160" cy="160" r="160" fill="' + meta.color + '"/>' +
    '<circle cx="160" cy="160" r="151" fill="none" stroke="' + ink + '" stroke-opacity="0.16" stroke-width="4"/>' +
    '</svg>'
  );
}

/** 단색 프로필 data URI — <img src>에 그대로 넣는다. */
export function solidAvatarSrc(value) {
  const svg = solidAvatarSvg(value);
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null;
}

export function presetMeta(key) {
  return AVATAR_PRESETS.find((preset) => preset.key === (PRESET_KEYS.includes(key) ? key : DEFAULT_PRESET));
}

/** 고른 프리셋(또는 기본)의 이미지 경로. 기본은 앱 공식 로고 PNG, 나머지는 캐릭터 webp. */
export function presetSrc(key) {
  return `./${presetMeta(key).file}`;
}

/** 사진이 있으면 공개 URL, 없으면 숫자 배지, 그 다음 단색, 그다음 프리셋 파일(기본은 앱 공식 로고). */
export function avatarSrc(row) {
  const path = typeof row?.avatar_path === 'string' ? row.avatar_path.trim() : '';
  if (path && !path.includes('..') && !path.startsWith('/')) {
    return `${SUPABASE_URL}/storage/v1/object/public/avatars/${path}`;
  }
  const num = avatarNumber(row);
  if (num !== null) return numberAvatarSrc(num);
  const solid = avatarSolid(row);
  if (solid !== null) return solidAvatarSrc(solid);
  return presetSrc(presetOf(row));
}

export function hasPhoto(row) {
  return Boolean(typeof row?.avatar_path === 'string' && row.avatar_path.trim());
}

// ---------------------------------------------------------------------------
// 원형 크롭 계산 (순수 함수 — 단위 테스트)
// ---------------------------------------------------------------------------

/**
 * 사진이 크롭 원을 빈틈없이 덮는 기본 배율.
 * 가로가 긴 사진은 높이를, 세로가 긴 사진은 너비를 원에 맞춘다(cover).
 */
export function coverScale(imgW, imgH, view = CROP_VIEW) {
  if (!(imgW > 0) || !(imgH > 0)) return 1;
  return Math.max(view / imgW, view / imgH);
}

export function clampOffset(value, limit) {
  if (!Number.isFinite(value)) return 0;
  const max = Math.max(0, limit);
  const clamped = Math.min(max, Math.max(-max, value));
  return clamped === 0 ? 0 : clamped; // -0 → 0
}

/**
 * 화면에 그릴 이미지 배치. 오프셋은 원의 중심에서 잡아당긴 거리(px)다.
 * 사진이 원 밖으로 벌어지지 않도록 오프셋을 잘라 낸다.
 */
export function cropLayout({ imgW, imgH, view = CROP_VIEW, zoom = 1, offsetX = 0, offsetY = 0 }) {
  const safeZoom = Math.min(CROP_MAX_ZOOM, Math.max(CROP_MIN_ZOOM, Number(zoom) || CROP_MIN_ZOOM));
  const scale = coverScale(imgW, imgH, view) * safeZoom;
  const width = imgW * scale;
  const height = imgH * scale;
  const limitX = (width - view) / 2;
  const limitY = (height - view) / 2;
  return {
    scale,
    width,
    height,
    offsetX: clampOffset(offsetX, limitX),
    offsetY: clampOffset(offsetY, limitY),
    limitX: Math.max(0, limitX),
    limitY: Math.max(0, limitY),
  };
}

/**
 * 저장용 캔버스에 drawImage로 넘길 사각형.
 * 미리보기(원)와 같은 구도를 출력 크기(size)로 옮긴다.
 */
export function cropDrawArgs(layout, view = CROP_VIEW, size = AVATAR_SIZE) {
  const k = size / view;
  return {
    dx: (view / 2 - layout.width / 2 + layout.offsetX) * k,
    dy: (view / 2 - layout.height / 2 + layout.offsetY) * k,
    dw: layout.width * k,
    dh: layout.height * k,
  };
}

/** 미리보기 <img>에 적용할 CSS transform. */
export function cropTransform(layout) {
  return `translate(${layout.offsetX.toFixed(2)}px, ${layout.offsetY.toFixed(2)}px) scale(${layout.scale.toFixed(4)})`;
}
