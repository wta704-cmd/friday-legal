// 지역 매칭·양도 게시판의 순수 로직: 지역 목록, 자동 제목, 입력 검증, 저장 형태.
//
// 화면(views/board.js)과 API(api.js)는 여기 값만 쓴다. DOM·네트워크가 없어
// web/tests/board.test.js에서 그대로 검증한다.

export const CATEGORIES = [
  { value: 'match', label: '매칭', hint: '같이 할 사람·상대 팀 모집' },
  { value: 'transfer', label: '양도', hint: '예약한 구장 자리를 넘김' },
];

export const BOARD_SPORTS = [
  { value: 'futsal', label: '풋살', format: '5인제' },
  { value: 'soccer', label: '축구', format: '11인제' },
];

/**
 * 시/도별 시·군·구. 전국 전체를 다 넣으면 250개가 넘어 고르기 어려우므로,
 * 실제 매칭 글이 많은 수도권·광역시는 전체, 도 지역은 주요 시·군을 담았다.
 * 목록에 없는 곳은 화면의 "직접 입력"으로 적는다.
 */
export const REGIONS = [
  {
    sido: '서울',
    sigungu: [
      '강남구', '강동구', '강북구', '강서구', '관악구', '광진구', '구로구', '금천구', '노원구', '도봉구',
      '동대문구', '동작구', '마포구', '서대문구', '서초구', '성동구', '성북구', '송파구', '양천구', '영등포구',
      '용산구', '은평구', '종로구', '중구', '중랑구',
    ],
  },
  {
    sido: '인천',
    sigungu: ['중구', '동구', '미추홀구', '연수구', '남동구', '부평구', '계양구', '서구', '강화군', '옹진군'],
  },
  {
    sido: '경기',
    sigungu: [
      '수원시', '성남시', '고양시', '용인시', '부천시', '안산시', '안양시', '남양주시', '화성시', '평택시',
      '의정부시', '시흥시', '파주시', '광주시', '김포시', '광명시', '군포시', '하남시', '오산시', '이천시',
      '안성시', '구리시', '포천시', '의왕시', '양주시', '여주시', '동두천시', '과천시', '가평군', '양평군', '연천군',
    ],
  },
  {
    sido: '부산',
    sigungu: [
      '중구', '서구', '동구', '영도구', '부산진구', '동래구', '남구', '북구', '해운대구', '사하구',
      '금정구', '강서구', '연제구', '수영구', '사상구', '기장군',
    ],
  },
  {
    sido: '대구',
    sigungu: ['중구', '동구', '서구', '남구', '북구', '수성구', '달서구', '달성군', '군위군'],
  },
  {
    sido: '광주',
    sigungu: ['동구', '서구', '남구', '북구', '광산구'],
  },
  {
    sido: '대전',
    sigungu: ['동구', '중구', '서구', '유성구', '대덕구'],
  },
  {
    sido: '울산',
    sigungu: ['중구', '남구', '동구', '북구', '울주군'],
  },
  {
    sido: '세종',
    sigungu: ['세종시'],
  },
  {
    sido: '강원',
    sigungu: ['춘천시', '원주시', '강릉시', '동해시', '태백시', '속초시', '삼척시', '홍천군', '횡성군', '영월군', '평창군', '정선군', '철원군', '화천군', '양구군', '인제군', '고성군', '양양군'],
  },
  {
    sido: '충북',
    sigungu: ['청주시', '충주시', '제천시', '보은군', '옥천군', '영동군', '증평군', '진천군', '괴산군', '음성군', '단양군'],
  },
  {
    sido: '충남',
    sigungu: ['천안시', '공주시', '보령시', '아산시', '서산시', '논산시', '계룡시', '당진시', '금산군', '부여군', '서천군', '청양군', '홍성군', '예산군', '태안군'],
  },
  {
    sido: '전북',
    sigungu: ['전주시', '군산시', '익산시', '정읍시', '남원시', '김제시', '완주군', '진안군', '무주군', '장수군', '임실군', '순창군', '고창군', '부안군'],
  },
  {
    sido: '전남',
    sigungu: ['목포시', '여수시', '순천시', '나주시', '광양시', '담양군', '곡성군', '구례군', '고흥군', '보성군', '화순군', '장흥군', '강진군', '해남군', '영암군', '무안군', '함평군', '영광군', '장성군', '완도군', '진도군', '신안군'],
  },
  {
    sido: '경북',
    sigungu: ['포항시', '경주시', '김천시', '안동시', '구미시', '영주시', '영천시', '상주시', '문경시', '경산시', '의성군', '청송군', '영양군', '영덕군', '청도군', '고령군', '성주군', '칠곡군', '예천군', '봉화군', '울진군', '울릉군'],
  },
  {
    sido: '경남',
    sigungu: ['창원시', '진주시', '통영시', '사천시', '김해시', '밀양시', '거제시', '양산시', '의령군', '함안군', '창녕군', '고성군', '남해군', '하동군', '산청군', '함양군', '거창군', '합천군'],
  },
  {
    sido: '제주',
    sigungu: ['제주시', '서귀포시'],
  },
];

