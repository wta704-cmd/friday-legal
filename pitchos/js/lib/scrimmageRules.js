// 자체전 팀 규칙(같은 팀 묶기 · 다른 팀 분리) 로컬 저장 — web-0.25.0 (2026-12-29)
//
// 운영 DB 스키마를 바꾸지 않고, 이 기기의 저장소(localStorage)에 경기(matchId)별로 둔다.
//   · 다시 짜기(variant 변경)·팀 수 변경·시트를 닫았다 열어도 같은 경기의 규칙이 유지된다.
//   · 편성 결과(scrimmage_teams) 저장 경로는 기존 save_scrimmage_teams 그대로다.
//   · 운영진 전용 화면(createScrimmageBoard)만 읽고 쓴다 — 일반 팀원 화면에는 노출하지 않는다(0040).
import { lowestTierGroup, normalizeConstraints } from './scrimmage.js';

export const RULES_KEY_PREFIX = 'jokbal:scrimmageRules:';

/** 빈 규칙 — 아무것도 묶지 않고 나누지 않는다. */
export function emptyRules() {
  return { mustPair: [], mustSeparate: [] };
}

/** 경기별 localStorage 키: jokbal:scrimmageRules:<matchId> */
export function rulesKeyFor(matchId) {
  return `${RULES_KEY_PREFIX}${matchId || ''}`;
}

function kindField(kind) {
  return kind === 'pair' ? 'mustPair' : 'mustSeparate';
}

function cleanIds(ids) {
  if (!Array.isArray(ids)) return [];
  const seen = new Set();
  const out = [];
  for (const value of ids) {
    const id = String(value ?? '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function setKeyOf(ids) {
  return [...new Set(ids)].sort().join('|');
}

/** 저장소에서 읽은(또는 화면에서 만든) 규칙을 안전한 모양으로 정리한다. 1명 이하·중복 그룹은 버린다. */
export function sanitizeRules(raw) {
  const out = emptyRules();
  if (!raw || typeof raw !== 'object') return out;
  for (const field of ['mustPair', 'mustSeparate']) {
    const seen = new Set();
    for (const group of Array.isArray(raw[field]) ? raw[field] : []) {
      const ids = cleanIds(group);
      if (ids.length < 2) continue;
      const key = setKeyOf(ids);
      if (seen.has(key)) continue;
      seen.add(key);
      out[field].push(ids);
    }
  }
  return out;
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** 경기의 규칙을 읽는다. 저장소가 없거나 데이터가 깨졌으면 빈 규칙. */
export function loadScrimmageRules(matchId, storage = null) {
  const store = resolveStorage(storage);
  if (!store || !matchId) return emptyRules();
  try {
    const raw = store.getItem(rulesKeyFor(matchId));
    if (!raw) return emptyRules();
    return sanitizeRules(JSON.parse(raw));
  } catch {
    return emptyRules();
  }
}

/** 경기의 규칙을 저장한다. 규칙이 비면 키를 지운다(다음에 빈 규칙). */
export function saveScrimmageRules(matchId, rules, storage = null) {
  const store = resolveStorage(storage);
  if (!store || !matchId) return false;
  try {
    const clean = sanitizeRules(rules);
    if (!clean.mustPair.length && !clean.mustSeparate.length) store.removeItem(rulesKeyFor(matchId));
    else store.setItem(rulesKeyFor(matchId), JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

/** 지금 걸린 규칙 개수(묶기 + 분리) — '규칙' 버튼 배지에 쓴다. */
export function ruleCount(rules) {
  return (rules?.mustPair?.length || 0) + (rules?.mustSeparate?.length || 0);
}

/** 같은 인원 구성을 이미 규칙으로 걸어 두었는가(순서 무관). */
export function hasRuleGroup(rules, kind, ids) {
  const list = sanitizeRules(rules)[kindField(kind)];
  const key = setKeyOf(cleanIds(ids));
  if (key.split('|').length < 2) return false;
  return list.some((group) => setKeyOf(group) === key);
}

/** 규칙 그룹 하나 추가. 1명 이하면 넣지 않고, 같은 구성이 이미 있으면 중복으로 넣지 않는다. */
export function addRuleGroup(rules, kind, ids) {
  const base = sanitizeRules(rules);
  const group = cleanIds(ids);
  const field = kindField(kind);
  if (group.length < 2 || hasRuleGroup(base, kind, group)) return { rules: base, added: false };
  return { rules: { ...base, [field]: [...base[field], group] }, added: true };
}

/** 규칙 그룹 하나 삭제(그 탭의 순번). */
export function removeRuleGroup(rules, kind, index) {
  const base = sanitizeRules(rules);
  const field = kindField(kind);
  if (!Number.isInteger(index) || index < 0 || index >= base[field].length) return base;
  return { ...base, [field]: base[field].filter((_, i) => i !== index) };
}

/** 규칙을 지금 참석자·팀 수 기준으로 검사한다 — 화면이 새 규칙을 반영해도 되는지 볼 때 쓴다. */
export function validateRules(players, rules, { teamCount = 2 } = {}) {
  return normalizeConstraints(players || [], sanitizeRules(rules), { teamCount });
}

/**
 * 빠른 도우미 '하위 티어 3명 분리' — 참석자 중 가장 낮은 티어 3명을 분리 그룹에 추가한다.
 * 팀 수가 3일 때만 쓸 수 있고, 이미 같은 그룹이 있으면 중복으로 넣지 않는다.
 * @returns {{ ok:boolean, added:boolean, rules:Object, ids:string[], error:string|null, already:boolean }}
 */
export function quickSeparateLowest(rules, players, { teamCount = 2, size = 3 } = {}) {
  const base = sanitizeRules(rules);
  if (Number(teamCount) !== 3) {
    return { ok: false, added: false, rules: base, ids: [], error: '하위 티어 3명 분리는 3팀일 때만 쓸 수 있어요.', already: false };
  }
  const ids = lowestTierGroup(players, size);
  if (ids.length < size) {
    return { ok: false, added: false, rules: base, ids, error: `참석자가 ${size}명보다 적어 하위 티어 ${size}명을 고를 수 없어요.`, already: false };
  }
  if (hasRuleGroup(base, 'separate', ids)) {
    return { ok: false, added: false, rules: base, ids, error: `하위 티어 ${size}명 분리가 이미 있어요.`, already: true };
  }
  const next = addRuleGroup(base, 'separate', ids).rules;
  const check = validateRules(players, next, { teamCount });
  if (!check.ok) return { ok: false, added: false, rules: base, ids, error: check.error, already: false };
  return { ok: true, added: true, rules: next, ids, error: null, already: false };
}
