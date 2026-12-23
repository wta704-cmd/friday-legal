// 엑셀(CSV) 명단 양식 받기 · 올리기 — 자체전 팀 짜기에 쓸 명단을 안전하게 읽는다.
//
// 왜 CSV인가
//   엑셀 파일(.xlsx·.xlsm)은 매크로·외부 링크·OLE 개체를 품을 수 있어 팀 단톡방에서
//   돌려 쓰는 파일로는 위험하다. 여기서는 서버에서 파일을 받지 않고 **브라우저가 직접
//   만든 순수 텍스트(UTF-8 BOM CSV)**를 내려 주고, 올릴 때도 브라우저 안에서 텍스트로만
//   읽는다. 파일은 어디에도 업로드되지 않는다(서버·스토리지 요청 없음).
//
// 보안 규칙(2026-12-15 정성민님 요청 "제출 시 보안 확실히, 다운로드 바이러스 없게")
//   1) 확장자 화이트리스트: .csv · .tsv · .txt 만. .xlsm·.xls·.exe·.js·.html 등은 거부.
//   2) 크기 1MB · 행 200개 상한.
//   3) 수식 인젝션 무력화: 셀이 =, +, -, @, 탭, CR로 시작하면 엑셀이 수식으로 해석한다.
//      접두사를 벗겨 낸 뒤 저장한다(그래서 "읽는 순간" 값이 수식이 되지 않는다).
//   4) 꺾쇠(<>) 제거 + escapeHtml 제공: 값이 어떤 경로로 마크업에 들어가도 태그가 되지 않는다.
//   5) 티어·포지션 화이트리스트 정규화: 모르는 값은 비우고 경고로 알린다.
//
// 이 파일은 DOM 없이 돈다(단위 테스트 대상). 다운로드 함수만 브라우저 객체를 인자로 받는다.

import { FUTSAL_POSITIONS, SOCCER_POSITIONS, normalizeMode, positionGroup } from './positions.js';

export const ROSTER_FILENAME = 'jokbal-roster-template.csv';
export const ROSTER_HEADER = ['이름', '티어', '포지션'];
export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_ROWS = 200;
export const MAX_NAME_LENGTH = 20;
export const ALLOWED_EXTENSIONS = ['csv', 'tsv', 'txt'];
export const BLOCKED_EXTENSIONS = [
  'xls',
  'xlsx',
  'xlsm',
  'xlsb',
  'xltm',
  'exe',
  'msi',
  'bat',
  'cmd',
  'com',
  'scr',
  'ps1',
  'vbs',
  'js',
  'mjs',
  'jar',
  'html',
  'htm',
  'svg',
  'zip',
  '7z',
  'rar',
  'docm',
  'pptm',
  'apk',
];

export const TEMPLATE_ROWS = [
  ['김민수', '2티어', 'FW'],
  ['이준호', '3티어', 'DF'],
  ['박지훈', '4티어', 'MF'],
  ['최유진', '6티어', 'GK'],
];

// ---------------------------------------------------------------------------
// 값 정리 — 수식 인젝션·마크업·제어문자
// ---------------------------------------------------------------------------

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const FORMULA_PREFIX = /^[\u0009\u000a\u000d\u0000-\u0020]*[=+\-@]/;

/** 엑셀이 수식으로 해석하는 접두사(=, +, -, @, 탭, CR)를 벗겨 낸다. */
export function stripFormula(value) {
  let text = String(value ?? '').replace(CONTROL_CHARS, '');
  for (let guard = 0; guard < 8 && FORMULA_PREFIX.test(text); guard += 1) {
    text = text.replace(FORMULA_PREFIX, '');
  }
  return text.trim();
}

