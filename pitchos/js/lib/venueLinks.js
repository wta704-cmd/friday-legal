// '찾아오는 길' 링크 만들기 — 구장 좌표와 이름만으로 카카오맵·네이버지도·티맵에 넘긴다.
//
// 왜 이 파일이 따로 있나: 좌표와 이름만 있으면 지도 앱으로 넘길 수 있고, 이건 API 키도
// 쿼터도 필요 없다. 다만 플랫폼마다 좌표 순서와 파라미터 이름이 달라서(카카오는 위도,경도 /
// 네이버는 dlat·dlng / 티맵은 goalx=경도) 여기서 한 번만 맞춘다.
//
// 공식 근거
//   카카오: apis.map.kakao.com/web/guide/ 「URL로 사용하기」
//           /link/map/이름,위도,경도 · /link/to/이름,위도,경도
//           카카오맵 앱: kakaomap://route?ep=위도,경도&by=car (출발지 생략 = 현재 위치)
//   네이버: guide.ncloud-docs.com/docs/application-maps-url-scheme-vpc
//           모든 nmap 링크에 appname 필수. 지점 nmap://place?lat&lng&name&appname,
//           자동차 nmap://route/car?dlat&dlng&dname&appname.
//           웹 길찾기 주소는 공식 문서가 없어(관찰값) 검색 링크를 기본 대체로 쓴다.
//   티맵: tmap://route?goalname&goalx(경도)&goaly(위도) — 관찰값.
//
// 정책: 이 파일은 저장된 좌표(사용자 지정·공공데이터)만 쓴다. 카카오 로컬 API 검색 응답을
// 저장하거나 여기로 넘겨 영속화하지 않는다.

// 네이버지도 앱 스킴의 appname. 우리 웹이 배포되는 주소(README 「배포」).
export const APPNAME_WEB = 'https://wta704-cmd.github.io/friday-legal/pitchos/';

// 한반도 범위. 이 밖의 값은 좌표가 뒤바뀌었거나 잘못 들어온 것으로 보고 링크를 만들지 않는다.
const LAT_MIN = 33;
const LAT_MAX = 39.5;
const LNG_MIN = 124;
const LNG_MAX = 132;

const isNum = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

export function hasCoords(venue) {
  const lat = Number(venue?.lat);
  const lng = Number(venue?.lng);
  return (
    isNum(venue?.lat) && isNum(venue?.lng) &&
    lat >= LAT_MIN && lat <= LAT_MAX && lng >= LNG_MIN && lng <= LNG_MAX
  );
}

const trim6 = (n) => Number(n).toFixed(6).replace(/\.?0+$/, '');

function nameOf(venue) {
  return String(venue?.name ?? '').trim().slice(0, 60) || '구장';
}

/** 카카오맵: 좌표가 있으면 그 지점으로, 없으면 이름 검색으로. */
export function kakaoLinks(venue) {
  const name = nameOf(venue);
  if (hasCoords(venue)) {
    const lat = trim6(venue.lat);
    const lng = trim6(venue.lng);
    const at = `${encodeURIComponent(name)},${lat},${lng}`;
    return {
      web: `https://map.kakao.com/link/to/${at}`,
      scheme: `kakaomap://route?ep=${lat},${lng}&by=car`,
      view: `https://map.kakao.com/link/map/${at}`,
    };
  }
  const q = encodeURIComponent(name);
  return { web: `https://map.kakao.com/link/search/${q}`, scheme: `kakaomap://search?q=${q}`, view: null };
}

/** 네이버지도: 앱 스킴에는 appname이 반드시 붙는다. */
export function naverLinks(venue) {
  const name = nameOf(venue);
  if (hasCoords(venue)) {
    const lat = trim6(venue.lat);
    const lng = trim6(venue.lng);
    const dn = encodeURIComponent(name);
    return {
      scheme: `nmap://route/car?dlat=${lat}&dlng=${lng}&dname=${dn}&appname=${encodeURIComponent(APPNAME_WEB)}`,
      place: `nmap://place?lat=${lat}&lng=${lng}&name=${dn}&appname=${encodeURIComponent(APPNAME_WEB)}`,
      // 웹 길찾기 형식은 공식 문서가 없어 검색으로 보낸다.
      web: `https://map.naver.com/p/search/${encodeURIComponent(name)}`,
    };
  }
  const q = encodeURIComponent(name);
  return {
    scheme: `nmap://search?query=${q}&appname=${encodeURIComponent(APPNAME_WEB)}`,
    place: null,
    web: `https://map.naver.com/p/search/${q}`,
  };
}

/** 티맵: goalx=경도, goaly=위도 (카카오와 반대 순서). 좌표가 없으면 링크가 없다. */
export function tmapLink(venue) {
  if (!hasCoords(venue)) return null;
  const name = encodeURIComponent(nameOf(venue));
  return `tmap://route?goalname=${name}&goalx=${trim6(venue.lng)}&goaly=${trim6(venue.lat)}`;
}

/** 주소 복사용 문자열: 도로명 → 지번 순. */
export function addressText(venue) {
  const road = String(venue?.address_road ?? '').trim();
  const jibun = String(venue?.address_jibun ?? '').trim();
  if (road && jibun && road !== jibun) return `${road} (지번 ${jibun})`;
  return road || jibun || '';
}

/**
 * 화면에 그릴 버튼 목록.
 * 좌표가 없으면 '지도에서 찾기' 하나만 남는다(카카오·네이버 검색, 티맵은 경로가 필요해 빠진다).
 */
export function directionsOptions(venue) {
  const kakao = kakaoLinks(venue);
  const naver = naverLinks(venue);
  const options = [
    { key: 'kakao', label: '카카오맵', web: kakao.web, scheme: kakao.scheme },
    { key: 'naver', label: '네이버지도', web: naver.web, scheme: naver.scheme },
  ];
  const tmap = tmapLink(venue);
  if (tmap) options.push({ key: 'tmap', label: '티맵', web: null, scheme: tmap });
  return options;
}

/**
 * 앱 스킴을 먼저 열고, 1.2초 안에 화면이 그대로면 웹 링크로 넘어간다.
 * 카카오톡 인앱브라우저·앱 미설치 기기에서 흰 화면에 갇히지 않게 하는 장치다.
 * (DOM·타이머를 쓰므로 테스트 대상이 아니다 — 링크 문자열은 위 순수 함수가 만든다.)
 */
export function openDirections(option) {
  if (!option) return;
  if (!option.scheme) {
    if (option.web) window.location.href = option.web;
    return;
  }
  let settled = false;
  const fallback = window.setTimeout(() => {
    if (settled) return;
    settled = true;
    if (option.web && !document.hidden) window.location.href = option.web;
  }, 1200);
  const clear = () => {
    settled = true;
    window.clearTimeout(fallback);
  };
  document.addEventListener('visibilitychange', clear, { once: true });
  window.addEventListener('pagehide', clear, { once: true });
  window.location.href = option.scheme;
}
