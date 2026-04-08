// server.js — Crawd Mission Control API
// Serves both custom JSONL entity store AND real OpenClaw data
// Created 2026-04-08

const express = require('express');
const fs = require('fs');
const path = require('path');
const {
  authMiddleware,
  initAuth,
  isSetupComplete,
  setupCredentials,
  createSessionToken,
  setSessionCookie,
  clearSessionCookie,
  checkCredentials,
  checkLoginRateLimit,
  recordFailedLogin,
  clearLoginAttempts,
} = require('./src/middleware/auth');

// Collectors — read real OpenClaw data (read-only)
const cronCollector = require('./src/collectors/cron-collector');
const agentCollector = require('./src/collectors/agent-collector');
const memoryCollector = require('./src/collectors/memory-collector');
const documentCollector = require('./src/collectors/document-collector');
const sessionCollector = require('./src/collectors/session-collector');
const gatewayCollector = require('./src/collectors/gateway-collector');
const skillsCollector = require('./src/collectors/skills-collector');
const taskRunsCollector = require('./src/collectors/task-runs-collector');

const app = express();
const PORT = process.env.PORT || 3333;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'graph.jsonl');

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

// ─── Auth routes (BEFORE static middleware) ────────────────────────────────

// First-run setup
app.get('/setup', (req, res) => {
  if (isSetupComplete()) return res.redirect(302, '/login');
  res.sendFile(path.join(__dirname, 'public', 'setup.html'));
});

app.post('/setup', async (req, res) => {
  if (isSetupComplete()) return res.redirect(302, '/login');
  const { username, password, password_confirm } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  if (username.length < 3 || username.length > 32) {
    return res.status(422).json({ error: 'Username must be 3-32 characters.' });
  }
  if (!/^[a-zA-Z0-9_.\-]+$/.test(username)) {
    return res.status(422).json({ error: 'Username may only contain letters, numbers, dots, dashes, or underscores.' });
  }
  if (password.length < 8) {
    return res.status(422).json({ error: 'Password must be at least 8 characters.' });
  }
  if (password !== password_confirm) {
    return res.status(422).json({ error: 'Passwords do not match.' });
  }
  await setupCredentials(username.toLowerCase(), password);
  return res.redirect(303, '/login');
});

// Login
app.get('/login', (req, res) => {
  if (!isSetupComplete()) return res.redirect(302, '/setup');
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.post('/login', async (req, res) => {
  if (!isSetupComplete()) return res.redirect(302, '/setup');
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  if (!checkLoginRateLimit(req)) {
    return res.status(429).json({ error: 'Too many attempts. Please wait a moment.' });
  }
  const valid = await checkCredentials(username, password);
  if (!valid) {
    recordFailedLogin(req);
    return res.status(401).json({ error: 'Invalid credentials.' });
  }
  clearLoginAttempts(req);
  const token = createSessionToken();
  setSessionCookie(res, token);
  return res.redirect(302, '/');
});

// Logout
app.post('/logout', (req, res) => {
  clearSessionCookie(res);
  return res.redirect(302, '/login');
});

// CORS headers for local dev (before auth, so OPTIONS preflight works)
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// ─── Auth middleware (protects everything below) ───────────────────────────
app.use(authMiddleware);

app.use(express.static(path.join(__dirname, 'public')));

// ─── In-memory JSONL entity/relation store (custom data) ────────────────────

let entities = new Map();
let relations = [];

function loadData() {
  entities.clear();
  relations = [];
  if (!fs.existsSync(DATA_FILE)) return;
  const lines = fs.readFileSync(DATA_FILE, 'utf-8').split('\n').filter(Boolean);
  for (const line of lines) {
    try {
      const op = JSON.parse(line);
      applyOp(op, false);
    } catch (e) { /* skip malformed lines */ }
  }
}

function applyOp(op, persist = true) {
  if (op.op === 'create' || op.op === 'update') {
    entities.set(op.entity.id, op.entity);
  } else if (op.op === 'delete') {
    entities.delete(op.id);
  } else if (op.op === 'relate') {
    relations = relations.filter(r => !(r.from === op.from && r.rel === op.rel && r.to === op.to));
    relations.push({ from: op.from, rel: op.rel, to: op.to });
  }
  if (persist) {
    fs.appendFileSync(DATA_FILE, JSON.stringify(op) + '\n');
  }
}

loadData();

// Request logging
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  }
  next();
});

// ─── Input validation helpers ───────────────────────────────────────────────

const VALID_ENTITY_TYPES = ['Task', 'Project', 'Memory', 'Document', 'Agent', 'CronJob'];

