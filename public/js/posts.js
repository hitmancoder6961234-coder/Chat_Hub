// Blogs, Notes Library and Campus Radar (news): lists, cards, composer, post page, profiles.
import { api, upload } from './api.js';
import { state } from './store.js';
import {
  $, $$, esc, html, md, plain, icon, avatar, roleBadge, timeAgo, fmtSize, FILE_ICON, toast, errToast,
  openModal, confirmBox, openMenu, openLightbox, copyText, debounce, local, lastSeenText, autosize,
} from './ui.js';
import { reactsHTML, bindReacts } from './reactions.js';
import { openWallpaperPicker } from './wallpaper.js';
import { startSecretChat } from './secret.js';
import { connectDrive, shareNote, moveNote, manageSubjects, ACAT_LABEL, myPerms } from './drive.js';

export const KIND = {
  blog: { section: 'blogs', title: 'Blogs', sub: 'Write-ups, tutorials, project stories and experiences', icon: 'blogs', newLabel: 'Write a blog', empty: 'No blogs yet. Be the first to write one!' },
  note: { section: 'notes', title: 'Notes Library', sub: 'PDFs, Word, slides, sheets and images — shared by everyone', icon: 'notes', newLabel: 'Upload notes', empty: 'No notes uploaded yet. Share your first PDF or photo notes!' },
  news: { section: 'news', title: 'Campus Radar', sub: 'Latest study updates, jobs, internships, exams and tech news', icon: 'news', newLabel: 'Post news', empty: 'No news yet.' },
};
export const NEWS_CATS = {
  Study: '#60a5fa', Jobs: '#34d399', Internships: '#a3e635', Tech: '#a78bfa', Exams: '#f87171', Events: '#fbbf24', Scholarships: '#f472b6', Other: '#94a3b8',
};
const FTYPES = [['', 'All files'], ['pdf', 'PDF'], ['image', 'Images'], ['doc', 'Word / Text'], ['slide', 'Slides'], ['sheet', 'Sheets'], ['code', 'Code'], ['archive', 'Zip']];

// ---------------------------------------------------------------- card
const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n || 0));
function techMeta(p) {
  const words = (p.body.match(/\S+/g) || []).length;
  const bytes = p.files.reduce((n, f) => n + f.size, 0);
  const iso = new Date(p.createdAt).toISOString().replace('T', ' ').slice(0, 19);
  return [`id:${p.id}`, `kind:${p.kind}`, `${words}w`, `~${Math.max(1, Math.round(words / 200))}min read`,
    p.files.length ? `${p.files.length} file${p.files.length === 1 ? '' : 's'} · ${fmtSize(bytes)}` : null,
    `views:${p.views}`, `utc:${iso}`].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('');
}
function deadlineHTML(d) {
  if (!d) return '';
  const end = new Date(`${d}T23:59:59`);
  if (Number.isNaN(end.getTime())) return `<span class="deadline">⏳ ${esc(d)}</span>`;
  const days = Math.ceil((end - Date.now()) / 86400_000);
  const label = end.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  if (days < 0) return `<span class="deadline closed">Closed · ${label}</span>`;
  return `<span class="deadline ${days <= 3 ? 'soon' : ''}">⏳ ${days === 0 ? 'Last day' : `${days} day${days === 1 ? '' : 's'} left`} · ${label}</span>`;
}

function filesHTML(p, full) {
  const imgs = p.files.filter((f) => f.kind === 'image');
  const others = p.files.filter((f) => f.kind !== 'image');
  let out = '';
  if (imgs.length) {
    const shown = full ? imgs : imgs.slice(0, 4);
    out += `<div class="img-grid n${Math.min(shown.length, 4)}">${shown.map((f, i) =>
      `<button class="img-cell" data-act="img" data-i="${i}"><img src="${esc(f.url)}" alt="${esc(f.name)}" loading="lazy" decoding="async">${!full && i === 3 && imgs.length > 4 ? `<span class="more-n">+${imgs.length - 4}</span>` : ''}</button>`).join('')}</div>`;
  }
  if (others.length) {
    out += `<div class="file-list">${others.map((f) => `
      <div class="file-row">
        <span class="f-ic k-${f.kind}">${FILE_ICON[f.kind] || '📎'}</span>
        <div class="f-meta"><b title="${esc(f.name)}">${esc(f.name)}</b><small>${f.kind.toUpperCase()} · ${fmtSize(f.size)}${f.storage === 'drive' ? ` · <span class="drive-tag" title="Stored in ${esc(p.author.displayName)}'s Google Drive">☁️ Drive</span>` : ''}${f.status === 'missing' ? ' · <span class="drive-warn">unavailable</span>' : ''}<span class="tech-only"> · ${esc(f.mime)} · ${f.size.toLocaleString()} B · file#${f.id}</span></small></div>
        ${f.kind === 'pdf' ? `<a class="icon-btn" href="${esc(f.url)}" target="_blank" rel="noopener" title="Open">${icon('open', 19)}</a>` : ''}
        <a class="icon-btn" href="${esc(f.url)}?download" download title="Download">${icon('download', 19)}</a>
      </div>`).join('')}</div>`;
    if (full) {
      const pdf = others.find((f) => f.kind === 'pdf');
      if (pdf && window.matchMedia('(min-width: 821px)').matches) {
        out += `<iframe class="pdf-view" src="${esc(pdf.url)}#view=FitH" title="${esc(pdf.name)}"></iframe>`;
      }
    }
  }
  return out;
}

