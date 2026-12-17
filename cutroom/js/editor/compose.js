// Draws one frame of an Editor project onto a 2D canvas. Used by both the
// live preview and the final render, so what you see is what you export.
import { FONTS, fadeAt } from './model.js';

/**
 * @param ctx   CanvasRenderingContext2D (or OffscreenCanvas context)
 * @param W,H   canvas size in pixels
 * @param frame { background, layer, titles, t, selectedId }
 *   layer  = { source, sw, sh, clip, local, len } | null   (source: video/canvas/image)
 *   titles = [{ item, local }]
 * @returns hit boxes for titles: [{ id, x, y, w, h }]
 */
export function compose(ctx, W, H, frame) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.fillStyle = frame.background || '#000';
  ctx.fillRect(0, 0, W, H);

  const L = frame.layer;
  if (L && L.source && L.sw > 0 && L.sh > 0) {
    const c = L.clip;
    const scale = c.fit === 'fill' ? Math.max(W / L.sw, H / L.sh) : Math.min(W / L.sw, H / L.sh);
    const dw = L.sw * scale, dh = L.sh * scale;
    const a = fadeAt(L.local, L.len, c.fadeIn, c.fadeOut);
    const adj = c.adjust || {};
    if (adj.brightness || adj.contrast || adj.saturation) {
      ctx.filter = `brightness(${(1 + (adj.brightness || 0)).toFixed(3)}) contrast(${(1 + (adj.contrast || 0)).toFixed(3)}) saturate(${(1 + (adj.saturation || 0)).toFixed(3)})`;
    }
    ctx.globalAlpha = a;
    try { ctx.drawImage(L.source, (W - dw) / 2, (H - dh) / 2, dw, dh); } catch { /* frame not ready */ }
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
  }

  const boxes = [];
  for (const { item, local } of frame.titles || []) {
    // While editing, the selected title is always fully visible so it can be moved.
    const box = drawTitle(ctx, W, H, item, local, frame.editing && item.id === frame.selectedId);
    if (box) boxes.push({ id: item.id, ...box });
  }
  if (frame.selectedId) {
    const b = boxes.find(x => x.id === frame.selectedId);
    if (b) {
      ctx.save();
      ctx.setLineDash([Math.max(4, W / 200), Math.max(3, W / 300)]);
      ctx.lineWidth = Math.max(1.5, W / 640);
      ctx.strokeStyle = '#ffffff';
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      ctx.restore();
    }
  }
  ctx.restore();
  return boxes;
}

function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (ctx.measureText(test).width <= maxW) line = test;
      else { out.push(line); line = words[i]; }
    }
    out.push(line);
  }
  return out;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

export function drawTitle(ctx, W, H, t, local, solid = false) {
  if (!t.text || !t.text.trim()) return null;
  const alpha = t.fade && !solid ? fadeAt(local, t.dur, 0.3, 0.3) : 1;
  if (alpha <= 0) return null;
  const base = Math.min(W, H);
  const px = Math.max(8, t.size * base);
  const font = (FONTS[t.font] || FONTS.sans).css;
  ctx.save();
  ctx.font = `${t.bold ? '700' : '500'} ${px}px ${font}`;
  ctx.textBaseline = 'middle';
  const maxW = W * (t.align === 'left' ? 0.8 : 0.88);
  const lines = wrap(ctx, t.text, maxW);
  const lh = px * 1.22;
  const widths = lines.map(l => ctx.measureText(l).width);
  const textW = Math.max(1, ...widths);
  const padX = t.box ? px * 0.45 : 0, padY = t.box ? px * 0.28 : 0;
  const bw = textW + padX * 2, bh = lines.length * lh + padY * 2;
  let bx = t.align === 'left' ? t.x * W : t.x * W - bw / 2;
  let by = t.y * H - bh / 2;
  bx = Math.max(0, Math.min(W - bw, bx));
  by = Math.max(0, Math.min(H - bh, by));
  ctx.globalAlpha = alpha;
  if (t.box) {
    ctx.fillStyle = t.boxColor || '#000';
    roundRect(ctx, bx, by, bw, bh, px * 0.18);
  } else {
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = px * 0.12;
    ctx.shadowOffsetY = px * 0.04;
  }
  ctx.fillStyle = t.color || '#fff';
  ctx.textAlign = t.align === 'left' ? 'left' : 'center';
  lines.forEach((line, i) => {
    const x = t.align === 'left' ? bx + padX : bx + bw / 2;
    ctx.fillText(line, x, by + padY + lh * (i + 0.5));
  });
  ctx.restore();
  return { x: bx, y: by, w: bw, h: bh };
}