/** HTML 특수문자 이스케이프 — 문자열을 마크업에 넣는 자리가 생겨도 태그가 되지 않게. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 셀 하나를 저장 가능한 이름으로 정리한다(수식 제거 · 꺾쇠 제거 · 길이 제한). */
export function sanitizeCell(value, { maxLength = MAX_NAME_LENGTH } = {}) {
  return stripFormula(value)
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

// ---------------------------------------------------------------------------
// 티어 · 포지션 화이트리스트
// ---------------------------------------------------------------------------

// 0036 — 티어는 1티어~6티어('1'..'6'). 예전 표기(SS·S·A·B·C·rookie)와 이름도 같은 번호로 받는다.
const TIER_ALIASES = new Map([
  ['1', '1'],
  ['1티어', '1'],
  ['1t', '1'],
  ['ss', '1'],
  ['신계', '1'],
  ['2', '2'],
  ['2티어', '2'],
  ['2t', '2'],
  ['s', '2'],
  ['에이스', '2'],
  ['3', '3'],
  ['3티어', '3'],
  ['3t', '3'],
  ['a', '3'],
  ['주전', '3'],
  ['4', '4'],
  ['4티어', '4'],
  ['4t', '4'],
  ['b', '4'],
  ['평균', '4'],
  ['5', '5'],
  ['5티어', '5'],
  ['5t', '5'],
  ['c', '5'],
  ['성장', '5'],
  ['성장 중', '5'],
  ['6', '6'],
  ['6티어', '6'],
  ['6t', '6'],
  ['rookie', '6'],
  ['루키', '6'],
  ['신인', '6'],
  ['r', '6'],
]);

export const TIER_VALUES = ['1', '2', '3', '4', '5', '6'];

/** 티어 문자열 → '1'~'6'. 모르는 값은 null(경고는 parseRoster가 남긴다). */
export function normalizeTier(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (!key) return null;
  return TIER_ALIASES.get(key) || null;
}

const BROAD_GROUPS = ['GK', 'DF', 'MF', 'FW'];
const BROAD_ALIASES = new Map([
  ['골키퍼', 'GK'],
  ['gk', 'GK'],
  ['수비', 'DF'],
  ['수비수', 'DF'],
  ['df', 'DF'],
  ['중원', 'MF'],
  ['미드필더', 'MF'],
  ['mf', 'MF'],
  ['측면', 'MF'],
  ['공격', 'FW'],
  ['공격수', 'FW'],
  ['fw', 'FW'],
]);

const POSITION_LOOKUP = new Map();

function addPosition(alias, entry) {
  const key = String(alias || '').trim().toUpperCase();
  if (!key) return;
  const existing = POSITION_LOOKUP.get(key);
  if (!existing) {
    POSITION_LOOKUP.set(key, entry);
    return;
  }
  // GK처럼 축구·풋살 양쪽에 있는 코드는 sport를 both로 넓힌다.
  if (existing.code && existing.code === entry.code && existing.sport !== entry.sport) {
    POSITION_LOOKUP.set(key, { ...existing, sport: 'both' });
  }
}

for (const position of SOCCER_POSITIONS) {
  const entry = { code: position.code, group: positionGroup('soccer', position.code), sport: 'soccer', broad: false };
  addPosition(position.code, entry);
  addPosition(position.name, entry);
}
for (const position of FUTSAL_POSITIONS) {
  const entry = { code: position.code, group: positionGroup('futsal', position.code), sport: 'futsal', broad: false };
  addPosition(position.code, entry);
  addPosition(position.name, entry);
}
for (const [alias, group] of BROAD_ALIASES) {
  addPosition(alias, { code: null, group, sport: null, broad: true });
}

/** 넓은 구분(GK/DF/MF/FW)일 때 종목별로 저장할 기본 상세 코드. */
export const BROAD_DEFAULT_CODE = {
  soccer: { GK: 'GK', DF: 'CB', MF: 'CM', FW: 'ST' },
  futsal: { GK: 'GK', DF: 'FIXO', MF: 'ALA', FW: 'PIVO' },
};

export const POSITION_CODES = [
  ...new Set([...SOCCER_POSITIONS.map((item) => item.code), ...FUTSAL_POSITIONS.map((item) => item.code)]),
];

/**
 * 포지션 문자열 → { code, group, sport, broad }. 모르는 값은 null.
 *   · 상세 코드(CB·CM·FIXO…)는 종목까지, 넓은 구분(GK·DF·MF·FW)은 group만 정한다.
 */
export function normalizePosition(value) {
  const key = String(value ?? '').trim().toUpperCase();
  if (!key) return null;
  const found = POSITION_LOOKUP.get(key);
  if (found) return { ...found };
  if (BROAD_GROUPS.includes(key)) return { code: null, group: key, sport: null, broad: true };
  return null;
}

/** 넓은 구분을 종목의 기본 상세 코드로. 예: DF + 풋살 → FIXO */
export function defaultPositionCode(group, mode = 'futsal') {
  const sport = normalizeMode(mode);
  return BROAD_DEFAULT_CODE[sport][group] || null;
}

// ---------------------------------------------------------------------------
// CSV 텍스트 다루기
// ---------------------------------------------------------------------------

/** 한 줄을 구분자로 나눈다. 따옴표(")로 감싼 칸 안의 구분자·줄바꿈은 값의 일부다. */
export function splitDelimitedLine(line, delimiter = ',') {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
      continue;
    }
    if (char === delimiter) {
      cells.push(cell);
      cell = '';
      continue;
    }
    cell += char;
  }
  cells.push(cell);
  return cells;
}

