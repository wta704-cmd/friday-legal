// 프로필 아바타: 기본 축구 필드 이미지 + 족발 캐릭터 자세 프리셋과 내 사진(원형 크롭) 계산.
//
// 서버에는 두 값만 둔다(0015, 10종으로 넓힌 0016):
//   profiles.avatar_path   — 내가 올린 사진의 storage 경로 (avatars/{uid}/avatar-...jpg)
//   profiles.avatar_preset — 캐릭터 키 ('default' | 'kick' | 'celebrate' | 'keeper' | 'chill'
//                            | 'closeup' | 'angle' | 'ball' | 'gloves' | 'cleats')
// 사진이 있으면 사진이, 없으면 프리셋이, 프리셋도 없으면 기본 축구 필드가 보인다.
// 기본(default)은 족발 캐릭터가 아니라 사방이 잔디인 축구 필드 이미지다(assets/default-pitch-avatar.svg)
// — 가입 직후·사진을 아직 올리지 않은 팀원·가입 전 팀원이 모두 이 기본 프로필을 본다.
// 그래서 이 파일을 거치지 않고 아바타를 그리는 곳이 없도록 모든 화면이 여기의
// avatarSrc()/presetOf()를 쓴다.

import { SUPABASE_URL } from '../config.js';

/** 기본 프로필 이미지 — 외부 이미지 없이 만든 정사각형 축구 필드 SVG(web/assets). */
export const DEFAULT_AVATAR_SRC = './assets/default-pitch-avatar.svg';

/**
 * 기본(default) + 족발 캐릭터 9종. file은 web/ 기준 경로다.
 *
 * 기본은 축구 필드 SVG, 나머지는 web/icons/avatar-<key>.webp (320×320, 원형).
 * 캐릭터 중 앞의 넷은 자세(전신), 뒤의 다섯은 클로즈업·앵글·소품 컷이다.
 * 시트에는 label만 보이고 sub는 고른 뒤 위쪽 미리보기 설명으로 나온다.
 */
export const AVATAR_PRESETS = [
  { key: 'default', label: '기본', sub: '축구 필드', file: 'assets/default-pitch-avatar.svg' },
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

export function presetMeta(key) {
  return AVATAR_PRESETS.find((preset) => preset.key === (PRESET_KEYS.includes(key) ? key : DEFAULT_PRESET));
}

/** 고른 프리셋(또는 기본)의 이미지 경로. 기본은 축구 필드 SVG, 나머지는 캐릭터 webp. */
export function presetSrc(key) {
  return `./${presetMeta(key).file}`;
}

/** 사진이 있으면 공개 URL, 없으면(또는 경로가 이상하면) 프리셋 파일(기본은 축구 필드). */
export function avatarSrc(row) {
  const path = typeof row?.avatar_path === 'string' ? row.avatar_path.trim() : '';
  if (path && !path.includes('..') && !path.startsWith('/')) {
    return `${SUPABASE_URL}/storage/v1/object/public/avatars/${path}`;
  }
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
