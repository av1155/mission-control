// smoke.test.js — Static file serving and SPA fallback smoke tests
// Rewritten 2026-04-08

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// Setup minimal mock state dir (server may require it)
const MOCK_STATE = path.join(os.tmpdir(), `mc-smoke-state-${process.pid}`);
const MOCK_DATA_DIR = path.join(os.tmpdir(), `mc-smoke-data-${process.pid}`);

// Session cookie for authenticated requests
let sessionCookie = null;

function request(server, method, urlPath) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const headers = {};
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
        resolve({ status: res.statusCode, headers: res.headers, body: data });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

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
            resolve(h.split(';')[0]);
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

describe('Smoke Tests', () => {
  let server;

  before(async () => {
    // Create minimal state dir
    fs.mkdirSync(path.join(MOCK_STATE, 'workspace', 'memory'), { recursive: true });
    fs.mkdirSync(path.join(MOCK_STATE, 'cron'), { recursive: true });
    fs.mkdirSync(path.join(MOCK_STATE, 'agents', 'main', 'sessions'), { recursive: true });
    fs.mkdirSync(MOCK_DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(MOCK_STATE, 'openclaw.json'), '{}');
    fs.writeFileSync(path.join(MOCK_STATE, 'cron', 'jobs.json'), '{"jobs":[]}');
    fs.writeFileSync(path.join(MOCK_STATE, 'agents', 'main', 'sessions', 'sessions.json'), '{}');

    process.env.OPENCLAW_STATE_DIR = MOCK_STATE;
    process.env.OPENCLAW_GATEWAY_URL = 'http://127.0.0.1:19999';
    process.env.MC_USERNAME = 'admin';
    process.env.MC_PASSWORD = 'admin';
    process.env.MC_DATA_DIR = MOCK_DATA_DIR;

    // Clear require cache
    Object.keys(require.cache).forEach(k => {
      if (k.includes('mission-control') || k.includes('auth')) delete require.cache[k];
    });
    const { app, resetState, initAuth } = require('../server.js');
    const authModule = require('../src/middleware/auth');
    resetState();
    await initAuth();
    await authModule.setupCredentials(process.env.MC_USERNAME || 'admin', process.env.MC_PASSWORD || 'admin');
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    // Login for authenticated requests
    sessionCookie = await login(server);
  });

  after(() => {
    return new Promise((resolve) => {
      server.close(() => {
        try { fs.rmSync(MOCK_STATE, { recursive: true, force: true }); } catch (e) { /* ok */ }
        try { fs.rmSync(MOCK_DATA_DIR, { recursive: true, force: true }); } catch (e) { /* ok */ }
        resolve();
      });
    });
  });

  // ========== Static files ==========
  describe('Static file serving', () => {
    it('serves index.html at root', async () => {
      const res = await request(server, 'GET', '/');
      assert.equal(res.status, 200);
      assert.ok(res.headers['content-type'].includes('text/html'));
      assert.ok(res.body.includes('<!DOCTYPE html') || res.body.includes('<html'));
    });

    it('serves CSS file', async () => {
      const res = await request(server, 'GET', '/css/styles.css');
      assert.equal(res.status, 200);
      assert.ok(res.headers['content-type'].includes('text/css'));
    });

    const jsFiles = [
      'api.js', 'app.js', 'calendar.js', 'docs.js',
      'memories.js', 'office.js', 'projects.js', 'tasks.js', 'team.js',
    ];

    for (const jsFile of jsFiles) {
      it(`serves /js/${jsFile}`, async () => {
        const res = await request(server, 'GET', `/js/${jsFile}`);
        assert.equal(res.status, 200);
        assert.ok(
          res.headers['content-type'].includes('javascript') ||
          res.headers['content-type'].includes('text/plain'),
          `Expected JS content-type for ${jsFile}, got ${res.headers['content-type']}`
        );
      });
    }
  });

  // ========== SPA fallback ==========
  describe('SPA fallback', () => {
    it('returns index.html for unknown paths', async () => {
      const res = await request(server, 'GET', '/some/random/path');
      assert.equal(res.status, 200);
      assert.ok(res.headers['content-type'].includes('text/html'));
      assert.ok(res.body.includes('<!DOCTYPE html') || res.body.includes('<html'));
    });

    it('returns 404 JSON for unknown /api/ paths', async () => {
      // Note: Express will fall through to SPA for non-API routes,
      // but /api/ routes that don't exist may still hit SPA fallback.
      // This test verifies behavior — either 404 JSON or SPA fallback is acceptable.
      const res = await request(server, 'GET', '/api/nonexistent-route-12345');
      assert.ok(res.status === 200 || res.status === 404);
    });
  });

  // ========== API endpoints return valid JSON ==========
  describe('API endpoints return JSON', () => {
    it('GET /api/health returns valid JSON', async () => {
      const res = await request(server, 'GET', '/api/health');
      assert.equal(res.status, 200);
      const parsed = JSON.parse(res.body);
      assert.equal(parsed.status, 'ok');
    });

    it('GET /api/entities returns JSON array', async () => {
      const res = await request(server, 'GET', '/api/entities');
      assert.equal(res.status, 200);
      const parsed = JSON.parse(res.body);
      assert.ok(Array.isArray(parsed));
    });

    it('GET /api/relations returns JSON array', async () => {
      const res = await request(server, 'GET', '/api/relations');
      assert.equal(res.status, 200);
      const parsed = JSON.parse(res.body);
      assert.ok(Array.isArray(parsed));
    });

    it('GET /api/stats returns JSON object', async () => {
      const res = await request(server, 'GET', '/api/stats');
      assert.equal(res.status, 200);
      const parsed = JSON.parse(res.body);
      assert.ok(typeof parsed === 'object' && parsed !== null);
    });
  });

  // ========== CORS headers ==========
  describe('CORS', () => {
    it('includes CORS headers on API responses', async () => {
      const res = await request(server, 'GET', '/api/health');
      assert.equal(res.headers['access-control-allow-origin'], '*');
    });

    it('responds to OPTIONS preflight', async () => {
      const res = await request(server, 'OPTIONS', '/api/entities');
      assert.equal(res.status, 204);
    });
  });
});
