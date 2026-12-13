// 구장 고르기 — 검색어 정리·카탈로그 필터·후보 합치기·RPC 인자 만들기 (순수 함수).
//
// 화면(`views/venues.js`)에서 분리해 두는 이유: "무엇이 후보로 보이고, 고르면 서버에
// 어떤 값이 나가는지"를 테스트로 고정하기 위해서다. 여기서 만드는 인자는
// `find_or_create_venue`(0020)의 p_* 인자와 1:1로 맞춘다.
//
// 지키는 선
//   * 카탈로그(venues) 행은 이미 저장된 구장이다 — id가 있으면 그대로 쓴다.
//   * 카카오 검색 후보는 아직 저장되지 않았다. 사용자가 고른 뒤에만 `venuePayload`로
//     이름·주소·좌표를 넘겨 `find_or_create_venue`가 저장한다. 검색 응답 전체를 저장하지
//     않는다(카카오 약관: 실시간 호출만, 보관은 장소 ID·장소 URL만).
//   * 좌표가 한반도 밖이면 좌표를 버리고 이름·주소만 남긴다(지도로 갈 수 없게 하지 않는다).

const LAT_MIN = 33;
const LAT_MAX = 39.5;
const LNG_MIN = 124;
const LNG_MAX = 132;

export function normalizeVenueText(value) {
  return String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** 이름·주소에서 검색어 토큰을 뽑는다('강남 풋살' → ['강남','풋살']). */
export function queryTokens(query) {
  return normalizeVenueText(query)
    .split(' ')
    .map((token) => token.trim())
    .filter(Boolean)
    .slice(0, 6);
}

/** SQL `venue_dedupe_key()`와 같은 규칙: 이름 공백 제거 + 좌표 3자리(약 100m). */
export function venueKey(name, lat, lng) {
  const clean = String(name ?? '').trim().toLowerCase().replace(/\s+/g, '');
  const round = (value) =>
    Number.isFinite(Number(value)) && value !== null && value !== '' ? String(Math.round(Number(value) * 1000) / 1000) : '';
  const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null;
  return `${clean}|${hasCoords ? round(lat) : ''}|${hasCoords ? round(lng) : ''}`;
}

export function inKorea(lat, lng) {
  const y = Number(lat);
  const x = Number(lng);
  return Number.isFinite(y) && Number.isFinite(x) && y >= LAT_MIN && y <= LAT_MAX && x >= LNG_MIN && x <= LNG_MAX;
}

/**
 * 목록에서 같은 구장이 두 행으로 보이는 것을 하나로 접는다(공공데이터 두 데이터셋이
 * 몇 m 옿은 좌표로 같은 시설을 넣은 경우). 지우는 것이 아니라 화면에서 고를 때
 * 모두가 같은 행을 고르게 하는 것이다 — 사진·4점이 그 행에만 붙기 때문이다.
 * 남기는 순서: 사진이 있는 행 → 팁이 많은 행 → 먼저 만든 행.
 */
export function collapseVenueDuplicates(rows, { meters = 120 } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const distance = (a, b) => {
    if (!inKorea(a?.lat, a?.lng) || !inKorea(b?.lat, b?.lng)) return Infinity;
    const dy = (Number(a.lat) - Number(b.lat)) * 110_540;
    const dx = (Number(a.lng) - Number(b.lng)) * 88_300;
    return Math.hypot(dx, dy);
  };
  const rank = (row) => [
    Number(row?.photo_count) || 0,
    Number(row?.note_count) || 0,
    -(Date.parse(row?.created_at || '') || 0),
  ];
  const better = (a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    for (let i = 0; i < ra.length; i += 1) {
      if (ra[i] !== rb[i]) return ra[i] > rb[i];
    }
    return String(a?.id ?? '') < String(b?.id ?? '');
  };

  const kept = [];
  for (const row of list) {
    const name = normalizeVenueText(row?.name).replace(/\s+/g, '');
    const index = kept.findIndex(
      (other) =>
        name &&
        normalizeVenueText(other?.name).replace(/\s+/g, '') === name &&
        distance(other, row) <= meters,
    );
    if (index < 0) kept.push(row);
    else if (better(row, kept[index])) kept[index] = row;
  }
  return kept;
}

/** 카탈로그 행(venue_cards)을 검색어로 거른다. 이름 일치가 주소 일치보다 앞선다. */
export function filterCatalog(rows, query, { limit = 12 } = {}) {
  const tokens = queryTokens(query);
  const list = Array.isArray(rows) ? rows : [];
  if (!tokens.length) return list.slice(0, limit);

  const scored = [];
  for (const row of list) {
    const name = normalizeVenueText(row?.name);
    const address = normalizeVenueText(`${row?.address_road ?? ''} ${row?.address_jibun ?? ''}`);
    let score = 0;
    let matchedAll = true;
    for (const token of tokens) {
      if (name.startsWith(token)) score += 6;
      else if (name.includes(token)) score += 4;
      else if (address.includes(token)) score += 1;
      else {
        matchedAll = false;
        break;
      }
    }
    if (!matchedAll) continue;
    if (row?.lat && row?.lng) score += 1; // 길찾기가 되는 구장을 살짝 앞에
    scored.push({ row, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || String(a.row?.name ?? '').length - String(b.row?.name ?? '').length)
    .slice(0, limit)
    .map((item) => item.row);
}

/**
 * 카탈로그 결과 + 카카오 후보를 한 목록으로. 같은 구장이면 카탈로그 행을 남긴다
 * (이미 id가 있어 바로 쓸 수 있고, 남의 팁·사진이 붙어 있다).
 */
export function mergeCandidates(localRows, remoteRows) {
  const seen = new Set();
  const out = [];
  for (const row of localRows || []) {
    const key = venueKey(row?.name, row?.lat, row?.lng);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...row, source: row?.source || 'catalog', external: false });
  }
  for (const row of remoteRows || []) {
    const name = row?.name ?? '';
    const key = venueKey(name, row?.lat, row?.lng);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...row, source: 'kakao', external: true });
  }
  return out;
}

