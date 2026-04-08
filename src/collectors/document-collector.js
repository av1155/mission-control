// document-collector.js — Scans workspace .md files (excluding memory/ and skills/)
// Created 2026-04-08

const fs = require('fs');
const path = require('path');

const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw';
const WORKSPACE = path.join(STATE_DIR, 'workspace');

const EXCLUDE_DIRS = new Set(['memory', 'node_modules', '.git', 'skills', 'avatars', 'state', 'tmp', 'projects']);
const CATEGORY_MAP = {
  'AGENTS': 'personal',
  'SOUL': 'personal',
  'IDENTITY': 'personal',
  'USER': 'personal',
  'MEMORY': 'personal',
  'TOOLS': 'technical',
  'HEARTBEAT': 'technical',
};

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 30_000;

function scanDir(dir, relBase) {
  const results = [];
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;

      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.has(entry.name)) continue;
        results.push(...scanDir(path.join(dir, entry.name), path.join(relBase, entry.name)));
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        try {
          const fullPath = path.join(dir, entry.name);
          const stat = fs.statSync(fullPath);
          const content = fs.readFileSync(fullPath, 'utf-8');
          const baseName = entry.name.replace(/\.md$/i, '').toUpperCase();
          const category = CATEGORY_MAP[baseName] || 'planning';

          results.push({
            title: entry.name.replace(/\.md$/i, ''),
            path: path.join(relBase, entry.name),
            modified: stat.mtime.toISOString(),
            size: content.length,
            category,
            preview: content.slice(0, 200).replace(/\n/g, ' ').trim(),
          });
        } catch (e) { /* skip */ }
      }
    }
  } catch (e) { /* skip */ }
  return results;
}

function listDocuments() {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) return cache;

  cache = scanDir(WORKSPACE, '');
  cacheTime = now;
  return cache;
}

function readDocument(relPath) {
  // Sanitize: prevent traversal above workspace
  const resolved = path.resolve(WORKSPACE, relPath);
  if (!resolved.startsWith(WORKSPACE + path.sep) && resolved !== WORKSPACE) return null;
  if (!fs.existsSync(resolved)) return null;
  return fs.readFileSync(resolved, 'utf-8');
}

module.exports = { listDocuments, readDocument };