function validateEntityBody(body) {
  if (!body || typeof body !== 'object') return 'Request body must be a JSON object';
  if (!body.id || typeof body.id !== 'string') return 'id is required and must be a string';
  if (!body.type || typeof body.type !== 'string') return 'type is required and must be a string';
  if (!VALID_ENTITY_TYPES.includes(body.type)) return `type must be one of: ${VALID_ENTITY_TYPES.join(', ')}`;
  if (body.properties && typeof body.properties !== 'object') return 'properties must be an object';
  return null;
}

function validateUpdateBody(body) {
  if (!body || typeof body !== 'object') return 'Request body must be a JSON object';
  if (body.properties && typeof body.properties !== 'object') return 'properties must be an object';
  return null;
}

function validateRelationBody(body) {
  if (!body || typeof body !== 'object') return 'Request body must be a JSON object';
  if (!body.from || typeof body.from !== 'string') return 'from is required and must be a string';
  if (!body.rel || typeof body.rel !== 'string') return 'rel is required and must be a string';
  if (!body.to || typeof body.to !== 'string') return 'to is required and must be a string';
  return null;
}

// ─── JSONL Entity CRUD routes (custom store) ────────────────────────────────

app.get('/api/entities', (req, res) => {
  let results = Array.from(entities.values());
  const { type, ...filters } = req.query;
  if (type) results = results.filter(e => e.type === type);
  for (const [key, val] of Object.entries(filters)) {
    results = results.filter(e => e.properties && String(e.properties[key]) === String(val));
  }
  res.json(results);
});

app.get('/api/entities/:id', (req, res) => {
  const entity = entities.get(req.params.id);
  if (!entity) return res.status(404).json({ error: 'Not found' });
  res.json(entity);
});

app.post('/api/entities', (req, res) => {
  const error = validateEntityBody(req.body);
  if (error) return res.status(400).json({ error });
  applyOp({ op: 'create', entity: req.body });
  res.status(201).json(req.body);
});

app.put('/api/entities/:id', (req, res) => {
  const error = validateUpdateBody(req.body);
  if (error) return res.status(400).json({ error });
  const existing = entities.get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const updated = {
    ...existing,
    properties: { ...existing.properties, ...req.body.properties, updated: new Date().toISOString() }
  };
  applyOp({ op: 'update', entity: updated });
  res.json(updated);
});

app.delete('/api/entities/:id', (req, res) => {
  if (!entities.has(req.params.id)) return res.status(404).json({ error: 'Not found' });
  applyOp({ op: 'delete', id: req.params.id });
  relations = relations.filter(r => r.from !== req.params.id && r.to !== req.params.id);
  res.json({ deleted: req.params.id });
});

app.get('/api/relations', (req, res) => {
  let results = relations;
  if (req.query.from) results = results.filter(r => r.from === req.query.from);
  if (req.query.to) results = results.filter(r => r.to === req.query.to);
  if (req.query.rel) results = results.filter(r => r.rel === req.query.rel);
  res.json(results);
});

app.post('/api/relations', (req, res) => {
  const error = validateRelationBody(req.body);
  if (error) return res.status(400).json({ error });
  const { from, rel, to } = req.body;
  applyOp({ op: 'relate', from, rel, to });
  res.status(201).json({ from, rel, to });
});

app.get('/api/search', (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  let results = Array.from(entities.values());
  if (req.query.type) results = results.filter(e => e.type === req.query.type);
  if (q) {
    results = results.filter(e => {
      const props = e.properties || {};
      const searchable = [
        props.title, props.name, props.summary, props.content,
        props.description, props.role,
        ...(props.tags || [])
      ].filter(Boolean).join(' ').toLowerCase();
      return searchable.includes(q);
    });
  }
  res.json(results);
});

// ─── Real OpenClaw data routes ──────────────────────────────────────────────

// Cron jobs
app.get('/api/cron-jobs', (req, res) => {
  res.json(cronCollector.getJobs());
});

// Agents
app.get('/api/agents', (req, res) => {
  res.json(agentCollector.getAgents());
});

// Memories
app.get('/api/memories/search', (req, res) => {
  const q = req.query.q || '';
  if (!q) return res.status(400).json({ error: 'q parameter required' });
  res.json(memoryCollector.searchMemories(q));
});

app.get('/api/memories/:filename', (req, res) => {
  const content = memoryCollector.readMemory(req.params.filename);
  if (content === null) return res.status(404).json({ error: 'Memory file not found' });
  res.json({ filename: req.params.filename, content });
});

app.get('/api/memories', (req, res) => {
  res.json(memoryCollector.listMemories());
});

// Documents
app.get('/api/documents', (req, res) => {
  res.json(documentCollector.listDocuments());
});

app.get('/api/documents/*', (req, res) => {
  // Extract path after /api/documents/
  const relPath = req.params[0];
  if (!relPath) return res.status(400).json({ error: 'Path required' });
  const content = documentCollector.readDocument(relPath);
  if (content === null) return res.status(404).json({ error: 'Document not found' });
  res.json({ path: relPath, content });
});

