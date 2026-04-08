// memory-collector.js — Lists and reads OpenClaw memory files
// Created 2026-04-08

const fs = require('fs');
const path = require('path');

const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw';
const MEMORY_DIR = path.join(STATE_DIR, 'workspace', 'memory');
const LONG_TERM = path.join(STATE_DIR, 'workspace', 'MEMORY.md');

let listCache = null;
let listCacheTime = 0;
const CACHE_TTL = 30_000;
const DATE_RE = /^(\d{4}-\d{2}-\d{2})/;

function listMemories() {
  const now = Date.now();
  if (listCache && now - listCacheTime < CACHE_TTL) return listCache;

  const results = [];

  // Long-term memory
  try {
    if (fs.existsSync(LONG_TERM)) {
      const content = fs.readFileSync(LONG_TERM, 'utf-8');
      const stat = fs.statSync(LONG_TERM);
      results.push({
        filename: 'MEMORY.md',
        type: 'long-term',
        date: null,
        modified: stat.mtime.toISOString(),
        preview: content.slice(0, 200).replace(/\n/g, ' ').trim(),
        size: content.length,
      });
    }
  } catch (e) { /* skip */ }

  // Daily memory files
  try {
    if (fs.existsSync(MEMORY_DIR)) {
      const files = fs.readdirSync(MEMORY_DIR)
        .filter(f => f.endsWith('.md'))
        .sort()
        .reverse();

      for (const f of files) {
        try {
          const filepath = path.join(MEMORY_DIR, f);
          const content = fs.readFileSync(filepath, 'utf-8');
          const stat = fs.statSync(filepath);
          const dateMatch = f.match(DATE_RE);

          results.push({
            filename: f,
            type: 'daily',
            date: dateMatch ? dateMatch[1] : null,
            modified: stat.mtime.toISOString(),
            preview: content.slice(0, 200).replace(/\n/g, ' ').trim(),
            size: content.length,
          });
        } catch (e) { /* skip individual files */ }
      }
    }
  } catch (e) { /* skip */ }

  listCache = results;
  listCacheTime = now;
  return results;
}

function readMemory(filename) {
  // Sanitize: prevent directory traversal
  const safe = path.basename(filename);
  let filepath;

  if (safe === 'MEMORY.md') {
    filepath = LONG_TERM;
  } else {
    filepath = path.join(MEMORY_DIR, safe);
  }

  if (!fs.existsSync(filepath)) return null;
  return fs.readFileSync(filepath, 'utf-8');
}

function searchMemories(query) {
  if (!query) return [];
  const q = query.toLowerCase();
  const results = [];

  // Search long-term
  try {
    if (fs.existsSync(LONG_TERM)) {
      const content = fs.readFileSync(LONG_TERM, 'utf-8');
      if (content.toLowerCase().includes(q)) {
        const lines = content.split('\n');
        const matchLines = lines
          .filter(l => l.toLowerCase().includes(q))
          .slice(0, 5)
          .map(l => l.trim());
        results.push({ filename: 'MEMORY.md', type: 'long-term', matches: matchLines });
      }
    }
  } catch (e) { /* skip */ }

  // Search daily files
  try {
    if (fs.existsSync(MEMORY_DIR)) {
      const files = fs.readdirSync(MEMORY_DIR).filter(f => f.endsWith('.md')).sort().reverse();
      for (const f of files) {
        try {
          const content = fs.readFileSync(path.join(MEMORY_DIR, f), 'utf-8');
          if (content.toLowerCase().includes(q)) {
            const lines = content.split('\n');
            const matchLines = lines
              .filter(l => l.toLowerCase().includes(q))
              .slice(0, 5)
              .map(l => l.trim());
            const dateMatch = f.match(DATE_RE);
            results.push({ filename: f, type: 'daily', date: dateMatch?.[1] || null, matches: matchLines });
          }
        } catch (e) { /* skip */ }
      }
    }
  } catch (e) { /* skip */ }

  return results;
}

function getCount() {
  return listMemories().length;
}

module.exports = { listMemories, readMemory, searchMemories, getCount };
