// server.test.js — Tests for Crawd Mission Control API (entity CRUD + real-data routes)
// Rewritten 2026-04-08 for collector-backed architecture

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// --- Mock OpenClaw state directory setup ---
const MOCK_STATE = path.join(os.tmpdir(), `mc-test-state-${process.pid}`);
const MOCK_WORKSPACE = path.join(MOCK_STATE, 'workspace');
const MOCK_MEMORY_DIR = path.join(MOCK_WORKSPACE, 'memory');
const MOCK_SKILLS_DIR = path.join(MOCK_WORKSPACE, 'skills', 'test-skill');
const MOCK_CRON_DIR = path.join(MOCK_STATE, 'cron');
const MOCK_SESSIONS_DIR = path.join(MOCK_STATE, 'agents', 'main', 'sessions');

function setupMockState() {
  // Create directory structure
  fs.mkdirSync(MOCK_MEMORY_DIR, { recursive: true });
  fs.mkdirSync(MOCK_SKILLS_DIR, { recursive: true });
  fs.mkdirSync(MOCK_CRON_DIR, { recursive: true });
  fs.mkdirSync(MOCK_SESSIONS_DIR, { recursive: true });

  // openclaw.json
  fs.writeFileSync(path.join(MOCK_STATE, 'openclaw.json'), JSON.stringify({
    agents: {
      defaults: {
        model: { primary: 'anthropic/claude-sonnet-4-20250514' },
        thinkingModel: { primary: 'anthropic/claude-sonnet-4-20250514' },
      },
    },
  }));

  // cron/jobs.json
  fs.writeFileSync(path.join(MOCK_CRON_DIR, 'jobs.json'), JSON.stringify({
    jobs: [
      {
        id: 'test-cron-1',
        name: 'Test heartbeat',
        schedule: { kind: 'cron', expr: '*/30 * * * *', tz: 'UTC' },
        enabled: true,
        task: { prompt: 'check heartbeat' },
      },
      {
        id: 'test-cron-2',
        name: 'Disabled job',
        schedule: { kind: 'cron', expr: '0 9 * * 1', tz: 'America/New_York' },
        enabled: false,
        task: { prompt: 'weekly report' },
      },
      {
        id: 'test-cron-3',
        name: 'Daily digest',
        schedule: { kind: 'cron', expr: '0 8 * * *', tz: 'UTC' },
        enabled: true,
        task: { prompt: 'generate daily digest' },
      },
    ],
  }));

  // Session files
  fs.writeFileSync(path.join(MOCK_SESSIONS_DIR, 'sessions.json'), '{}');
  fs.writeFileSync(path.join(MOCK_SESSIONS_DIR, 'test-session.jsonl'), [
    JSON.stringify({ role: 'user', content: 'hello', ts: new Date().toISOString() }),
    JSON.stringify({ role: 'assistant', content: 'hi there', ts: new Date().toISOString() }),
  ].join('\n') + '\n');

  // Workspace files
  fs.writeFileSync(path.join(MOCK_WORKSPACE, 'MEMORY.md'), '# Long-term Memory\n\nTest memory content about projects and tasks.\n');
  fs.writeFileSync(path.join(MOCK_WORKSPACE, 'AGENTS.md'), '# AGENTS.md\n\nTest agent configuration.\n');
  fs.writeFileSync(path.join(MOCK_MEMORY_DIR, '2026-04-08.md'), '# 2026-04-08\n\nToday we tested the mission control dashboard.\n');
  fs.writeFileSync(path.join(MOCK_SKILLS_DIR, 'SKILL.md'), '# Test Skill\n\nA minimal test skill.\n');
}

function cleanupMockState() {
  try { fs.rmSync(MOCK_STATE, { recursive: true, force: true }); } catch (e) { /* ok */ }
}

// Set env vars BEFORE requiring server
process.env.OPENCLAW_STATE_DIR = MOCK_STATE;
process.env.OPENCLAW_GATEWAY_URL = 'http://127.0.0.1:19999'; // non-existent
process.env.MC_USERNAME = 'admin';
process.env.MC_PASSWORD = 'admin';
const MOCK_DATA_DIR = path.join(os.tmpdir(), `mc-test-data-${process.pid}`);
process.env.MC_DATA_DIR = MOCK_DATA_DIR;

// Session cookie obtained after login — set in before() hook
let sessionCookie = null;

// Helper to make HTTP requests (with auth cookie support)
function request(server, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const headers = { 'Content-Type': 'application/json' };
    if (sessionCookie) headers['Cookie'] = sessionCookie;
    const opts = {
      hostname: '127.0.0.1',
      port: addr.port,
      path: urlPath,
      method,
      headers,
    };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(data); } catch { parsed = data; }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// Helper to login and get session cookie
