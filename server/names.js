// Generates anonymous technical handles (systems, networks, security, data). Nothing here is tied to a real identity.
import crypto from 'node:crypto';

const ADJ = [
  'Neon', 'Shadow', 'Quantum', 'Cyber', 'Pixel', 'Turbo', 'Glitch', 'Hyper', 'Rogue', 'Crimson',
  'Frost', 'Void', 'Nova', 'Binary', 'Static', 'Phantom', 'Atomic', 'Lunar', 'Solar', 'Silent',
  'Rapid', 'Hex', 'Nano', 'Mega', 'Ultra', 'Linear', 'Stealth', 'Parallel', 'Dark', 'Arc',
  'Zero', 'Omega', 'Alpha', 'Vector', 'Sonic', 'Infra', 'Chrome', 'Laser', 'Retro', 'Cosmic',
  'Logic', 'Night', 'Storm', 'Iron', 'Ghost', 'Prism', 'Volt', 'Async', 'Null', 'Root',
];
const NOUN = [
  'Kernel', 'Daemon', 'Packet', 'Cipher', 'Proxy', 'Socket', 'Router', 'Compiler', 'Thread', 'Mutex',
  'Pointer', 'Buffer', 'Stack', 'Heap', 'Cache', 'Shard', 'Core', 'Node', 'Byte', 'Vector',
  'Lambda', 'Tensor', 'Matrix', 'Opcode', 'Register', 'Syscall', 'Pipeline', 'Firewall', 'Gateway', 'Subnet',
  'Hash', 'Token', 'Bitmap', 'Codec', 'Parser', 'Runtime', 'Bytecode', 'Cluster', 'Container', 'Script',
  'Signal', 'Circuit', 'Qubit', 'Neuron', 'Sensor', 'Server', 'Oracle', 'Protocol', 'Crypto', 'Module',
];
const TAGS = ['404', 'SYS', 'OPS', 'CLI', 'API', 'TCP', 'EXE', 'DEV', 'BIT', 'GPU'];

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
  'notenexus', 'nexusbot', 'bot', 'moderator', 'owner', 'root', 'null', 'undefined', 'everyone', 'official', 'staff']);

export function usernameProblem(name) {
  if (typeof name !== 'string' || !USERNAME_RE.test(name)) {
    return 'Use 5-32 characters: letters, numbers and _ , starting with a letter.';
  }
  if (RESERVED.has(name.toLowerCase())) return 'That username is reserved.';
  return null;
}