function countChar(line, char) {
  let total = 0;
  for (const item of line) if (item === char) total += 1;
  return total;
}

/** 첫 줄에서 구분자를 고른다 — 엑셀 한국어판에서 흔한 탭/세미콜론까지 본다. */
export function detectDelimiter(line) {
  const candidates = [',', '\t', ';'];
  let best = ',';
  let bestCount = 0;
  for (const candidate of candidates) {
    const total = countChar(line, candidate);
    if (total > bestCount) {
      best = candidate;
      bestCount = total;
    }
  }
  return bestCount > 0 ? best : ',';
}

const HEADER_ALIASES = {
  name: ['이름', '성명', '선수', '선수명', 'name', 'player'],
  tier: ['티어', '등급', '실력', 'tier', 'level'],
  position: ['포지션', '자리', '위치', 'position', 'pos'],
};

function headerIndexOf(cells) {
  const normalized = cells.map((cell) => stripFormula(cell).toLowerCase());
  const found = { name: -1, tier: -1, position: -1 };
  normalized.forEach((value, index) => {
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
      if (found[key] < 0 && aliases.includes(value)) found[key] = index;
    }
  });
  return found;
}

function nameKey(value) {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

// ---------------------------------------------------------------------------
// 양식 만들기 · 내려받기
// ---------------------------------------------------------------------------

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 양식 CSV 문자열(UTF-8 BOM 포함). 엑셀이 한글을 깨뜨리지 않는다. */
export function buildTemplateCsv() {
  const lines = [ROSTER_HEADER, ...TEMPLATE_ROWS].map((row) => row.map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * 양식을 브라우저에서 바로 내려받는다. 서버 요청이 없으므로 매크로·실행 파일이
 * 섞일 수 없고, 내려받는 파일은 우리가 만든 텍스트 한 장뿐이다.
 * @returns {{ ok: boolean, filename: string, size: number, reason?: string }}
 */
export function downloadRosterTemplate({
  document: doc = globalThis.document,
  url = globalThis.URL,
  BlobCtor = globalThis.Blob,
} = {}) {
  const csv = buildTemplateCsv();
  if (!doc || !url || typeof url.createObjectURL !== 'function' || typeof BlobCtor !== 'function') {
    return { ok: false, filename: ROSTER_FILENAME, size: csv.length, reason: '이 브라우저에서는 파일을 만들 수 없습니다.' };
  }
  const blob = new BlobCtor([csv], { type: 'text/csv;charset=utf-8' });
  const href = url.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = href;
  link.download = ROSTER_FILENAME;
  link.rel = 'noopener';
  link.style.display = 'none';
  doc.body.appendChild(link);
  link.click();
  link.remove();
  // iOS Safari가 내려받기를 시작할 시간을 조금 준다.
  setTimeout(() => url.revokeObjectURL?.(href), 4000);
  return { ok: true, filename: ROSTER_FILENAME, size: blob.size };
}

// ---------------------------------------------------------------------------
// 올리기 — 파일 검사 · 문자셋 · 파싱
// ---------------------------------------------------------------------------

/** 확장자·크기 검사. 통과하면 { ok: true, extension }. */
export function checkRosterFile(file) {
  if (!file) return { ok: false, code: 'missing', message: '파일을 선택하지 않았습니다.' };
  const name = String(file.name || '');
  const dot = name.lastIndexOf('.');
  const extension = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (!extension) {
    return { ok: false, code: 'no_extension', message: '확장자를 알 수 없는 파일입니다. 양식 받기로 내려받은 CSV를 올려 주세요.' };
  }
  if (BLOCKED_EXTENSIONS.includes(extension)) {
    return {
      ok: false,
      code: 'blocked',
      message: `.${extension} 파일은 받지 않습니다(매크로·실행 파일 차단). [양식 받기]로 내려받은 CSV로 올려 주세요.`,
    };
  }
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    return { ok: false, code: 'unsupported', message: `.${extension} 파일은 열 수 없습니다. .csv · .tsv · .txt만 됩니다.` };
  }
  const size = Number(file.size);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, code: 'empty', message: '빈 파일입니다. 명단을 채워 다시 올려 주세요.' };
  }
  if (size > MAX_FILE_BYTES) {
    return { ok: false, code: 'too_large', message: `파일이 너무 큽니다(최대 1MB). 지금 ${Math.ceil(size / 1024)}KB입니다.` };
  }
  return { ok: true, extension, size };
}

