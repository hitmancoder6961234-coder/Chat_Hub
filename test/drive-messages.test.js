// Lightweight checks for the Google Drive file-error wording and page (O6). No server, database or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { driveFileMessage, canOfferReconnect, fileErrorPage } from '../server/drive-messages.js';

const DELETED = 'This file is no longer in its owner\'s Google Drive (it was deleted or access was removed).';
const BUSY = 'Google Drive is unavailable right now. Try again in a moment.';

test('revoked/expired access: owner is told to reconnect their own Drive', () => {
  const m = driveFileMessage('reconnect', { isOwner: true, fallback: 'x' });
  assert.match(m, /your Google Drive expired or was removed/);
  assert.match(m, /Reconnect Google Drive/);
  assert.doesNotMatch(m, /uploader/);
  assert.equal(canOfferReconnect('reconnect', { isOwner: true }), true);
});

test('revoked/expired access: a shared recipient is told the uploader must reconnect, with no action', () => {
  const m = driveFileMessage('reconnect', { isOwner: false, fallback: 'x' });
  assert.match(m, /uploader's Google Drive access expired or was removed/);
  assert.match(m, /They need to reconnect/);
  assert.equal(canOfferReconnect('reconnect', { isOwner: false }), false);
});

test('manual disconnect: owner and recipient get different wording', () => {
  assert.match(driveFileMessage('owner_disconnected', { isOwner: true }), /You disconnected Google Drive/);
  assert.equal(canOfferReconnect('owner_disconnected', { isOwner: true }), true);
  assert.equal(driveFileMessage('owner_disconnected', { isOwner: false }), 'The uploader\'s Google Drive is disconnected, so this file can\'t be opened right now.');
  assert.equal(canOfferReconnect('owner_disconnected', { isOwner: false }), false);
});

test('permanently deleted file keeps its own message and is never an authorization problem', () => {
  for (const isOwner of [true, false]) {
    assert.equal(driveFileMessage('missing', { isOwner, fallback: DELETED }), DELETED);
    assert.equal(canOfferReconnect('missing', { isOwner }), false);
  }
});

test('temporary Google failures keep their own message and offer no reconnect', () => {
  for (const code of ['unavailable', 'timeout', 'quota', 'failed']) {
    assert.equal(driveFileMessage(code, { isOwner: true, fallback: BUSY }), BUSY);
    assert.equal(canOfferReconnect(code, { isOwner: true }), false);
  }
});

test('other codes (e.g. a different Google account) are unchanged and offer no reconnect', () => {
  const own = 'This file is in a different Google account than the one the uploader has connected now.';
  assert.equal(driveFileMessage('other_account', { isOwner: true, fallback: own }), own);
  assert.equal(canOfferReconnect('other_account', { isOwner: true }), false);
});

test('page: owner gets one explicit Reconnect link to the existing flow, no automatic redirect', () => {
  const html = fileErrorPage('msg', { reconnect: true });
  assert.equal((html.match(/href="\/drive\/connect"/g) || []).length, 1);
  assert.match(html, /target="_top"/);
  assert.doesNotMatch(html, /<script|http-equiv="refresh"|location\.(href|replace)/i);
});

test('page: recipients (no reconnect) get no Reconnect link', () => {
  const html = fileErrorPage('msg');
  assert.doesNotMatch(html, /\/drive\/connect/);
  assert.match(html, /File unavailable/);
});

test('page: the message is HTML-escaped', () => {
  const html = fileErrorPage('<img src=x onerror=alert(1)> & "q"');
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; &quot;q&quot;/);
});