// Gateway status
app.get('/api/gateway-status', async (req, res) => {
  const status = await gatewayCollector.getStatus();
  res.json(status);
});

// Skills
app.get('/api/skills', (req, res) => {
  res.json(skillsCollector.listSkills());
});

// Sessions
app.get('/api/sessions/recent', (req, res) => {
  res.json(sessionCollector.getRecentSessions());
});

// Task Runs
app.get('/api/task-runs/stats', (req, res) => {
  res.json(taskRunsCollector.getRunStats());
});

app.get('/api/task-runs', (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 30;
  res.json(taskRunsCollector.getRecentRuns(limit));
});

// ─── SSE — real-time push to connected dashboards ──────────────────────────

const sseClients = new Set();

app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('\n');
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try { client.write(payload); } catch { sseClients.delete(client); }
  }
}

async function gatherStats() {
  const allEntities = Array.from(entities.values());
  const tasks = allEntities.filter(e => e.type === 'Task');
  const inProgress = tasks.filter(t => t.properties?.status === 'in_progress').length;
  const agentStats = agentCollector.getStats();
  const cronStats = cronCollector.getStats();
  const sessions = sessionCollector.getRecentSessions();
  const taskRunStats = taskRunsCollector.getRunStats();
  let gatewayStatus = 'unknown';
  try { gatewayStatus = (await gatewayCollector.getStatus()).status; } catch { gatewayStatus = 'down'; }

  return {
    tasks_in_progress: inProgress,
    tasks_total: tasks.length,
    active_agents: agentStats.active,
    online_agents: agentStats.online,
    total_agents: agentStats.total,
    cron_jobs_active: cronStats.active,
    cron_jobs_total: cronStats.total,
    next_cron: cronStats.next,
    memories_count: memoryCollector.getCount(),
    gateway_status: gatewayStatus,
    sessions_today: sessions.sessions_today,
    task_runs_total: taskRunStats.total,
    uptime: process.uptime(),
    total_projects: allEntities.filter(e => e.type === 'Project').length,
    active_projects: allEntities.filter(e => e.type === 'Project' && e.properties?.status === 'active').length,
  };
}

// SSE broadcast intervals — started only when server boots (not during test imports)
function startSSEBroadcasts() {
  // Push stats + agents + task runs every 5s
  const t1 = setInterval(async () => {
    if (sseClients.size === 0) return;
    try {
      const [stats, agents, taskRuns] = await Promise.all([
        gatherStats(),
        agentCollector.getAgents(),
        taskRunsCollector.getRecentRuns(30),
      ]);
      broadcast('stats', stats);
      broadcast('agents', agents);
      broadcast('task-runs', taskRuns);
    } catch (e) { console.error('SSE broadcast error:', e.message); }
  }, 5000);

  // Push sessions every 15s (heavier query)
  const t2 = setInterval(() => {
    if (sseClients.size === 0) return;
    try {
      broadcast('sessions', sessionCollector.getRecentSessions());
    } catch (e) { /* ignore */ }
  }, 15000);

  t1.unref();
  t2.unref();
}

// ─── Aggregated routes ──────────────────────────────────────────────────────

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// Stats — aggregates from all real data sources + custom store
app.get('/api/stats', async (req, res) => {
  try {
    res.json(await gatherStats());
  } catch (e) {
    console.error('stats error:', e.message);
    res.status(500).json({ error: 'Failed to collect stats' });
  }
});

// ─── SPA fallback ───────────────────────────────────────────────────────────

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handling middleware
app.use((err, req, res, _next) => {
  console.error(`${new Date().toISOString()} ERROR:`, err.message);
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request body' });
  }
  res.status(500).json({ error: 'Internal server error' });
});

// Export for testing
function getState() { return { entities, relations }; }
function resetState() { entities.clear(); relations = []; }

if (require.main === module) {
  initAuth().then(() => {
    startSSEBroadcasts();
    const server = app.listen(PORT, () => {
      console.log(`\n  🦞 Crawd Mission Control`);
      console.log(`  ========================`);
      console.log(`  Server running on http://localhost:${PORT}`);
      console.log(`  Auth: enabled`);
      console.log(`  Entities loaded: ${entities.size}`);
      console.log(`  Relations loaded: ${relations.length}`);
      console.log(`  OpenClaw state: ${process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw'}`);
      console.log(`  Gateway URL: ${process.env.OPENCLAW_GATEWAY_URL || 'http://127.0.0.1:18789'}\n`);
    });

    const shutdown = (signal) => {
      console.log(`\n  Received ${signal}. Shutting down gracefully...`);
      server.close(() => {
        console.log('  Server closed.');
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 5000);
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  });
}

module.exports = { app, loadData, applyOp, getState, resetState, initAuth, DATA_FILE, DATA_DIR };
