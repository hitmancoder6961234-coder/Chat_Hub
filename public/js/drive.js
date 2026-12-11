// Google Drive connection, subjects, sharing and authorities (client side). All rules are enforced by the server.
import { api } from './api.js';
import { state } from './store.js';
import { $, $$, esc, avatar, toast, errToast, openModal, confirmBox, fmtSize, timeAgo, icon } from './ui.js';

export const ACAT_LABEL = { notes: 'Notes', practical: 'Practical', assignment: 'Assignment' };
export const SECTION_LABEL = { general: 'General Notes', academic: 'Academic Materials', personal: 'My Notes' };

export const driveStatus = () => api('/api/drive');

// Opens Google's consent screen in a popup so the page (and any file the user picked) stays as it is.
function openPopup() {
  return new Promise((resolve) => {
    const w = window.open('/drive/connect', 'nnDrive', 'width=520,height=700');
    if (!w) { resolve('blocked'); return; }
    let finished = false;
    const finish = (r) => { if (finished) return; finished = true; window.removeEventListener('message', onMsg); clearInterval(t); resolve(r); };
    const onMsg = (e) => { if (e.origin === location.origin && e.data?.nnDrive) finish(e.data.nnDrive); };
    window.addEventListener('message', onMsg);
    const t = setInterval(() => { if (w.closed) setTimeout(() => finish('closed'), 400); }, 500);
  });
}

/**
 * Ask for Google Drive permission (first upload). Resolves true when Drive is connected.
 * `reason` adjusts the first line (e.g. reconnect after expiry).
 */
export function connectDrive({ reason = '' } = {}) {
  return new Promise((resolve) => {
    const m = openModal({ title: 'Connect Google Drive', onClose: () => resolve(false) });
    m.body.innerHTML = `<div class="drive-ask">
      <div class="drive-ask-ic">☁️</div>
      ${reason ? `<p class="drive-warn">${esc(reason)}</p>` : ''}
      <p><b>Connect your Google Drive to upload and manage your files through Chat-Dock.</b></p>
      <p>Your files will be stored in your own Google Drive instead of the Chat-Dock server. Chat-Dock will retain only the information required to display and manage your files.</p>
      <ul class="muted small">
        <li>Chat-Dock can only see the files it creates for you, in a <b>Chat-Dock</b> folder (Google's <code>drive.file</code> permission). It can't see the rest of your Drive.</li>
        <li>Other members open your shared files through Chat-Dock. Your Drive files are never made public.</li>
        <li>You can disconnect at any time in Settings. Disconnecting never deletes anything in your Drive.</li>
      </ul>
      <div class="row-end"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-go>${icon('open', 18)} Connect Google Drive</button></div>
    </div>`;
    $('[data-x]', m.el).onclick = () => m.close();
    $('[data-go]', m.el).onclick = async () => {
      const btn = $('[data-go]', m.el);
      btn.disabled = true;
      btn.textContent = 'Waiting for Google…';
      const r = await openPopup();
      if (r === 'blocked') {
        toast('Your browser blocked the Google window. Allow pop-ups for this site, or connect from Settings → Google Drive.', 'error', 7000);
        btn.disabled = false; btn.textContent = 'Try again';
        return;
      }
      const st = await driveStatus().catch(() => ({}));
      if (st.connected) { toast('Google Drive connected ✓'); resolve(true); m.close(); return; }
      const msg = { denied: 'You did not allow access, so nothing was connected.', noscope: 'The Google Drive box was not ticked on Google\'s screen. Please try again and allow Drive access.', expired: 'That took too long. Please try again.', taken: 'That Google account is already connected to another Chat-Dock member. Please use your own Google account.' }[r]
        || 'Google Drive was not connected. You can try again.';
      toast(msg, 'error', 6000);
      btn.disabled = false; btn.innerHTML = `${icon('open', 18)} Try again`;
    };
  });
}