function noteBadges(p) {
  if (p.kind !== 'note') return '';
  if (p.section === 'academic') return `<span class="cat acad">📚 ${esc(p.subject?.name || 'Subject')} · ${ACAT_LABEL[p.acat] || ''}</span>`;
  if (p.section === 'personal') return p.sharedWithMe ? `<span class="cat priv">👥 Shared with you by @${esc(p.author.username)}</span>` : '<span class="cat priv">🔒 Private</span>';
  return '';
}

export function postCard(p, { full = false } = {}) {
  const k = KIND[p.kind];
  const cat = p.category ? `<span class="cat" ${p.kind === 'news' ? `style="--c:${NEWS_CATS[p.category] || NEWS_CATS.Other}"` : ''}>${esc(p.category)}</span>` : '';
  const long = !full && p.body.length > 420;
  const body = full ? md(p.body) : md(long ? `${p.body.slice(0, 420).trimEnd()}…` : p.body);
  return `<article class="card post k-${p.kind} ${p.pinned ? 'pinned' : ''}" data-id="${p.id}">
    <header class="post-head">
      <a href="#/u/${esc(p.author.username)}" class="post-author">${avatar(p.author, 40)}
        <span><b>${esc(p.author.displayName)}</b>${roleBadge(p.author)}<small>@${esc(p.author.username)} · ${timeAgo(p.createdAt)}${p.updatedAt - p.createdAt > 60_000 ? ' · edited' : ''}</small></span></a>
      ${p.pinned ? `<span class="pin-badge" title="Pinned">${icon('pin', 16)}</span>` : ''}
      <button class="icon-btn" data-act="menu" aria-label="More">${icon('more', 20)}</button>
    </header>
    <div class="post-tags-row">${noteBadges(p)}${p.section === 'academic' ? '' : cat}${p.kind === 'news' ? deadlineHTML(p.deadline) : ''}</div>
    <h3 class="post-title">${full ? esc(p.title) : `<a href="#/post/${p.id}">${esc(p.title)}</a>`}</h3>
    ${p.body ? `<div class="post-body md">${body}</div>` : ''}
    ${long ? `<a class="read-more" href="#/post/${p.id}">Read more</a>` : ''}
    ${p.link ? `<a class="btn sm link-btn" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer">${icon('link', 16)} ${p.kind === 'news' ? 'Open link / apply' : 'Open link'}</a>` : ''}
    ${filesHTML(p, full)}
    ${p.tags.length ? `<div class="tag-row">${p.tags.map((t) => `<a class="tag" href="#/search?q=${encodeURIComponent(`#${t}`)}">#${esc(t)}</a>`).join('')}</div>` : ''}
    <div class="tech-meta">${techMeta(p)}</div>
    <footer class="post-foot">
      ${reactsHTML('post', p.id, p.reactions)}
      <div class="foot-right">
        <span class="views" title="${p.views} member${p.views === 1 ? '' : 's'} opened this">${icon('eye', 17)}<span>${compact(p.views)}</span></span>
        ${full ? '' : `<a class="comment-link" href="#/post/${p.id}">${icon('comment', 18)}<span>${p.commentCount || ''}</span></a>`}
        <button class="icon-btn save-btn ${p.saved ? 'on' : ''}" data-act="save" title="${p.saved ? 'Remove from saved' : 'Save for later'}" aria-pressed="${p.saved}">${icon('bookmark', 19)}</button>
      </div>
    </footer>
  </article>`;
}

// Actions on cards (menu, images). Reactions are bound separately.
function bindCards(root, lookup, { onDeleted, onChanged, onSaveToggled } = {}) {
  bindReacts(root);
  root.addEventListener('click', async (e) => {
    const card = e.target.closest('.card.post');
    if (!card) return;
    const p = lookup(Number(card.dataset.id));
    if (!p) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'save') {
      try {
        const { saved } = await api(`/api/bookmarks/${p.id}`, { method: 'POST' });
        p.saved = saved;
        const b = e.target.closest('[data-act]');
        b.classList.toggle('on', saved);
        b.setAttribute('aria-pressed', String(saved));
        b.title = saved ? 'Remove from saved' : 'Save for later';
        toast(saved ? 'Saved — find it under Saved 🔖' : 'Removed from saved');
        onSaveToggled?.(p);
      } catch (err) { errToast(err); }
    } else if (act === 'img') {
      openLightbox(p.files.filter((f) => f.kind === 'image'), Number(e.target.closest('[data-act]').dataset.i));
    } else if (act === 'menu') {
      const me = state.me;
      const canPin = p.section !== 'personal' && (me.role === 'admin' || (p.kind === 'news' && me.role === 'editor') || (p.section === 'academic' && myPerms().materials_edit));
      const ownPrivate = p.kind === 'note' && p.section === 'personal' && !p.sharedWithMe;
      const canMove = p.kind === 'note' && p.section !== 'personal' && myPerms().materials_edit;
      openMenu(e.target.closest('[data-act]'), [
        { label: 'Copy link', icon: 'link', onClick: () => copyText(`${location.origin}/#/post/${p.id}`) },
        { label: 'Copy as Markdown', icon: 'copy', onClick: () => copyText(`## ${p.title}\n\n${p.body}\n\n${location.origin}/#/post/${p.id}`) },
        navigator.share ? { label: 'Share…', icon: 'open', onClick: () => navigator.share({ title: p.title, url: `${location.origin}/#/post/${p.id}` }).catch(() => {}) } : null,
        canPin ? { label: p.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', onClick: async () => {
          try { const r = await api(`/api/posts/${p.id}`, { method: 'PATCH', body: { pinned: !p.pinned } }); onChanged?.(r.post); } catch (err) { errToast(err); }
        } } : null,
        ownPrivate ? { label: 'Share with members…', icon: 'open', onClick: () => shareNote(p) } : null,
        canMove ? { label: 'Move to…', icon: 'notes', onClick: () => moveNote(p, (np) => (np.section !== p.section || np.subject?.id !== p.subject?.id || np.acat !== p.acat ? onDeleted?.(p) : onChanged?.(np))) } : null,
        p.canEdit ? { label: 'Edit', icon: 'edit', onClick: () => openComposer(p.kind, { post: p, onSaved: onChanged }) } : null,
        p.canDelete ? { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
          const inDrive = p.files.some((f) => f.storage === 'drive');
          if (!(await confirmBox(inDrive ? 'Delete this post and its comments from Chat-Dock? The files stay in the uploader\'s Google Drive.' : 'Delete this post with all its files and comments?', { danger: true, okText: 'Delete' }))) return;
          try { await api(`/api/posts/${p.id}`, { method: 'DELETE' }); toast('Deleted'); onDeleted?.(p); } catch (err) { errToast(err); }
        } } : null,
      ]);
    }
  });
}

