// src/middleware/auth.js — Authentication middleware for Crawd Mission Control
// Modeled after Houndarr auth patterns, adapted for Node.js/Express
// Uses only Node.js built-in modules (crypto)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const SESSION_COOKIE_NAME = 'mc_session';
const SESSION_MAX_AGE_MS = 86400 * 1000; // 24 hours
const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384; // N
const SCRYPT_BLOCK_SIZE = 8; // r
const SCRYPT_PARALLELISM = 1; // p

// Routes that don't require authentication
const PUBLIC_PATH_PREFIXES = [
  '/login',
  '/setup',
  '/api/health',
  '/css/',
  '/js/',
  '/favicon.png',
  '/manifest.json',
];

// File extensions that are always public (static assets)
const PUBLIC_EXTENSIONS = ['.css', '.js', '.png', '.jpg', '.jpeg', '.svg', '.ico', '.webp', '.woff', '.woff2', '.ttf'];

// ---------------------------------------------------------------------------
// Session secret — generated once per process, or from env
// ---------------------------------------------------------------------------
let _sessionSecret = null;

function getSessionSecret() {
  if (!_sessionSecret) {
    _sessionSecret = process.env.MC_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  }
  return _sessionSecret;
}

// Exposed for testing: allow overriding the secret
function _setSessionSecret(secret) {
  _sessionSecret = secret;
}

// ---------------------------------------------------------------------------
// Password hashing with crypto.scrypt
// ---------------------------------------------------------------------------

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_COST,
      r: SCRYPT_BLOCK_SIZE,
      p: SCRYPT_PARALLELISM,
    }, (err, derived) => {
      if (err) return reject(err);
      resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

function verifyPassword(password, stored) {
  return new Promise((resolve, reject) => {
    const [salt, hash] = stored.split(':');
    if (!salt || !hash) return resolve(false);
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_COST,
      r: SCRYPT_BLOCK_SIZE,
      p: SCRYPT_PARALLELISM,
    }, (err, derived) => {
      if (err) return resolve(false);
      // Constant-time comparison to prevent timing attacks
      const hashBuffer = Buffer.from(hash, 'hex');
      const derivedBuffer = derived;
      if (hashBuffer.length !== derivedBuffer.length) return resolve(false);
      resolve(crypto.timingSafeEqual(hashBuffer, derivedBuffer));
    });
  });
}

// ---------------------------------------------------------------------------
// Session token: HMAC-signed JSON payload
// ---------------------------------------------------------------------------

function createSessionToken() {
  const payload = {
    ts: Date.now(),
    id: crypto.randomBytes(16).toString('hex'),
  };
  const payloadStr = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const hmac = crypto.createHmac('sha256', getSessionSecret())
    .update(payloadStr)
    .digest('base64url');
  return `${payloadStr}.${hmac}`;
}

function validateSessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const dotIndex = token.indexOf('.');
  if (dotIndex === -1) return false;

  const payloadStr = token.substring(0, dotIndex);
  const providedHmac = token.substring(dotIndex + 1);

  // Verify HMAC
  const expectedHmac = crypto.createHmac('sha256', getSessionSecret())
    .update(payloadStr)
    .digest('base64url');

  // Constant-time comparison
  if (providedHmac.length !== expectedHmac.length) return false;
  const valid = crypto.timingSafeEqual(
    Buffer.from(providedHmac),
    Buffer.from(expectedHmac)
  );
  if (!valid) return false;

  // Check expiry
  try {
    const payload = JSON.parse(Buffer.from(payloadStr, 'base64url').toString());
    if (!payload.ts || typeof payload.ts !== 'number') return false;
    if (Date.now() - payload.ts > SESSION_MAX_AGE_MS) return false;
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Auth data file (data/auth.json)
// ---------------------------------------------------------------------------

function getAuthFilePath() {
  const dataDir = process.env.MC_DATA_DIR || path.join(process.cwd(), 'data');
  return path.join(dataDir, 'auth.json');
}

function readAuthData() {
  const filePath = getAuthFilePath();
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch {
    // Corrupted file — treat as missing
  }
  return null;
}

function writeAuthData(data) {
  const filePath = getAuthFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

let _authData = null;

function isSetupComplete() {
  const data = readAuthData();
  return !!(data && data.passwordHash);
}

async function initAuth() {
  _authData = readAuthData();
  // If auth.json exists and has credentials, we're good.
  // Otherwise, the /setup page will handle first-run account creation.
}

async function setupCredentials(username, password) {
  const passwordHash = await hashPassword(password);
  _authData = { username, passwordHash };
  writeAuthData(_authData);
}

function getAuthData() {
  if (!_authData) {
    _authData = readAuthData();
  }
  return _authData;
}

// ---------------------------------------------------------------------------
// Credential checking
// ---------------------------------------------------------------------------

async function checkCredentials(username, password) {
  const auth = getAuthData();
  if (!auth || !auth.passwordHash) return false;

  // Constant-time username comparison
  const storedUser = auth.username || 'admin';
  const usernameMatch = username.length === storedUser.length &&
    crypto.timingSafeEqual(Buffer.from(username), Buffer.from(storedUser));

  const passwordMatch = await verifyPassword(password, auth.passwordHash);

  return usernameMatch && passwordMatch;
}

// ---------------------------------------------------------------------------
// Brute-force rate limiter (in-memory, resets on restart)
// Modeled after Houndarr's _login_attempts pattern
// ---------------------------------------------------------------------------

const _loginAttempts = new Map();
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_SECONDS = 60;

function getClientIp(req) {
  // Use X-Forwarded-For only if explicitly trusted (not by default)
  // This follows Houndarr's pattern of only trusting proxy headers from
  // configured trusted proxies
  return req.ip || req.connection?.remoteAddress || 'unknown';
}

function checkLoginRateLimit(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  let attempts = _loginAttempts.get(ip) || [];
  // Remove attempts outside the window
  attempts = attempts.filter(t => now - t < LOGIN_WINDOW_SECONDS * 1000);
  _loginAttempts.set(ip, attempts);
  return attempts.length < LOGIN_MAX_ATTEMPTS;
}

function recordFailedLogin(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  const attempts = _loginAttempts.get(ip) || [];
  attempts.push(now);
  _loginAttempts.set(ip, attempts);
}

function clearLoginAttempts(req) {
  const ip = getClientIp(req);
  _loginAttempts.delete(ip);
}

// Exposed for testing
function _resetRateLimiter() {
  _loginAttempts.clear();
}

// ---------------------------------------------------------------------------
// Cookie helpers
// ---------------------------------------------------------------------------

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  cookieHeader.split(';').forEach(pair => {
    const [name, ...rest] = pair.trim().split('=');
    if (name) cookies[name.trim()] = rest.join('=').trim();
  });
  return cookies;
}

function setSessionCookie(res, token) {
  const maxAge = SESSION_MAX_AGE_MS / 1000; // in seconds for Set-Cookie
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE_NAME}=${token}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax`
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`
  );
}

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------

function isPublicPath(urlPath) {
  // Check against known public prefixes
  for (const prefix of PUBLIC_PATH_PREFIXES) {
    if (urlPath.startsWith(prefix)) return true;
  }

  // Check file extension for static assets
  const ext = path.extname(urlPath).toLowerCase();
  if (ext && PUBLIC_EXTENSIONS.includes(ext)) return true;

  return false;
}

function authMiddleware(req, res, next) {
  const urlPath = req.path;

  // Logout is always allowed (so broken sessions can be cleared)
  if (urlPath === '/logout' && req.method === 'POST') {
    return next();
  }

  // Public paths pass through
  if (isPublicPath(urlPath)) {
    return next();
  }

  // If no credentials exist yet, redirect to setup (first-run)
  if (!isSetupComplete()) {
    if (urlPath.startsWith('/api/')) {
      return res.status(401).json({ error: 'Setup required. Visit /setup to create your account.' });
    }
    return res.redirect(302, '/setup');
  }

  // Check session cookie
  const cookies = parseCookies(req.headers.cookie);
  const sessionToken = cookies[SESSION_COOKIE_NAME];

  if (sessionToken && validateSessionToken(sessionToken)) {
    return next();
  }

  // Not authenticated — redirect HTML requests to login, return 401 for API
  if (urlPath.startsWith('/api/')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  return res.redirect(302, '/login');
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  // Middleware
  authMiddleware,

  // Initialization
  initAuth,
  isSetupComplete,
  setupCredentials,

  // Session management
  createSessionToken,
  validateSessionToken,
  setSessionCookie,
  clearSessionCookie,
  parseCookies,

  // Credential checking
  checkCredentials,

  // Rate limiting
  checkLoginRateLimit,
  recordFailedLogin,
  clearLoginAttempts,

  // Password hashing (for testing)
  hashPassword,
  verifyPassword,

  // Auth data
  getAuthData,
  readAuthData,
  writeAuthData,
  getAuthFilePath,

  // Path checking
  isPublicPath,

  // Constants
  SESSION_COOKIE_NAME,

  // Test helpers
  _resetRateLimiter,
  _setSessionSecret,
};
