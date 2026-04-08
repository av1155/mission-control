// agent-collector.js — Reads OpenClaw agent config + session activity
// Created 2026-04-08, enhanced for richer office data

const fs = require('fs');
const path = require('path');

const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw';
const CONFIG_FILE = path.join(STATE_DIR, 'openclaw.json');
const SESSIONS_DIR = path.join(STATE_DIR, 'agents', 'main', 'sessions');

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 30_000;
const MAX_TAIL_BYTES = 4096;

function isActiveSession(filename) {
  return filename.endsWith('.jsonl') && !filename.includes('.deleted.') && !filename.includes('.reset.');
}

/**
 * Tail-read a session JSONL file and extract the last user message content (first 50 chars)
 * and model info. Only reads the last MAX_TAIL_BYTES for performance.
 */
function extractSessionInfo(sessionFile) {
  const result = { currentSession: null, model: null, createdAt: null };

  try {
    const stat = fs.statSync(sessionFile);
    const size = stat.size;
    if (size === 0) return result;

    // Get created_at from file birth time or first entry
    result.createdAt = stat.birthtimeMs ? new Date(stat.birthtimeMs).toISOString() : null;

    // Tail-read for recent content
    const readSize = Math.min(size, MAX_TAIL_BYTES);
    const buf = Buffer.alloc(readSize);
    const fd = fs.openSync(sessionFile, 'r');
    fs.readSync(fd, buf, 0, readSize, Math.max(0, size - readSize));
    fs.closeSync(fd);

    const tail = buf.toString('utf-8');
    const lines = tail.split('\n').filter(Boolean);

    // Parse lines from end to find relevant info
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        // Skip lines that are clearly partial (from tail read mid-line)
        if (i === 0 && size > readSize) continue;

        const entry = JSON.parse(lines[i]);

        // Extract model from model_change entries or message entries
        if (!result.model && entry.type === 'model_change' && entry.modelId) {
          result.model = (entry.provider ? entry.provider + '/' : '') + entry.modelId;
        }

        // Extract last user message for current_session
        if (!result.currentSession && entry.type === 'message') {
          const msg = entry.message || {};
          if (msg.role === 'user') {
            let text = '';
            if (typeof msg.content === 'string') {
              text = msg.content;
            } else if (Array.isArray(msg.content)) {
              const textBlock = msg.content.find(c => c && c.type === 'text');
              if (textBlock) text = textBlock.text || '';
            }
            // Skip internal context messages
            if (text.includes('OPENCLAW_INTERNAL_CONTEXT')) continue;
            // Strip common system prefixes (timestamps, subagent context tags)
            text = text.replace(/^\[.*?\]\s*(\[.*?\]\s*)*/g, '').trim();
            // Skip if it's a subagent task injection
            if (text.startsWith('<<<') || text.startsWith('[Subagent')) continue;
            if (text) {
              result.currentSession = text.substring(0, 50);
              if (text.length > 50) result.currentSession += '…';
            }
          }
        }

        // Once we have both, stop scanning
        if (result.currentSession && result.model) break;
      } catch (e) { /* skip unparseable lines */ }
    }
  } catch (e) { /* file doesn't exist or read error */ }

  return result;
}

/**
 * Smarter name derivation from session labels.
 * Strips common prefixes, capitalizes, and keeps concise.
 */
function deriveName(label, fallback) {
  if (!label) return fallback || 'Sub-agent';

  let name = label;

  // Strip common prefixes
  name = name.replace(/^(mc|real|fix|build|run|task|agent|sub)-/i, '');

  // Replace hyphens/underscores with spaces
  name = name.replace(/[-_]+/g, ' ');

  // Capitalize words
  name = name.replace(/\b\w/g, c => c.toUpperCase());

  // Trim to ~20 chars at word boundary
  if (name.length > 20) {
    name = name.substring(0, 20).replace(/\s\S*$/, '').trim();
    if (!name) name = label.substring(0, 20); // fallback if trimming ate everything
  }

  return name || fallback || 'Sub-agent';
}

