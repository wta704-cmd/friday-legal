// 카카오뱅크 모임통장 거래내역(CSV) 파서 · 팀원 자동 매칭 · 회비 현황 계산.
//
// 명단(rosterImport.js)과 같은 보안 원칙을 쓴다:
//   · .csv/.tsv/.txt만(1MB·500행), .xlsm·.exe·.js·.html 등은 거부
//   · 파일은 서버로 올리지 않고 브라우저 안에서만 텍스트로 읽는다(UTF-8 → EUC-KR 폴백)
//   · 셀의 수식 인젝션(=, +, -, @, 탭, CR) 접두사를 벗기고 꺾쇠를 제거한다
//   · 입금자명·적요는 화면에서 텍스트 노드로만 그린다
//
// 카뱅 앱의 [거래내역 내려받기]는 화면·버전에 따라 머리글이 다르다. 그래서 열 이름을
// 유연하게 찾는다: 거래일시/일시/거래일, 구분/입출금, 거래금액/입금액/출금액,
// 거래후잔액/잔액, 보낸분/받는분·거래내용·적요. 모르는 열은 무시한다.

import { BLOCKED_EXTENSIONS } from './rosterImport.js';

export const DUES_ALLOWED_EXTENSIONS = ['csv', 'tsv', 'txt'];
export const DUES_MAX_FILE_BYTES = 1024 * 1024;
export const DUES_MAX_ROWS = 500;

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const FORMULA_PREFIX = /^[\u0009\u000a\u000d\u0000-\u0020]*[=+\-@]/;

/** 엑셀이 수식으로 해석하는 접두사를 벗겨 낸다(다시 쓰지 않도록 여기서 한 번만). */
export function stripFormula(value) {
  let text = String(value ?? '').replace(CONTROL_CHARS, '');
  for (let guard = 0; guard < 8 && FORMULA_PREFIX.test(text); guard += 1) {
    text = text.replace(FORMULA_PREFIX, '');
  }
  return text.trim();
}

/** 셀 하나 → 저장할 문자열(수식 제거 · 꺾쇠 제거 · 길이 제한). */
export function cleanCell(value, maxLength = 60) {
  return stripFormula(value)
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/** HTML 이스케이프 — 문자열을 마크업에 넣는 자리가 생겨도 태그가 되지 않게. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------------------------------------------------------------------------
// 파일 검사 · 문자셋
// ---------------------------------------------------------------------------

/** 확장자·크기 검사. 통과하면 { ok: true, extension, size }. */
export function checkDuesFile(file) {
  if (!file) return { ok: false, code: 'missing', message: '파일을 선택하지 않았습니다.' };
  const name = String(file.name || '');
  const dot = name.lastIndexOf('.');
  const extension = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (!extension) {
    return { ok: false, code: 'no_extension', message: '확장자를 알 수 없는 파일입니다. 카뱅 앱에서 내려받은 CSV를 올려 주세요.' };
  }
  if (BLOCKED_EXTENSIONS.includes(extension)) {
    return {
      ok: false,
      code: 'blocked',
      message: `.${extension} 파일은 받지 않습니다(매크로·실행 파일 차단). 카뱅 앱의 [거래내역 내려받기]로 받은 CSV를 올려 주세요.`,
    };
  }
  if (!DUES_ALLOWED_EXTENSIONS.includes(extension)) {
    return { ok: false, code: 'unsupported', message: `.${extension} 파일은 열 수 없습니다. .csv · .tsv · .txt만 됩니다.` };
  }
  const size = Number(file.size);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, code: 'empty', message: '빈 파일입니다. 거래내역을 내려받아 다시 올려 주세요.' };
  }
  if (size > DUES_MAX_FILE_BYTES) {
    return { ok: false, code: 'too_large', message: `파일이 너무 큽니다(최대 1MB). 지금 ${Math.ceil(size / 1024)}KB입니다.` };
  }
  return { ok: true, extension, size };
}

