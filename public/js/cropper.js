// Telegram-style profile photo cropper: drag to move, pinch / wheel / slider to zoom, rotate, then save a square
// 512 × 512 JPEG (shown as a circle everywhere). Everything happens in the browser; only the cropped image is uploaded.
import { $, icon, openModal } from './ui.js';

const OUT = 512;      // saved size (px)
const MAX_ZOOM = 5;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be opened. Try a JPG or PNG.')); };
    img.src = url;
  });
}

// Opens the cropper for an image file. Resolves with a JPEG Blob, or null if cancelled.
export async function cropImage(file) {
  const { img, url } = await loadImage(file);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; URL.revokeObjectURL(url); resolve(v); };
    const m = openModal({
      title: 'Crop photo',
      className: 'crop-modal',
      body: `<div class="crop-stage" tabindex="0" aria-label="Photo crop area. Drag to move, use + and − to zoom, arrow keys to move.">
          <canvas class="crop-canvas"></canvas><div class="crop-mask" aria-hidden="true"></div>
        </div>
        <p class="muted small crop-hint">Drag to move · pinch or slide to zoom</p>
        <div class="crop-tools">
          <button type="button" class="icon-btn crop-rot" title="Rotate" aria-label="Rotate 90 degrees">${icon('rotate', 20)}</button>
          <span class="crop-z" aria-hidden="true">−</span>
          <input type="range" class="crop-zoom" min="1" max="${MAX_ZOOM}" step="0.01" value="1" aria-label="Zoom">
          <span class="crop-z" aria-hidden="true">+</span>
        </div>
        <div class="row-end"><button type="button" class="btn ghost" data-no>Cancel</button><button type="button" class="btn primary" data-yes>Save</button></div>`,
      onClose: () => finish(null),
    });
    const stage = $('.crop-stage', m.el);
    const canvas = $('.crop-canvas', m.el);
    const ctx = canvas.getContext('2d');
    const zoomEl = $('.crop-zoom', m.el);

    let S = 300;          // stage size in CSS px (set by fit())
    let rot = 0;          // 0, 90, 180, 270
    let zoom = 1;
    let x = 0; let y = 0; // image centre offset from stage centre, CSS px
    const nat = () => (rot % 180 ? { w: img.naturalHeight, h: img.naturalWidth } : { w: img.naturalWidth, h: img.naturalHeight });
    const scale = () => (S / Math.min(nat().w, nat().h)) * zoom; // "cover" at zoom 1
    function clamp() {
      const { w, h } = nat(); const s = scale();
      const mx = Math.max(0, (w * s - S) / 2); const my = Math.max(0, (h * s - S) / 2);
      x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y));
    }
    function paint(c, size) {
      const k = size / S; const s = scale() * k;
      c.save();
      c.fillStyle = '#000'; c.fillRect(0, 0, size, size);
      c.translate(size / 2 + x * k, size / 2 + y * k);
      c.rotate((rot * Math.PI) / 180);
      c.imageSmoothingQuality = 'high';
      c.drawImage(img, (-img.naturalWidth * s) / 2, (-img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
      c.restore();
    }
    function draw() { clamp(); paint(ctx, canvas.width); }
    function fit() {
      S = Math.max(160, Math.round(stage.getBoundingClientRect().width));
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      canvas.width = Math.round(S * dpr); canvas.height = canvas.width;
      draw();
    }
    const setZoom = (z, cx = 0, cy = 0) => {
      // zoom around a point (cx, cy) relative to the stage centre, so it feels like Telegram's pinch
      const nz = Math.min(MAX_ZOOM, Math.max(1, z));
      const f = nz / zoom;
      x = cx + (x - cx) * f; y = cy + (y - cy) * f;
      zoom = nz; zoomEl.value = String(nz);
      draw();
    };

    // ---- pointer: one finger / mouse drags, two fingers pinch
    const pts = new Map();
    let last = null;
    const rel = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }; };
    stage.addEventListener('pointerdown', (e) => {
      stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, rel(e)); last = null; e.preventDefault();
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId); const cur = rel(e); pts.set(e.pointerId, cur);
      if (pts.size === 1) { x += cur.x - prev.x; y += cur.y - prev.y; draw(); return; }
      const [a, b] = [...pts.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y); const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (last) { x += mid.x - last.mid.x; y += mid.y - last.mid.y; setZoom(zoom * (dist / (last.dist || dist)), mid.x, mid.y); }
      last = { dist, mid };
    });
    const up = (e) => { pts.delete(e.pointerId); last = null; };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => { e.preventDefault(); const p = rel(e); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y); }, { passive: false });
    stage.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 30 : 10;
      const k = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (k) { x += k[0]; y += k[1]; draw(); e.preventDefault(); }
      if (e.key === '+' || e.key === '=') { setZoom(zoom * 1.1); e.preventDefault(); }
      if (e.key === '-') { setZoom(zoom / 1.1); e.preventDefault(); }
    });
    zoomEl.addEventListener('input', () => setZoom(Number(zoomEl.value)));
    $('.crop-rot', m.el).onclick = () => { rot = (rot + 90) % 360; const t = x; x = -y; y = t; draw(); };
    $('[data-no]', m.el).onclick = () => m.close();
    $('[data-yes]', m.el).onclick = () => {
      const out = document.createElement('canvas'); out.width = OUT; out.height = OUT;
      clamp(); paint(out.getContext('2d'), OUT);
      out.toBlob((blob) => { finish(blob); m.close(); }, 'image/jpeg', 0.9);
    };
    const ro = new ResizeObserver(() => fit());
    ro.observe(stage);
    requestAnimationFrame(fit);
    m.el.addEventListener('transitionend', fit, { once: true });
  });
}
