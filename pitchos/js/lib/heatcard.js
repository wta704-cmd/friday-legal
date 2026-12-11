// 히트맵 공유 카드 — 기록 화면의 캔버스 히트맵을 1080×1350(4:5) SNS 카드로 다시 그린다.
//
// 같은 히트맵 그리드를 `renderHeatmap`에 한 번 더 넘겨 카드 안 피치로 쓰고,
// 그 위에 경기 이름·날짜·핵심 수치·한 줄 인사이트를 얹는다. 좌표 원본은 여전히
// 기기 밖으로 나가지 않는다(카드에는 히트맵 밀도만 그려진다).

import { renderHeatmap, heatmapZoneSummary } from './heatmap.js';

export const CARD_SIZE = { width: 1080, height: 1350 };

const FONT =
  "'Pretendard Variable', Pretendard, -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";

/** 파일명에 쓰는 안전한 문자열: 공백은 -로, 금지 문자는 뺀다. */
export function shareCardFileName({ title = '', date = '' } = {}) {
  const clean = (value) =>
    String(value || '')
      .replace(/[\\/:*?"<>|]+/g, '')
      .trim()
      .replace(/\s+/g, '-');
  const parts = ['JOKBAL-히트맵', clean(title), clean(date)].filter(Boolean);
  return `${parts.join('-')}.png`;
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * 공유 카드를 그린다. 브라우저(Canvas 2D)에서만 동작한다.
 * @param {HTMLCanvasElement} canvas
 * @param {{
 *   grid: object|null,
 *   title?: string,
 *   subtitle?: string,
 *   label?: string,
 *   stats?: Array<{label:string, value:string, unit?:string}>,
 *   insight?: string,
 * }} input
 * @returns {boolean} 카드를 그렸는지
 */
export function renderHeatShareCard(canvas, { grid = null, title = '경기 기록', subtitle = '', label = '', stats = [], insight = '' } = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const W = CARD_SIZE.width;
  const H = CARD_SIZE.height;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // 상단 브랜드
  const pad = 72;
  ctx.fillStyle = '#171b21';
  ctx.font = `800 42px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('JOKBAL', pad, pad + 34);
  const brandWidth = ctx.measureText('JOKBAL').width;
  ctx.fillStyle = '#76fd0f';
  ctx.beginPath();
  ctx.arc(pad + brandWidth + 10, pad + 26, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8b95a1';
  ctx.font = `600 28px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText('히트맵 카드', W - pad, pad + 32);
  ctx.textAlign = 'left';

  // 제목·부제
  ctx.fillStyle = '#171b21';
  ctx.font = `700 62px ${FONT}`;
  ctx.fillText(clipText(ctx, title, W - pad * 2), pad, pad + 148);
  if (subtitle) {
    ctx.fillStyle = '#6b7684';
    ctx.font = `500 34px ${FONT}`;
    ctx.fillText(clipText(ctx, subtitle, W - pad * 2), pad, pad + 204);
  }

  // 피치 (가로)
  const pitchW = W - pad * 2;
  const pitchH = Math.round(pitchW * 0.56);
  const pitchY = pad + 252;
  // 둥근 모서리로 자르기 위해 임시 캔버스에 그린 뒤 합성한다.
  const pitch = createCanvas(pitchW, pitchH);
  const drew = pitch ? renderHeatmap(pitch.canvas, grid, { width: pitchW, dpr: 1, label }) : false;
  if (pitch) {
    ctx.save();
    roundRect(ctx, pad, pitchY, pitchW, pitchH, 28);
    ctx.clip();
    ctx.drawImage(pitch.canvas, pad, pitchY);
    ctx.restore();
  }

  // 인사이트 한 줄
  let y = pitchY + pitchH + 66;
  if (insight) {
    ctx.fillStyle = '#0e8a3d';
    ctx.font = `700 36px ${FONT}`;
    ctx.fillText(clipText(ctx, insight, W - pad * 2), pad, y);
    y += 34;
  }

  // 2×2 수치 (최대 4개)
  if (stats.length) {
    y += 34;
    const colW = (W - pad * 2) / 2;
    stats.slice(0, 4).forEach((stat, index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const x = pad + col * colW;
      const top = y + row * 132;
      ctx.fillStyle = '#6b7684';
      ctx.font = `600 30px ${FONT}`;
      ctx.fillText(stat.label, x, top);
      ctx.fillStyle = '#171b21';
      ctx.font = `800 58px ${FONT}`;
      const value = stat.value ?? '';
      ctx.fillText(value, x, top + 66);
      if (stat.unit) {
        const valueWidth = ctx.measureText(value).width;
        ctx.fillStyle = '#8b95a1';
        ctx.font = `600 30px ${FONT}`;
        ctx.fillText(stat.unit, x + valueWidth + 12, top + 66);
      }
    });
  }

  // 하단
  ctx.fillStyle = '#e8ebef';
  ctx.fillRect(pad, H - 132, W - pad * 2, 1);
  ctx.fillStyle = '#8b95a1';
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText('jokbal.l · 기록은 기본 비공개, 공유를 켠 기록만 팀원에게', pad, H - 76);

  return drew || Boolean(grid);
}

function createCanvas(width, height) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d') ? { canvas, ctx: canvas.getContext('2d') } : null;
}

function clipText(ctx, text, maxWidth) {
  const value = String(text || '');
  if (ctx.measureText(value).width <= maxWidth) return value;
  let cut = value;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** 카드를 PNG 파일로 내려받는다. 공유 시트를 쓸 수 있으면 파일 공유를 먼저 시도한다. */
export async function shareHeatCard(canvas, filename) {
  if (!canvas || typeof canvas.toBlob !== 'function') return { shared: false, downloaded: false };
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return { shared: false, downloaded: false };

  const file =
    typeof File === 'function' ? new File([blob], filename, { type: 'image/png' }) : null;
  if (file && typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'JOKBAL.L 히트맵 카드' });
      return { shared: true, downloaded: false };
    } catch (error) {
      // 사용자가 공유 시트를 닫은 경우 — 내려받기로 넘어간다.
      if (error?.name === 'AbortError') return { shared: false, downloaded: false };
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { shared: false, downloaded: true };
}

/** 한 줄 인사이트 문구: 가장 뜨거운 구역 + 커버리지. */
export function heatInsightText(grid) {
  const summary = heatmapZoneSummary(grid);
  if (!summary) return '';
  return `${summary.label} ${summary.share}% · 필드 커버리지 ${summary.coverage}%`;
}
