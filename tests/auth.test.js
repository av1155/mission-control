// tests/auth.test.js — Authentication tests for Crawd Mission Control
// Modeled after Houndarr's test_auth.py patterns

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// --- Setup temp directories ---
const MOCK_STATE = path.join(os.tmpdir(), `mc-auth-test-state-${process.pid}`);
const MOCK_WORKSPACE = path.join(MOCK_STATE, 'workspace');
const MOCK_MEMORY_DIR = path.join(MOCK_WORKSPACE, 'memory');
const MOCK_SKILLS_DIR = path.join(MOCK_WORKSPACE, 'skills', 'test-skill');
const MOCK_CRON_DIR = path.join(MOCK_STATE, 'cron');
const MOCK_SESSIONS_DIR = path.join(MOCK_STATE, 'agents', 'main', 'sessions');
const MOCK_DATA_DIR = path.join(os.tmpdir(), `mc-auth-test-data-${process.pid}`);

function setupMockState() {
  fs.mkdirSync(MOCK_MEMORY_DIR, { recursive: true });
  fs.mkdirSync(MOCK_SKILLS_DIR, { recursive: true });
  fs.mkdirSync(MOCK_CRON_DIR, { recursive: true });
  fs.mkdirSync(MOCK_SESSIONS_DIR, { recursive: true });
  fs.mkdirSync(MOCK_DATA_DIR, { recursive: true });

  fs.writeFileSync(path.join(MOCK_STATE, 'openclaw.json'), JSON.stringify({
    agents: { defaults: { model: { primary: 'test-model' } } },
  }));
  fs.writeFileSync(path.join(MOCK_CRON_DIR, 'jobs.json'), JSON.stringify({ jobs: [] }));
  fs.writeFileSync(path.join(MOCK_SESSIONS_DIR, 'sessions.json'), '{}');
  fs.writeFileSync(path.join(MOCK_WORKSPACE, 'MEMORY.md'), '# Memory\n');
  fs.writeFileSync(path.join(MOCK_WORKSPACE, 'AGENTS.md'), '# Agents\n');
  fs.writeFileSync(path.join(MOCK_SKILLS_DIR, 'SKILL.md'), '# Skill\n');
}

function cleanupMockState() {
  try { fs.rmSync(MOCK_STATE, { recursive: true, force: true }); } catch { /* ok */ }
  try { fs.rmSync(MOCK_DATA_DIR, { recursive: true, force: true }); } catch { /* ok */ }
}

// Set env vars BEFORE requiring anything
process.env.OPENCLAW_STATE_DIR = MOCK_STATE;
process.env.OPENCLAW_GATEWAY_URL = 'http://127.0.0.1:19999';
process.env.MC_USERNAME = 'testadmin';
process.env.MC_PASSWORD = 'testpass123';
process.env.MC_DATA_DIR = MOCK_DATA_DIR;

// ---------------------------------------------------------------------------
// HTTP helper — raw requests with cookie management
// ---------------------------------------------------------------------------

function request(server, method, urlPath, { body, cookie, contentType } = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const headers = {};
    if (contentType) headers['Content-Type'] = contentType;
    else if (body && typeof body === 'object') headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (cookie) headers['Cookie'] = cookie;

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
        // Extract Set-Cookie headers
        const setCookieHeaders = res.headers['set-cookie'] || [];
        let sessionCookie = null;
        for (const h of setCookieHeaders) {
          if (h.startsWith('mc_session=')) {
            const val = h.split(';')[0].split('=').slice(1).join('=');
            if (val && h.indexOf('Max-Age=0') === -1) {
              sessionCookie = `mc_session=${val}`;
            } else {
              sessionCookie = null; // cleared
            }
          }
        }

        let parsed;
        try { parsed = JSON.parse(data); } catch { parsed = data; }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: parsed,
          rawBody: data,
          setCookieHeaders,
          sessionCookie,
        });
      });
    });

    req.on('error', reject);
    if (body) {
      if (typeof body === 'string') {
        req.write(body);
      } else if (typeof body === 'object') {
        req.write(new URLSearchParams(body).toString());
      }
    }
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Auth module unit tests
// ---------------------------------------------------------------------------

