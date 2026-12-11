// Wallpapers: built-in art, online 4K-8K anime/photos, colours, own uploads.
// Each section can have its own wallpaper, adjusted separately for phone (portrait) and desktop (landscape).
import { api, upload } from './api.js';
import { prefs, savePrefs } from './store.js';
import { $, $$, esc, html, icon, openModal, toast, errToast, fmtSize, debounce, confirmBox, local } from './ui.js';

export const SECTIONS = [
  { key: 'notes', label: 'Notes Library' },
  { key: 'news', label: 'Campus Radar (News)' },
  { key: 'blogs', label: 'Blogs' },
  { key: 'group', label: 'Group – The Lobby' },
  { key: 'private', label: 'Private' },
  { key: 'default', label: 'Everywhere else' },
];
export const sectionLabel = (k) => SECTIONS.find((s) => s.key === k)?.label || k;

// ---------------------------------------------------------------- built-in art (original, drawn in SVG)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const svgUrl = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
const SVG = (w, h, inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${inner}</svg>`;

function stars(r, n, w, h, maxR = 1.8, color = '#fff') {
  let s = '';
  for (let i = 0; i < n; i += 1) {
    s += `<circle cx="${(r() * w).toFixed(1)}" cy="${(r() * h).toFixed(1)}" r="${(0.3 + r() * maxR).toFixed(2)}" fill="${color}" opacity="${(0.3 + r() * 0.7).toFixed(2)}"/>`;
  }
  return s;
}

function doodleTile(stroke) {
  const g = `fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"`;
  return SVG(360, 360, `<g ${g}>
    <rect x="28" y="26" width="52" height="34" rx="4"/><path d="M18 70h72l-7-9H25z"/><path d="M38 37l6 5-6 5M50 48h12"/>
    <path d="M150 30l-14 16 14 16M186 30l14 16-14 16M175 26l-14 40"/>
    <rect x="262" y="26" width="44" height="44" rx="6"/><path d="M272 26v-10M284 26v-10M296 26v-10M272 70v10M284 70v10M296 70v10M262 38h-10M262 58h-10M306 38h10M306 58h10"/><rect x="274" y="38" width="20" height="20" rx="3"/>
    <path d="M44 150l-12 26h16l-10 26 28-36H50l12-16z"/>
    <path d="M150 150l7 15 16 2-12 11 3 16-14-8-14 8 3-16-12-11 16-2z"/>
    <path d="M268 160h8v-8h8v8h8v-8h8v8h8v16h-8v8h-8v8h-8v-8h-8v-8h-8z"/>
    <path d="M30 280l26-15 26 15v30l-26 15-26-15z"/><path d="M30 280l26 15 26-15M56 295v30"/>
    <path d="M140 300a40 40 0 0 1 56 0M150 312a26 26 0 0 1 36 0M160 324a12 12 0 0 1 16 0"/>
    <path d="M270 262l0 52 13-12 9 20 8-4-9-19 18-1z"/>
    <circle cx="110" cy="100" r="5"/><circle cx="230" cy="110" r="4"/><circle cx="110" cy="230" r="4"/><circle cx="230" cy="220" r="6"/>
    <path d="M320 120h20M330 110v20M90 340h16M98 332v16"/>
  </g>`);
}

