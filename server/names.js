// Generates anonymous tech / gamer style handles. Nothing here is tied to a real identity.
import crypto from 'node:crypto';

const ADJ = [
  'Neon', 'Shadow', 'Quantum', 'Cyber', 'Pixel', 'Turbo', 'Glitch', 'Hyper', 'Rogue', 'Crimson',
  'Frost', 'Void', 'Nova', 'Binary', 'Static', 'Phantom', 'Atomic', 'Lunar', 'Solar', 'Silent',
  'Rapid', 'Hex', 'Nano', 'Mega', 'Ultra', 'Toxic', 'Stealth', 'Blaze', 'Dark', 'Arc',
  'Zero', 'Omega', 'Alpha', 'Vector', 'Sonic', 'Infra', 'Chrome', 'Laser', 'Retro', 'Cosmic',
  'Feral', 'Night', 'Storm', 'Iron', 'Ghost', 'Prism', 'Volt', 'Async', 'Null', 'Root',
];
const NOUN = [
  'Kernel', 'Ronin', 'Packet', 'Sniper', 'Daemon', 'Wizard', 'Coder', 'Ninja', 'Raider', 'Pirate',
  'Falcon', 'Wolf', 'Dragon', 'Knight', 'Golem', 'Phoenix', 'Viper', 'Cipher', 'Proxy', 'Socket',
  'Glider', 'Titan', 'Specter', 'Hunter', 'Bot', 'Router', 'Compiler', 'Overlord', 'Samurai', 'Reaper',
  'Mage', 'Bandit', 'Sprite', 'Shard', 'Core', 'Node', 'Byte', 'Jet', 'Rider', 'Hacker',
  'Pilot', 'Shogun', 'Lancer', 'Ranger', 'Mecha', 'Kraken', 'Oracle', 'Vandal', 'Cobra', 'Thread',
];
const TAGS = ['GG', 'XP', 'OP', 'FPS', 'RPG', 'AFK', 'EXE', 'DEV', 'BIT', 'LVL'];

const pick = (arr) => arr[crypto.randomInt(arr.length)];

export function randomName() {
  const a = pick(ADJ);
  const n = pick(NOUN);
  const num = crypto.randomInt(10, 9999);
  const styles = [
    () => `${a}${n}${num}`,
    () => `${a}_${n}`,
    () => `${a}${n}_${pick(TAGS)}`,
    () => `x${a}${n}x`,
    () => `${a}${n}_${crypto.randomBytes(2).toString('hex')}`,
    () => `The${a}${n}`,
    () => `${n}Of${a}`,
  ];
  const username = pick(styles)();
  return { username, displayName: `${a} ${n}` };
}

export const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const RESERVED = new Set(['admin', 'administrator', 'system', 'support', 'saved', 'group', 'lobby',
  'notenexus', 'moderator', 'root', 'null', 'undefined', 'everyone', 'official', 'staff']);

export function usernameProblem(name) {
  if (typeof name !== 'string' || !USERNAME_RE.test(name)) {
    return 'Use 5-32 characters: letters, numbers and _ , starting with a letter.';
  }
  if (RESERVED.has(name.toLowerCase())) return 'That username is reserved.';
  return null;
}