// ---------------------------------------------------------------- Settings → Google Drive
export function driveSettingsHTML() {
  return `<section class="card set-group drive-set" hidden><h4>Google Drive storage</h4><div class="drive-body"><div class="loading-row"><span class="spin"></span></div></div></section>`;
}
export async function bindDriveSettings(root) {
  const box = $('.drive-set', root);
  if (!box) return;
  const body = $('.drive-body', box);
  const draw = async () => {
    let st;
    try { st = await driveStatus(); } catch { return; }
    box.hidden = false;
    if (!st.enabled) {
      body.innerHTML = `<div class="set-row static">${icon('data')}<span>Notes files are saved on the Chat-Dock server <small>Google Drive storage is not set up on this site yet. When the owner turns it on, you can move your note files to your own Drive here.</small></span></div>`;
      return;
    }
    const statusText = st.connected ? 'Connected' : st.status === 'revoked' ? 'Access expired or was removed' : st.status === 'disconnected' ? 'Disconnected' : 'Not connected';
    body.innerHTML = `
      <div class="set-row static">${icon('data')}<span>${st.connected ? '☁️ ' : ''}${statusText}${st.email ? ` · ${esc(st.email)}` : ''}
        <small>${st.connected ? `Your note files go to <b>Chat-Dock</b> folder in your Drive. ${st.files.n} file${st.files.n === 1 ? '' : 's'} · ${fmtSize(st.files.bytes)}${st.lastOkAt ? ` · last used ${timeAgo(st.lastOkAt)}` : ''}` : 'You will be asked to connect the first time you upload notes.'}</small>
        ${st.problem ? `<small class="drive-warn">Last problem: ${esc(st.problem)}</small>` : ''}
        ${st.unattached ? `<small class="drive-warn">${st.unattached} upload${st.unattached === 1 ? ' is' : 's are'} in your Drive but not attached to a note.</small>` : ''}
        ${st.otherAccountFiles ? `<small class="drive-warn">${st.otherAccountFiles} earlier file${st.otherAccountFiles === 1 ? ' is' : 's are'} in a different Google account. Connect that account again to open them.</small>` : ''}</span></div>
      ${st.unattached ? `<button class="set-row" data-d="unattached">${icon('attach')}<span>Recover unfinished uploads <small>Turn them into a private note, or forget them (the files stay in your Drive).</small></span><em>${st.unattached}</em></button>` : ''}
      ${st.connected ? '' : `<button class="set-row" data-d="connect">${icon('open')}<span>${st.status === 'none' ? 'Connect Google Drive' : 'Reconnect Google Drive'}</span></button>`}
      ${st.connected && st.localNoteFiles ? `<button class="set-row" data-d="migrate">${icon('download')}<span>Move my notes files to my Drive <small>${st.localNoteFiles} file${st.localNoteFiles === 1 ? ' is' : 's are'} still stored on the Chat-Dock server.</small></span></button>` : ''}
      ${st.connected ? `<button class="set-row danger-row" data-d="disconnect">${icon('logout')}<span>Disconnect Google Drive <small>Nothing is deleted from your Drive.</small></span></button>` : ''}`;
  };
  box.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-d]')?.dataset.d;
    if (!a) return;
    if (a === 'connect') { if (await connectDrive()) draw(); }
    if (a === 'unattached') recoverUploads(draw);
    if (a === 'disconnect') {
      if (!(await confirmBox('Disconnect Google Drive? Your files stay in your Google Drive, but Chat-Dock (and the members you shared them with) can no longer open them until you connect the same Google account again.', { okText: 'Disconnect', danger: true }))) return;
      try { await api('/api/drive/disconnect', { method: 'POST' }); toast('Google Drive disconnected'); draw(); } catch (err) { errToast(err); }
    }
    if (a === 'migrate') {
      const btn = e.target.closest('[data-d]');
      btn.disabled = true;
      let total = 0;
      try {
        for (;;) {
          $('span', btn).firstChild.textContent = `Moving… ${total} done `;
          const r = await api('/api/drive/migrate', { method: 'POST' });
          total += r.moved;
          if (r.error) { toast(r.error, 'error', 6000); break; }
          if (!r.left || !r.moved) break;
        }
        toast(`${total} file${total === 1 ? '' : 's'} moved to your Google Drive`);
      } catch (err) { errToast(err); }
      draw();
    }
  });
  draw();
}