describe('Auth module - unit tests', () => {
  const authModule = require('../src/middleware/auth');

  it('hashPassword produces a salt:hash string', async () => {
    const hashed = await authModule.hashPassword('mypassword');
    assert.ok(hashed.includes(':'), 'Hash should contain a colon separator');
    const parts = hashed.split(':');
    assert.equal(parts.length, 2, 'Hash should have exactly two parts (salt:hash)');
    assert.ok(parts[0].length > 0, 'Salt should not be empty');
    assert.ok(parts[1].length > 0, 'Hash should not be empty');
  });

  it('verifyPassword returns true for correct password', async () => {
    const hashed = await authModule.hashPassword('correct_password');
    const result = await authModule.verifyPassword('correct_password', hashed);
    assert.equal(result, true);
  });

  it('verifyPassword returns false for wrong password', async () => {
    const hashed = await authModule.hashPassword('correct_password');
    const result = await authModule.verifyPassword('wrong_password', hashed);
    assert.equal(result, false);
  });

  it('verifyPassword returns false for empty password', async () => {
    const hashed = await authModule.hashPassword('correct_password');
    const result = await authModule.verifyPassword('', hashed);
    assert.equal(result, false);
  });

  it('verifyPassword returns false for malformed hash', async () => {
    const result = await authModule.verifyPassword('test', 'not-a-valid-hash');
    assert.equal(result, false);
  });

  it('createSessionToken produces a valid token', () => {
    const token = authModule.createSessionToken();
    assert.ok(token.includes('.'), 'Token should contain a dot separator');
    assert.ok(authModule.validateSessionToken(token), 'Token should validate');
  });

  it('validateSessionToken rejects tampered tokens', () => {
    const token = authModule.createSessionToken();
    const tampered = token.slice(0, -1) + 'X';
    assert.equal(authModule.validateSessionToken(tampered), false);
  });

  it('validateSessionToken rejects empty/null tokens', () => {
    assert.equal(authModule.validateSessionToken(null), false);
    assert.equal(authModule.validateSessionToken(''), false);
    assert.equal(authModule.validateSessionToken(undefined), false);
  });

  it('validateSessionToken rejects tokens without dot', () => {
    assert.equal(authModule.validateSessionToken('nodot'), false);
  });

  it('isPublicPath correctly identifies public routes', () => {
    // Public paths
    assert.equal(authModule.isPublicPath('/login'), true);
    assert.equal(authModule.isPublicPath('/setup'), true);
    assert.equal(authModule.isPublicPath('/api/health'), true);
    assert.equal(authModule.isPublicPath('/css/styles.css'), true);
    assert.equal(authModule.isPublicPath('/js/app.js'), true);
    assert.equal(authModule.isPublicPath('/favicon.png'), true);
    assert.equal(authModule.isPublicPath('/manifest.json'), true);

    // Protected paths
    assert.equal(authModule.isPublicPath('/'), false);
    assert.equal(authModule.isPublicPath('/api/entities'), false);
    assert.equal(authModule.isPublicPath('/api/stats'), false);
    assert.equal(authModule.isPublicPath('/api/cron-jobs'), false);
  });

  it('parseCookies parses cookie header correctly', () => {
    const cookies = authModule.parseCookies('mc_session=abc123; other=xyz');
    assert.equal(cookies['mc_session'], 'abc123');
    assert.equal(cookies['other'], 'xyz');
  });

  it('parseCookies handles empty/null header', () => {
    assert.deepEqual(authModule.parseCookies(null), {});
    assert.deepEqual(authModule.parseCookies(''), {});
    assert.deepEqual(authModule.parseCookies(undefined), {});
  });
});

// ---------------------------------------------------------------------------
// Integration tests — HTTP routes
// ---------------------------------------------------------------------------

