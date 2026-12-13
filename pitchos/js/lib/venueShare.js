// 같은 구장을 쓰는 여러 팀이 4점 보정과 사진을 함께 쓰는 규칙 (순수 함수).
//
// 데이터 경계
//   * 4점 보정(pitches)은 `venue_id`로 카탈로그 구장에 연결된 행만 공유된다(0023).
//     팀 전용 행(venue_id 없음)·개인 행은 그대로 그 팀·그 사람만 본다.
//   * 사진은 0020부터 `venue_photos`가 로그인 사용자 전체에게 열려 있다. 대표 사진만
//     `set_venue_primary_photo`로 한 장을 고른다(올린 사람·삭제 권한은 그대로).
//
// 화면이 "경기의 4점을 어디서 가져오는가"와 "사진이 누구 것인가"를 한 곳에서 정하도록
// 여기에 모아 두고 테스트로 고정한다.

/** 4점 등록 폼이 묻는 순서: 내 골대 쪽 왼쪽 → 오른쪽 → 먼 쪽 오른쪽 → 왼쪽. */
export const CORNER_KEYS = ['near_left', 'near_right', 'far_right', 'far_left'];

export const CORNER_LABELS = {
  near_left: '① 가까운 왼쪽',
  near_right: '② 가까운 오른쪽',
  far_right: '③ 먼 오른쪽',
  far_left: '④ 먼 왼쪽',
};

const finite = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** 네 꼭짓점이 모두 있는 4점 행인가. */
export function hasCorners(row) {
  if (!row) return false;
  return CORNER_KEYS.every(
    (key) => finite(row[`corner_${key}_lat`]) !== null && finite(row[`corner_${key}_lon`]) !== null,
  );
}

function stamp(row) {
  const time = Date.parse(row?.updated_at || row?.created_at || '');
  return Number.isFinite(time) ? time : 0;
}

/**
 * 경기에 쓸 4점 행을 고른다.
 *   ① 경기에 연결된 구장 4점(`pitch_id`)이 있으면 그것
 *   ② 없으면 같은 구장(`venue_id`)의 공유 4점 중 가장 최근 것
 * 4번째 꼭짓점이 비어 있는 행은 히트맵을 그릴 수 없으므로 건너뛴다.
 *
 * @param {{pitch_id?:string|null, venue_id?:string|null}|null} match
 * @param {Array<object>} rows  내 팀 4점 + 공유 4점(0023)
 */
export function calibrationForMatch(match, rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row && hasCorners(row));
  if (!match || !list.length) return null;
  if (match.pitch_id) {
    const linked = list.find((row) => row.id === match.pitch_id);
    if (linked) return linked;
  }
  if (match.venue_id) {
    const sameVenue = list.filter((row) => row.venue_id === match.venue_id);
    if (sameVenue.length) {
      return sameVenue.slice().sort((a, b) => stamp(b) - stamp(a))[0];
    }
  }
  return null;
}

/**
 * 다른 팀이 등록한 4점을 내 폼에 채울 값. 숫자가 비었으면 null로 두고, 폼이 기본값을 쓴다.
 * @returns {{width: number|null, height: number|null, isIndoor: boolean|null,
 *            corners: Array<{key:string, lat:number, lon:number}>}}
 */
export function calibrationPrefill(row) {
  return {
    width: finite(row?.width_m),
    height: finite(row?.height_m),
    isIndoor: typeof row?.is_indoor === 'boolean' ? row.is_indoor : null,
    corners: CORNER_KEYS.map((key) => ({
      key,
      lat: finite(row?.[`corner_${key}_lat`]),
      lon: finite(row?.[`corner_${key}_lon`]),
    })),
  };
}

/** "40 × 20m · 실내 · 2026-12-13 등록"처럼 4점 한 줄 요약. */
export function calibrationSummary(row, { formatDate = null } = {}) {
  if (!hasCorners(row)) return '';
  const width = finite(row?.width_m);
  const height = finite(row?.height_m);
  const size = width !== null && height !== null ? `${width} × ${height}m` : null;
  const indoor = row?.is_indoor ? '실내' : null;
  const raw = row?.updated_at || row?.created_at || '';
  const date = formatDate && raw ? formatDate(raw) : '';
  return [size, indoor, date ? `${date} 등록` : null].filter(Boolean).join(' · ');
}

/* ------------------------------------------------------------------------- */
/* 사진                                                                       */
/* ------------------------------------------------------------------------- */

export function isMyPhoto(photo, userId) {
  return Boolean(userId) && Boolean(photo?.uploaded_by) && photo.uploaded_by === userId;
}

/**
 * 사진 한 장의 주인 표기. 같은 구장 사진은 모두에게 보이므로 "누구 사진인지"만 알려 준다.
 * 이름을 모르면 팀·사용자를 구분하지 않고 "함께 쓰는 사진"으로 둔다.
 */
export function photoOwnerLabel(photo, userId, { authorName = null } = {}) {
  if (!photo) return '';
  if (isMyPhoto(photo, userId)) return '내 사진';
  if (authorName) return `${authorName} 사진`;
  return '함께 쓰는 사진';
}

/** 구장 카드에 띄울 사진 수 문구(0장이면 빈 문자열). */
export function photoCountText(venue) {
  const count = Number(venue?.photo_count);
  if (!Number.isFinite(count) || count <= 0) return '';
  return `사진 ${count}장`;
}