function getAgents() {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) return cache;

  try {
    // Read config
    let config = {};
    if (fs.existsSync(CONFIG_FILE)) {
      config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    }

    const defaults = config.agents?.defaults || {};
    const model = defaults.model?.primary || 'unknown';
    const models = Object.keys(defaults.models || {});
    const timezone = defaults.userTimezone || 'UTC';
    const heartbeat = defaults.heartbeat || {};

    // Scan sessions for last activity
    let lastActivity = null;
    let sessionCount = 0;
    let mainSessionFile = null;

    if (fs.existsSync(SESSIONS_DIR)) {
      const files = fs.readdirSync(SESSIONS_DIR).filter(isActiveSession);
      sessionCount = files.length;

      // Find most recent modification time and file
      for (const f of files) {
        try {
          const fullPath = path.join(SESSIONS_DIR, f);
          const stat = fs.statSync(fullPath);
          if (!lastActivity || stat.mtimeMs > lastActivity) {
            lastActivity = stat.mtimeMs;
            mainSessionFile = fullPath;
          }
        } catch (e) { /* skip */ }
      }
    }

    // Determine status based on last activity
    let status = 'offline';
    let statusSince = null;
    if (lastActivity) {
      const elapsed = now - lastActivity;
      if (elapsed < 5 * 60 * 1000) {
        status = 'active';
        statusSince = new Date(lastActivity).toISOString();
      } else if (elapsed < 60 * 60 * 1000) {
        status = 'idle';
        statusSince = new Date(lastActivity).toISOString();
      }
    }

    // Extract current session info from most recent session file
    let mainCurrentSession = null;
    if (mainSessionFile) {
      const info = extractSessionInfo(mainSessionFile);
      mainCurrentSession = info.currentSession;
    }

    const mainAgent = {
      id: 'main',
      name: 'Crawdaunt',
      role: 'Primary AI Agent',
      status,
      status_since: statusSince,
      model,
      models,
      timezone,
      platform: 'discord',
      heartbeat_interval: heartbeat.every || null,
      last_activity: lastActivity ? new Date(lastActivity).toISOString() : null,
      session_count: sessionCount,
      current_session: mainCurrentSession,
      created_at: null, // main agent has no creation time
    };

    // Detect sub-agents from sessions.json
    // Subagents are one-shot tasks: they're either running or done.
    // Done subagents get a brief 3-min "finishing" grace period, then vanish.
    const agents = [mainAgent];
    const sessionsIndex = path.join(SESSIONS_DIR, 'sessions.json');
    const SUBAGENT_GRACE_MS = 3 * 60 * 1000; // 3 minutes after completion

    if (fs.existsSync(sessionsIndex)) {
      try {
        const sessData = JSON.parse(fs.readFileSync(sessionsIndex, 'utf-8'));
        for (const [key, val] of Object.entries(sessData)) {
          if (!key.includes(':subagent:')) continue;
          if (typeof val !== 'object' || !val) continue;

          const label = val.label || '';
          const sessionId = val.sessionId;
          if (!sessionId || typeof sessionId !== 'string') continue;

          // --- Subagent lifecycle filter ---
          // Subagents have no "idle" state. They're running or they're done.
          // Done subagents older than the grace period are excluded entirely.
          const completedAt = val.updatedAt ? new Date(val.updatedAt).getTime() : 0;

          if (val.status === 'done') {
            const sinceCompleted = now - completedAt;
            if (sinceCompleted >= SUBAGENT_GRACE_MS) {
              // Dead subagent — skip entirely, don't pollute the API
              continue;
            }
          }

          // Use metadata from sessions.json directly
          let subModel = val.model
            ? (val.modelProvider ? val.modelProvider + '/' : '') + val.model
            : null;
          const startedAt = val.startedAt ? new Date(val.startedAt).toISOString() : null;

          // Determine subagent status: active or finishing (never idle)
          let subStatus;
          let subStatusSince;
          if (val.status === 'running') {
            subStatus = 'active';
            subStatusSince = startedAt;
          } else {
            // status === 'done' within grace period
            subStatus = 'finishing';
            subStatusSince = val.updatedAt ? new Date(val.updatedAt).toISOString() : null;
          }

          // Check session file for activity timestamp + content
          const sessionFile = path.join(SESSIONS_DIR, sessionId + '.jsonl');
          let subLastActivity = null;
          let subCurrentSession = null;
          let subCreatedAt = startedAt;

          try {
            const stat = fs.statSync(sessionFile);
            subLastActivity = stat.mtimeMs;

            // Only tail-read session files for active subagents (performance)
            if (subStatus === 'active') {
              const info = extractSessionInfo(sessionFile);
              subCurrentSession = info.currentSession;
              if (!subModel && info.model) subModel = info.model;
              if (!subCreatedAt && info.createdAt) subCreatedAt = info.createdAt;
            }

            // Use label as fallback description
            if (!subCurrentSession && label) {
              subCurrentSession = deriveName(label) + ' task';
            }
          } catch (e) { /* file doesn't exist — still show based on sessions.json status */ }

          agents.push({
            id: key.split(':subagent:')[1] || sessionId,
            name: deriveName(label, key.split(':subagent:')[1]?.substring(0, 8)),
            role: 'Sub-agent',
            status: subStatus,
            status_since: subStatusSince,
            platform: 'terminal',
            model: subModel || null,
            last_activity: subLastActivity ? new Date(subLastActivity).toISOString() : null,
            parent: 'main',
            current_session: subCurrentSession,
            created_at: subCreatedAt,
          });
        }
      } catch (e) { /* skip on parse error */ }
    }

    cache = agents;
    cacheTime = now;
    return agents;
  } catch (e) {
    console.error('agent-collector error:', e.message);
    return [];
  }
}

function getStats() {
  const agents = getAgents();
  const active = agents.filter(a => a.status === 'active').length;
  // "online" = active + finishing (all returned agents are relevant)
  const online = agents.filter(a => a.status !== 'offline').length;
  // total reflects only visible/relevant agents, not historical subagent count
  return { active, online, total: agents.length };
}

module.exports = { getAgents, getStats };
