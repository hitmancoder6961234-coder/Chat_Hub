// Emoji reactions for posts, comments and chat messages.
import { api } from './api.js';
import { $, esc, html, icon, errToast } from './ui.js';

export const EMOJIS = ['👍', '❤️', '🔥', '😂', '😮', '😢', '🎮', '💯', '🧠', '🚀'];

export function reactsHTML(type, id, list = [], { add = true } = {}) {
  const chips = list.map((r) => `<button class="react ${r.mine ? 'mine' : ''}" data-emoji="${esc(r.emoji)}" title="${r.mine ? 'Remove your reaction' : 'React'}">${esc(r.emoji)}<b>${r.count}</b></button>`).join('');
  const plus = add ? `<button class="react add" data-react-pick title="Add reaction" aria-label="Add reaction">${icon('smile', 17)}<span>+</span></button>` : '';
  return `<div class="reacts" data-type="${type}" data-id="${id}">${chips}${plus}</div>`;
}

export async function toggleReact(box, emoji) {
  try {
    const { reactions } = await api('/api/react', { method: 'POST', body: { type: box.dataset.type, id: Number(box.dataset.id), emoji } });
    const fresh = html(reactsHTML(box.dataset.type, box.dataset.id, reactions, { add: !!$('[data-react-pick]', box) }));
    box.replaceWith(fresh);
    return reactions;
  } catch (e) { errToast(e); return null; }
}

let picker = null;
export function closePicker() { picker?.remove(); picker = null; }
document.addEventListener('pointerdown', (e) => { if (picker && !picker.contains(e.target)) closePicker(); }, true);

export function openEmojiPicker(anchor, onPick) {
  closePicker();
  picker = html(`<div class="emoji-pop">${EMOJIS.map((e) => `<button data-e="${e}">${e}</button>`).join('')}</div>`);
  picker.onclick = (ev) => { const b = ev.target.closest('button'); if (b) { closePicker(); onPick(b.dataset.e); } };
  document.body.append(picker);
  const r = anchor.getBoundingClientRect();
  const w = picker.offsetWidth;
  const h = picker.offsetHeight;
  picker.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  picker.style.top = `${r.top - h - 8 > 8 ? r.top - h - 8 : r.bottom + 8}px`;
}

// One delegated listener per container.
export function bindReacts(root) {
  root.addEventListener('click', (e) => {
    const box = e.target.closest('.reacts');
    if (!box || !root.contains(box)) return;
    const chip = e.target.closest('.react');
    if (!chip) return;
    e.stopPropagation();
    if (chip.hasAttribute('data-react-pick')) openEmojiPicker(chip, (emoji) => toggleReact(box, emoji));
    else toggleReact(box, chip.dataset.emoji);
  });
}
