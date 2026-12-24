// 팀원 티어와 종목별(축구/풋살) 상세 포지션의 표시용 정의.
//
// 저장은 DB(team_members.tier / position_soccer / position_futsal)가 원본이고,
// 이 파일은 화면에 보여 줄 이름·설명과 파생 규칙만 담는다. 상세 포지션에서
// GK/DF/MF/FW를 파생하는 규칙은 0013 마이그레이션의 position_group()과 같아야 한다
// (라인업 자동 배분·전술판이 이 넓은 구분을 쓴다).

// 0036 — 1티어(최상위) ~ 6티어(루키). 값은 숫자 문자열 '1'..'6'이고 높은 티어부터다.
// (예전 'SS'·'S'·'A'·'B'·'C'·'rookie'는 0036 마이그레이션이 '1'..'6'으로 옮긴다.)
// 플랩식 등급명·실력 기준·색까지 tiers.js가 단일 출처다 — 여기서는 그대로 다시 내보낸다.
import { TIERS, tierOf, tierLabel, tierScore, tierMeta, UNKNOWN_TIER } from './tiers.js';

export { TIERS, tierOf, tierLabel, tierScore, tierMeta, UNKNOWN_TIER };

export const SOCCER_POSITIONS = [
  {
    code: 'GK',
    name: '골키퍼',
    line: '골키퍼',
    desc: '골대를 지키고 수비진을 지휘해요. 잡은 공은 킥·롱패스로 전개를 시작합니다.',
  },
  {
    code: 'CB',
    name: '센터백',
    line: '수비',
    desc: '상대 공격수를 직접 막는 중앙 수비수예요. 제공권과 커버로 골문을 지킵니다.',
  },
  {
    code: 'LB',
    name: '레프트백',
    line: '수비',
    desc: '왼쪽 측면 수비수예요. 수비를 마치면 올라가 크로스로 공격을 돕습니다.',
  },
  {
    code: 'RB',
    name: '라이트백',
    line: '수비',
    desc: '오른쪽 측면 수비수예요. 측면을 오르내리며 공수 전환을 만듭니다.',
  },
  {
    code: 'CDM',
    name: '수비형 미드필더',
    line: '중원',
    desc: '수비진 앞에서 상대 공격을 끊고, 빌드업의 첫 패스를 맡아요.',
  },
  {
    code: 'CM',
    name: '중앙 미드필더',
    line: '중원',
    desc: '공수 사이를 오가며 패스로 경기 흐름을 조율하는 중원의 중심이에요.',
  },
  {
    code: 'CAM',
    name: '공격형 미드필더',
    line: '중원',
    desc: '공격진 바로 뒤에서 패스와 움직임으로 득점 기회를 만들어요.',
  },
  {
    code: 'LW',
    name: '레프트윙',
    line: '공격',
    desc: '왼쪽 측면 공격수예요. 과감한 돌파와 컷백으로 수비를 흔듭니다.',
  },
  {
    code: 'RW',
    name: '라이트윙',
    line: '공격',
    desc: '오른쪽 측면 공격수예요. 빠른 돌파와 크로스로 기회를 만듭니다.',
  },
  {
    code: 'ST',
    name: '스트라이커',
    line: '공격',
    desc: '최전방에서 골을 넣는 역할이에요. 등을 지고 볼을 지켜 동료를 살립니다.',
  },
];

export const FUTSAL_POSITIONS = [
  {
    code: 'GK',
    name: '골레이로',
    line: '골키퍼',
    desc: '골대를 지키고, 잡은 공을 롱패스·스로인으로 빠르게 전개해요.',
  },
  {
    code: 'FIXO',
    name: '픽소',
    line: '수비',
    desc: '최후방 수비수예요. 빌드업의 시작점이고 수비 위치를 조율합니다.',
  },
  {
    code: 'ALA',
    name: '알라',
    line: '측면',
    desc: '좌우 측면을 오가며 돌파와 공수 전환을 연결하는 윙 역할이에요.',
  },
  {
    code: 'PIVO',
    name: '피보',
    line: '공격',
    desc: '최전방 타깃이에요. 등지고 볼을 지켜 연결하고 마무리를 맡습니다.',
  },
];

export const SPORTS = {
  soccer: { value: 'soccer', label: '축구', format: '11인제', positions: SOCCER_POSITIONS },
  futsal: { value: 'futsal', label: '풋살', format: '5인제', positions: FUTSAL_POSITIONS },
};

const GROUP = {
  soccer: { GK: 'GK', CB: 'DF', LB: 'DF', RB: 'DF', CDM: 'MF', CM: 'MF', CAM: 'MF', LW: 'FW', RW: 'FW', ST: 'FW' },
  futsal: { GK: 'GK', FIXO: 'DF', ALA: 'MF', PIVO: 'FW' },
};

export function normalizeMode(mode) {
  return mode === 'soccer' ? 'soccer' : 'futsal';
}

export function sportOf(mode) {
  return SPORTS[normalizeMode(mode)];
}

export function positionsFor(mode) {
  return sportOf(mode).positions;
}

/** 상세 포지션 코드 -> 표시 정보(코드/이름/라인/설명). 모르는 코드면 null. */
export function positionOf(mode, code) {
  if (!code) return null;
  const key = String(code).trim().toUpperCase();
  const list = positionsFor(mode);
  return list.find((position) => position.code === key) || null;
}

/** 팀 종목의 포지션을 우선 쓰고, 비어 있으면 다른 종목 포지션에서 가져온다. */
export function primaryPosition(member, mode) {
  const sport = normalizeMode(mode);
  const other = sport === 'soccer' ? 'futsal' : 'soccer';
  const first = member?.[`position_${sport}`] || null;
  if (first) return { mode: sport, code: first, meta: positionOf(sport, first) };
  const second = member?.[`position_${other}`] || null;
  if (second) return { mode: other, code: second, meta: positionOf(other, second) };
  return null;
}

/** 0013 position_group()과 같은 규칙: 상세 포지션 -> GK/DF/MF/FW. */
export function positionGroup(mode, code) {
  if (!code) return null;
  return GROUP[normalizeMode(mode)][String(code).trim().toUpperCase()] || null;
}

/** 저장할 때 DB가 파생하는 넓은 포지션(라인업 필터·전술판용)을 미리 계산한다. */
export function derivedGroup(mode, { soccer = null, futsal = null } = {}) {
  const sport = normalizeMode(mode);
  const own = sport === 'soccer' ? soccer : futsal;
  const rest = sport === 'soccer' ? futsal : soccer;
  return positionGroup(sport, own) || positionGroup(sport === 'soccer' ? 'futsal' : 'soccer', rest);
}
