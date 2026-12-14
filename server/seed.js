// Example content for a fresh site: a few demo members (anonymous tech handles), blogs, notes,
// news and a short conversation in the group chat. Runs once per database (flag in `meta`),
// never touches existing users or posts, and can be turned off with SEED_DEMO=0.
// Demo accounts get a random, unknown password, so nobody can log in as them.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const H = 3600_000;
const D = 24 * H;

const USERS = [
  { username: 'KernelPanic_404', name: 'Kernel Panic', bio: 'Systems & OS notes. Segfaults are my cardio.', role: 'editor' },
  { username: 'NullPointer_Ops', name: 'Null Pointer', bio: 'DSA + competitive programming. Ask me about graphs.' },
  { username: 'AsyncPhoenix', name: 'Async Phoenix', bio: 'Web dev, Node, a bit of cloud.' },
  { username: 'ByteCipher_7f', name: 'Byte Cipher', bio: 'Networks and security. Wireshark enjoyer.' },
  { username: 'VectorSocket', name: 'Vector Socket', bio: 'ML / data. Mostly cleaning CSVs, honestly.' },
];

const BLOGS = [
  {
    by: 2, ago: 52 * H, title: 'How I finally understood Big-O (without memorising tables)', category: 'DSA', tags: 'dsa,complexity,beginners',
    body: `Big-O stopped being scary once I asked **one question** for every loop: *how many times does this line run when n doubles?*

1. Single loop over n → doubles → **O(n)**
2. Loop inside a loop over n → four times → **O(n²)**
3. Halving the range each step (binary search) → one extra step → **O(log n)**

\`\`\`python
def first_duplicate(nums):
    seen = set()               # O(n) extra memory...
    for x in nums:             # ...buys an O(n) loop
        if x in seen:          # set lookup is O(1) on average
            return x
        seen.add(x)
    return None
\`\`\`

The nested-loop version is O(n²). For n = 10⁵ that's 10¹⁰ checks vs 10⁵: the difference between *instant* and *timeout*.

Spoiler for the next post: ||amortised analysis is just "average over the whole run"||.`,
  },
  {
    by: 3, ago: 30 * H, title: 'Deploying a Node app with Docker in 10 minutes', category: 'Web Dev', tags: 'docker,node,devops',
    body: `A minimal, production-ish setup I use for side projects:

\`\`\`dockerfile
FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
USER node
CMD ["node", "server.js"]
\`\`\`

Checklist:
- **Run as non-root** (\`USER node\`).
- **Persist data** with a volume or a bind mount; containers are disposable.
- Add a **HEALTHCHECK** so the orchestrator knows when it's actually up.
- Put a reverse proxy or a tunnel in front for **https**.

Bonus: build the image in GitHub Actions and pull it on the server, so the server never needs build tools.`,
  },
  {
    by: 4, ago: 14 * H, title: 'TCP vs UDP explained with one analogy', category: 'Networks', tags: 'networks,tcp,udp',
    body: `**TCP** is a registered letter: numbered pages, delivery confirmation, resend if lost, delivered *in order*.
**UDP** is shouting across the hall: fast, no confirmation, and if someone misses a word, too bad.

| | TCP | UDP |
|---|---|---|
| Connection | 3-way handshake | none |
| Ordering | guaranteed | no |
| Use it for | web, SSH, file transfer | video calls, DNS, live streams |

Try it yourself: \`nc -l 9000\` in one terminal and \`nc localhost 9000\` in another, then add \`-u\` to both for UDP.`,
  },
  {
    by: 5, ago: 4 * H, title: 'My study setup for end-sems: Pomodoro + active recall', category: 'Study Tips', tags: 'study,productivity,exams',
    body: `What actually moved my grades last semester:

- **50/10 Pomodoro** blocks, phone in another room.
- After each block, close the notes and write down *everything you remember*. Then check. That gap **is** your revision list.
- Solve **previous year papers** under a timer at least twice per subject.
- Sleep. Seriously. Memory consolidation happens at night.

Drop your own tips in the comments 👇`,
  },
];

