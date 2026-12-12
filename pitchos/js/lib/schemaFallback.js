// 서버 스키마가 아직 준비되지 않은 상태에서도 앱이 깨지지 않게 하는 판정 helper.
//
// 구장 카탈로그(0020)는 `venues`/`venue_cards` 테이블과 10인자 `create_match`를
// 만든다. 이 마이그레이션이 아직 적용되지 않은 Supabase에서는
//   · `/venue_cards` · `/venue_notes` … → PGRST205 (테이블 없음)
//   · `create_match(...p_venue)`      → PGRST202 (함수 signature 없음)
//   · `matches.venue_id` PATCH        → PGRST204 (컬럼 없음)
// 이 돌아온다. 화면은 이 경우를 "치명적 오류"가 아니라 "아직 준비 안 됨"으로
// 다뤄야 한다 — 경기 만들기·투표·기록은 카탈로그 없이도 계속 써야 하기 때문이다.

function textOf(error) {
  return [error?.message, error?.details, error?.hint, error?.body?.message, error?.body?.details]
    .filter(Boolean)
    .join(' ');
}

/** 함수가 없다(PGRST202 · does not exist). 이름을 주면 그 함수만 검사한다. */
export function isMissingFunction(error, name = null) {
  const blob = textOf(error);
  if (error?.code !== 'PGRST202' && !/could not find the function|function .* does not exist/i.test(blob)) {
    return false;
  }
  return name ? blob.includes(name) : true;
}

/** 테이블·뷰가 없다(PGRST205 · relation does not exist). */
export function isMissingRelation(error, name = null) {
  const blob = textOf(error);
  if (error?.code !== 'PGRST205' && !/could not find the table|relation .* does not exist/i.test(blob)) {
    return false;
  }
  return name ? blob.includes(name) : true;
}

/** 컬럼이 없다(PGRST204 · column does not exist). */
export function isMissingColumn(error, name = null) {
  const blob = textOf(error);
  if (error?.code !== 'PGRST204' && !/column .* does not exist|could not find the .* column/i.test(blob)) {
    return false;
  }
  return name ? blob.includes(name) : true;
}

/** 구장 카탈로그(0020)가 아직 없는 상태인가 — 읽기·쓰기 모두. */
export function isVenueSchemaMissing(error) {
  return (
    isMissingFunction(error, 'find_or_create_venue') ||
    isMissingFunction(error, 'create_match') ||
    isMissingRelation(error, 'venue') ||
    isMissingColumn(error, 'venue_id')
  );
}

/**
 * 경기 만들기 RPC 본문. `withVenue=false`면 p_venue를 빼고 9인자 예전 호출로 보낸다
 * (0020 이전 Supabase에서도 경기 생성이 계속 동작하도록).
 */
export function createMatchBody(payload, { withVenue = true } = {}) {
  const body = {
    p_team: payload.teamId,
    p_kind: payload.kind,
    p_kickoff: payload.kickoff,
    p_pitch_name: payload.pitchName || null,
    p_indoor: payload.indoor === null || payload.indoor === undefined ? null : Boolean(payload.indoor),
    p_quarter_count: payload.quarterCount,
    p_quarter_minutes: payload.quarterMinutes,
    p_opponent: payload.opponent || null,
    p_match_type: payload.matchType || 'match',
  };
  if (withVenue) body.p_venue = payload.venueId || null;
  return body;
}