// ---------------------------------------------------------------- feed page
export function renderFeed(el, kind) {
  const k = KIND[kind];
  const st = { category: '', ftype: '', q: '', before: null, offset: 0, sort: local.get(`sort:${kind}`, 'latest'), more: false, loading: false, map: new Map(),
    section: local.get('notes:section', 'general'), acat: local.get('notes:acat', 'notes'), subject: 0, subjects: [] };
  const isNote = kind === 'note';
  el.innerHTML = `<div class="page">
    <header class="page-head glass feed-head">
      <div class="ph-title">${icon(k.icon, 28)}<div><h1>${k.title}</h1><p>${k.sub}</p></div></div>
      <div class="ph-actions">
        <button class="icon-btn" data-wp title="Wallpaper for this section">${icon('wallpaper')}</button>
        <button class="btn primary new-btn" hidden>${icon('plus', 18)} <span>${k.newLabel}</span></button>
      </div>
    </header>
    <div class="filters glass">
      <div class="filter-top"><div class="search-inline">${icon('search', 18)}<input type="search" placeholder="Search ${k.title.toLowerCase()}…" maxlength="80"></div>
        <div class="seg sort-seg" title="Sort">${[['latest', 'Latest'], ['top', 'Top'], ['discussed', 'Discussed'], ['viewed', 'Viewed']].map(([v, l]) => `<button data-sort="${v}">${l}</button>`).join('')}</div></div>
      ${isNote ? `<div class="notes-nav">
        <div class="seg sec-seg">${[['general', '📂 General Notes'], ['academic', '📚 Academic'], ['personal', '🔒 My Notes']].map(([v, l]) => `<button data-section="${v}">${l}</button>`).join('')}</div>
        <div class="acad-nav" hidden>
          <div class="seg acat-seg">${Object.entries(ACAT_LABEL).map(([v, l]) => `<button data-acat="${v}">${l}</button>`).join('')}</div>
          <div class="chips subj-chips"></div>
        </div>
        <p class="sec-hint muted small"></p>
      </div>` : ''}
      ${kind === 'note' ? `<div class="chips ftypes">${FTYPES.map(([v, l]) => `<button class="chip ${v === '' ? 'on' : ''}" data-ftype="${v}">${v ? FILE_ICON[v] : '🗂️'} ${l}</button>`).join('')}</div>` : ''}
      <div class="chips cats"></div>
    </div>
    <div class="feed"></div>
    <div class="feed-more" hidden><button class="btn ghost">Load more</button></div>
  </div>
  <button class="fab" hidden aria-label="${k.newLabel}">${icon('plus', 26)}</button>`;
  const feed = $('.feed', el);
  const newBtn = $('.new-btn', el);
  const fab = $('.fab', el);
  const cats = $('.cats', el);

  const HINT = {
    general: 'Random notes, quick revision, important info and other study material shared by everyone.',
    academic: 'Subject-wise Notes, Practical and Assignment files. Everyone can view and download.',
    personal: 'Only you can see these, unless you share one with chosen members.',
  };
  const NEW_LABEL = { general: 'Upload notes', academic: 'Add material', personal: 'Add private note' };
  const EMPTY = {
    general: k.empty,
    academic: 'Nothing here yet for this subject and category.',
    personal: 'No private notes yet. Upload notes only you can see.',
  };
  async function loadSubjects() {
    try { st.subjects = (await api('/api/subjects')).subjects; } catch { st.subjects = []; }
    if (st.subject && !st.subjects.some((x) => x.id === st.subject)) st.subject = 0;
    const can = myPerms().subjects;
    $('.subj-chips', el).innerHTML = `<button class="chip ${st.subject ? '' : 'on'}" data-subject="0">All subjects</button>${st.subjects.map((x) => `<button class="chip ${x.id === st.subject ? 'on' : ''}" data-subject="${x.id}">${esc(x.name)} <small>${x.counts[st.acat] || ''}</small></button>`).join('')}${can ? `<button class="chip add-chip" data-subjects>${icon('plus', 15)} Add / manage subjects</button>` : ''}${!st.subjects.length && !can ? '<span class="muted small">No subjects yet.</span>' : ''}`;
  }
  function syncNoteNav() {
    if (!isNote) return;
    $$('[data-section]', el).forEach((x) => x.classList.toggle('on', x.dataset.section === st.section));
    $$('[data-acat]', el).forEach((x) => x.classList.toggle('on', x.dataset.acat === st.acat));
    $('.acad-nav', el).hidden = st.section !== 'academic';
    cats.hidden = st.section === 'academic';
    $('.sec-hint', el).textContent = HINT[st.section];
    $('span', newBtn).textContent = NEW_LABEL[st.section];
    fab.setAttribute('aria-label', NEW_LABEL[st.section]);
    if (st.section === 'academic') loadSubjects();
  }

  if (kind === 'news') {
    cats.innerHTML = `<button class="chip on" data-cat="">All</button>${Object.entries(NEWS_CATS).map(([c, col]) => `<button class="chip" data-cat="${c}" style="--c:${col}">${c}</button>`).join('')}`;
  }

  async function load(reset) {
    if (st.loading) return;
    st.loading = true;
    if (reset) { st.before = null; st.offset = 0; feed.innerHTML = '<div class="loading-row"><span class="spin"></span></div>'; }
    try {
      const qs = new URLSearchParams({ kind });
      if (isNote) {
        qs.set('section', st.section);
        if (st.section === 'academic') { qs.set('acat', st.acat); if (st.subject) qs.set('subject', st.subject); }
      }
      if (st.category) qs.set('category', st.category);
      if (st.ftype) qs.set('ftype', st.ftype);
      if (st.q) qs.set('q', st.q);
      if (st.sort !== 'latest') { qs.set('sort', st.sort); if (st.offset) qs.set('offset', st.offset); } else if (st.before) qs.set('before', st.before);
      const data = await api(`/api/posts?${qs}`);
      if (reset) {
        feed.innerHTML = '';
        st.map.clear();
        newBtn.hidden = fab.hidden = !data.canPost;
        if (kind !== 'news' && !(isNote && st.section === 'academic')) {
          cats.innerHTML = data.categories.length ? `<button class="chip ${st.category ? '' : 'on'}" data-cat="">${kind === 'note' ? 'All subjects' : 'All topics'}</button>${data.categories.map((c) => `<button class="chip ${c === st.category ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}` : '';
        }
        const top = Math.max(0, ...data.posts.map((p) => p.id), ...data.pinned.map((p) => p.id));
        if (!st.q && !st.category && !st.ftype && (!isNote || st.section === 'general')) local.set(`seen:${kind}`, Math.max(top, local.get(`seen:${kind}`, 0)));
        window.dispatchEvent(new Event('nn:seen'));
      }
      const list = [...data.pinned, ...data.posts];
      for (const p of list) st.map.set(p.id, p);
      feed.insertAdjacentHTML('beforeend', list.map((p) => postCard(p)).join(''));
      if (reset && !list.length) {
        feed.innerHTML = `<div class="empty card">${st.q || st.category || st.ftype ? 'Nothing matches that filter.' : isNote ? EMPTY[st.section] : k.empty}</div>`;
      }
      st.more = data.more;
      st.before = data.posts.length ? data.posts[data.posts.length - 1].id : st.before;
      st.offset += data.posts.length;
      $('.feed-more', el).hidden = !st.more;
    } catch (e) {
      if (reset) feed.innerHTML = `<div class="empty card">${esc(e.message)}</div>`; else errToast(e);
    } finally { st.loading = false; }
  }

  bindCards(feed, (id) => st.map.get(id), {
    onDeleted: (p) => { st.map.delete(p.id); $(`.card.post[data-id="${p.id}"]`, feed)?.remove(); },
    onChanged: (p) => {
      st.map.set(p.id, p);
      const old = $(`.card.post[data-id="${p.id}"]`, feed);
      if (old) old.outerHTML = postCard(p);
    },
  });
  el.addEventListener('click', (e) => {
    const sec = e.target.closest('[data-section]');
    if (sec) { st.section = sec.dataset.section; st.category = ''; local.set('notes:section', st.section); syncNoteNav(); load(true); return; }
    const ac = e.target.closest('[data-acat]');
    if (ac) { st.acat = ac.dataset.acat; local.set('notes:acat', st.acat); syncNoteNav(); load(true); return; }
    const sj = e.target.closest('[data-subject]');
    if (sj) { st.subject = Number(sj.dataset.subject); $$('[data-subject]', el).forEach((x) => x.classList.toggle('on', x === sj)); load(true); return; }
    if (e.target.closest('[data-subjects]')) { manageSubjects(() => loadSubjects()); return; }
    const c = e.target.closest('[data-cat]');
    if (c) { st.category = c.dataset.cat; $$('[data-cat]', el).forEach((x) => x.classList.toggle('on', x === c)); load(true); return; }
    const so = e.target.closest('[data-sort]');
    if (so) { st.sort = so.dataset.sort; local.set(`sort:${kind}`, st.sort); $$('[data-sort]', el).forEach((x) => x.classList.toggle('on', x === so)); load(true); return; }
    const f = e.target.closest('[data-ftype]');
    if (f) { st.ftype = f.dataset.ftype; $$('[data-ftype]', el).forEach((x) => x.classList.toggle('on', x === f)); load(true); }
  });
  $('.search-inline input', el).oninput = debounce((e) => { st.q = e.target.value.trim(); load(true); }, 350);
  $('.feed-more button', el).onclick = () => load(false);
  $('[data-wp]', el).onclick = () => openWallpaperPicker(k.section);
  $$('[data-sort]', el).forEach((x) => x.classList.toggle('on', x.dataset.sort === st.sort));
  const compose = () => openComposer(kind, { onSaved: () => load(true), ctx: isNote ? { section: st.section, acat: st.acat, subjectId: st.subject } : null });
  newBtn.onclick = compose;
  fab.onclick = compose;
  syncNoteNav();
  load(true);
}