export const SIDOS = REGIONS.map((region) => region.sido);

/** 그 시/도의 시·군·구 목록. 모르는 시/도면 빈 배열. */
export function sigunguFor(sido) {
  return REGIONS.find((region) => region.sido === sido)?.sigungu || [];
}

export function categoryLabel(value) {
  return CATEGORIES.find((item) => item.value === value)?.label || '매칭';
}

export function sportLabel(value) {
  return BOARD_SPORTS.find((item) => item.value === value)?.label || '풋살';
}

export function normalizeSport(value) {
  return value === 'soccer' ? 'soccer' : 'futsal';
}

export function normalizeCategory(value) {
  return value === 'transfer' ? 'transfer' : 'match';
}

// ---------------------------------------------------------------------------
// 날짜 · 금액 표시
// ---------------------------------------------------------------------------

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

/**
 * 'YYYY-MM-DD'(date)를 시간대 영향 없이 달력 값으로 읽는다.
 * new Date('2026-12-05')는 UTC 자정이라 한국에서는 같은 날이지만, 서쪽 시간대에서는
 * 하루 전으로 보인다. 그래서 UTC 자정으로 만들고 UTC 값만 쓴다.
 */
export function parseDateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const weekday = WEEKDAY[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return { year, month, day, weekday };
}

/** '2026-12-05' -> '12/05(금)' */
export function formatShortDate(value) {
  const parts = parseDateParts(value);
  if (!parts) return '';
  return `${pad2(parts.month)}/${pad2(parts.day)}(${parts.weekday})`;
}

/** '2026-12-05' -> '12월 5일 (금)' */
export function formatLongDate(value) {
  const parts = parseDateParts(value);
  if (!parts) return '';
  return `${parts.month}월 ${parts.day}일 (${parts.weekday})`;
}

/** '2026-12-05' -> { day: '05', weekday: '금' } (카드 왼쪽 날짜 블록) */
export function dateBlock(value) {
  const parts = parseDateParts(value);
  if (!parts) return { day: '--', weekday: '' };
  return { day: pad2(parts.day), weekday: parts.weekday };
}

/** '20:00' / '20:00:00' -> '20:00'. 비었으면 ''. */
export function formatTime(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim());
  if (!match) return '';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return '';
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** 110000 -> '110,000원' */
export function formatWon(value) {
  const number = toInt(value);
  if (number === null || number < 0) return '';
  return `${String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}원`;
}

/** '110,000원' / '110000' -> 110000. 비었거나 숫자가 아니면 null. */
export function toInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const digits = String(value).replace(/[^\d-]/g, '');
  if (digits === '' || digits === '-') return null;
  const number = Number(digits);
  return Number.isFinite(number) ? number : null;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** 오늘(한국)보다 이전 날짜인지. 오늘은 지난 날짜가 아니다. */
export function isPastDate(value, today = new Date()) {
  const parts = parseDateParts(value);
  if (!parts) return false;
  const now = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(today);
  const todayParts = parseDateParts(now);
  if (!todayParts) return false;
  const target = Date.UTC(parts.year, parts.month - 1, parts.day);
  const base = Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day);
  return target < base;
}