const NOTES = [
  {
    by: 1, ago: 70 * H, title: 'Operating Systems: Unit 3 (CPU Scheduling) summary', category: 'Operating Systems', tags: 'os,scheduling,unit3',
    body: 'Short notes with formulas and a worked FCFS / SJF / Round Robin example. Good for quick revision before the internal.',
    file: { name: 'OS_Unit3_CPU_Scheduling.md', text: `# CPU Scheduling: quick notes

## Terms
- Arrival time (AT), Burst time (BT), Completion time (CT)
- Turnaround time  TAT = CT - AT
- Waiting time     WT  = TAT - BT
- Response time    RT  = first run - AT

## Algorithms
| Algorithm | Preemptive | Starvation | Notes |
|-----------|------------|------------|-------|
| FCFS      | No         | No         | Convoy effect |
| SJF       | No         | Yes        | Optimal avg WT (non-preemptive) |
| SRTF      | Yes        | Yes        | Preemptive SJF |
| Round Robin | Yes      | No         | Time quantum q; good response time |
| Priority  | Both       | Yes        | Fix starvation with ageing |

## Worked example (RR, q = 2)
P1 AT0 BT5, P2 AT1 BT3, P3 AT2 BT1
Gantt: P1(0-2) P2(2-4) P3(4-5) P1(5-7) P2(7-8) P1(8-9)
CT: P1=9, P2=8, P3=5 -> TAT: 9, 7, 3 -> WT: 4, 4, 2 -> avg WT = 3.33
` },
  },
  {
    by: 2, ago: 40 * H, title: 'DSA cheat sheet: complexities + patterns', category: 'Data Structures', tags: 'dsa,cheatsheet,interview',
    body: 'One page of time/space complexities and the 8 patterns that cover most interview questions.',
    file: { name: 'DSA_Cheat_Sheet.md', text: `# DSA cheat sheet

## Complexities
- Array access O(1), search O(n), insert/delete middle O(n)
- Hash map get/put O(1) average, O(n) worst
- BST balanced: search/insert/delete O(log n)
- Heap: push/pop O(log n), peek O(1), heapify O(n)
- Sorting: merge/heap O(n log n), quick O(n log n) avg / O(n^2) worst

## Patterns
1. Two pointers (sorted arrays, pairs)
2. Sliding window (subarrays / substrings)
3. Fast & slow pointers (cycle detection)
4. Binary search on answer
5. BFS for shortest path in unweighted graphs
6. DFS + backtracking (subsets, permutations)
7. Dynamic programming (overlapping subproblems)
8. Monotonic stack (next greater element)
` },
  },
  {
    by: 4, ago: 20 * H, title: 'Computer Networks: OSI vs TCP/IP layers with protocols', category: 'Computer Networks', tags: 'cn,osi,protocols',
    body: 'Layer-by-layer table with the protocols and devices you need for the viva.',
    file: { name: 'CN_OSI_TCPIP.txt', text: `OSI LAYER        | TCP/IP LAYER | PROTOCOLS                 | DEVICE
-----------------+--------------+---------------------------+---------------
7 Application    | Application  | HTTP, DNS, SMTP, FTP, SSH | -
6 Presentation   | Application  | TLS, JPEG, ASCII          | -
5 Session        | Application  | RPC, NetBIOS              | -
4 Transport      | Transport    | TCP, UDP                  | -
3 Network        | Internet     | IP, ICMP, ARP*            | Router
2 Data Link      | Link         | Ethernet, Wi-Fi (802.11)  | Switch, Bridge
1 Physical       | Link         | cables, signals           | Hub, Repeater

Mnemonic (top-down): All People Seem To Need Data Processing
* ARP sits between layers 2 and 3.
` },
  },
];

const NEWS = [
  { by: 1, ago: 60 * H, title: 'Mid-semester exam timetable published', category: 'Exams', tags: 'exams,timetable', deadline: 10, pinned: 1,
    body: 'The mid-sem timetable is out on the college notice board. Exams start next week. Check your **seat number** a day before and carry your ID card.' },
  { by: 1, ago: 26 * H, title: 'Campus hackathon: 24 hours, teams of 2–4', category: 'Events', tags: 'hackathon,coding,events', deadline: 14,
    body: 'Build anything around *campus life*. Prizes for best overall, best UI and best use of open data. Registration closes on the deadline below.' },
  { by: 1, ago: 8 * H, title: 'Summer internship drive: software & data roles', category: 'Internships', tags: 'internship,placements', deadline: 21,
    body: 'Several companies are visiting for summer internships. Keep your resume to **one page**, list projects with links, and practise DSA basics.' },
];

const COMMENTS = [
  { post: 'b0', by: 4, ago: 50 * H, body: 'The "what happens when n doubles" trick is so good. Wish I had this in 1st year.' },
  { post: 'b0', by: 5, ago: 48 * H, body: 'Waiting for the amortised analysis post 👀' },
  { post: 'b1', by: 1, ago: 28 * H, body: 'Add `restart: unless-stopped` in compose too, saved me after a reboot.' },
  { post: 'b3', by: 2, ago: 3 * H, body: 'Active recall > re-reading. 100% agree.' },
  { post: 'n0', by: 3, ago: 66 * H, body: 'The RR worked example is exactly the type that comes in the exam. Thanks!' },
  { post: 'n1', by: 5, ago: 36 * H, body: 'Pattern #4 (binary search on answer) is underrated.' },
];