const BUILTINS = {
  nexus: {
    name: 'Nexus Doodle', tile: true,
    make: () => ({ image: `${svgUrl(doodleTile('rgba(255,255,255,0.075)'))}, linear-gradient(160deg,#0f172a 0%,#1e1b4b 50%,#0b3b4a 100%)`, size: '360px 360px, cover', repeat: 'repeat, no-repeat' }),
  },
  paper: {
    name: 'Paper Doodle', tile: true,
    make: () => ({ image: `${svgUrl(doodleTile('rgba(30,41,59,0.10)'))}, linear-gradient(160deg,#e0f2fe 0%,#ede9fe 55%,#fce7f3 100%)`, size: '360px 360px, cover', repeat: 'repeat, no-repeat' }),
  },
  sakura: {
    name: 'Sakura Dusk',
    make: () => {
      const r = rng(7);
      let petals = '';
      for (let i = 0; i < 70; i += 1) {
        petals += `<ellipse cx="${(r() * 1000).toFixed(0)}" cy="${(r() * 1600).toFixed(0)}" rx="${(5 + r() * 9).toFixed(1)}" ry="${(3 + r() * 5).toFixed(1)}" fill="#ffc8dc" opacity="${(0.45 + r() * 0.5).toFixed(2)}" transform="rotate(${(r() * 180).toFixed(0)} ${(r() * 1000).toFixed(0)} ${(r() * 1600).toFixed(0)})"/>`;
      }
      let blossoms = '';
      for (let i = 0; i < 90; i += 1) {
        const t = r();
        const x = -20 + t * 520 + (r() - 0.5) * 90;
        const y = 260 - t * 120 + (r() - 0.5) * 120 + Math.sin(t * 6) * 30;
        blossoms += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(8 + r() * 16).toFixed(0)}" fill="${['#ffb7d0', '#ff9cc0', '#ffd6e6', '#f48fb1'][i % 4]}" opacity="${(0.7 + r() * 0.3).toFixed(2)}"/>`;
      }
      return { image: svgUrl(SVG(1000, 1600, `
        <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#160c2e"/><stop offset=".42" stop-color="#4f2368"/><stop offset=".72" stop-color="#cc5f95"/><stop offset="1" stop-color="#f7b8a8"/></linearGradient>
        <radialGradient id="m"><stop offset="0" stop-color="#fffaf2"/><stop offset=".62" stop-color="#ffe6ee"/><stop offset="1" stop-color="#ffd6e6" stop-opacity="0"/></radialGradient></defs>
        <rect width="1000" height="1600" fill="url(#g)"/>${stars(r, 120, 1000, 700, 1.4)}
        <circle cx="690" cy="520" r="230" fill="url(#m)" opacity=".9"/><circle cx="690" cy="520" r="150" fill="#fff6f2"/>
        <path d="M0 1120 L170 960 L300 1060 L470 880 L640 1050 L780 940 L1000 1100 V1600 H0Z" fill="#3b1a52" opacity=".85"/>
        <path d="M0 1240 L210 1110 L380 1200 L560 1080 L760 1210 L1000 1120 V1600 H0Z" fill="#2a1240"/>
        <path d="M0 1380 C250 1310 520 1420 1000 1330 V1600 H0Z" fill="#1b0a2c"/>
        <path d="M-10 330 C120 300 230 250 330 200 S470 150 540 140 M180 270 C200 220 240 190 280 175 M330 200 C350 250 380 280 420 290" stroke="#2a1033" stroke-width="16" fill="none" stroke-linecap="round"/>
        ${blossoms}${petals}`)) };
    },
  },
  synth: {
    name: 'Neon Horizon',
    make: () => {
      const r = rng(3);
      let grid = '';
      for (let i = 0; i < 16; i += 1) {
        const y = 640 + (i * i) * 1.8 + i * 6;
        grid += `<line x1="0" y1="${y.toFixed(0)}" x2="1600" y2="${y.toFixed(0)}"/>`;
      }
      for (let i = -20; i <= 20; i += 1) grid += `<line x1="800" y1="620" x2="${800 + i * 140}" y2="1000"/>`;
      let stripes = '';
      for (let i = 0; i < 7; i += 1) stripes += `<rect x="560" y="${520 + i * 26}" width="480" height="${4 + i * 2.2}" fill="#14042b"/>`;
      return { image: svgUrl(SVG(1600, 1000, `
        <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#07021a"/><stop offset=".55" stop-color="#2d0b55"/><stop offset=".64" stop-color="#ff2a6d"/></linearGradient>
        <linearGradient id="sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe66d"/><stop offset=".55" stop-color="#ff7e5f"/><stop offset="1" stop-color="#ff2a8a"/></linearGradient>
        <filter id="glow"><feGaussianBlur stdDeviation="6"/></filter></defs>
        <rect width="1600" height="1000" fill="url(#s)"/>${stars(r, 150, 1600, 520, 1.5)}
        <circle cx="800" cy="560" r="240" fill="url(#sun)"/>${stripes}
        <path d="M0 640 L200 520 L330 600 L520 470 L700 640 Z M900 640 L1080 500 L1240 590 L1400 480 L1600 640Z" fill="#12052a" stroke="#ff3cac" stroke-width="2"/>
        <rect y="636" width="1600" height="364" fill="#0c0220"/>
        <g stroke="#ff3cac" stroke-width="2.2" opacity=".75">${grid}</g>
        <g stroke="#ff3cac" stroke-width="7" opacity=".25" filter="url(#glow)"><line x1="0" y1="640" x2="1600" y2="640"/></g>`)) };
    },
  },
  starfall: {
    name: 'Starfall Night',
    make: () => {
      const r = rng(11);
      let shooting = '';
      for (let i = 0; i < 4; i += 1) {
        const x = 150 + r() * 700; const y = 120 + r() * 600; const l = 140 + r() * 160;
        shooting += `<line x1="${x.toFixed(0)}" y1="${y.toFixed(0)}" x2="${(x - l).toFixed(0)}" y2="${(y + l * 0.45).toFixed(0)}" stroke="url(#sh)" stroke-width="3" stroke-linecap="round"/>`;
      }
      return { image: svgUrl(SVG(1000, 1600, `
        <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020617"/><stop offset=".55" stop-color="#0b1d4a"/><stop offset="1" stop-color="#3b2a7a"/></linearGradient>
        <linearGradient id="sh" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        <filter id="b"><feGaussianBlur stdDeviation="60"/></filter></defs>
        <rect width="1000" height="1600" fill="url(#g)"/>
        <ellipse cx="520" cy="620" rx="620" ry="150" fill="#8ab4ff" opacity=".22" filter="url(#b)" transform="rotate(-28 520 620)"/>
        <ellipse cx="520" cy="620" rx="420" ry="70" fill="#f0abfc" opacity=".16" filter="url(#b)" transform="rotate(-28 520 620)"/>
        ${stars(r, 420, 1000, 1300, 1.7)}${stars(r, 30, 1000, 1200, 3, '#dbeafe')}${shooting}
        <path d="M0 1330 C180 1260 330 1290 470 1240 S760 1180 1000 1260 V1600 H0Z" fill="#070b1f"/>
        <path d="M640 1225 v-70 M620 1190 l20 -25 20 25 M610 1215 l30 -40 30 40" stroke="#070b1f" stroke-width="10" fill="#070b1f"/>
        <circle cx="330" cy="1238" r="7" fill="#070b1f"/><path d="M330 1245 v28" stroke="#070b1f" stroke-width="8"/>`)) };
    },
  },
  aurora: {
    name: 'Aurora Peaks',
    make: () => {
      const r = rng(5);
      return { image: svgUrl(SVG(1600, 1000, `
        <defs><filter id="b"><feGaussianBlur stdDeviation="70"/></filter>
        <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#01060f"/><stop offset="1" stop-color="#062b3a"/></linearGradient></defs>
        <rect width="1600" height="1000" fill="url(#g)"/>${stars(r, 260, 1600, 700, 1.4)}
        <g filter="url(#b)" opacity=".85">
          <path d="M-100 420 C300 220 600 520 900 300 S1400 200 1700 380" stroke="#22d3ee" stroke-width="120" fill="none"/>
          <path d="M-100 300 C350 160 700 420 1000 220 S1500 120 1700 260" stroke="#34d399" stroke-width="90" fill="none"/>
          <path d="M200 520 C500 380 800 560 1100 420 S1500 380 1700 470" stroke="#a78bfa" stroke-width="80" fill="none"/>
        </g>
        <path d="M0 760 L220 560 L360 680 L560 470 L780 700 L940 560 L1120 720 L1320 520 L1600 760 V1000 H0Z" fill="#0b1626"/>
        <path d="M560 470 L610 520 L590 530 L620 560 L540 520Z M1320 520 L1370 570 L1345 575 L1380 610 L1300 560Z" fill="#cfe8ff" opacity=".6"/>
        <path d="M0 860 C300 800 600 900 900 840 S1400 820 1600 870 V1000 H0Z" fill="#050b14"/>`)) };
    },
  },
  torii: {
    name: 'Ocean Shrine',
    make: () => {
      const r = rng(9);
      let ripples = '';
      for (let i = 0; i < 40; i += 1) {
        const y = 960 + r() * 620; const w = 30 + r() * 160; const x = 500 + (r() - 0.5) * (y - 860) * 1.4;
        ripples += `<rect x="${(x - w / 2).toFixed(0)}" y="${y.toFixed(0)}" width="${w.toFixed(0)}" height="3" rx="1.5" fill="#ffd1a6" opacity="${(0.15 + r() * 0.5).toFixed(2)}"/>`;
      }
      return { image: svgUrl(SVG(1000, 1600, `
        <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a1352"/><stop offset=".35" stop-color="#7b2f78"/><stop offset=".55" stop-color="#ff6a88"/><stop offset=".6" stop-color="#ffb199"/></linearGradient>
        <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b2a6e"/><stop offset="1" stop-color="#130a26"/></linearGradient></defs>
        <rect width="1000" height="960" fill="url(#sky)"/>${stars(r, 80, 1000, 450, 1.3)}
        <circle cx="500" cy="900" r="170" fill="#ffd9a8"/>
        <rect y="955" width="1000" height="645" fill="url(#sea)"/>${ripples}
        <g fill="#1a0a1f">
          <rect x="330" y="760" width="26" height="420"/><rect x="644" y="760" width="26" height="420"/>
          <path d="M250 720 Q500 690 750 720 L760 752 Q500 726 240 752Z"/>
          <rect x="290" y="790" width="420" height="20"/><rect x="488" y="752" width="24" height="40"/>
        </g>
        <path d="M0 980 C120 950 200 970 260 955 L260 1000 H0Z M760 960 C840 945 920 960 1000 950 V1000 H760Z" fill="#2a1240" opacity=".9"/>`)) };
    },
  },
  city: {
    name: 'Rain City',
    make: () => {
      const r = rng(21);
      let b = '';
      let x = -20;
      while (x < 1000) {
        const w = 60 + r() * 110; const h = 300 + r() * 700; const top = 1600 - h;
        b += `<rect x="${x.toFixed(0)}" y="${top.toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" fill="${r() > 0.5 ? '#0d0b24' : '#141033'}"/>`;
        for (let wy = top + 20; wy < 1580; wy += 26) {
          for (let wx = x + 10; wx < x + w - 14; wx += 20) {
            if (r() > 0.72) b += `<rect x="${wx.toFixed(0)}" y="${wy.toFixed(0)}" width="9" height="13" fill="${r() > 0.7 ? '#67e8f9' : '#fde68a'}" opacity="${(0.4 + r() * 0.6).toFixed(2)}"/>`;
          }
        }
        x += w + 4;
      }
      let rain = '';
      for (let i = 0; i < 160; i += 1) {
        const rx = r() * 1100; const ry = r() * 1600; const l = 20 + r() * 40;
        rain += `<line x1="${rx.toFixed(0)}" y1="${ry.toFixed(0)}" x2="${(rx - l * 0.3).toFixed(0)}" y2="${(ry + l).toFixed(0)}"/>`;
      }
      return { image: svgUrl(SVG(1000, 1600, `
        <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f0c29"/><stop offset=".6" stop-color="#302b63"/><stop offset="1" stop-color="#5b2163"/></linearGradient>
        <filter id="glow"><feGaussianBlur stdDeviation="8"/></filter></defs>
        <rect width="1000" height="1600" fill="url(#g)"/>
        <circle cx="760" cy="300" r="90" fill="#f5d0fe" opacity=".85"/>
        ${b}
        <rect x="120" y="900" width="150" height="46" rx="8" fill="none" stroke="#f0abfc" stroke-width="6"/><rect x="120" y="900" width="150" height="46" rx="8" fill="none" stroke="#f0abfc" stroke-width="16" opacity=".35" filter="url(#glow)"/>
        <rect x="640" y="1040" width="46" height="150" rx="8" fill="none" stroke="#67e8f9" stroke-width="6"/><rect x="640" y="1040" width="46" height="150" rx="8" fill="none" stroke="#67e8f9" stroke-width="16" opacity=".35" filter="url(#glow)"/>
        <g stroke="#c7d2fe" stroke-width="1.6" opacity=".35">${rain}</g>`)) };
    },
  },
};