/** 바이트 → 문자열. UTF-8(BOM 포함) 우선, 실패하면 한국어 엑셀의 EUC-KR로 다시 읽는다. */
export function decodeRosterBytes(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view[0] === 0xff && view[1] === 0xfe) return new TextDecoder('utf-16le').decode(view.subarray(2));
  if (view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) return new TextDecoder('utf-8').decode(view.subarray(3));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(view);
  } catch {
    try {
      return new TextDecoder('euc-kr').decode(view);
    } catch {
      return new TextDecoder('utf-8').decode(view);
    }
  }
}

/** 파일을 읽어 parseRoster 결과를 돌려준다. 실패는 Error(사용자에게 그대로 보여 줄 문장). */
export async function readRosterFile(file) {
  const check = checkRosterFile(file);
  if (!check.ok) throw new Error(check.message);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return parseRoster(decodeRosterBytes(bytes));
}

/**
 * CSV 텍스트 → 명단 행.
 * @returns {{
 *   rows: Array, players: Array, warnings: Array, errors: Array,
 *   delimiter: string, headerFound: boolean, rowCount: number,
 *   validCount: number, warningCount: number, errorCount: number, truncated: boolean
 * }}
 */
export function parseRoster(text, { maxRows = MAX_ROWS } = {}) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const warnings = [];
  const errors = [];
  const lines = source.split(/\r\n|\n|\r/);
  const firstIndex = lines.findIndex((line) => line.trim() !== '');
  if (firstIndex < 0) {
    return emptyResult(',', false, [{ line: 0, message: '내용이 없습니다. [양식 받기]로 받은 파일에 명단을 채워 주세요.' }]);
  }
  const delimiter = detectDelimiter(lines[firstIndex]);
  const header = headerIndexOf(splitDelimitedLine(lines[firstIndex], delimiter));
  const headerFound = header.name >= 0 || header.tier >= 0 || header.position >= 0;
  const columns = {
    name: header.name >= 0 ? header.name : 0,
    tier: header.tier >= 0 ? header.tier : 1,
    position: header.position >= 0 ? header.position : 2,
  };
  if (headerFound) {
    if (header.tier < 0) warnings.push({ line: 1, message: '티어 열을 찾지 못해 두 번째 칸을 티어로 읽었습니다.' });
    if (header.position < 0) warnings.push({ line: 1, message: '포지션 열을 찾지 못해 세 번째 칸을 포지션으로 읽었습니다.' });
  } else {
    warnings.push({ line: 1, message: '머리글(이름·티어·포지션)이 없어 첫 줄부터 이름·티어·포지션 순서로 읽었습니다.' });
  }

  const rows = [];
  const seen = new Map();
  let truncated = false;
  const start = firstIndex + (headerFound ? 1 : 0);

  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') continue;
    if (rows.length >= maxRows) {
      truncated = true;
      errors.push({ line: index + 1, message: `명단은 한 번에 ${maxRows}명까지입니다. ${maxRows}명까지만 읽었습니다.` });
      break;
    }
    const cells = splitDelimitedLine(line, delimiter);
    const rawName = cells[columns.name] ?? '';
    const rawTier = cells[columns.tier] ?? '';
    const rawPosition = cells[columns.position] ?? '';
    if (!stripFormula(rawName) && !stripFormula(rawTier) && !stripFormula(rawPosition)) continue;

    const row = {
      line: index + 1,
      name: sanitizeCell(rawName),
      tier: null,
      position: null,
      code: null,
      group: '—',
      sport: null,
      warnings: [],
      errors: [],
    };

    if (!row.name) {
      row.errors.push('이름이 비어 있습니다.');
    } else {
      const key = nameKey(row.name);
      if (seen.has(key)) {
        row.warnings.push(`${seen.get(key)}행에 같은 이름이 있습니다. 동명이인이면 이름 뒤에 구분을 붙여 주세요.`);
      } else {
        seen.set(key, row.line);
      }
    }

    if (stripFormula(rawTier)) {
      row.tier = normalizeTier(rawTier);
      if (!row.tier) row.warnings.push(`티어 "${sanitizeCell(rawTier, { maxLength: 8 })}"를 알 수 없어 미지정으로 둡니다.`);
    }

    if (stripFormula(rawPosition)) {
      const position = normalizePosition(rawPosition);
      if (!position) {
        row.warnings.push(
          `포지션 "${sanitizeCell(rawPosition, { maxLength: 10 })}"을 알 수 없어 비웁니다(${POSITION_CODES.join('·')} 또는 GK·DF·MF·FW).`,
        );
      } else {
        row.position = position;
        row.code = position.code;
        row.group = position.group || '—';
        row.sport = position.sport;
      }
    }

    for (const message of row.warnings) warnings.push({ line: row.line, message });
    for (const message of row.errors) errors.push({ line: row.line, message });
    rows.push(row);
  }

  if (!rows.length && !errors.length) {
    errors.push({ line: 0, message: '읽을 수 있는 명단 행이 없습니다. [양식 받기]로 받은 파일을 채워 주세요.' });
  }

  const players = rows
    .filter((row) => row.errors.length === 0)
    .map((row) => ({
      name: row.name,
      tier: row.tier,
      code: row.code,
      group: row.group,
      sport: row.sport,
    }));

  return {
    rows,
    players,
    warnings,
    errors,
    delimiter,
    headerFound,
    rowCount: rows.length,
    validCount: players.length,
    warningCount: warnings.length,
    errorCount: errors.length,
    truncated,
  };
}

