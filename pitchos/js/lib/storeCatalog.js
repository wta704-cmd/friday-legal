// 스토어 진열대 — 홈 네 번째 구역이 보여 주는 팀 장비 목록.
//
// 아직 결제·재고가 붙지 않아 **판매 준비 중**이다(2026-12-14 요청: 홈 네 번째
// 구역이 스토어). 그래서 이 파일은 화면에 늘어놓을 값만 담고, 주문·결제는 하지
// 않는다. 가격은 "예상가"로만 표기하고, 실제 오픈 때 가격이 정해지면 이 표만
// 고치면 된다. 아이템 id는 화면(홈 카드·전체 보기)에서 key로 쓴다.

/** 스토어 상태 문구 — 화면 여러 곳에서 같은 말을 쓴다. */
export const STORE_STATUS = {
  open: false,
  label: '준비 중',
  note: '정식 오픈하면 팀 단위로 한 번에 주문할 수 있습니다.',
};

export const STORE_GROUPS = [
  { id: 'kit', label: '팀 장비' },
  { id: 'gear', label: '개인 장비' },
];

/**
 * 진열대. price는 예상가(원), unit은 과금 단위다.
 * badge는 카드 위 작은 알약(인기·신상 등)이고 없으면 그리지 않는다.
 */
export const STORE_ITEMS = [
  {
    id: 'bib-set',
    group: 'kit',
    name: '조끼 10벌 세트',
    blurb: '쿼터마다 색을 바꿔 팀을 나누는 플랩풋볼식 조끼. 초록·빨강·파랑 혼합.',
    price: 39000,
    unit: '세트',
    badge: '인기',
    iconName: 'users',
  },
  {
    id: 'match-ball',
    group: 'kit',
    name: '매치 볼 2개',
    blurb: '풋살 크기(4호) 저반발 볼. 구장 바닥에서 튀지 않습니다.',
    price: 45000,
    unit: '2개',
    badge: null,
    iconName: 'ball',
  },
  {
    id: 'training-markers',
    group: 'kit',
    name: '훈련 마커 20개',
    blurb: '쿼터별 진영·4점 구장 보정을 연습할 때 쓰는 원형 마커.',
    price: 18000,
    unit: '20개',
    badge: null,
    iconName: 'flag',
  },
  {
    id: 'gps-armband',
    group: 'gear',
    name: 'GPS 암밴드',
    blurb: '폰·워치를 팔에 붙여 기록하는 밴드. 히트맵이 손목 흔들림 없이 찍힙니다.',
    price: 22000,
    unit: '개',
    badge: '신상',
    iconName: 'activity',
  },
  {
    id: 'team-towel',
    group: 'gear',
    name: '팀 타월',
    blurb: 'JOKBAL.L 마크를 넣은 흡수 타월. 팀 이름 각인은 오픈 때 신청받습니다.',
    price: 15000,
    unit: '장',
    badge: null,
    iconName: 'sparkles',
  },
  {
    id: 'shoe-bag',
    group: 'gear',
    name: '슈즈 백',
    blurb: '풋살화·보호대를 한 번에. 통풍 구멍과 이름표가 있습니다.',
    price: 12000,
    unit: '개',
    badge: null,
    iconName: 'shield',
  },
];

/** 홈 카드에 먼저 보이는 개수 — 나머지는 '스토어 전체 보기'에서. */
export const STORE_HIGHLIGHTS = 3;

/** 원 단위 가격을 39,000원 형태로. 값이 없으면 '—'. */
export function formatPrice(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '—';
  return `${Math.round(number).toLocaleString('ko-KR')}원`;
}

/** 홈에 먼저 보여 줄 아이템(인기·신상 먼저, 그 다음 정의된 순서). */
export function storeHighlights(items = STORE_ITEMS, limit = STORE_HIGHLIGHTS) {
  const ranked = [...items].sort((a, b) => Number(Boolean(b.badge)) - Number(Boolean(a.badge)));
  return ranked.slice(0, Math.max(0, limit));
}

/**
 * 홈 첫 화면의 스토어 구역을 그릴지 — 정식 오픈(STORE_STATUS.open) 전에는 숨긴다.
 * 준비 중 카드 3장이 첫 화면을 차지하지 않게(web-0.20.7). `#/store` 시트는 그대로 열린다.
 */
export function homeStoreVisible(status = STORE_STATUS) {
  return Boolean(status?.open);
}

/** 그룹별로 묶은 진열대 — 전체 보기 시트가 쓴다. */
export function storeByGroup(items = STORE_ITEMS, groups = STORE_GROUPS) {
  return groups
    .map((group) => ({ ...group, items: items.filter((item) => item.group === group.id) }))
    .filter((group) => group.items.length > 0);
}
