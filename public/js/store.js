// Shared app state + settings that sync to the account.
import { api } from './api.js';
import { errToast } from './ui.js';

export const state = {
  me: null,
  ping: null,
  installEvent: null,
};

export const DEFAULT_PREFS = {
  theme: 'dark',          // dark | light | amoled | terminal
  tech: false,            // technical view: ids, exact sizes, timestamps, latency HUD
  accent: '#8b5cf6',
  fontSize: 15,
  sound: true,
  notify: false,
  wallpapers: {},         // section -> wallpaper spec (chosen by the user)
  autoWp: true,           // sections without a chosen wallpaper get their own 4K-8K anime picture, refreshed daily
};

export function prefs() {
  if (!state.me) return { ...DEFAULT_PREFS };
  state.me.prefs = { ...DEFAULT_PREFS, ...(state.me.prefs || {}) };
  return state.me.prefs;
}

let saveTimer;
export function savePrefs(patch = {}) {
  Object.assign(prefs(), patch);
  window.dispatchEvent(new Event('nn:prefs'));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api('/api/me', { method: 'PATCH', body: { prefs: prefs() } }).catch(errToast);
  }, 500);
}

export function setMe(user) {
  state.me = user;
  window.dispatchEvent(new Event('nn:me'));
}