function emptyResult(delimiter, headerFound, errors) {
  return {
    rows: [],
    players: [],
    warnings: [],
    errors,
    delimiter,
    headerFound,
    rowCount: 0,
    validCount: 0,
    warningCount: 0,
    errorCount: errors.length,
    truncated: false,
  };
}

// ---------------------------------------------------------------------------
// 요약 · 팀원 반영 계획
// ---------------------------------------------------------------------------

/** 미리보기 머리에 쓰는 숫자: 인원 · 티어 분포 · 포지션 분포. */
export function summarizeRoster(parsed) {
  const tiers = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, none: 0 };
  const groups = { GK: 0, DF: 0, MF: 0, FW: 0, none: 0 };
  for (const row of parsed?.rows || []) {
    if (row.errors.length) continue;
    if (row.tier && Object.prototype.hasOwnProperty.call(tiers, row.tier)) tiers[row.tier] += 1;
    else tiers.none += 1;
    if (row.group && groups[row.group] !== undefined) groups[row.group] += 1;
    else groups.none += 1;
  }
  return { total: parsed?.validCount || 0, tiers, groups, warnings: parsed?.warningCount || 0, errors: parsed?.errorCount || 0 };
}

/** 티어·포지션을 팀원 정보에 반영할 계획(서버 호출은 화면이 한다). */
export function planRosterUpdates(parsed, members, { mode = 'futsal' } = {}) {
  const sport = normalizeMode(mode);
  const byName = new Map();
  for (const member of members || []) {
    const key = nameKey(member?.display_name);
    if (!key) continue;
    // 같은 이름이 둘이면 자동 반영하지 않는다(엉뚱한 사람 티어를 바꾸지 않게).
    byName.set(key, byName.has(key) ? null : member);
  }

  const updates = [];
  const mercenaries = [];
  for (const row of parsed?.rows || []) {
    if (row.errors.length) continue;
    const member = byName.get(nameKey(row.name)) || null;
    if (!member) {
      mercenaries.push({ name: row.name, tier: row.tier, group: row.group, code: row.code });
      continue;
    }
    const before = {
      tier: member.tier || null,
      soccer: member.position_soccer || null,
      futsal: member.position_futsal || null,
    };
    const next = { tier: row.tier || before.tier, soccer: before.soccer, futsal: before.futsal };
    const changes = [];
    if (row.tier && String(row.tier).toLowerCase() !== String(before.tier || '').toLowerCase()) {
      changes.push(`티어 ${before.tier || '미지정'} → ${row.tier}`);
    }
    if (row.position) {
      if (row.position.sport === 'soccer') next.soccer = row.position.code;
      else if (row.position.sport === 'futsal') next.futsal = row.position.code;
      else next[sport] = defaultPositionCode(row.group, sport);
      if (next.soccer !== before.soccer) changes.push(`축구 포지션 ${before.soccer || '—'} → ${next.soccer || '—'}`);
      if (next.futsal !== before.futsal) changes.push(`풋살 포지션 ${before.futsal || '—'} → ${next.futsal || '—'}`);
    }
    updates.push({
      user_id: member.user_id,
      display_name: member.display_name,
      name: row.name,
      tier: next.tier,
      soccer: next.soccer,
      futsal: next.futsal,
      before,
      group: row.group !== '—' ? row.group : groupOfMember(member, sport),
      changed: changes.length > 0,
      changes,
    });
  }
  return {
    updates,
    mercenaries,
    matchedCount: updates.length,
    changedCount: updates.filter((item) => item.changed).length,
    mercenaryCount: mercenaries.length,
  };
}