// ---------------------------------------------------------------- share a private note
export async function shareNote(p) {
  const m = openModal({ title: 'Share this private note' });
  const draw = async () => {
    try {
      const { shares } = await api(`/api/notes/${p.id}/shares`);
      m.body.innerHTML = `<p class="muted small">Members you add can view and download this note through Chat-Dock (read-only). The files stay in your Google Drive and are never made public.</p>
        <form class="form share-add"><div class="row"><input name="u" placeholder="@username" maxlength="41" autocomplete="off" required><button class="btn primary">Add</button></div></form>
        <div class="user-list">${shares.length ? shares.map((s) => `<div class="user-row">${avatar(s.user, 38)}<span><b>${esc(s.user.displayName)}</b><small>@${esc(s.user.username)} · can view</small></span>
          <button class="btn sm ghost" data-rm="${s.user.id}">Remove</button></div>`).join('') : '<p class="muted">Only you can see this note.</p>'}</div>`;
      $('.share-add', m.el).onsubmit = async (e) => {
        e.preventDefault();
        try { await api(`/api/notes/${p.id}/shares`, { method: 'POST', body: { username: e.target.u.value } }); toast('Shared'); draw(); } catch (err) { errToast(err); }
      };
    } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; }
  };
  m.body.onclick = async (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    try { await api(`/api/notes/${p.id}/shares/${b.dataset.rm}`, { method: 'DELETE' }); toast('Access removed'); draw(); } catch (err) { errToast(err); }
  };
  draw();
}

// ---------------------------------------------------------------- move a note (General ↔ Academic)
export async function moveNote(p, onDone) {
  const m = openModal({ title: 'Move to…' });
  let subjects = [];
  try { subjects = (await api('/api/subjects')).subjects; } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; return; }
  m.body.innerHTML = `<form class="form">
    <label class="field"><span>Section</span><select name="section"><option value="general">General Notes</option><option value="academic">Academic Materials</option></select></label>
    <div class="acad-fields"><div class="grid-2">
      <label class="field"><span>Subject</span><select name="subject">${subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Category</span><select name="acat">${Object.entries(ACAT_LABEL).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label></div>
      ${subjects.length ? '' : '<p class="muted small">No subjects yet. Add one first.</p>'}</div>
    <p class="muted small">Files stay where they are (in the uploader's Google Drive or on the server).</p>
    <div class="row-end"><button type="button" class="btn ghost" data-x>Cancel</button><button class="btn primary">Move</button></div></form>`;
  const f = $('form', m.el);
  f.section.value = p.section === 'academic' ? 'academic' : 'general';
  if (p.subject) f.subject.value = String(p.subject.id);
  if (p.acat) f.acat.value = p.acat;
  const sync = () => { $('.acad-fields', m.el).hidden = f.section.value !== 'academic'; };
  f.section.onchange = sync; sync();
  $('[data-x]', m.el).onclick = () => m.close();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = f.section.value === 'general' ? { section: 'general' } : { section: 'academic', subjectId: Number(f.subject.value), acat: f.acat.value };
    try { const r = await api(`/api/posts/${p.id}`, { method: 'PATCH', body }); toast('Moved'); m.close(); onDone?.(r.post); } catch (err) { errToast(err); }
  };
}