/** 바이트 → 문자열. UTF-8(BOM 포함) 우선, 실패하면 한국어 엑셀의 EUC-KR. */
export function decodeDuesBytes(bytes) {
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

/** 파일을 읽어 parseDuesCsv 결과를 돌려준다. 실패는 Error(사용자에게 그대로 보여 줄 문장). */
export async function readDuesFile(file) {
  const check = checkDuesFile(file);
  if (!check.ok) throw new Error(check.message);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return parseDuesCsv(decodeDuesBytes(bytes));
}

// ---------------------------------------------------------------------------
// CSV 읽기
// ---------------------------------------------------------------------------

/** 한 줄을 구분자로 나눈다. 따옴표(")로 감싼 칸 안의 구분자·줄바꿈은 값의 일부다. */
export function splitDuesLine(line, delimiter = ',') {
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

export function detectDuesDelimiter(line) {
  let best = ',';
  let bestCount = 0;
  for (const candidate of [',', '\t', ';']) {
    const total = countChar(line, candidate);
    if (total > bestCount) {
      best = candidate;
      bestCount = total;
    }
  }
  return bestCount > 0 ? best : ',';
}

const HEADER_ALIASES = {
  date: ['거래일시', '거래일자', '거래일', '일시', '날짜', 'date', 'datetime'],
  kind: ['구분', '입출금', '입출금구분', '거래구분', '종류', 'type'],
  amount: ['거래금액', '금액', '거래액', 'amount'],
  deposit: ['입금액', '입금', '받은금액', '받은금'],
  withdraw: ['출금액', '출금', '보낸금액', '보낸금'],
  balance: ['거래후잔액', '잔액', '거래후 잔액', 'balance', '잔액(원)'],
  counterparty: ['보낸분/받는분', '받는분/보낸분', '보낸분', '받는분', '거래상대', '상대', 'counterparty'],
  memo: ['거래내용', '적요', '내용', '메모', 'memo', 'description'],
};

function headerIndexOf(cells) {
  const normalized = cells.map((cell) => stripFormula(cell).replace(/\s+/g, '').toLowerCase());
  const found = {};
  normalized.forEach((value, index) => {
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
      if (found[key] === undefined && aliases.some((alias) => alias.replace(/\s+/g, '').toLowerCase() === value)) {
        found[key] = index;
      }
    }
  });
  return found;
}

/** '1,234,000원' · '-12,000' · '(12,000)' → 1234000 / -12000. 숫자가 없으면 null. */
export function parseAmount(value) {
  // 부호는 stripFormula가 지우므로(수식 인젝션 방어) 원문에서 먼저 읽는다.
  const raw = String(value ?? '').replace(CONTROL_CHARS, '').trim();
  const negative = /^\(.*\)$/.test(raw) || raw.includes('-');
  const text = stripFormula(value);
  if (!text) return null;
  const digits = text.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const amount = Number(digits);
  if (!Number.isFinite(amount)) return null;
  return negative ? -amount : amount;
}

/** '2026-12-01 13:22:10' · '2026.12.01' · '2026/12/01 13:22' · '20261201' → { date, time }. */
export function parseDuesDate(value) {
  const text = stripFormula(value);
  if (!text) return null;
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (compact) return { date: `${compact[1]}-${compact[2]}-${compact[3]}`, time: null };
  const matched = /(\d{4})[.\-/년\s]*(\d{1,2})[.\-/월\s]*(\d{1,2})/.exec(text);
  if (!matched) return null;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const time = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text);
  return {
    date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    time: time ? `${String(Number(time[1])).padStart(2, '0')}:${time[2]}` : null,
  };
}

/** 'YYYY-MM-DD' → 그 달 1일 'YYYY-MM-01'. */
export function monthStart(date) {
  const text = String(date || '');
  const matched = /^(\d{4})-(\d{2})/.exec(text);
  return matched ? `${matched[1]}-${matched[2]}-01` : null;
}