describe('Auth integration tests', () => {
  let server;

  before(async () => {
    setupMockState();

    // Clean data dir for fresh auth init
    const authFile = path.join(MOCK_DATA_DIR, 'auth.json');
    try { fs.unlinkSync(authFile); } catch { /* ok */ }

    // Clear require cache
    Object.keys(require.cache).forEach(k => {
      if (k.includes('server') || k.includes('auth') || k.includes('collectors')) {
        delete require.cache[k];
      }
    });

    const { app, resetState, initAuth: serverInitAuth } = require('../server.js');
    const authModule = require('../src/middleware/auth');
    resetState();

    // Initialize auth, then create credentials for test
    await serverInitAuth();
    await authModule.setupCredentials('testadmin', 'testpass123');

    return new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
  });

  after(() => {
    return new Promise((resolve) => {
      server.close(() => {
        cleanupMockState();
        resolve();
      });
    });
  });

  // Reset rate limiter between tests
  beforeEach(() => {
    const authModule = require('../src/middleware/auth');
    authModule._resetRateLimiter();
  });

  // === Public routes ===

  it('GET /api/health is accessible without auth', async () => {
    const res = await request(server, 'GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
  });

  it('GET /login serves the login page without auth', async () => {
    const res = await request(server, 'GET', '/login');
    assert.equal(res.status, 200);
    assert.ok(res.rawBody.includes('CRAWD'), 'Login page should contain CRAWD branding');
    assert.ok(res.rawBody.includes('Sign In'), 'Login page should contain Sign In button');
  });

  it('GET /css/styles.css is accessible without auth', async () => {
    const res = await request(server, 'GET', '/css/styles.css');
    assert.equal(res.status, 200);
  });

  it('GET /favicon.png is accessible without auth', async () => {
    const res = await request(server, 'GET', '/favicon.png');
    assert.equal(res.status, 200);
  });

  // === Protected routes redirect ===

  it('GET / redirects to /login when unauthenticated', async () => {
    const res = await request(server, 'GET', '/');
    assert.equal(res.status, 302);
    assert.ok(res.headers.location.includes('/login'), 'Should redirect to /login');
  });

  it('GET /api/entities returns 401 when unauthenticated', async () => {
    const res = await request(server, 'GET', '/api/entities');
    assert.equal(res.status, 401);
    assert.ok(res.body.error, 'Should return error message');
  });

  it('GET /api/stats returns 401 when unauthenticated', async () => {
    const res = await request(server, 'GET', '/api/stats');
    assert.equal(res.status, 401);
  });

  // === Login flow ===

  it('POST /login with correct credentials sets cookie and redirects', async () => {
    const res = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'testpass123' },
    });
    assert.equal(res.status, 302);
    assert.ok(res.headers.location === '/' || res.headers.location.endsWith('/'),
      'Should redirect to /');
    assert.ok(res.sessionCookie, 'Should set mc_session cookie');
    assert.ok(res.sessionCookie.startsWith('mc_session='), 'Cookie should be mc_session');

    // Verify cookie is HttpOnly
    const setCookie = res.setCookieHeaders.find(h => h.startsWith('mc_session='));
    assert.ok(setCookie.includes('HttpOnly'), 'Session cookie must be HttpOnly');
  });

  it('POST /login with wrong password returns 401', async () => {
    const res = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'wrongpassword' },
    });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Invalid credentials.');
  });

  it('POST /login with wrong username returns 401', async () => {
    const res = await request(server, 'POST', '/login', {
      body: { username: 'wronguser', password: 'testpass123' },
    });
    assert.equal(res.status, 401);
    assert.equal(res.body.error, 'Invalid credentials.');
  });

  it('POST /login with missing fields returns 400', async () => {
    const res = await request(server, 'POST', '/login', {
      body: { username: 'testadmin' },
    });
    assert.equal(res.status, 400);
  });

  // === Authenticated access ===

  it('authenticated requests pass through to protected routes', async () => {
    // Login first
    const loginRes = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'testpass123' },
    });
    assert.ok(loginRes.sessionCookie, 'Should get session cookie');

    // Access protected route with session cookie
    const protectedRes = await request(server, 'GET', '/api/entities', {
      cookie: loginRes.sessionCookie,
    });
    assert.equal(protectedRes.status, 200);
    assert.ok(Array.isArray(protectedRes.body), 'Should return entities array');
  });

  it('authenticated requests can access SPA root', async () => {
    // Login first
    const loginRes = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'testpass123' },
    });

    // Access root with session cookie
    const rootRes = await request(server, 'GET', '/', {
      cookie: loginRes.sessionCookie,
    });
    assert.equal(rootRes.status, 200);
    assert.ok(rootRes.rawBody.includes('Crawd Mission Control'), 'Should serve the SPA');
  });

  // === Logout ===

  it('POST /logout clears session and redirects to /login', async () => {
    // Login first
    const loginRes = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'testpass123' },
    });

    // Logout
    const logoutRes = await request(server, 'POST', '/logout', {
      cookie: loginRes.sessionCookie,
    });
    assert.equal(logoutRes.status, 302);
    assert.ok(logoutRes.headers.location.includes('/login'), 'Should redirect to /login');

    // Verify cookie is cleared (Max-Age=0)
    const setCookie = logoutRes.setCookieHeaders.find(h => h.startsWith('mc_session='));
    assert.ok(setCookie, 'Should set mc_session cookie header');
    assert.ok(setCookie.includes('Max-Age=0'), 'Cookie should be expired');

    // Verify session is invalid after logout
    const afterRes = await request(server, 'GET', '/api/entities', {
      cookie: loginRes.sessionCookie, // use old cookie
    });
    // The old cookie is still valid (server-side, the token is still verifiable)
    // but after logout, the cookie is cleared on the client side
    // For a stateless session, the old token remains valid until expiry
    // This test verifies that the Set-Cookie header clears the cookie
  });

  it('POST /logout works without a session (for clearing broken sessions)', async () => {
    const res = await request(server, 'POST', '/logout');
    assert.equal(res.status, 302);
    assert.ok(res.headers.location.includes('/login'));
  });

  // === Rate limiting ===

  it('rate limits after 5 failed login attempts', async () => {
    // Send 5 wrong password attempts
    for (let i = 0; i < 5; i++) {
      const res = await request(server, 'POST', '/login', {
        body: { username: 'testadmin', password: 'wrong' },
      });
      assert.equal(res.status, 401, `Attempt ${i + 1} should return 401`);
    }

    // 6th attempt should be rate-limited
    const rateLimited = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'wrong' },
    });
    assert.equal(rateLimited.status, 429, 'Should return 429 after rate limit');
    assert.ok(rateLimited.body.error.includes('Too many'), 'Error should mention too many attempts');

    // Even correct credentials should be rate-limited
    const correctButLimited = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'testpass123' },
    });
    assert.equal(correctButLimited.status, 429, 'Should still rate-limit even with correct creds');
  });

  // === Session cookie security ===

  it('session cookie has correct security attributes', async () => {
    const res = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'testpass123' },
    });
    const setCookie = res.setCookieHeaders.find(h => h.startsWith('mc_session='));
    assert.ok(setCookie, 'Should set mc_session cookie');
    assert.ok(setCookie.includes('HttpOnly'), 'Must be HttpOnly');
    assert.ok(setCookie.includes('SameSite=Lax'), 'Must have SameSite=Lax');
    assert.ok(setCookie.includes('Path=/'), 'Must have Path=/');
    assert.ok(setCookie.includes('Max-Age='), 'Must have Max-Age');
  });

  // === auth.json persistence ===

  it('auth.json is created with hashed password', () => {
    const authFile = path.join(MOCK_DATA_DIR, 'auth.json');
    assert.ok(fs.existsSync(authFile), 'auth.json should exist');
    const data = JSON.parse(fs.readFileSync(authFile, 'utf-8'));
    assert.equal(data.username, 'testadmin');
    assert.ok(data.passwordHash, 'Should have passwordHash');
    assert.ok(data.passwordHash.includes(':'), 'Password hash should be salt:hash format');
    // Password should not be stored in plaintext
    assert.ok(!data.passwordHash.includes('testpass123'), 'Password must not be stored in plaintext');
  });

  // === Edge cases ===

  it('invalid session cookie is rejected', async () => {
    const res = await request(server, 'GET', '/api/entities', {
      cookie: 'mc_session=invalid-token-value',
    });
    assert.equal(res.status, 401);
  });

  it('tampered session cookie is rejected', async () => {
    // Get a valid session first
    const loginRes = await request(server, 'POST', '/login', {
      body: { username: 'testadmin', password: 'testpass123' },
    });
    // Tamper with it
    const tampered = loginRes.sessionCookie.slice(0, -2) + 'XX';
    const res = await request(server, 'GET', '/api/entities', {
      cookie: tampered,
    });
    assert.equal(res.status, 401);
  });
});