/** 후보 카드의 두 번째 줄: 도로명 주소 → 지번 → 업종·거리 순. */
export function candidateSubtitle(candidate) {
  const road = String(candidate?.road_address ?? candidate?.address_road ?? '').trim();
  const jibun = String(candidate?.address ?? candidate?.address_jibun ?? '').trim();
  const distance = distanceText(candidate?.distance);
  if (road && jibun && road !== jibun) return distance ? `${road} · ${distance}` : road;
  if (road || jibun) return distance ? `${road || jibun} · ${distance}` : road || jibun;
  const category = String(candidate?.category ?? '').trim();
  return [category, distance].filter(Boolean).join(' · ');
}

export function distanceText(meters) {
  const value = Number(meters);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1000) return `${Math.round(value)}m`;
  return `${(value / 1000).toFixed(1)}km`;
}

/** 이름·업종에서 종목을 고른다(카카오 category_name '스포츠,레저 > 축구장'). */
export function modeFromText(...texts) {
  const joined = texts.filter(Boolean).join(' ');
  if (joined.includes('축구')) return 'soccer';
  if (joined.includes('풋살')) return 'futsal';
  return null;
}

const clean = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
};

/**
 * 후보(카탈로그 또는 카카오) → `find_or_create_venue` 인자.
 * 이미 카탈로그에 있는 구장(id)은 호출할 필요가 없다 — 화면이 id를 그대로 쓴다.
 *
 * @param {object} candidate
 * @param {{mode?: 'futsal'|'soccer'}} options  팀 종목(후보에 종목 정보가 없을 때)
 */
export function venuePayload(candidate, { mode = 'futsal' } = {}) {
  const name = clean(candidate?.name, 80);
  const lat = Number(candidate?.lat);
  const lng = Number(candidate?.lng);
  const coords = inKorea(lat, lng);
  const external = Boolean(candidate?.external) || candidate?.source === 'kakao';

  return {
    p_name: name,
    p_lat: coords ? lat : null,
    p_lng: coords ? lng : null,
    p_address_road: clean(candidate?.road_address ?? candidate?.address_road ?? candidate?.address, 200),
    p_address_jibun: clean(candidate?.address_jibun ?? (candidate?.road_address ? null : candidate?.address), 200),
    p_is_indoor: typeof candidate?.is_indoor === 'boolean' ? candidate.is_indoor : null,
    p_surface: candidate?.surface ?? null,
    p_mode: modeFromText(candidate?.category, candidate?.name) || mode || 'futsal',
    // 카카오가 보관을 허용한 두 항목만. 직접 입력·카탈로그 행에는 없다.
    p_place_id: external ? clean(candidate?.id, 60) : clean(candidate?.place_id, 60),
    p_place_url: external ? clean(candidate?.place_url, 300) : clean(candidate?.place_url, 300),
  };
}

/**
 * 직접 입력 → `find_or_create_venue` 인자.
 * 좌표는 '현재 위치'로 찍은 값만 들어온다(사용자가 구장에 있을 때 누른 값).
 */
export function manualVenuePayload({ name, address = '', lat = null, lng = null, mode = 'futsal', indoor = null }) {
  const coords = inKorea(lat, lng);
  return {
    p_name: clean(name, 80),
    p_lat: coords ? Number(lat) : null,
    p_lng: coords ? Number(lng) : null,
    p_address_road: clean(address, 200),
    p_address_jibun: null,
    p_is_indoor: typeof indoor === 'boolean' ? indoor : null,
    p_surface: null,
    p_mode: mode === 'soccer' ? 'soccer' : 'futsal',
    p_place_id: null,
    p_place_url: null,
  };
}

/** picker가 돌려주는 값 → matches 패치/생성 인자. */
export function venueFormValue(selection) {
  if (!selection) return { venueId: null, pitchName: null, indoor: null };
  const name = clean(selection.name, 60);
  return {
    venueId: selection.id ?? null,
    pitchName: name,
    indoor: typeof selection.is_indoor === 'boolean' ? selection.is_indoor : null,
  };
}