/** 지금 달(팀 시간대 Asia/Seoul) 'YYYY-MM-01'. */
export function currentMonthStart(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function kindFromText(value) {
  const text = stripFormula(value);
  if (!text) return null;
  if (/출금|지출|보냄|이체출금/.test(text)) return 'expense';
  if (/입금|수입|받음|이체입금/.test(text)) return 'income';
  return null;
}

/**
 * 거래내역 CSV 텍스트 → 회비 항목.
 * @returns {{entries:Array, warnings:Array, errors:Array, rowCount:number, validCount:number,
 *   incomeCount:number, expenseCount:number, delimiter:string, headerFound:boolean, truncated:boolean}}
 */
export function parseDuesCsv(text, { maxRows = DUES_MAX_ROWS } = {}) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const warnings = [];
  const errors = [];
  const lines = source.split(/\r\n|\n|\r/);
  const firstIndex = lines.findIndex((line) => line.trim() !== '');
  if (firstIndex < 0) {
    return emptyDuesResult(',', false, [{ line: 0, message: '내용이 없습니다. 카뱅 앱에서 거래내역을 내려받아 올려 주세요.' }]);
  }
  const delimiter = detectDuesDelimiter(lines[firstIndex]);
  const header = headerIndexOf(splitDuesLine(lines[firstIndex], delimiter));
  const headerFound = header.date !== undefined;
  if (!headerFound) {
    return emptyDuesResult(delimiter, false, [
      { line: 1, message: '머리글에서 거래일시(또는 일시·거래일) 열을 찾지 못했습니다. 카뱅 거래내역 CSV인지 확인해 주세요.' },
    ]);
  }
  if (header.amount === undefined && header.deposit === undefined && header.withdraw === undefined) {
    return emptyDuesResult(delimiter, true, [
      { line: 1, message: '금액 열(거래금액·입금액·출금액)을 찾지 못했습니다. 카뱅 거래내역 CSV인지 확인해 주세요.' },
    ]);
  }

  const entries = [];
  let truncated = false;
  for (let index = firstIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') continue;
    if (entries.length >= maxRows) {
      truncated = true;
      errors.push({ line: index + 1, message: `거래내역은 한 번에 ${maxRows}건까지입니다. ${maxRows}건까지만 읽었습니다.` });
      break;
    }
    const cells = splitDuesLine(line, delimiter);
    const cell = (key) => (header[key] === undefined ? '' : cells[header[key]] ?? '');
    const parsedDate = parseDuesDate(cell('date'));
    const row = {
      line: index + 1,
      date: parsedDate?.date || null,
      time: parsedDate?.time || null,
      kind: null,
      amount: 0,
      balanceAfter: null,
      counterparty: cleanCell(cell('counterparty')),
      memo: cleanCell(cell('memo')),
      warnings: [],
      errors: [],
    };

    const deposit = parseAmount(cell('deposit'));
    const withdraw = parseAmount(cell('withdraw'));
    const total = parseAmount(cell('amount'));
    if (deposit && deposit > 0) {
      row.kind = 'income';
      row.amount = deposit;
    } else if (withdraw && withdraw > 0) {
      row.kind = 'expense';
      row.amount = withdraw;
    } else if (total !== null) {
      const byText = kindFromText(cell('kind'));
      row.kind = byText || (total < 0 ? 'expense' : 'income');
      row.amount = Math.abs(total);
    }

    const balance = parseAmount(cell('balance'));
    if (balance !== null) row.balanceAfter = balance;

    if (!parsedDate) row.errors.push('거래일시를 읽지 못했습니다.');
    if (!row.amount) row.errors.push('금액을 읽지 못했습니다.');
    else if (!row.kind) row.errors.push('입금/출금을 가르지 못했습니다.');
    if (!row.counterparty && row.memo) row.counterparty = row.memo;

    for (const message of row.warnings) warnings.push({ line: row.line, message });
    for (const message of row.errors) errors.push({ line: row.line, message });
    if (!row.errors.length) entries.push(row);
  }

  if (!entries.length && !errors.length) {
    errors.push({ line: 0, message: '읽을 수 있는 거래가 없습니다. 카뱅 거래내역 CSV인지 확인해 주세요.' });
  }

  return {
    entries,
    warnings,
    errors,
    rowCount: entries.length + errors.length,
    validCount: entries.length,
    incomeCount: entries.filter((entry) => entry.kind === 'income').length,
    expenseCount: entries.filter((entry) => entry.kind === 'expense').length,
    delimiter,
    headerFound,
    truncated,
  };
}

