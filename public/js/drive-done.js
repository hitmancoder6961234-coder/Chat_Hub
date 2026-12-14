// Runs in the Google Drive connect popup after Google sends the user back.
// Tells the Chat-Dock window the result and closes; without a popup it goes back to Settings.
(function () {
  const r = new URLSearchParams(location.search).get('r') || 'failed';
  const text = {
    ok: ['✅', 'Google Drive connected'],
    denied: ['✋', 'You did not allow access to Google Drive'],
    noscope: ['⚠️', 'Google Drive access was not ticked, so nothing was connected'],
    expired: ['⌛', 'That link expired. Please try again'],
    off: ['⚙️', 'Google Drive storage is not set up on this server yet'],
    failed: ['⚠️', 'Google Drive could not be connected. Please try again'],
    taken: ['🔒', 'That Google account is already connected to another Chat-Dock member. Use your own Google account'],
  }[r] || ['⚠️', 'Google Drive could not be connected'];
  document.getElementById('ico').textContent = text[0];
  document.getElementById('msg').textContent = text[1];
  if (window.opener && !window.opener.closed) {
    try { window.opener.postMessage({ nnDrive: r }, location.origin); } catch (e) { /* */ }
    setTimeout(function () { window.close(); }, r === 'ok' ? 600 : 2500);
  } else {
    setTimeout(function () { location.replace('/#/settings?drive=' + encodeURIComponent(r)); }, r === 'ok' ? 800 : 3000);
  }
})();