function groupOfMember(member, sport) {
  const own = sport === 'soccer' ? member.position_soccer : member.position_futsal;
  const other = sport === 'soccer' ? member.position_futsal : member.position_soccer;
  return (
    positionGroup(sport, own) ||
    positionGroup(sport === 'soccer' ? 'futsal' : 'soccer', other) ||
    '—'
  );
}

/**
 * 자동 팀 짜기 입력으로 바꾼다.
 *   · 팀원과 이름이 맞은 행은 그 사람(user_id)으로, 못 맞춘 행은 용병(guest)으로 들어간다.
 *   · statusOf(userId)로 그 경기 참석 상태(going/late/…)를 붙인다 — 저장 가능 여부 판단용.
 */
export function buildScrimmageRoster(plan, { statusOf = () => null } = {}) {
  const players = [];
  for (const update of plan.updates) {
    players.push({
      user_id: update.user_id,
      name: update.display_name || update.name,
      tier: update.tier,
      position: update.group,
      guest: false,
      status: statusOf(update.user_id) || 'none',
    });
  }
  plan.mercenaries.forEach((mercenary, index) => {
    players.push({
      user_id: `guest:${index + 1}`,
      name: mercenary.name,
      tier: mercenary.tier,
      position: mercenary.group,
      guest: true,
      status: 'guest',
    });
  });
  return players;
}