function emptyDuesResult(delimiter, headerFound, errors) {
  return {
    entries: [],
    warnings: [],
    errors,
    rowCount: 0,
    validCount: 0,
    incomeCount: 0,
    expenseCount: 0,
    delimiter,
    headerFound,
    truncated: false,
  };
}

// ---------------------------------------------------------------------------
// 팀원 매칭
// ---------------------------------------------------------------------------

/** 이름 비교용 정규화: 공백·기호를 지우고 소문자로. */
export function normalizeName(value) {
  return String(value ?? '')
    .replace(/[\s()[\].·,/_\-]/g, '')
    .replace(/(님|회비|입금|이체)$/g, '')
    .toLowerCase();
}

/**
 * 입금자명과 팀원 이름이 같은 사람인지.
 *   · 완전히 같으면 참
 *   · 한쪽이 다른 쪽을 포함하면 참(입금자명이 '김민수' / 팀원 '김민수A' 같은 경우, 2글자 이상일 때)
 *   · 은행이 가운데를 가린 '김*수'는 같은 자리 글자만 비교한다
 */
export function isSameName(counterparty, displayName) {
  const left = normalizeName(counterparty);
  const right = normalizeName(displayName);
  if (!left || !right) return false;
  if (left === right) return true;
  if (left.includes('*')) {
    if (left.length !== right.length) return false;
    return [...left].every((char, index) => char === '*' || char === right[index]);
  }
  if (right.length >= 2 && left.includes(right)) return true;
  if (left.length >= 2 && right.includes(left)) return true;
  return false;
}

/** 이름이 같은 팀원을 찾는다(여럿이면 null — 잘못 연결하지 않게). */
export function findMemberByName(counterparty, members) {
  const matches = (members || []).filter((member) => isSameName(counterparty, member.display_name));
  return matches.length === 1 ? matches[0] : null;
}

/**
 * 거래내역에 팀원을 연결하고, 월 회비 기준으로 납부 상태를 가른다.
 * @returns {{items:Array, unmatched:Array, byMember:Map, month:string}}
 */
export function matchDuesToMembers(entries, members, { month = null, monthlyAmount = null } = {}) {
  const items = [];
  const unmatched = [];
  const byMember = new Map();
  for (const member of members || []) byMember.set(member.user_id, { member, paid: 0, entries: [] });

  for (const entry of entries || []) {
    const item = { ...entry, matchedUserId: entry.matched_user_id || null, matchedMember: null, status: 'none' };
    if (entry.kind === 'income') {
      const counterparty = entry.counterparty_name ?? entry.counterparty ?? '';
      const member = entry.matched_user_id
        ? (members || []).find((row) => row.user_id === entry.matched_user_id) || null
        : findMemberByName(counterparty, members);
      if (member) {
        item.matchedUserId = member.user_id;
        item.matchedMember = member;
        const bucket = byMember.get(member.user_id);
        if (bucket) {
          bucket.paid += Number(entry.amount) || 0;
          bucket.entries.push(entry);
        }
        item.status = 'matched';
      } else {
        item.status = 'review';
        if (!month || monthStart(entry.entry_date ?? entry.date) === month) unmatched.push(item);
      }
    }
    items.push(item);
  }

  const statuses = [];
  for (const [userId, bucket] of byMember.entries()) {
    const paid = bucket.paid;
    let status = 'unpaid';
    if (monthlyAmount && monthlyAmount > 0) {
      if (paid >= monthlyAmount) status = 'paid';
      else if (paid > 0) status = 'partial';
    } else if (paid > 0) {
      status = 'paid';
    }
    statuses.push({ userId, member: bucket.member, paid, status, count: bucket.entries.length });
  }

  return { items, unmatched, byMember, statuses };
}

