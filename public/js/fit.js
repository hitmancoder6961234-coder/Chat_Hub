// Phone layout, always. When Chrome's "Desktop site" mode is on (also inside the installed app), a phone
// lays the page out ~1000 px wide and shows the desktop layout in tiny print. This detects that case,
// scales the page back to the phone's real width and switches every width-based CSS rule to the phone
// version, so the app looks the same as with Desktop site turned off.
const PHONE_MAX = 820; // same breakpoint the stylesheet uses

function realWidth() {
  const portrait = window.matchMedia('(orientation: portrait)').matches;
  const a = screen.width; const b = screen.height;
  return portrait ? Math.min(a, b) : Math.max(a, b);
}
// A phone: the main pointer is a finger and nothing can hover (these stay true in "Desktop site" mode,
// while desktops and touchscreen laptops report a mouse/trackpad), and the screen itself is phone-sized.
const isTouchPhone = () => window.matchMedia('(pointer: coarse) and (hover: none)').matches
  && Math.min(screen.width, screen.height) <= 600;

// Evaluate "(min-width: 821px)" / "(max-width: 820px)" style conditions for a given width.
function widthMatches(text, w) {
  if (!/(min|max)-width/.test(text) || /,/.test(text)) return null;
  let ok = true;
  text.replace(/\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)/g, (_m, kind, n) => { ok = ok && (kind === 'min' ? w >= Number(n) : w <= Number(n)); return ''; });
  return ok;
}
const original = new WeakMap();
function rewriteMedia(width) {
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of rules) {
      if (!(r instanceof CSSMediaRule)) continue;
      if (!original.has(r)) original.set(r, r.media.mediaText);
      const text = original.get(r);
      if (width === null) { r.media.mediaText = text; continue; }
      // Keep the other parts (orientation, reduced motion…) when there is no width condition.
      const res = widthMatches(text, width);
      if (res === null) continue;
      r.media.mediaText = res ? 'all' : 'not all';
    }
  }
}

let forced = false;
export const forcedPhone = () => forced;
export const phoneWidth = () => (forced ? realWidth() : window.innerWidth);

export function fitScreen() {
  const html = document.documentElement;
  const real = realWidth();
  const shouldForce = isTouchPhone() && real <= PHONE_MAX && window.innerWidth > real * 1.3;
  if (shouldForce) {
    const z = window.innerWidth / real;
    html.style.zoom = String(z);
    html.dataset.forcedPhone = '1';
    rewriteMedia(real);
    forced = true;
  } else if (forced) {
    html.style.zoom = '';
    delete html.dataset.forcedPhone;
    rewriteMedia(null);
    forced = false;
  }
}

fitScreen();
window.addEventListener('resize', () => { clearTimeout(fitScreen.t); fitScreen.t = setTimeout(fitScreen, 120); });
window.addEventListener('orientationchange', () => setTimeout(fitScreen, 200));