// ---------------------------------------------------------------- manage subjects
export function manageSubjects(onChange) {
  const m = openModal({ title: 'Subjects', wide: true, onClose: () => onChange?.() });
  let q = '';
  const draw = async () => {
    let data;
    try { data = await api(`/api/subjects?archived=1${q ? `&q=${encodeURIComponent(q)}` : ''}`); } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    const list = $('.subj-list', m.el);
    list.innerHTML = data.subjects.length ? data.subjects.map((s) => `<div class="subj-row ${s.status === 'archived' ? 'archived' : ''}" data-id="${s.id}">
        <span><b>${esc(s.name)}</b>${s.status === 'archived' ? ' <em class="muted small">archived</em>' : ''}
        <small class="muted">${s.counts.notes} notes · ${s.counts.practical} practical · ${s.counts.assignment} assignments</small></span>
        <div class="subj-acts"><button class="btn sm ghost" data-s="rename">Rename</button>
        <button class="btn sm ghost" data-s="${s.status === 'archived' ? 'restore' : 'archive'}">${s.status === 'archived' ? 'Restore' : 'Archive'}</button>
        <button class="btn sm ghost danger-text" data-s="delete">Delete</button></div></div>`).join('') : '<p class="muted">No subjects found.</p>';
  };
  m.body.innerHTML = `<form class="form subj-add"><div class="row"><input name="name" maxlength="60" placeholder="New subject, e.g. Java, DBMS, Operating Systems" required><button class="btn primary">${icon('plus', 18)} Add subject</button></div></form>
    <div class="search-inline">${icon('search', 18)}<input type="search" placeholder="Search subjects…" maxlength="60"></div>
    <div class="subj-list"></div>`;
  $('.subj-add', m.el).onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/subjects', { method: 'POST', body: { name: e.target.name.value } }); e.target.reset(); toast('Subject added'); draw(); } catch (err) { errToast(err); }
  };
  $('.search-inline input', m.el).oninput = (e) => { q = e.target.value.trim(); draw(); };
  m.body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    const row = b.closest('[data-id]');
    const id = row.dataset.id;
    const name = $('b', row).textContent;
    try {
      if (b.dataset.s === 'rename') {
        const nn = prompt('New name for this subject:', name);
        if (!nn || nn.trim() === name) return;
        await api(`/api/subjects/${id}`, { method: 'PATCH', body: { name: nn } });
      } else if (b.dataset.s === 'archive' || b.dataset.s === 'restore') {
        await api(`/api/subjects/${id}`, { method: 'PATCH', body: { status: b.dataset.s === 'archive' ? 'archived' : 'active' } });
      } else if (b.dataset.s === 'delete') {
        if (!(await confirmBox(`Delete the subject "${name}"? Its materials are NOT deleted: they move to General Notes, and every file stays in its uploader's Google Drive (or on the server).`, { okText: 'Delete subject', danger: true }))) return;
        const r = await api(`/api/subjects/${id}`, { method: 'DELETE' });
        toast(`Subject deleted${r.moved ? ` · ${r.moved} material${r.moved === 1 ? '' : 's'} moved to General Notes` : ''}`);
      }
      draw();
    } catch (err) { errToast(err); }
  });
  draw();
}

// ---------------------------------------------------------------- authorities (owner / admins)
export async function manageAuthorities() {
  const m = openModal({ title: 'Notes authorities', wide: true });
  try {
    const { perms, granted, users } = await api('/api/notes/authorities');
    const keys = Object.keys(perms);
    m.body.innerHTML = `<p class="muted small">The owner and admins can always do everything. Tick what other members may do in <b>Academic Materials</b>. Everyone can view and download materials.</p>
      <div class="perm-legend">${keys.map((k) => `<span><b>${k.replace('materials_', '').replace('subjects', 'subjects')}</b>: ${esc(perms[k])}</span>`).join('')}</div>
      <input type="search" class="perm-search" placeholder="Search members…">
      <div class="user-list perm-list">${users.map((u) => `<div class="user-row" data-uid="${u.id}" data-name="${esc(`${u.username} ${u.displayName}`.toLowerCase())}">${avatar(u, 38)}
        <span><b>${esc(u.displayName)}</b><small>@${esc(u.username)}${u.notesAdmin ? ' · owner/admin: full access' : ''}</small></span>
        <div class="perm-boxes">${keys.map((k) => `<label title="${esc(perms[k])}"><input type="checkbox" data-perm="${k}" ${u.notesAdmin || (granted[u.id] || []).includes(k) ? 'checked' : ''} ${u.notesAdmin ? 'disabled' : ''}> ${k === 'subjects' ? 'Subjects' : k.replace('materials_', '')}</label>`).join('')}</div></div>`).join('')}</div>`;
    $('.perm-search', m.el).oninput = (e) => { const t = e.target.value.toLowerCase(); $$('.perm-list .user-row', m.el).forEach((r) => { r.hidden = t && !r.dataset.name.includes(t); }); };
    m.body.onchange = async (e) => {
      const row = e.target.closest('[data-uid]');
      if (!row || !e.target.dataset.perm) return;
      const list = $$('input[data-perm]', row).filter((x) => x.checked).map((x) => x.dataset.perm);
      try { await api(`/api/notes/authorities/${row.dataset.uid}`, { method: 'PUT', body: { perms: list } }); toast('Authorities saved'); } catch (err) { errToast(err); e.target.checked = !e.target.checked; }
    };
  } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; }
}

