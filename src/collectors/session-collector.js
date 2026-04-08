// session-collector.js — Parses recent OpenClaw session JSONL files
// Created 2026-04-08

const fs = require('fs');
const path = require('path');

const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw';
const SESSIONS_DIR = path.join(STATE_DIR, 'agents', 'main', 'sessions');

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 30_000;
const MAX_TAIL_BYTES = 4096;

function isActiveSession(filename) {
  return filename.endsWith('.jsonl') && !filename.includes('.deleted.') && !filename.includes('.reset.');
}

function getRecentSessions() {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) return cache;

  const result = {
    total_sessions: 0,
    sessions_today: 0,
    recent_activity: [],
    estimated_cost: 0,
  };

  try {
    if (!fs.existsSync(SESSIONS_DIR)) return result;

    const files = fs.readdirSync(SESSIONS_DIR).filter(isActiveSession);
    result.total_sessions = files.length;

    const oneDayAgo = now - 24 * 60 * 60 * 1000;
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    for (const f of files) {
      try {
        const fullPath = path.join(SESSIONS_DIR, f);
        const stat = fs.statSync(fullPath);

        if (stat.mtimeMs < oneDayAgo) continue;

        // Count today's sessions
        if (stat.mtimeMs >= todayStart.getTime()) {
          result.sessions_today++;
        }

        // Read tail of file for recent messages
        const size = stat.size;
        const readSize = Math.min(size, MAX_TAIL_BYTES);
        const buf = Buffer.alloc(readSize);
        const fd = fs.openSync(fullPath, 'r');
        fs.readSync(fd, buf, 0, readSize, Math.max(0, size - readSize));
        fs.closeSync(fd);

        const tail = buf.toString('utf-8');
        const lines = tail.split('\n').filter(Boolean);

        // Try to parse the last few lines
        for (const line of lines.slice(-5)) {
          try {
            const entry = JSON.parse(line);

            // Accumulate cost
            if (entry.message?.usage?.cost?.total) {
              result.estimated_cost += entry.message.usage.cost.total;
            }

            // Extract recent activity from messages
            if (entry.type === 'message' && entry.message?.role) {
              const text = entry.message.content?.[0]?.text || '';
              const preview = text.slice(0, 120).replace(/\n/g, ' ').trim();
              if (preview) {
                result.recent_activity.push({
                  session_id: f.replace('.jsonl', ''),
                  role: entry.message.role,
                  timestamp: entry.timestamp,
                  preview,
                  model: entry.message.model || null,
                });
              }
            }
          } catch (e) { /* skip malformed */ }
        }
      } catch (e) { /* skip file */ }
    }

    // Sort by timestamp descending, keep top 20
    result.recent_activity.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    result.recent_activity = result.recent_activity.slice(0, 20);
    result.estimated_cost = Math.round(result.estimated_cost * 10000) / 10000;

    cache = result;
    cacheTime = now;
    return result;
  } catch (e) {
    console.error('session-collector error:', e.message);
    return result;
  }
}

module.exports = { getRecentSessions };