/** 오늘(한국) 날짜 'YYYY-MM-DD'. 날짜 입력의 기본값. */
export function todayInSeoul(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

// ---------------------------------------------------------------------------
// 자동 제목
// ---------------------------------------------------------------------------

/**
 * 입력값만으로 제목을 만든다. 입력 중에도 부를 수 있게 비어 있는 값을 견딘다.
 *
 *   [인천 연수구] 12/05(금) 20:00 · 송도풋살파크 풋살 매칭
 *   [인천 연수구] 12/05(금) 20:00 · 송도풋살파크 양도 (110,000원)
 */
export function buildBoardTitle(draft = {}) {
  const sido = String(draft.sido || '').trim();
  const sigungu = String(draft.sigungu || '').trim();
  const category = normalizeCategory(draft.category);
  const sport = normalizeSport(draft.sport);
  const date = formatShortDate(draft.date);
  const time = formatTime(draft.time);
  const venue = String(draft.venue || '').trim() || '구장';
  const price = category === 'transfer' ? toInt(draft.price) : null;

  const region = sido ? `[${[sido, sigungu].filter(Boolean).join(' ')}]` : '';
  const when = [date, time].filter(Boolean).join(' ');
  const prefix = [region, when].filter(Boolean).join(' ');
  const head = prefix ? `${prefix}${when ? ' · ' : ' '}` : '';
  const tail =
    category === 'transfer'
      ? `${venue} 양도${price !== null ? ` (${formatWon(price)})` : ''}`
      : `${venue} ${sportLabel(sport)} 매칭`;
  return `${head}${tail}`.slice(0, 120);
}

// ---------------------------------------------------------------------------
// 저장 형태 · 검증
// ---------------------------------------------------------------------------

/**
 * 작성 시트의 입력을 board_posts 행으로 바꾼다. 제목은 항상 buildBoardTitle로 다시
 * 만든다(사용자가 제목을 고쳐도 서버에는 형식이 같은 값이 들어가게).
 */
export function buildBoardPayload(draft, { authorId } = {}) {
  const category = normalizeCategory(draft.category);
  const price = category === 'transfer' ? toInt(draft.price) : null;
  return {
    author_id: authorId,
    category,
    sport: normalizeSport(draft.sport),
    region_sido: String(draft.sido || '').trim(),
    region_sigungu: String(draft.sigungu || '').trim(),
    match_date: String(draft.date || '').trim(),
    start_time: formatTime(draft.time) || null,
    venue_name: String(draft.venue || '').trim(),
    venue_address: String(draft.address || '').trim(),
    price,
    title: String(draft.title || '').trim() || buildBoardTitle({ ...draft, category, price }),
    body: String(draft.body || '').trim(),
    contact_info: String(draft.contact || '').trim(),
  };
}

/** 작성 시트 검증. { ok, errors: {field: message} } */
export function validateBoardDraft(draft = {}, { now = new Date() } = {}) {
  const errors = {};
  const sido = String(draft.sido || '').trim();
  const date = String(draft.date || '').trim();
  const time = formatTime(draft.time);
  const venue = String(draft.venue || '').trim();
  const category = normalizeCategory(draft.category);

  if (!sido) errors.sido = '시/도를 골라 주세요.';
  if (!date) errors.date = '날짜를 골라 주세요.';
  else if (isPastDate(date, now)) errors.date = '지난 날짜입니다. 오늘 이후로 골라 주세요.';
  if (!time) errors.time = '시작 시간을 골라 주세요.';
  if (!venue) errors.venue = '구장 이름을 입력해 주세요.';
  else if (venue.length > 60) errors.venue = '구장 이름은 60자까지입니다.';

  if (category === 'transfer') {
    const price = toInt(draft.price);
    if (price === null) errors.price = '양도 금액을 입력해 주세요.';
    else if (price < 0) errors.price = '금액은 0원 이상이어야 합니다.';
    else if (price > 10_000_000) errors.price = '금액은 1,000만원까지 입력할 수 있습니다.';
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

// ---------------------------------------------------------------------------
// 목록 필터
// ---------------------------------------------------------------------------

export const EMPTY_FILTERS = { category: 'all', sport: 'all', sido: 'all', hideClosed: false };

/**
 * 목록 필터. 서버에도 같은 조건을 보내지만, 화면에서 필터를 바꿀 때 다시 그리는
 * 기준으로도 쓴다.
 */
export function matchesFilters(post, filters = EMPTY_FILTERS) {
  if (!post) return false;
  if (filters.category && filters.category !== 'all' && post.category !== filters.category) return false;
  if (filters.sport && filters.sport !== 'all' && post.sport !== filters.sport) return false;
  if (filters.sido && filters.sido !== 'all' && post.region_sido !== filters.sido) return false;
  if (filters.hideClosed && post.status === 'closed') return false;
  return true;
}

export function filterPosts(posts = [], filters = EMPTY_FILTERS) {
  return posts.filter((post) => matchesFilters(post, filters));
}

/** 목록은 마감 글이 뒤로, 같은 상태면 최근 글이 위로. */
export function sortPosts(posts = []) {
  return [...posts].sort((a, b) => {
    const closedA = a.status === 'closed' ? 1 : 0;
    const closedB = b.status === 'closed' ? 1 : 0;
    if (closedA !== closedB) return closedA - closedB;
    const dateA = `${a.match_date}${formatTime(a.start_time)}`;
    const dateB = `${b.match_date}${formatTime(b.start_time)}`;
    if (dateA !== dateB) return dateA < dateB ? 1 : -1;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
}

/** 필터를 PostgREST 쿼리 파라미터로. 'all'은 보내지 않는다. */
export function filtersToQuery(filters = EMPTY_FILTERS) {
  const query = {};
  if (filters.category && filters.category !== 'all') query.category = `eq.${filters.category}`;
  if (filters.sport && filters.sport !== 'all') query.sport = `eq.${filters.sport}`;
  if (filters.sido && filters.sido !== 'all') query.region_sido = `eq.${filters.sido}`;
  if (filters.hideClosed) query.status = 'eq.open';
  return query;
}

export function postBadge(post) {
  if (!post) return { category: '매칭', sport: '풋살', status: '모집중' };
  return {
    category: categoryLabel(post.category),
    sport: sportLabel(post.sport),
    status: post.status === 'closed' ? '마감' : post.category === 'transfer' ? '양도중' : '모집중',
    price: post.category === 'transfer' ? formatWon(post.price) : '',
  };
}