const COLORS = ['#0e1621', '#17212b', '#111827', '#1f1235', '#0f2e2e', '#2b0f14', '#000000', '#e7ebf0', '#f5efe6', '#dff3e4'];
const GRADIENTS = [
  'linear-gradient(160deg,#0f2027,#203a43,#2c5364)',
  'linear-gradient(160deg,#141e30,#243b55)',
  'linear-gradient(160deg,#3a1c71,#d76d77,#ffaf7b)',
  'linear-gradient(160deg,#000428,#004e92)',
  'linear-gradient(160deg,#42275a,#734b6d)',
  'linear-gradient(160deg,#0b0b0f,#232526,#414345)',
  'linear-gradient(160deg,#a1c4fd,#c2e9fb)',
  'linear-gradient(160deg,#fbc2eb,#a6c1ee)',
  'linear-gradient(160deg,#11998e,#38ef7d)',
  'linear-gradient(160deg,#ff512f,#dd2476)',
];

const builtCache = new Map();
function builtin(id) {
  if (!BUILTINS[id]) return null;
  if (!builtCache.has(id)) builtCache.set(id, BUILTINS[id].make());
  return builtCache.get(id);
}

// ---------------------------------------------------------------- spec helpers
const ALLOWED_HOSTS = /^(w\.wallhaven\.cc|th\.wallhaven\.cc|picsum\.photos|fastly\.picsum\.photos|i\.pinimg\.com)$/;
function safeUrl(u) {
  try {
    if (typeof u !== 'string') return null;
    if (/^\/files\/\d+(\/[^"'()\\\s]*)?$/.test(u)) return u;
    const url = new URL(u);
    if (url.protocol === 'https:' && ALLOWED_HOSTS.test(url.hostname) && !/["'()\\\s]/.test(u)) return url.href;
  } catch { /* fall through */ }
  return null;
}
const safeCss = (v) => (/^(#[0-9a-f]{3,8}|linear-gradient\([#0-9a-z,.%()\s-]+\))$/i.test(v) ? v : null);

export function defaultSpec() {
  return { src: { type: 'builtin', id: prefs().theme === 'light' ? 'paper' : 'nexus' }, blur: 0, dim: 10 };
}
export const orientKey = () => (window.matchMedia('(orientation: portrait)').matches ? 'p' : 'l');

// ---------------------------------------------------------------- automatic anime wallpapers
// Every section without a chosen wallpaper gets its own 4K-8K anime picture (a different theme per
// section), cached on this device and refreshed once a day. Phone and desktop get their own shape.
const AUTO_TTL = 24 * 3600_000;
const autoKey = (section) => `autowp:${section}:${orientKey()}`;
const autoBusy = new Set();
export const autoOn = () => prefs().autoWp !== false;
function autoSpec(section) {
  const hit = local.get(autoKey(section), null);
  if (!hit || Date.now() - hit.at > AUTO_TTL) refreshAuto(section);
  return hit?.spec || null;
}
export async function refreshAuto(section, { force = false } = {}) {
  const key = autoKey(section);
  if (autoBusy.has(key)) return false;
  autoBusy.add(key);
  try {
    const old = local.get(key, null);
    const qs = new URLSearchParams({ section, ratio: orientKey() === 'p' ? 'portrait' : 'landscape', avoid: old?.id || '' });
    const { item } = await api(`/api/wallpapers/auto?${qs}`);
    const spec = { src: { type: 'url', auto: true, full: item.full, preview: item.preview, thumb: item.thumb, w: item.w, h: item.h, size: item.size || null, source: item.source }, blur: 0, dim: 30 };
    // Download the full picture first, so the switch is instant and never shows a half-loaded image.
    await new Promise((ok) => { const img = new Image(); img.onload = ok; img.onerror = ok; img.referrerPolicy = 'no-referrer'; img.src = item.full; setTimeout(ok, 45_000); });
    local.set(key, { at: Date.now(), id: item.id, spec });
    if (currentSection === section) applyWallpaper(section, true);
    window.dispatchEvent(new Event('nn:autowp'));
    return true;
  } catch (e) {
    if (force) errToast(e);
    return false;
  } finally { autoBusy.delete(key); }
}
export function isAuto(section) {
  const w = prefs().wallpapers || {};
  return !w[section] && !w.default && autoOn();
}

export function specFor(section) {
  const w = prefs().wallpapers || {};
  if (w[section]) return w[section];
  if (w.default) return w.default;
  return (autoOn() && autoSpec(section)) || defaultSpec();
}
const adjOf = (spec) => ({ x: 50, y: 50, z: 100, ...(spec.adj?.[orientKey()] || {}) });

function layersFor(src) {
  if (!src) return null;
  if (src.type === 'builtin') return builtin(src.id);
  if (src.type === 'url' || src.type === 'file') {
    const full = safeUrl(src.full || src.url);
    if (!full) return null;
    const prev = safeUrl(src.preview);
    return { image: prev ? `url("${full}"), url("${prev}")` : `url("${full}")`, size: 'cover', repeat: 'no-repeat', full };
  }
  if (src.type === 'color') { const c = safeCss(src.value); return c ? { image: 'none', color: c } : null; }
  if (src.type === 'gradient') { const g = safeCss(src.value); return g ? { image: g } : null; }
  return null;
}

// Paint a spec onto a layer + dim element (used for the page and for editor previews).
export function paint(layer, dim, spec) {
  const l = layersFor(spec.src) || builtin('nexus');
  const a = adjOf(spec);
  layer.style.backgroundImage = l.image;
  layer.style.backgroundColor = l.color || '#0b0f17';
  layer.style.backgroundSize = l.size || 'cover';
  layer.style.backgroundRepeat = l.repeat || 'no-repeat';
  layer.style.backgroundPosition = l.size?.includes('360px') ? `0 0, ${a.x}% ${a.y}%` : `${a.x}% ${a.y}%`;
  const blur = Number(spec.blur) || 0;
  layer.style.filter = blur ? `blur(${blur}px)` : '';
  layer.style.transform = `scale(${(a.z / 100) * (blur ? 1 + blur / 120 : 1)})`;
  layer.style.transformOrigin = `${a.x}% ${a.y}%`;
  const d = Math.max(0, Math.min(85, Number(spec.dim) || 0)) / 100;
  dim.style.background = prefs().theme === 'light' ? `rgba(255,255,255,${d})` : `rgba(0,0,0,${d})`;
  return l.full || null;
}

// ---------------------------------------------------------------- apply to the page
let currentSection = 'default';
let currentKey = '';
export const getSection = () => currentSection;
export function applyWallpaper(section = currentSection, force = false) {
  currentSection = section;
  const spec = specFor(section);
  const key = JSON.stringify([spec, orientKey(), prefs().theme]);
  if (key === currentKey && !force) return;
  currentKey = key;
  const wp = document.getElementById('wp');
  const layer = $('.wp-layer', wp);
  const full = paint(layer, $('.wp-dim', wp), spec);
  wp.classList.remove('fade');
  void wp.offsetWidth;
  wp.classList.add('fade');
  if (full) trackLoading(full);
}
function trackLoading(url) {
  let chip = document.getElementById('wp-loading');
  const img = new Image();
  const timer = setTimeout(() => {
    if (img.complete) return;
    if (!chip) { chip = html('<div id="wp-loading"><span class="spin"></span>Loading HD wallpaper…</div>'); document.body.append(chip); }
  }, 500);
  const done = () => { clearTimeout(timer); chip?.remove(); };
  img.onload = done;
  img.onerror = () => { done(); toast('Wallpaper could not be loaded. Showing preview.', 'error'); };
  img.src = url;
}
window.matchMedia('(orientation: portrait)').addEventListener('change', () => applyWallpaper(currentSection));
window.addEventListener('nn:prefs', () => applyWallpaper(currentSection));

// ---------------------------------------------------------------- picker
export function openWallpaperPicker(section = currentSection) {
  let target = section;
  const phone = window.matchMedia('(orientation: portrait)').matches;
  const m = openModal({ title: 'Choose wallpaper', wide: true, className: 'wp-picker' });
  m.body.innerHTML = `
    <div class="wpp-top">
      <label class="field inline"><span>Section</span>
        <select class="wpp-section">${SECTIONS.map((s) => `<option value="${s.key}" ${s.key === target ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
      </label>
      <button class="btn ghost sm wpp-edit">${icon('edit', 16)} Edit current</button>
      <button class="btn ghost sm wpp-shuffle">${icon('dice', 16)} New anime picture</button>
      <button class="btn ghost sm wpp-reset">Use auto / default</button>
    </div>
    <label class="wpp-auto"><input type="checkbox" class="switch" ${autoOn() ? 'checked' : ''}>
      <span><b>Auto anime wallpapers</b><small>Each section gets its own 4K–8K anime picture (Notes: books · News: city · Blogs: sunset · Group: night sky · Private: rain), refreshed daily. A wallpaper you choose always wins.</small></span></label>
    <div class="tabs wpp-tabs">
      <button data-t="anime" class="on">Anime 4K–8K</button>
      <button data-t="series">Top 20 series</button>
      <button data-t="photos">Photos 4K–8K</button>
      <button data-t="builtin">Built-in</button>
      <button data-t="colors">Colours</button>
      <button data-t="mine">My uploads</button>
    </div>
    <div class="wpp-pane"></div>`;
  $('.wpp-section', m.el).onchange = (e) => { target = e.target.value; };
  $('.wpp-auto input', m.el).onchange = (e) => { savePrefs({ autoWp: e.target.checked }); toast(e.target.checked ? 'Auto anime wallpapers on' : 'Auto wallpapers off'); };
  $('.wpp-edit', m.el).onclick = () => openWallpaperEditor(specFor(target), () => target, () => m.close());
  $('.wpp-shuffle', m.el).onclick = async (e) => {
    const b = e.currentTarget;
    const w = { ...(prefs().wallpapers || {}) };
    // A new auto picture only shows if nothing is chosen for this section: clear the choice (default stays).
    if (w[target]) { delete w[target]; savePrefs({ wallpapers: w }); }
    if (!autoOn()) { savePrefs({ autoWp: true }); $('.wpp-auto input', m.el).checked = true; }
    if (w.default) { toast('A wallpaper is set for every section. Use "Use auto / default" on "Everywhere else" first.', 'error'); return; }
    b.disabled = true; b.innerHTML = '<span class="spin"></span> Loading 4K…';
    const ok = await refreshAuto(target, { force: true });
    b.disabled = false; b.innerHTML = `${icon('dice', 16)} New anime picture`;
    if (ok) toast(`New wallpaper for ${sectionLabel(target)}`);
  };
  $('.wpp-reset', m.el).onclick = () => {
    const w = { ...(prefs().wallpapers || {}) };
    if (target === 'default') delete w.default; else delete w[target];
    savePrefs({ wallpapers: w });
    toast(target === 'default' ? 'Default wallpaper restored' : `${sectionLabel(target)} now uses ${autoOn() && !w.default ? 'its auto anime wallpaper' : 'the default wallpaper'}`);
  };
  const pane = $('.wpp-pane', m.el);
  const pick = (src) => openWallpaperEditor({ ...specFor(target), src, adj: {} }, () => target, () => m.close());

  const tabs = {
    anime: () => onlineTab(pane, 'anime', phone, pick),
    series: () => seriesTab(pane, phone, pick),
    photos: () => onlineTab(pane, 'photos', phone, pick),
    builtin: () => {
      pane.innerHTML = `<div class="wp-grid">${Object.entries(BUILTINS).map(([id, b]) =>
        `<button class="wp-tile" data-id="${id}"><span class="wp-thumb" data-id="${id}"></span><span class="wp-name">${esc(b.name)}</span></button>`).join('')}</div>
        <p class="hint">Original artwork drawn in code — sharp on any screen size, from phones to 8K monitors.</p>`;
      $$('.wp-thumb', pane).forEach((t) => {
        const l = builtin(t.dataset.id);
        t.style.backgroundImage = l.image; t.style.backgroundSize = l.size?.includes('360px') ? '140px 140px, cover' : 'cover';
        t.style.backgroundRepeat = l.repeat || 'no-repeat'; t.style.backgroundPosition = 'center';
      });
      pane.onclick = (e) => { const b = e.target.closest('.wp-tile'); if (b) pick({ type: 'builtin', id: b.dataset.id }); };
    },
    colors: () => {
      pane.innerHTML = `<h4 class="sub">Solid</h4><div class="swatches">${COLORS.map((c) => `<button class="swatch" data-type="color" data-v="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}
        <label class="swatch custom" title="Custom colour"><input type="color" value="#334155">${icon('plus', 18)}</label></div>
        <h4 class="sub">Gradients</h4><div class="swatches">${GRADIENTS.map((g) => `<button class="swatch" data-type="gradient" data-v="${g}" style="background:${g}"></button>`).join('')}</div>`;
      pane.onclick = (e) => { const b = e.target.closest('button.swatch'); if (b) pick({ type: b.dataset.type, value: b.dataset.v }); };
      $('input[type=color]', pane).onchange = (e) => pick({ type: 'color', value: e.target.value });
    },
    mine: () => mineTab(pane, pick),
  };
  $('.wpp-tabs', m.el).onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('.wpp-tabs button', m.el).forEach((x) => x.classList.toggle('on', x === b));
    pane.onclick = null;
    tabs[b.dataset.t]();
  };
  tabs.anime();
}

const QUICK = {
  anime: ['', 'scenery', 'night sky', 'city', 'sakura', 'rain', 'cyberpunk', 'space', 'ocean', 'samurai', 'mecha', 'technology'],
  photos: [],
};
function onlineTab(pane, kind, phone, pick) {
  const st = { q: '', ratio: phone ? 'portrait' : 'landscape', res: '4k', sort: 'favorites', page: 1, seed: Math.random().toString(36).slice(2, 8), last: 1, loading: false };
  pane.innerHTML = `
    ${kind === 'anime' ? `<div class="wpp-search"><input type="search" placeholder="Search anime wallpapers (e.g. sunset, mecha, lofi)" maxlength="60">${icon('search', 18)}</div>
    <div class="chips wpp-quick">${QUICK.anime.map((q) => `<button class="chip ${q === '' ? 'on' : ''}" data-q="${q}">${q || 'Best picks'}</button>`).join('')}</div>` : ''}
    <div class="wpp-filters">
      <div class="seg" data-f="ratio"><button data-v="portrait" class="${st.ratio === 'portrait' ? 'on' : ''}">📱 Phone</button><button data-v="landscape" class="${st.ratio === 'landscape' ? 'on' : ''}">🖥️ Desktop</button>${kind === 'anime' ? '<button data-v="">Any</button>' : ''}</div>
      <div class="seg" data-f="res"><button data-v="4k" class="on">4K</button>${kind === 'anime' ? '<button data-v="5k">5K</button>' : ''}<button data-v="8k">8K</button></div>
      ${kind === 'anime' ? `<select class="wpp-sort"><option value="favorites">Best of all time</option><option value="toplist">Top this year</option><option value="random">Random</option><option value="date_added">Latest</option><option value="views">Most viewed</option></select>` : ''}
    </div>
    <div class="wp-grid online"></div>
    <div class="wpp-more"><button class="btn ghost">Load more</button></div>
    <p class="hint">${kind === 'anime'
      ? 'Safe-for-work anime wallpapers from <a href="https://wallhaven.cc" target="_blank" rel="noopener">wallhaven.cc</a>, at least 4K. Full-size images can be 5–25 MB; they are saved on this device after the first load.'
      : 'Free photos from <a href="https://picsum.photos" target="_blank" rel="noopener">Lorem Picsum</a> (Unsplash photographers), delivered at 4K or 8K in the shape of your screen.'}</p>`;
  const grid = $('.wp-grid', pane);
  const moreBtn = $('.wpp-more button', pane);
  async function load(reset) {
    if (st.loading) return;
    st.loading = true;
    if (reset) { st.page = 1; grid.innerHTML = '<div class="loading-row"><span class="spin"></span></div>'; }
    moreBtn.disabled = true;
    try {
      const qs = new URLSearchParams({ ratio: st.ratio, res: st.res, page: String(st.page) });
      if (kind === 'anime') { qs.set('q', st.q); qs.set('sort', st.sort); qs.set('cat', 'anime'); qs.set('seed', st.seed); }
      const data = await api(`/api/wallpapers/${kind === 'anime' ? 'online' : 'photos'}?${qs}`);
      if (!grid.isConnected) return; // another tab was opened while this was loading
      if (reset) grid.innerHTML = '';
      st.last = data.lastPage;
      if (!data.items.length && reset) grid.innerHTML = '<p class="empty">No wallpapers found. Try another search or lower the resolution.</p>';
      for (const it of data.items) {
        const t = html(`<button class="wp-tile ${st.ratio === 'portrait' ? 'tall' : ''}">
          <img src="${esc(it.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">
          <span class="wp-res">${it.w}×${it.h}${it.size ? ` · ${fmtSize(it.size)}` : ''}</span></button>`);
        t.onclick = () => pick({ type: 'url', full: it.full, preview: it.preview, thumb: it.thumb, w: it.w, h: it.h, size: it.size || null, source: it.source, author: it.author || '' });
        grid.append(t);
      }
    } catch (e) {
      if (reset) grid.innerHTML = `<p class="empty">${esc(e.message)}</p>`; else errToast(e);
    } finally {
      st.loading = false;
      moreBtn.disabled = false;
      const more = grid.isConnected && $('.wpp-more', pane);
      if (more) more.hidden = st.page >= st.last;
    }
  }
  moreBtn.onclick = () => { st.page += 1; load(false); };
  pane.onclick = (e) => {
    const chip = e.target.closest('.wpp-quick .chip');
    if (chip) {
      $$('.wpp-quick .chip', pane).forEach((c) => c.classList.toggle('on', c === chip));
      st.q = chip.dataset.q; const inp = $('.wpp-search input', pane); if (inp) inp.value = st.q;
      load(true); return;
    }
    const segBtn = e.target.closest('.seg button');
    if (segBtn) {
      const seg = segBtn.parentElement;
      $$('button', seg).forEach((b) => b.classList.toggle('on', b === segBtn));
      st[seg.dataset.f] = segBtn.dataset.v;
      load(true);
    }
  };
  const input = $('.wpp-search input', pane);
  if (input) input.oninput = debounce(() => { st.q = input.value.trim(); load(true); }, 500);
  const sort = $('.wpp-sort', pane);
  if (sort) sort.onchange = () => { st.sort = sort.value; load(true); };
  load(true);
}

// Top 20 most-favourited 4K-8K wallpapers per series.
async function seriesTab(pane, phone, pick) {
  pane.innerHTML = '<div class="loading-row"><span class="spin"></span></div>';
  let list = [];
  try { ({ collections: list } = await api('/api/wallpapers/collections')); } catch (e) { pane.innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
  const st = { id: list[0]?.id, ratio: phone ? 'portrait' : 'landscape' };
  pane.innerHTML = `
    <div class="chips wpp-series">${list.map((c, i) => `<button class="chip ${i === 0 ? 'on' : ''}" data-id="${esc(c.id)}">${esc(c.label)}</button>`).join('')}</div>
    <div class="wpp-filters"><div class="seg" data-f="ratio"><button data-v="portrait" class="${st.ratio === 'portrait' ? 'on' : ''}">📱 Phone</button><button data-v="landscape" class="${st.ratio === 'landscape' ? 'on' : ''}">🖥️ Desktop</button></div></div>
    <div class="wp-grid online"></div>
    <p class="hint">Ranked by <b>most favourited of all time</b> on <a href="https://wallhaven.cc" target="_blank" rel="noopener">wallhaven.cc</a> (the community's top-rated picks), safe-for-work, 4K–8K. Pictures marked <b>↔</b> are a different shape. They still fill the screen, and you can move them in the editor.</p>`;
  const grid = $('.wp-grid', pane);
  async function load() {
    grid.innerHTML = '<div class="loading-row"><span class="spin"></span></div>';
    try {
      const data = await api(`/api/wallpapers/collection/${encodeURIComponent(st.id)}?ratio=${st.ratio}`);
      if (!grid.isConnected) return;
      grid.innerHTML = data.items.length ? '' : '<p class="empty">Nothing found.</p>';
      for (const it of data.items) {
        const t = html(`<button class="wp-tile ${st.ratio === 'portrait' ? 'tall' : ''}">
          <img src="${esc(it.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">
          <span class="wp-rank">#${it.rank}</span>
          <span class="wp-res">★ ${it.favorites.toLocaleString()} · ${it.w}×${it.h}${it.fitsScreen ? '' : ' · ↔'}</span></button>`);
        t.onclick = () => pick({ type: 'url', full: it.full, preview: it.preview, thumb: it.thumb, w: it.w, h: it.h, size: it.size || null, source: it.source });
        grid.append(t);
      }
    } catch (e) { grid.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }
  pane.onclick = (e) => {
    const chip = e.target.closest('.wpp-series .chip');
    if (chip) { $$('.wpp-series .chip', pane).forEach((c) => c.classList.toggle('on', c === chip)); st.id = chip.dataset.id; load(); return; }
    const b = e.target.closest('.seg button');
    if (b) { $$('.seg button', pane).forEach((x) => x.classList.toggle('on', x === b)); st.ratio = b.dataset.v; load(); }
  };
  load();
}

async function mineTab(pane, pick) {
  pane.innerHTML = `
    <form class="wpp-link"><input type="url" placeholder="Paste an image link: Pinterest (i.pinimg.com) or wallhaven" required>
      <button class="btn primary sm" type="submit">Use</button></form>
    <p class="hint">On Pinterest: open the pin → long-press / right-click the picture → <b>Copy image address</b>. No Pinterest account or ID is needed.</p>
    <label class="dropzone">${icon('image', 30)}<b>Upload your own wallpaper</b><span>JPG, PNG, WEBP or AVIF up to 60 MB (8K is fine)</span>
      <input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif" hidden></label>
    <div class="progress" hidden><i></i></div>
    <div class="wp-grid mine"><div class="loading-row"><span class="spin"></span></div></div>`;
  const grid = $('.wp-grid', pane);
  const bar = $('.progress', pane);
  $('.wpp-link', pane).onsubmit = (e) => {
    e.preventDefault();
    let u = $('.wpp-link input', pane).value.trim();
    // Pinterest serves several sizes; /originals/ is the full-resolution upload.
    u = u.replace(/^https:\/\/i\.pinimg\.com\/(\d+x|\d+x\d+)\//, 'https://i.pinimg.com/originals/');
    if (!safeUrl(u)) { toast('Use an image link from i.pinimg.com (Pinterest) or w.wallhaven.cc', 'error'); return; }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => pick({ type: 'url', full: u, w: img.naturalWidth, h: img.naturalHeight, source: '' });
    img.onerror = () => toast('That image could not be loaded. Copy the image address, not the pin page link.', 'error');
    img.src = u;
  };
  async function refresh() {
    try {
      const { files } = await api('/api/me/wallpapers');
      grid.innerHTML = files.length ? '' : '<p class="empty">Nothing uploaded yet.</p>';
      for (const f of files) {
        const t = html(`<div class="wp-tile"><img src="${esc(f.url)}" alt="" loading="lazy"><button class="icon-btn wp-del" title="Delete">${icon('trash', 16)}</button><span class="wp-res">${fmtSize(f.size)}</span></div>`);
        t.onclick = (e) => {
          if (e.target.closest('.wp-del')) {
            confirmBox('Delete this uploaded wallpaper?', { danger: true, okText: 'Delete' }).then(async (ok) => {
              if (!ok) return;
              await api(`/api/me/wallpapers/${f.id}`, { method: 'DELETE' }).catch(errToast);
              refresh();
            });
            return;
          }
          pick({ type: 'file', id: f.id, url: f.url, size: f.size });
        };
        grid.append(t);
      }
    } catch (e) { grid.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }
  $('input[type=file]', pane).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    bar.hidden = false;
    try {
      const { file: f } = await upload('/api/me/wallpaper', fd, (p) => { $('i', bar).style.width = `${Math.round(p * 100)}%`; });
      toast('Uploaded');
      await refresh();
      pick({ type: 'file', id: f.id, url: f.url, size: f.size });
    } catch (err) { errToast(err); } finally { bar.hidden = true; e.target.value = ''; }
  };
  refresh();
}

// ---------------------------------------------------------------- editor (position / zoom / blur / dim)
export function openWallpaperEditor(spec, getTarget, onDone) {
  const s = JSON.parse(JSON.stringify(spec));
  s.adj = s.adj || {};
  const ok = orientKey();
  const cur = () => (s.adj[ok] = { x: 50, y: 50, z: 100, ...(s.adj[ok] || {}) });
  cur();
  const target = getTarget();
  const el = html(`<div class="wpe">
      <div class="wpe-stage"><div class="wp-layer"></div><div class="wp-dim"></div>
        <div class="wpe-demo">
          <div class="demo-bubble in">Drag to move · pinch or scroll to zoom</div>
          <div class="demo-bubble out">Looks clean on ${ok === 'p' ? 'phone' : 'desktop'} 🔥</div>
          <div class="demo-card"><b>Sample post</b><span>This is how cards look over the wallpaper.</span></div>
        </div>
      </div>
      <div class="wpe-panel">
        <div class="wpe-info"></div>
        <label class="slider">Zoom <input type="range" min="100" max="300" data-k="z"></label>
        <label class="slider">Blur <input type="range" min="0" max="24" data-k="blur"></label>
        <label class="slider">Dim <input type="range" min="0" max="80" data-k="dim"></label>
        <p class="hint">Adjusting for <b>${ok === 'p' ? '📱 phone / portrait' : '🖥️ desktop / landscape'}</b>. The other orientation keeps its own position.</p>
        <div class="wpe-actions">
          <button class="btn ghost" data-a="cancel">Cancel</button>
          <button class="btn ghost" data-a="center">Re-center</button>
          <button class="btn ghost" data-a="all">Apply everywhere</button>
          <button class="btn primary" data-a="apply">Apply to ${esc(sectionLabel(target))}</button>
        </div>
      </div>
    </div>`);
  const stage = $('.wpe-stage', el);
  const layer = $('.wp-layer', el);
  const dim = $('.wp-dim', el);
  const info = $('.wpe-info', el);
  const src = s.src;
  info.innerHTML = [
    src.auto ? '<b>Auto</b>' : '',
    src.w ? `<b>${src.w}×${src.h}</b>` : src.type === 'builtin' ? `<b>${esc(BUILTINS[src.id]?.name || '')}</b> · vector, any resolution` : src.type === 'file' ? '<b>Your upload</b>' : '<b>Colour</b>',
    src.size ? fmtSize(src.size) : '',
    src.author ? `📷 ${esc(src.author)}` : '',
    /^https:\/\/[^\s"'<>]+$/.test(src.source || '') ? `<a href="${esc(src.source)}" target="_blank" rel="noopener">Source ↗</a>` : '',
  ].filter(Boolean).join(' · ');
  const inputs = $$('input[type=range]', el);
  const sync = () => {
    inputs.forEach((i) => { i.value = i.dataset.k === 'z' ? cur().z : (s[i.dataset.k] || 0); });
    paint(layer, dim, s);
  };
  inputs.forEach((i) => {
    i.oninput = () => {
      if (i.dataset.k === 'z') cur().z = Number(i.value); else s[i.dataset.k] = Number(i.value);
      paint(layer, dim, s);
    };
  });
  // Drag to pan, pinch / wheel to zoom.
  const pts = new Map();
  let pinch = null;
  stage.addEventListener('pointerdown', (e) => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const a = cur();
    if (pts.size === 2) {
      const [p1, p2] = [...pts.values()];
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      if (pinch) a.z = Math.max(100, Math.min(300, a.z * (d / pinch)));
      pinch = d;
    } else {
      const r = stage.getBoundingClientRect();
      const k = 100 / (a.z / 100);
      a.x = Math.max(0, Math.min(100, a.x - ((e.clientX - prev.x) / r.width) * k));
      a.y = Math.max(0, Math.min(100, a.y - ((e.clientY - prev.y) / r.height) * k));
    }
    sync();
  });
  const end = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const a = cur(); a.z = Math.max(100, Math.min(300, a.z - e.deltaY * 0.15)); sync(); }, { passive: false });

  const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 200); document.removeEventListener('keydown', esc_); };
  const esc_ = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc_, true);
  $('.wpe-actions', el).onclick = (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    if (a === 'cancel') return close();
    if (a === 'center') { s.adj[ok] = { x: 50, y: 50, z: 100 }; sync(); return; }
    const w = { ...(prefs().wallpapers || {}) };
    if (a === 'all') {
      savePrefs({ wallpapers: { default: s } });
      toast('Wallpaper applied to every section');
    } else {
      w[target] = s;
      savePrefs({ wallpapers: w });
      toast(`Wallpaper set for ${sectionLabel(target)}`);
    }
    close();
    onDone?.();
  };
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  sync();
  const full = paint(layer, dim, s);
  if (full) trackLoading(full);
}

// Show a section's wallpaper as a small preview inside `el`.
export function setThumb(el, section) {
  const spec = (prefs().wallpapers || {})[section] || (isAuto(section) ? local.get(`autowp:${section}:${orientKey()}`, null)?.spec : null);
  el.classList.toggle('none', !spec);
  if (!spec) { el.style.backgroundImage = ''; return; }
  const l = layersFor(spec.src);
  if (!l) return;
  const src = spec.src;
  const thumb = src.type === 'url' ? safeUrl(src.thumb) || safeUrl(src.preview) : null;
  el.style.backgroundImage = thumb ? `url("${thumb}")` : l.image;
  el.style.backgroundColor = l.color || '#111';
  el.style.backgroundSize = l.size?.includes('360px') ? '90px 90px, cover' : 'cover';
  el.style.backgroundRepeat = l.repeat || 'no-repeat';
  el.style.backgroundPosition = 'center';
}