const GROUP = [
  { by: 1, ago: 30 * H, body: 'Welcome to the Lobby 👋 Notes go in **Notes**, announcements in **News**, and random talk stays here.' },
  { by: 3, ago: 29.5 * H, body: 'Anyone else getting `ECONNREFUSED` when running the lab server? Port 3000 looks busy.' },
  { by: 4, ago: 29.4 * H, body: 'Run `lsof -i :3000` (or `netstat -ano | findstr 3000` on Windows) and kill the old process 🔧', reply: 1 },
  { by: 3, ago: 29.3 * H, body: 'That was it, an old nodemon was still running. Thanks!' },
  { by: 2, ago: 20 * H, body: 'Uploaded a DSA cheat sheet in Notes. Tell me if I missed a pattern.' },
  { by: 5, ago: 9 * H, body: 'Who is forming a team for the hackathon? I can do the data/ML part.' },
  { by: 2, ago: 8.8 * H, body: 'I am in for backend + algorithms 🙋', reply: 5 },
  { by: 1, ago: 2 * H, body: 'Reminder: mid-sem timetable is pinned in News. All the best everyone 🚀' },
];

const REACTIONS = [['post', 'b0', '🔥'], ['post', 'b0', '🧠'], ['post', 'b2', '💯'], ['post', 'n0', '👍'], ['post', 'n1', '🚀'], ['msg', 'g3', '👍'], ['msg', 'g7', '🚀']];

// Ids of the demo accounts this database created (used by the admin "remove example content" button).
export function demoUserIds(db) {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  try { return JSON.parse(db.prepare("SELECT value FROM meta WHERE key = 'demo_users'").get()?.value || '[]').filter(Number.isInteger); } catch { return []; }
}

export function seedDemo(db, { hashPassword, uploadDir, enabled = true }) {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  if (!enabled || db.prepare("SELECT 1 FROM meta WHERE key = 'demo_seeded'").get()) return false;
  const now = Date.now();
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const rand = () => crypto.randomBytes(24).toString('base64');

  db.exec('BEGIN');
  try {
    const uid = {};
    const created = [];
    USERS.forEach((u, i) => {
      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(u.username);
      if (existing) { uid[i + 1] = existing.id; return; }
      const info = run(
        `INSERT INTO users (username, display_name, bio, avatar_seed, pass_hash, recovery_hash, role, created_at, last_seen, approval)
         VALUES (?,?,?,?,?,?,?,?,?,'approved')`,
        u.username, u.name, u.bio, crypto.randomBytes(6).toString('hex'), hashPassword(rand()),
        crypto.createHash('sha256').update(rand()).digest('hex'), u.role || 'member', now - 4 * D, now - (i + 1) * H);
      uid[i + 1] = Number(info.lastInsertRowid);
      created.push(uid[i + 1]);
    });

    const ids = {};
    const addPost = (key, kind, p) => {
      const t = now - p.ago;
      const deadline = p.deadline ? new Date(now + p.deadline * D).toISOString().slice(0, 10) : '';
      const info = run(
        `INSERT INTO posts (user_id, kind, title, body, category, tags, link, deadline, pinned, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        uid[p.by], kind, p.title, p.body, p.category, p.tags, '', deadline, p.pinned || 0, t, t);
      ids[key] = Number(info.lastInsertRowid);
      if (p.file) {
        const stored = `${crypto.randomBytes(16).toString('hex')}${path.extname(p.file.name)}`;
        fs.writeFileSync(path.join(uploadDir, stored), p.file.text);
        run(`INSERT INTO files (owner_id, scope, post_id, message_id, orig_name, stored_name, mime, fkind, size, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
        uid[p.by], 'post', ids[key], null, p.file.name, stored, 'application/octet-stream', 'doc', Buffer.byteLength(p.file.text), t);
      }
    };
    BLOGS.forEach((p, i) => addPost(`b${i}`, 'blog', p));
    NOTES.forEach((p, i) => addPost(`n${i}`, 'note', p));
    NEWS.forEach((p, i) => addPost(`w${i}`, 'news', p));

    for (const c of COMMENTS) {
      run('INSERT INTO comments (post_id, user_id, parent_id, body, created_at) VALUES (?,?,?,?,?)', ids[c.post], uid[c.by], null, c.body, now - c.ago);
    }
    GROUP.forEach((m, i) => {
      const info = run('INSERT INTO messages (chat_key, user_id, body, reply_to, created_at) VALUES (?,?,?,?,?)',
        'group', uid[m.by], m.body, m.reply ? ids[`g${m.reply}`] : null, now - m.ago);
      ids[`g${i}`] = Number(info.lastInsertRowid);
    });
    let k = 0;
    for (const [type, key, emoji] of REACTIONS) {
      const by = uid[(k++ % USERS.length) + 1];
      run('INSERT OR IGNORE INTO reactions (target_type, target_id, user_id, emoji, created_at) VALUES (?,?,?,?,?)', type, ids[key], by, emoji, now - H);
    }
    run("INSERT INTO meta (key, value) VALUES ('demo_seeded', ?)", String(now));
    run("INSERT OR REPLACE INTO meta (key, value) VALUES ('demo_users', ?)", JSON.stringify(created));
    db.exec('COMMIT');
    return true;
  } catch (e) {
    db.exec('ROLLBACK');
    console.error('Demo content was not added:', e.message);
    return false;
  }
}
