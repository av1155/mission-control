// task-runs-collector.js — Reads OpenClaw task runs from SQLite
// Created 2026-04-08

const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw';
const DB_PATH = path.join(STATE_DIR, 'tasks', 'runs.sqlite');
const TMP_DB = '/tmp/task-runs-snapshot.sqlite';

// Single unified cache — one snapshot feeds both runs and stats
let cache = null;
let cacheTime = 0;
const CACHE_TTL = 30_000;

// Create a single snapshot and query ALL data at once
function refreshCache() {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) return;

  try {
    if (!fs.existsSync(DB_PATH)) {
      cache = { runs: [], stats: { total: 0, succeeded: 0, failed: 0, running: 0, by_runtime: { cron: 0, subagent: 0, cli: 0 } } };
      cacheTime = now;
      return;
    }

    // Atomic snapshot: copy DB + WAL + SHM to /tmp
    fs.copyFileSync(DB_PATH, TMP_DB);
    for (const ext of ['-wal', '-shm']) {
      const src = DB_PATH + ext;
      if (fs.existsSync(src)) fs.copyFileSync(src, TMP_DB + ext);
      else { try { fs.unlinkSync(TMP_DB + ext); } catch {} }
    }

    // Single query to get ALL data — no repeated snapshots
    const out = execFileSync('sqlite3', ['-json', TMP_DB,
      'SELECT task_id, runtime, label, status, created_at, started_at, ended_at, terminal_summary, error FROM task_runs ORDER BY created_at DESC'
    ], { encoding: 'utf-8', timeout: 10000, stdio: ['pipe', 'pipe', 'pipe'] });

    const trimmed = out.trim();
    const rows = trimmed ? JSON.parse(trimmed) : [];

    // Build runs array
    const runs = rows.map(r => ({
      task_id: r.task_id,
      runtime: r.runtime,
      label: r.label || null,
      status: r.status,
      created_at: new Date(r.created_at).toISOString(),
      started_at: r.started_at ? new Date(r.started_at).toISOString() : null,
      ended_at: r.ended_at ? new Date(r.ended_at).toISOString() : null,
      duration_ms: (r.started_at && r.ended_at) ? r.ended_at - r.started_at : null,
      terminal_summary: r.terminal_summary ? r.terminal_summary.substring(0, 200) : null,
      error: r.error || null,
    }));

    // Compute stats from the same data
    const stats = {
      total: rows.length,
      succeeded: rows.filter(r => r.status === 'succeeded').length,
      failed: rows.filter(r => r.status === 'failed').length,
      running: rows.filter(r => r.status === 'running').length,
      by_runtime: { cron: 0, subagent: 0, cli: 0 },
    };
    rows.forEach(r => {
      if (stats.by_runtime.hasOwnProperty(r.runtime)) stats.by_runtime[r.runtime]++;
    });

    cache = { runs, stats };
    cacheTime = now;
  } catch (e) {
    console.error('task-runs-collector refresh error:', e.message);
    if (!cache) {
      cache = { runs: [], stats: { total: 0, succeeded: 0, failed: 0, running: 0, by_runtime: { cron: 0, subagent: 0, cli: 0 } } };
      cacheTime = now;
    }
  }
}

function getRecentRuns(limit = 30) {
  refreshCache();
  return cache.runs.slice(0, Number(limit) || 30);
}

function getRunStats() {
  refreshCache();
  return cache.stats;
}

module.exports = { getRecentRuns, getRunStats };