/**
 * 이번 달 요약: 잔액 · 입금/지출 · 납부율 · 팀원별 상태.
 * @param {Array} entries team_dues_entries 행
 */
export function duesSummary(entries, { members = [], monthlyAmount = null, month = currentMonthStart() } = {}) {
  const rows = (entries || []).slice().sort(compareEntries);
  const latest = rows.length ? rows[0] : null;
  let balance = latest?.balance_after ?? null;
  if (balance === null) {
    balance = rows.reduce((sum, entry) => sum + (entry.kind === 'income' ? entry.amount : -entry.amount), 0);
  }
  const monthRows = rows.filter((entry) => monthStart(entry.entry_date) === month);
  const income = monthRows.filter((entry) => entry.kind === 'income').reduce((sum, entry) => sum + entry.amount, 0);
  const expense = monthRows.filter((entry) => entry.kind === 'expense').reduce((sum, entry) => sum + entry.amount, 0);

  const matchedMonth = matchDuesToMembers(monthRows, members, { month, monthlyAmount });
  const statuses = matchedMonth.statuses;
  const paidCount = statuses.filter((row) => row.status === 'paid').length;
  const partialCount = statuses.filter((row) => row.status === 'partial').length;
  return {
    month,
    monthlyAmount,
    balance,
    income,
    expense,
    paidCount,
    partialCount,
    memberCount: statuses.length,
    rate: statuses.length ? Math.round((paidCount / statuses.length) * 100) : 0,
    statuses,
    unmatched: matchedMonth.unmatched,
    monthRows,
  };
}

/** 날짜·시각·생성 순 최신 우선. */
export function compareEntries(first, second) {
  const left = `${first.entry_date || ''} ${first.entry_time || '00:00'} ${first.created_at || ''}`;
  const right = `${second.entry_date || ''} ${second.entry_time || '00:00'} ${second.created_at || ''}`;
  return left < right ? 1 : left > right ? -1 : 0;
}

/** 같은 거래를 두 번 저장하지 않기 위한 키. */
export function entryKey(entry) {
  const date = entry.entry_date || entry.date || '';
  const kind = entry.kind || '';
  const amount = entry.amount || 0;
  const counterparty = normalizeName(entry.counterparty_name || entry.counterparty || '');
  const memo = normalizeName(entry.memo || '');
  return `${date}|${kind}|${amount}|${counterparty}|${memo}`.slice(0, 180);
}

/** 이미 저장된 항목과 겹치는 거래를 걸러 낸다. */
export function filterDuplicates(entries, existing) {
  const seen = new Set((existing || []).map((entry) => entry.external_key || entryKey(entry)));
  const fresh = [];
  const duplicates = [];
  for (const entry of entries || []) {
    const key = entry.external_key || entryKey(entry);
    if (seen.has(key)) {
      duplicates.push(entry);
      continue;
    }
    seen.add(key);
    fresh.push(entry);
  }
  return { fresh, duplicates };
}

/** 파서 결과 → team_dues_entries insert 행. */
export function buildDuesRows(teamId, entries, { createdBy = null, source = 'csv' } = {}) {
  return (entries || []).map((entry) => ({
    team_id: teamId,
    entry_date: entry.entry_date || entry.date,
    entry_time: entry.entry_time || entry.time || null,
    kind: entry.kind,
    amount: Math.abs(Number(entry.amount) || 0),
    balance_after: entry.balance_after ?? entry.balanceAfter ?? null,
    counterparty_name: entry.counterparty_name ?? entry.counterparty ?? null,
    memo: entry.memo || null,
    matched_user_id: entry.matched_user_id ?? entry.matchedUserId ?? null,
    billing_month: monthStart(entry.entry_date || entry.date),
    source,
    external_key: entry.external_key || entryKey(entry),
    created_by: createdBy,
  }));
}