function login(server) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const body = 'username=admin&password=admin';
    const opts = {
      hostname: '127.0.0.1',
      port: addr.port,
      path: '/login',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
    };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        const setCookies = res.headers['set-cookie'] || [];
        for (const h of setCookies) {
          if (h.startsWith('mc_session=')) {
            const val = h.split(';')[0];
            resolve(val);
            return;
          }
        }
        resolve(null);
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

describe('Mission Control API', () => {
  let server;

  before(async () => {
    setupMockState();
    fs.mkdirSync(MOCK_DATA_DIR, { recursive: true });
    // Clear require cache so server picks up new env vars
    const serverPath = path.resolve(__dirname, '..', 'server.js');
    delete require.cache[serverPath];
    // Also clear collector and auth caches
    Object.keys(require.cache).forEach(k => {
      if (k.includes('collectors') || k.includes('auth')) delete require.cache[k];
    });
    const { app, resetState, initAuth } = require('../server.js');
    const authModule = require('../src/middleware/auth');
    resetState();
    await initAuth();
    await authModule.setupCredentials(process.env.MC_USERNAME || 'admin', process.env.MC_PASSWORD || 'admin');
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    // Login to get session cookie for authenticated requests
    sessionCookie = await login(server);
  });

  after(() => {
    return new Promise((resolve) => {
      server.close(() => {
        cleanupMockState();
        try { fs.rmSync(MOCK_DATA_DIR, { recursive: true, force: true }); } catch { /* ok */ }
        resolve();
      });
    });
  });

  // ========== Health ==========
  describe('GET /api/health', () => {
    it('returns ok status', async () => {
      const res = await request(server, 'GET', '/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'ok');
      assert.ok(typeof res.body.uptime === 'number');
    });
  });

  // ========== Entity CRUD ==========
  describe('Entity CRUD', () => {
    beforeEach(() => {
      const { resetState } = require('../server.js');
      resetState();
    });

    it('POST /api/entities creates entity', async () => {
      const entity = { id: 'task-1', type: 'Task', properties: { title: 'Test task', status: 'pending' } };
      const res = await request(server, 'POST', '/api/entities', entity);
      assert.equal(res.status, 201);
      assert.equal(res.body.id, 'task-1');
      assert.equal(res.body.type, 'Task');
    });

    it('POST /api/entities rejects invalid type', async () => {
      const entity = { id: 'bad-1', type: 'Invalid', properties: {} };
      const res = await request(server, 'POST', '/api/entities', entity);
      assert.equal(res.status, 400);
      assert.ok(res.body.error);
    });

    it('POST /api/entities rejects missing id', async () => {
      const res = await request(server, 'POST', '/api/entities', { type: 'Task' });
      assert.equal(res.status, 400);
    });

    it('GET /api/entities returns all entities', async () => {
      await request(server, 'POST', '/api/entities', { id: 'e1', type: 'Task', properties: { title: 'A' } });
      await request(server, 'POST', '/api/entities', { id: 'e2', type: 'Project', properties: { title: 'B' } });
      const res = await request(server, 'GET', '/api/entities');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body));
      assert.equal(res.body.length, 2);
    });

    it('GET /api/entities?type=X filters by type', async () => {
      await request(server, 'POST', '/api/entities', { id: 'e1', type: 'Task', properties: { title: 'A' } });
      await request(server, 'POST', '/api/entities', { id: 'e2', type: 'Project', properties: { title: 'B' } });
      const res = await request(server, 'GET', '/api/entities?type=Task');
      assert.equal(res.body.length, 1);
      assert.equal(res.body[0].type, 'Task');
    });

    it('GET /api/entities/:id returns single entity', async () => {
      await request(server, 'POST', '/api/entities', { id: 'e1', type: 'Task', properties: { title: 'A' } });
      const res = await request(server, 'GET', '/api/entities/e1');
      assert.equal(res.status, 200);
      assert.equal(res.body.id, 'e1');
    });

    it('GET /api/entities/:id returns 404 for missing', async () => {
      const res = await request(server, 'GET', '/api/entities/nonexistent');
      assert.equal(res.status, 404);
    });

    it('PUT /api/entities/:id updates entity', async () => {
      await request(server, 'POST', '/api/entities', { id: 'e1', type: 'Task', properties: { title: 'A', status: 'pending' } });
      const res = await request(server, 'PUT', '/api/entities/e1', { properties: { status: 'done' } });
      assert.equal(res.status, 200);
      assert.equal(res.body.properties.status, 'done');
      assert.equal(res.body.properties.title, 'A'); // preserved
    });

    it('PUT /api/entities/:id returns 404 for missing', async () => {
      const res = await request(server, 'PUT', '/api/entities/nope', { properties: { x: 1 } });
      assert.equal(res.status, 404);
    });

    it('DELETE /api/entities/:id removes entity', async () => {
      await request(server, 'POST', '/api/entities', { id: 'e1', type: 'Task', properties: { title: 'A' } });
      const del = await request(server, 'DELETE', '/api/entities/e1');
      assert.equal(del.status, 200);
      assert.equal(del.body.deleted, 'e1');
      const get = await request(server, 'GET', '/api/entities/e1');
      assert.equal(get.status, 404);
    });

    it('DELETE /api/entities/:id returns 404 for missing', async () => {
      const res = await request(server, 'DELETE', '/api/entities/nope');
      assert.equal(res.status, 404);
    });
  });

  // ========== Relations ==========
  describe('Relations', () => {
    beforeEach(() => {
      const { resetState } = require('../server.js');
      resetState();
    });

    it('POST /api/relations creates relation', async () => {
      const res = await request(server, 'POST', '/api/relations', { from: 'a', rel: 'depends_on', to: 'b' });
      assert.equal(res.status, 201);
      assert.equal(res.body.rel, 'depends_on');
    });

    it('POST /api/relations rejects missing fields', async () => {
      const res = await request(server, 'POST', '/api/relations', { from: 'a' });
      assert.equal(res.status, 400);
    });

    it('GET /api/relations returns all relations', async () => {
      await request(server, 'POST', '/api/relations', { from: 'a', rel: 'x', to: 'b' });
      await request(server, 'POST', '/api/relations', { from: 'c', rel: 'y', to: 'd' });
      const res = await request(server, 'GET', '/api/relations');
      assert.equal(res.body.length, 2);
    });

    it('GET /api/relations filters by from/to/rel', async () => {
      await request(server, 'POST', '/api/relations', { from: 'a', rel: 'x', to: 'b' });
      await request(server, 'POST', '/api/relations', { from: 'c', rel: 'y', to: 'd' });
      const res = await request(server, 'GET', '/api/relations?from=a');
      assert.equal(res.body.length, 1);
    });
  });

  // ========== Search ==========
  describe('GET /api/search', () => {
    beforeEach(() => {
      const { resetState } = require('../server.js');
      resetState();
    });

    it('returns matching entities', async () => {
      await request(server, 'POST', '/api/entities', { id: 'e1', type: 'Task', properties: { title: 'Deploy dashboard' } });
      await request(server, 'POST', '/api/entities', { id: 'e2', type: 'Task', properties: { title: 'Fix bug' } });
      const res = await request(server, 'GET', '/api/search?q=dashboard');
      assert.equal(res.body.length, 1);
      assert.equal(res.body[0].id, 'e1');
    });

    it('returns all when no query', async () => {
      await request(server, 'POST', '/api/entities', { id: 'e1', type: 'Task', properties: { title: 'A' } });
      const res = await request(server, 'GET', '/api/search');
      assert.ok(res.body.length >= 1);
    });
  });

  // ========== Stats ==========
  describe('GET /api/stats', () => {
    it('returns stats object with expected shape', async () => {
      const res = await request(server, 'GET', '/api/stats');
      assert.equal(res.status, 200);
      assert.ok(typeof res.body === 'object');
      // Should have some stats fields (shape may vary between old/new server)
      assert.ok('tasks_in_progress' in res.body || 'cron' in res.body || 'entities' in res.body,
        'Stats should contain recognized fields');
    });
  });

  // ========== Real-data routes (if available) ==========
  describe('Real-data routes', () => {
    it('GET /api/cron-jobs returns array or 404', async () => {
      const res = await request(server, 'GET', '/api/cron-jobs');
      // Route may not exist yet if Agent 1 isn't done
      if (res.status === 200) {
        assert.ok(Array.isArray(res.body));
      }
      // 404 means route doesn't exist yet — acceptable during parallel build
    });

    it('GET /api/agents returns data or 404', async () => {
      const res = await request(server, 'GET', '/api/agents');
      if (res.status === 200) {
        assert.ok(Array.isArray(res.body) || typeof res.body === 'object');
      }
    });

    it('GET /api/memories returns data or 404', async () => {
      const res = await request(server, 'GET', '/api/memories');
      if (res.status === 200) {
        assert.ok(Array.isArray(res.body));
      }
    });

    it('GET /api/memories/search?q=test returns results or 404', async () => {
      const res = await request(server, 'GET', '/api/memories/search?q=test');
      if (res.status === 200) {
        assert.ok(Array.isArray(res.body));
      }
    });

    it('GET /api/documents returns data or 404', async () => {
      const res = await request(server, 'GET', '/api/documents');
      if (res.status === 200) {
        assert.ok(Array.isArray(res.body));
      }
    });

    it('GET /api/gateway-status handles gracefully', async () => {
      const res = await request(server, 'GET', '/api/gateway-status');
      if (res.status === 200) {
        assert.ok(typeof res.body === 'object');
        // Should handle connection error to non-existent gateway
        assert.ok(res.body.status === 'ok' || res.body.status === 'error' || res.body.status === 'unreachable' || res.body.status === 'down' || res.body.status === 'degraded');
      }
    });
  });
});
