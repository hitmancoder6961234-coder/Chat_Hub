// Makes the owner password token for CHATDOCK_OWNER_PASSWORD_HASH. Run it on YOUR OWN PC:
//
//   node scripts/owner-password-hash.mjs
//
// It asks for the password twice (nothing is shown while you type) and prints a token: a one-way scrypt hash,
// the same kind Chat-Dock stores for every password. The password itself is never printed, saved or sent anywhere,
// and it cannot be worked out from the token. Put the token only in the server's settings, never in Git or a chat.
import crypto from 'node:crypto';

const MIN = 12; // stronger than the app's 6-character minimum, because this is the owner

function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) { reject(new Error('Run this in a terminal window (PowerShell), not through a pipe.')); return; }
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let pw = '';
    const done = (err) => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); stdout.write('\n'); if (err) reject(err); else resolve(pw); };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') { done(); return; }
        if (ch === '\u0003') { done(new Error('Cancelled.')); return; }
        if (ch === '\u0008' || ch === '\u007f') { pw = pw.slice(0, -1); continue; }
        if (ch >= ' ') pw += ch;
      }
    }
    stdin.on('data', onData);
  });
}

try {
  const a = await askHidden(`Owner password (at least ${MIN} characters): `);
  if (a.length < MIN) throw new Error(`Too short: use at least ${MIN} characters.`);
  if (a.length > 200) throw new Error('Too long: at most 200 characters.');
  const b = await askHidden('Type it again: ');
  if (a !== b) throw new Error('The two passwords are different. Nothing was made.');
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(a, salt, 64, { N: 16384, r: 8, p: 1 });
  const stored = `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
  console.log('\nYour token (put it in the server settings as CHATDOCK_OWNER_PASSWORD_HASH):\n');
  console.log(Buffer.from(stored, 'utf8').toString('base64url'));
  console.log('\nKeep your password safe. The token only lets the server CHECK the password; it cannot reveal it.');
} catch (e) {
  console.error(`\n${e.message}`);
  process.exit(1);
}