export async function showDriveHealth() {
  const m = openModal({ title: 'Google Drive health & security log', wide: true });
  try {
    const h = await api('/api/notes/health');
    const acc = Object.entries(h.accounts).map(([k, n]) => `<span class="chip">${esc(k)}: ${n}</span>`).join('') || '<span class="muted">No member has connected Drive yet.</span>';
    const files = Object.entries(h.files).map(([k, n]) => `<span class="chip">${esc(k.replace(':', ' · '))}: ${n}</span>`).join('');
    const opsRow = (kind) => {
      const o = h.ops?.[kind] || {};
      const ok = o.ok || 0;
      const bad = Object.entries(o).filter(([k]) => k !== 'ok' && k !== 'cancelled');
      return `<div class="chips"><span class="chip">✅ ok: ${ok}</span>${bad.map(([k, n]) => `<span class="chip">⚠️ ${esc(k)}: ${n}</span>`).join('') || '<span class="chip">no failures</span>'}</div>`;
    };
    m.body.innerHTML = `<h4>Uploads (last 7 days)</h4>${opsRow('upload')}
      <h4>Downloads (last 7 days)</h4>${opsRow('download')}
      <p class="muted small">Last successful Drive operation: ${h.lastOk ? new Date(h.lastOk).toLocaleString() : 'none yet'} · members with a connection problem: ${h.problems || 0} · unattached uploads: ${h.unattached || 0}. No file names or contents are shown here.</p>
      <h4>Drive connections</h4><div class="chips">${acc}</div>
      <h4>Note files (storage · status)</h4><div class="chips">${files || '<span class="muted">No files.</span>'}</div>
      <h4>Recent security events</h4>
      <div class="sec-log">${h.events.map((e) => `<div><code>${new Date(e.at).toLocaleString()}</code> <b>${esc(e.event)}</b> ${e.user ? `@${esc(e.user)}` : ''} <span class="muted">${esc(e.detail)}</span></div>`).join('') || '<p class="muted">Nothing yet.</p>'}</div>`;
  } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; }
}

export const myPerms = () => state.me?.notesPerms || {};

// ---------------------------------------------------------------- unfinished (unattached) uploads
export async function recoverUploads(onDone) {
  const m = openModal({ title: 'Recover unfinished uploads', onClose: () => onDone?.() });
  const draw = async () => {
    let files;
    try { files = (await api('/api/drive/unattached')).files; } catch (e) { m.body.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    if (!files.length) { m.body.innerHTML = '<p class="muted">Nothing to recover. 🎉</p>'; return; }
    m.body.innerHTML = `<p class="muted small">These files reached your Google Drive, but the note they belonged to was not saved. Turn them into a private note (you can move or share it later), or forget them: forgetting removes them from Chat-Dock only, the files stay in your Drive.</p>
      <div class="user-list">${files.map((f) => `<label class="user-row"><input type="checkbox" data-fid="${f.id}" ${f.status === 'ready' ? 'checked' : 'disabled'}>
        <span><b>${esc(f.name)}</b><small>${fmtSize(f.size)} · ${timeAgo(f.createdAt)}${f.status === 'uploading' ? ' · still uploading…' : ''}</small></span>
        ${f.status === 'ready' ? `<button type="button" class="btn sm ghost" data-forget="${f.id}">Forget</button>` : ''}</label>`).join('')}</div>
      <div class="row-end"><button class="btn primary" data-recover>Make a private note</button></div>`;
    $('[data-recover]', m.el).onclick = async () => {
      const ids = $$('input[data-fid]:checked', m.el).map((x) => Number(x.dataset.fid));
      if (!ids.length) { toast('Tick at least one file', 'error'); return; }
      try { await api('/api/drive/unattached/recover', { method: 'POST', body: { ids } }); toast('Saved as a private note in My Notes'); draw(); } catch (err) { errToast(err); }
    };
  };
  m.body.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-forget]');
    if (!b) return;
    e.preventDefault();
    if (!(await confirmBox('Forget this upload in Chat-Dock? The file stays in your Google Drive.', { okText: 'Forget' }))) return;
    try { await api(`/api/drive/unattached/${b.dataset.forget}`, { method: 'DELETE' }); draw(); } catch (err) { errToast(err); }
  });
  draw();
}