// ---------------------------------------------------------------- composer
export function openComposer(kind, { post = null, onSaved, ctx = null } = {}) {
  const k = KIND[kind];
  const editing = !!post;
  const section = kind === 'note' ? (editing ? post.section : ctx?.section || 'general') : null;
  const academic = section === 'academic';
  const canPin = state.me.role === 'admin' || (kind === 'news' && state.me.role === 'editor');
  const m = openModal({ title: editing ? 'Edit post' : section === 'academic' ? 'Add academic material' : section === 'personal' ? 'Add private note' : k.newLabel, wide: true });
  const catField = academic
    ? `<label class="field"><span>Subject</span><select name="subjectId" ${editing ? 'disabled' : ''}></select></label>
       <label class="field"><span>Category</span><select name="acat" ${editing ? 'disabled' : ''}>${Object.entries(ACAT_LABEL).map(([v, l]) => `<option value="${v}" ${(post?.acat || ctx?.acat) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`
    : kind === 'news'
    ? `<label class="field"><span>Category</span><select name="category">${Object.keys(NEWS_CATS).map((c) => `<option ${post?.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>`
    : `<label class="field"><span>${kind === 'note' ? 'Subject' : 'Topic'}</span><input name="category" maxlength="40" list="cat-list" placeholder="${kind === 'note' ? 'e.g. COA, DBMS, Maths-III' : 'e.g. Web Dev, DevOps, College life'}" value="${esc(post?.category || '')}"><datalist id="cat-list"></datalist></label>`;
  const where = kind === 'note' && !editing ? `<div class="drive-line muted small">${section === 'personal' ? '🔒 <b>My Notes</b>: only you can see this. You can share it with chosen members later.' : section === 'academic' ? '📚 <b>Academic Materials</b>: visible to everyone; managed by admins and authorised members.' : '📂 <b>General Notes</b>: visible to everyone.'} <span class="drive-where"></span></div>` : '';
  m.body.innerHTML = `${where}<form class="form composer-form">
    <label class="field"><span>Title</span><input name="title" maxlength="150" required value="${esc(post?.title || '')}" placeholder="${kind === 'news' ? 'e.g. TCS NQT 2027 registrations open' : kind === 'note' ? 'e.g. COA Module 3 — Pipelining notes' : 'Give it a catchy title'}"></label>
    <div class="grid-2">${catField}${academic ? '</div><div class="grid-2">' : ''}
      <label class="field"><span>Tags</span><input name="tags" maxlength="200" placeholder="exam, gate, unit3" value="${esc(post?.tags?.join(', ') || '')}"></label></div>
    <label class="field"><span>${kind === 'note' ? 'Description (optional)' : kind === 'news' ? 'Details' : 'Write your blog'}</span>
      <div class="md-tools"><button type="button" data-w="**">B</button><button type="button" data-w="*"><i>I</i></button><button type="button" data-w="\`">&lt;/&gt;</button><button type="button" data-l="- ">• List</button><button type="button" data-l="# ">H</button></div>
      <textarea name="body" maxlength="20000" rows="${kind === 'blog' ? 10 : 5}" placeholder="Supports **bold**, *italic*, \`code\`, lists and links">${esc(post?.body || '')}</textarea></label>
    ${kind === 'news' || kind === 'blog' ? `<div class="grid-2">
      <label class="field"><span>Link (optional)</span><input name="link" type="url" maxlength="500" placeholder="https://…" value="${esc(post?.link || '')}"></label>
      ${kind === 'news' ? `<label class="field"><span>Deadline / date (optional)</span><input name="deadline" type="date" value="${esc(post?.deadline || '')}"></label>` : '<span></span>'}
    </div>` : ''}
    ${editing ? '' : `<label class="dropzone" tabindex="0">${icon('attach', 28)}<b>${kind === 'note' ? 'Add your notes files' : 'Attach files (optional)'}</b>
      <span>Images, PDF, Word, PowerPoint, Excel, text, code, zip — up to 10 files</span>
      <input type="file" name="files" multiple hidden accept=".jpg,.jpeg,.png,.gif,.webp,.bmp,.avif,.pdf,.doc,.docx,.odt,.rtf,.txt,.md,.ppt,.pptx,.odp,.xls,.xlsx,.ods,.csv,.zip,.rar,.7z,.c,.cpp,.h,.java,.py,.js,.ts,.html,.css,.json,.ipynb,.sql,.kt,.go,.rs"></label>
      <div class="picked"></div>`}
    ${canPin && !editing ? '<label class="check-row"><input type="checkbox" name="pinned"> Pin to top</label>' : ''}
    <div class="progress" hidden><i></i></div>
    <div class="row-end"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn primary" type="submit">${editing ? 'Save' : 'Publish'}</button></div>
  </form>`;
  const f = $('form', m.el);
  autosize(f.body, 420);
  let drive = { enabled: false, connected: false };
  if (kind === 'note' && !editing) {
    api('/api/drive').then((d) => {
      drive = d;
      const w = $('.drive-where', m.el);
      if (!w || !d.enabled) return;
      w.innerHTML = d.connected ? '<br>☁️ Files are saved in <b>your Google Drive</b> (Chat-Dock folder).' : '<br>☁️ Files are saved in <b>your own Google Drive</b>. You\'ll be asked to connect it when you publish.';
    }).catch(() => {});
  }
  if (academic) {
    api('/api/subjects').then((d) => {
      const sel = f.subjectId;
      sel.innerHTML = d.subjects.length ? d.subjects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('') : '<option value="">No subjects yet: add one first</option>';
      const want = post?.subject?.id || ctx?.subjectId;
      if (want) sel.value = String(want);
    }).catch(() => {});
  }
  if (kind !== 'news' && !academic) {
    api(`/api/posts?kind=${kind}`).then((d) => { $('#cat-list', m.el).innerHTML = d.categories.map((c) => `<option value="${esc(c)}">`).join(''); }).catch(() => {});
  }
  $('.md-tools', m.el).onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const ta = f.body;
    const [s, en] = [ta.selectionStart, ta.selectionEnd];
    const sel = ta.value.slice(s, en);
    if (b.dataset.w) { const w = b.dataset.w; ta.setRangeText(`${w}${sel || 'text'}${w}`, s, en, 'select'); }
    else { const ls = ta.value.lastIndexOf('\n', s - 1) + 1; ta.setRangeText(b.dataset.l, ls, ls, 'end'); }
    ta.focus();
  };
  let files = [];
  const picked = $('.picked', m.el);
  const showPicked = () => {
    if (!picked) return;
    picked.innerHTML = files.map((fl, i) => `<span class="pick">${FILE_ICON[kindOfName(fl.name)] || '📎'} ${esc(fl.name)} <small>${fmtSize(fl.size)}</small><button type="button" data-rm="${i}" aria-label="Remove">✕</button></span>`).join('');
  };
  if (!editing) {
    const dz = $('.dropzone', m.el);
    const input = $('input[type=file]', m.el);
    // Every picked file gets an id that stays the same on retries, so Drive never gets duplicates.
    const tag = (list) => [...list].map((fl) => { fl.nnKey = fl.nnKey || (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`); return fl; });
    input.onchange = () => { files = [...files, ...tag(input.files)].slice(0, 10); input.value = ''; showPicked(); };
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('over'));
    dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); files = [...files, ...tag(e.dataTransfer.files)].slice(0, 10); showPicked(); });
    picked.onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(Number(b.dataset.rm), 1); showPicked(); } };
  }
  $('[data-cancel]', m.el).onclick = () => m.close();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    // First upload: ask for Google Drive before sending anything (the picked files stay in this form).
    if (kind === 'note' && !editing && drive.enabled && !drive.connected) {
      if (!(await connectDrive())) { btn.disabled = false; return; }
      drive.connected = true;
    }
    try {
      let saved;
      if (editing) {
        const body = { title: f.title.value, body: f.body.value, tags: f.tags.value };
        if (f.category) body.category = f.category.value;
        if (f.link) body.link = f.link.value;
        if (f.deadline) body.deadline = f.deadline.value;
        saved = (await api(`/api/posts/${post.id}`, { method: 'PATCH', body })).post;
      } else {
        if (kind === 'note' && !files.length) { toast('Add at least one file', 'error'); btn.disabled = false; return; }
        const fd = new FormData();
        fd.append('kind', kind);
        for (const name of ['title', 'body', 'category', 'tags', 'link', 'deadline']) if (f[name]) fd.append(name, f[name].value);
        if (kind === 'note') {
          fd.append('section', section);
          if (academic) { fd.append('subjectId', f.subjectId.value); fd.append('acat', f.acat.value); }
          fd.append('keys', JSON.stringify(files.map((fl) => fl.nnKey || '')));
        }
        if (f.pinned?.checked) fd.append('pinned', '1');
        for (const fl of files) fd.append('files', fl);
        const bar = $('.progress', m.el);
        if (files.length) bar.hidden = false;
        const send = () => upload('/api/posts', fd, (p, phase) => {
          $('i', bar).style.width = `${Math.round(p * 100)}%`;
          if (phase === 'sent' && kind === 'note' && drive.enabled) { bar.dataset.label = 'Saving to Google Drive…'; btn.textContent = 'Saving to Drive…'; }
        });
        try { saved = (await send()).post; } catch (err) {
          // Drive connection missing / expired: reconnect, then resume the same upload automatically.
          if (err.status === 409 && ['not_connected', 'reconnect'].includes(err.data?.drive)) {
            if (!(await connectDrive({ reason: err.message }))) throw err;
            saved = (await send()).post;
          } else throw err;
        } finally { delete bar.dataset.label; btn.textContent = 'Publish'; }
      }
      toast(editing ? 'Saved' : 'Published 🎉');
      m.close();
      onSaved?.(saved);
    } catch (err) { errToast(err); btn.disabled = false; }
  };
  setTimeout(() => f.title.focus(), 50);
}
function kindOfName(n) {
  const ext = n.split('.').pop().toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (['ppt', 'pptx', 'odp'].includes(ext)) return 'slide';
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return 'sheet';
  if (['zip', 'rar', '7z'].includes(ext)) return 'archive';
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md'].includes(ext)) return 'doc';
  return 'code';
}

// ---------------------------------------------------------------- single post page
export function renderPost(el, id) {
  let post = null;
  let replyTo = null;
  el.innerHTML = '<div class="page narrow"><div class="loading-row"><span class="spin"></span></div></div>';
  const page = $('.page', el);

  async function load() {
    try {
      post = (await api(`/api/posts/${id}`)).post;
      draw();
    } catch (e) { page.innerHTML = `<div class="empty card">${esc(e.message)}<br><a href="#/notes">Back</a></div>`; }
  }
  function commentHTML(c, { top = false } = {}) {
    return `<div class="comment ${c.parentId && !top ? 'reply' : ''} ${c.pinned ? 'is-pinned' : ''}" data-cid="${c.id}">
      <a href="#/u/${esc(c.author.username)}">${avatar(c.author, c.parentId ? 28 : 34)}</a>
      <div class="c-main">
        ${top ? `<div class="pinned-label">${icon('pin', 14)} Pinned by ${esc(post.author.displayName)}</div>` : ''}
        <div class="c-bubble"><a class="c-name" href="#/u/${esc(c.author.username)}">${esc(c.author.displayName)}</a>${roleBadge(c.author)}${c.author.id === post.author.id ? '<span class="op-tag">author</span>' : ''}
          <div class="md">${md(c.body)}</div></div>
        <div class="c-foot"><small>${timeAgo(c.createdAt)}</small>
          <button class="link-sm" data-reply="${c.id}" data-name="${esc(c.author.displayName)}">Reply</button>
          ${post.canPinComment ? `<button class="link-sm" data-pinc="${c.pinned ? '' : c.id}">${c.pinned ? 'Unpin' : 'Pin'}</button>` : ''}
          ${c.canDelete ? `<button class="link-sm danger" data-del="${c.id}">Delete</button>` : ''}
          <small class="tech-only">#${c.id}</small>
          ${reactsHTML('comment', c.id, c.reactions)}</div>
      </div></div>`;
  }
  function draw() {
    const roots = post.comments.filter((c) => !c.parentId);
    const kids = (pid) => post.comments.filter((c) => c.parentId === pid);
    const pinnedC = post.comments.find((c) => c.pinned);
    page.innerHTML = `
      <a class="back-link glass" href="#/${KIND[post.kind].section}">${icon('back', 18)} ${KIND[post.kind].title}</a>
      <div class="post-wrap">${postCard(post, { full: true })}</div>
      <section class="card comments">
        <h3>${post.comments.length} comment${post.comments.length === 1 ? '' : 's'}</h3>
        ${pinnedC ? `<div class="c-pinned">${commentHTML(pinnedC, { top: true })}${pinnedC.parentId ? '' : kids(pinnedC.id).map((k) => commentHTML(k)).join('')}</div>` : ''}
        <div class="c-list">${roots.filter((c) => !(pinnedC && c.id === pinnedC.id)).map((c) => commentHTML(c) + kids(c.id).map((k) => commentHTML(k)).join('')).join('') || (pinnedC ? '' : '<p class="muted">No comments yet. Start the discussion!</p>')}</div>
        <form class="c-form">
          <div class="c-replying" hidden></div>
          <div class="c-input">${avatar(state.me, 34)}<textarea name="body" rows="1" maxlength="2000" placeholder="Write a comment…" required></textarea>
          <button class="icon-btn send" aria-label="Send">${icon('send', 20)}</button></div>
        </form>
      </section>`;
    const f = $('.c-form', page);
    autosize(f.body, 160);
    f.body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer:fine)').matches) { e.preventDefault(); f.requestSubmit(); } });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = f.body.value.trim();
      if (!body) return;
      try {
        await api(`/api/posts/${post.id}/comments`, { method: 'POST', body: { body, parentId: replyTo } });
        replyTo = null;
        await load();
        $('.c-list', page)?.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (err) { errToast(err); }
    };
  }
  bindCards(page, () => post, { // also binds reactions for the post and its comments
    onDeleted: () => { location.hash = `#/${KIND[post.kind].section}`; },
    onChanged: () => load(),
  });
  page.addEventListener('click', async (e) => {
    const r = e.target.closest('[data-reply]');
    if (r) {
      replyTo = Number(r.dataset.reply);
      const bar = $('.c-replying', page);
      bar.hidden = false;
      bar.innerHTML = `Replying to <b>${esc(r.dataset.name)}</b> <button type="button" class="link-sm">Cancel</button>`;
      $('button', bar).onclick = () => { replyTo = null; bar.hidden = true; };
      $('.c-form textarea', page).focus();
      return;
    }
    const pc = e.target.closest('[data-pinc]');
    if (pc) {
      try {
        await api(`/api/posts/${post.id}/pin-comment`, { method: 'POST', body: { commentId: pc.dataset.pinc ? Number(pc.dataset.pinc) : null } });
        toast(pc.dataset.pinc ? 'Comment pinned 📌' : 'Comment unpinned');
        load();
      } catch (err) { errToast(err); }
      return;
    }
    const d = e.target.closest('[data-del]');
    if (d && await confirmBox('Delete this comment?', { danger: true, okText: 'Delete' })) {
      try { await api(`/api/comments/${d.dataset.del}`, { method: 'DELETE' }); load(); } catch (err) { errToast(err); }
    }
  });
  load();
}

// ---------------------------------------------------------------- profile
export function renderProfile(el, username) {
  el.innerHTML = '<div class="page narrow"><div class="loading-row"><span class="spin"></span></div></div>';
  const page = $('.page', el);
  (async () => {
    try {
      const { user: u, counts } = await api(`/api/users/${encodeURIComponent(username)}`);
      const me = state.me;
      const isMe = u.id === me.id;
      page.innerHTML = `
        <section class="card profile">
          <div class="pf-top">${avatar(u, 92)}
            <div><h1>${esc(u.displayName)} ${roleBadge(u)}</h1><p class="muted">@${esc(u.username)}</p>
            <p class="muted small">${u.online === null ? 'last seen recently' : esc(lastSeenText(u))} · joined ${new Date(u.joined).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</p></div></div>
          ${u.bio ? `<p class="pf-bio">${esc(u.bio)}</p>` : ''}
          <div class="pf-stats"><span><b>${counts.blogs || 0}</b> blogs</span><span><b>${counts.notes || 0}</b> notes</span><span><b>${counts.news || 0}</b> news</span></div>
          <div class="pf-actions">
            ${isMe ? '<a class="btn ghost" href="#/settings">Edit profile</a>' : u.acceptsDm ? `<a class="btn primary" href="#/private/dm-${u.id}">${icon('send', 18)} Message</a>
              <button class="btn ghost secret-start">${icon('lock', 18)} Secret chat</button>` : '<span class="muted small">Not accepting private messages</span>'}
            ${isMe ? '' : `<button class="btn ghost sm" data-copy-user>${icon('copy', 16)} @${esc(u.username)}</button>`}
            ${me.role === 'admin' && !isMe ? `<select class="role-sel" aria-label="Role"><option value="member">Member</option><option value="editor">News editor</option><option value="admin">Admin</option></select>` : ''}
          </div>
        </section>
        <div class="chips pf-tabs"><button class="chip on" data-k="blog">Blogs</button><button class="chip" data-k="note">Notes</button><button class="chip" data-k="news">News</button></div>
        <div class="feed pf-feed"></div>`;
      const sb = $('.secret-start', page);
      if (sb) sb.onclick = () => startSecretChat(u);
      const cu = $('[data-copy-user]', page);
      if (cu) cu.onclick = () => copyText(`@${u.username}`);
      const sel = $('.role-sel', page);
      if (sel) {
        sel.value = u.role;
        sel.onchange = async () => {
          try { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { role: sel.value } }); toast('Role updated'); } catch (err) { errToast(err); sel.value = u.role; }
        };
      }
      const map = new Map();
      const feed = $('.pf-feed', page);
      const show = async (kind) => {
        feed.innerHTML = '<div class="loading-row"><span class="spin"></span></div>';
        try {
          const d = await api(`/api/posts?kind=${kind}&author=${encodeURIComponent(u.username)}`);
          d.posts.forEach((p) => map.set(p.id, p));
          feed.innerHTML = d.posts.map((p) => postCard(p)).join('') || '<div class="empty card">Nothing here yet.</div>';
        } catch (err) { feed.innerHTML = `<div class="empty card">${esc(err.message)}</div>`; }
      };
      bindCards(feed, (id) => map.get(id), { onDeleted: (p) => $(`.card.post[data-id="${p.id}"]`, feed)?.remove(), onChanged: () => show($('.pf-tabs .on', page).dataset.k) });
      $('.pf-tabs', page).onclick = (e) => {
        const c = e.target.closest('.chip');
        if (!c) return;
        $$('.pf-tabs .chip', page).forEach((x) => x.classList.toggle('on', x === c));
        show(c.dataset.k);
      };
      show('blog');
    } catch (e) { page.innerHTML = `<div class="empty card">${esc(e.message)}</div>`; }
  })();
}

// ---------------------------------------------------------------- saved posts
export function renderSaved(el) {
  el.innerHTML = `<div class="page narrow">
    <header class="page-head glass"><div class="ph-title">${icon('saved', 28)}<div><h1>Saved</h1><p>Blogs, notes and news you bookmarked — only you see this list</p></div></div></header>
    <div class="chips saved-tabs"><button class="chip on" data-k="">All</button><button class="chip" data-k="note">Notes</button><button class="chip" data-k="blog">Blogs</button><button class="chip" data-k="news">News</button></div>
    <div class="feed"><div class="loading-row"><span class="spin"></span></div></div></div>`;
  const feed = $('.feed', el);
  let posts = [];
  let kind = '';
  const draw = () => {
    const list = posts.filter((p) => p.saved && (!kind || p.kind === kind));
    feed.innerHTML = list.map((p) => postCard(p)).join('') || '<div class="empty card">Nothing saved yet. Tap the 🔖 on any post to keep it here.</div>';
  };
  bindCards(feed, (id) => posts.find((p) => p.id === id), {
    onDeleted: (p) => { posts = posts.filter((x) => x.id !== p.id); draw(); },
    onChanged: (p) => { posts = posts.map((x) => (x.id === p.id ? p : x)); draw(); },
    onSaveToggled: () => setTimeout(draw, 300),
  });
  $('.saved-tabs', el).onclick = (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    kind = c.dataset.k;
    $$('.saved-tabs .chip', el).forEach((x) => x.classList.toggle('on', x === c));
    draw();
  };
  api('/api/bookmarks').then((d) => { posts = d.posts; draw(); }).catch((e) => { feed.innerHTML = `<div class="empty card">${esc(e.message)}</div>`; });
}

export { plain };
