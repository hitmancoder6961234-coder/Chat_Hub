// Messages and the "File unavailable" page for Google Drive file errors.
// Pure functions (no database, no network) so the wording can be checked without a server.
//
// Who sees what:
// - The file's owner is told what happened to *their* Google Drive and gets a "Reconnect Google Drive" button.
//   The button is a plain link to the existing /drive/connect flow, so OAuth only starts when they click it,
//   and it always connects the signed-in member's own account.
// - Anyone else (a member the file is shared with, or anyone who can see a general/academic note) is told
//   that the uploader has to reconnect. They never get a reconnect action for someone else's account.
// Codes that are not about the connection (deleted file, Drive busy or unreachable, ...) keep their own message.

// Error codes that mean "the uploader's Google Drive connection needs attention".
const CONNECTION_CODES = new Set(['reconnect', 'owner_disconnected']);

const MESSAGES = {
  reconnect: {
    owner: 'Chat-Dock\'s access to your Google Drive expired or was removed, so this file can\'t be opened. '
      + 'Reconnect Google Drive to restore access. Your files are still in your Drive.',
    other: 'The uploader\'s Google Drive access expired or was removed. '
      + 'They need to reconnect their Google account in Chat-Dock before this file can be opened.',
  },
  owner_disconnected: {
    owner: 'You disconnected Google Drive, so this file can\'t be opened. '
      + 'Reconnect Google Drive to open it again. Nothing was deleted from your Drive.',
    other: 'The uploader\'s Google Drive is disconnected, so this file can\'t be opened right now.',
  },
};

// True when the viewer should be offered the "Reconnect Google Drive" action.
export function canOfferReconnect(code, { isOwner = false } = {}) {
  return Boolean(isOwner) && CONNECTION_CODES.has(code);
}

// The message for a Drive download error. `fallback` is the error's own message, used for every other code.
export function driveFileMessage(code, { isOwner = false, fallback = 'This file can\'t be opened right now.' } = {}) {
  const m = MESSAGES[code];
  if (!m) return fallback;
  return isOwner ? m.owner : m.other;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The HTML page shown when a file link is opened in the browser and the file can't be served.
export function fileErrorPage(message, { reconnect = false } = {}) {
  const action = reconnect
    ? `<p><a href="/drive/connect" target="_top" rel="nofollow" style="display:inline-block;background:#8b5cf6;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600">Reconnect Google Drive</a></p>
<p style="font-size:13px;color:#8b949e">You will be asked to sign in to Google. Choose the same Google account you used before.</p>`
    : '';
  return `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>File unavailable</title>
<body style="font-family:system-ui,sans-serif;background:#0d1117;color:#e6edf3;display:grid;place-items:center;min-height:90vh;margin:0;padding:20px">
<div style="max-width:440px;text-align:center"><div style="font-size:42px">📄</div><h2>File unavailable</h2><p>${escapeHtml(message)}</p>${action}<p><a style="color:#58a6ff" href="/" target="_top">Back to Chat-Dock</a></p></div>`;
}
