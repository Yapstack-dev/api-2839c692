const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { createClient } = require('redis');

const app = express();
app.use(cors());
app.use(express.json());

const STATUSES = ['todo', 'in_progress', 'done'];
const FRESH_KEY = 'tasks:fresh';
const STALE_KEY = 'tasks:stale';
const FRESH_TTL = 10;
const STALE_TTL = 86400;

let pgReady = false;
let redisReady = false;
let pool = null;
let redis = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connectPg() {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    let p;
    try {
      p = new Pool({ connectionString: process.env.DATABASE_URL });
      p.on('error', () => {});
      await p.query(
        "CREATE TABLE IF NOT EXISTS tasks (id SERIAL PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','done')), created_at TIMESTAMPTZ NOT NULL DEFAULT now())"
      );
      pool = p;
      pgReady = true;
      console.log('database ready');
      return;
    } catch (e) {
      console.error('database not ready: ' + e.message);
      if (p) p.end().catch(() => {});
      await sleep(2000);
    }
  }
  console.error('gave up connecting to database');
}

async function connectRedis() {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    let c;
    try {
      c = createClient({
        url: process.env.REDIS_URL,
        socket: { reconnectStrategy: (n) => Math.min(n * 200, 2000) }
      });
      c.on('error', () => {});
      c.on('ready', () => { redisReady = true; });
      c.on('end', () => { redisReady = false; });
      c.on('reconnecting', () => { redisReady = false; });
      await c.connect();
      redis = c;
      redisReady = true;
      console.log('redis ready');
      return;
    } catch (e) {
      console.error('redis not ready: ' + e.message);
      if (c) c.disconnect().catch(() => {});
      await sleep(2000);
    }
  }
  console.error('gave up connecting to redis');
}

async function cacheGet(key) {
  if (!redis || !redisReady) return null;
  try {
    const v = await redis.get(key);
    return v ? JSON.parse(v) : null;
  } catch (e) {
    return null;
  }
}

async function cacheSet(rows) {
  if (!redis || !redisReady) return;
  try {
    const s = JSON.stringify(rows);
    await redis.set(FRESH_KEY, s, { EX: FRESH_TTL });
    await redis.set(STALE_KEY, s, { EX: STALE_TTL });
  } catch (e) {}
}

async function invalidate() {
  if (!redis || !redisReady) return;
  try {
    await redis.del(FRESH_KEY);
  } catch (e) {}
}

app.get('/health', (req, res) => {
  if (pgReady && redisReady) return res.json({ ok: true });
  res.status(503).json({ ok: false });
});

app.get('/', (req, res) => {
  res.json({
    service: 'api',
    description: 'Task tracking API with Redis caching',
    endpoints: [
      { method: 'GET', path: '/health' },
      { method: 'GET', path: '/tasks' },
      { method: 'POST', path: '/tasks' },
      { method: 'PATCH', path: '/tasks/{id}' }
    ]
  });
});

async function staleOr503(res, msg) {
  const stale = await cacheGet(STALE_KEY);
  if (stale) {
    res.set('X-Cache', 'stale');
    return res.json(stale);
  }
  return res.status(503).json({ error: msg });
}

function needDb(req, res, next) {
  if (!pgReady) return res.status(503).json({ error: 'database not ready' });
  next();
}

app.get('/tasks', async (req, res) => {
  const fresh = await cacheGet(FRESH_KEY);
  if (fresh) {
    res.set('X-Cache', 'hit');
    return res.json(fresh);
  }
  if (!pgReady) return staleOr503(res, 'database not ready');
  try {
    const r = await pool.query('SELECT id, title, status, created_at FROM tasks ORDER BY id');
    await cacheSet(r.rows);
    res.set('X-Cache', 'miss');
    res.json(r.rows);
  } catch (e) {
    return staleOr503(res, 'database unavailable');
  }
});

app.post('/tasks', needDb, async (req, res) => {
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return res.status(400).json({ error: 'body must be a JSON object' });
  if (typeof b.title !== 'string' || b.title.trim() === '') return res.status(400).json({ error: 'title must be a non-empty string' });
  const status = b.status === undefined ? 'todo' : b.status;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'status must be one of ' + STATUSES.join(', ') });
  try {
    const r = await pool.query(
      'INSERT INTO tasks (title, status) VALUES ($1, $2) RETURNING id, title, status, created_at',
      [b.title.trim(), status]
    );
    await invalidate();
    res.status(201).json(r.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'internal error' });
  }
});

app.patch('/tasks/:id', needDb, async (req, res) => {
  if (!/^\d+$/.test(req.params.id) || Number(req.params.id) > 2147483647) return res.status(400).json({ error: 'id must be a positive integer' });
  const b = req.body;
  if (!b || typeof b !== 'object' || !STATUSES.includes(b.status)) return res.status(400).json({ error: 'status must be one of ' + STATUSES.join(', ') });
  try {
    const r = await pool.query(
      'UPDATE tasks SET status = $1 WHERE id = $2 RETURNING id, title, status, created_at',
      [b.status, Number(req.params.id)]
    );
    if (r.rows.length === 0) return res.status(404).json({ error: 'task not found' });
    await invalidate();
    res.json(r.rows[0]);
  } catch (e) {
    res.status(500).json({ error: 'internal error' });
  }
});

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON' });
  res.status(500).json({ error: 'internal error' });
});

const port = process.env.PORT || 3000;
app.listen(port, '0.0.0.0', () => console.log('listening on ' + port));
connectPg();
connectRedis();
