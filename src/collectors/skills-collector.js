// skills-collector.js — Lists installed OpenClaw skills
// Created 2026-04-08

const fs = require('fs');
const path = require('path');

const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw';
const SKILLS_DIR = path.join(STATE_DIR, 'workspace', 'skills');

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 30_000;

function listSkills() {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) return cache;

  const results = [];
  try {
    if (!fs.existsSync(SKILLS_DIR)) return results;

    const dirs = fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory());

    for (const dir of dirs) {
      const skillFile = path.join(SKILLS_DIR, dir.name, 'SKILL.md');
      let description = null;
      let hasSkillFile = false;

      try {
        if (fs.existsSync(skillFile)) {
          hasSkillFile = true;
          const content = fs.readFileSync(skillFile, 'utf-8');
          // Extract first paragraph or description line
          const lines = content.split('\n').filter(l => l.trim() && !l.startsWith('#'));
          description = lines[0]?.trim().slice(0, 200) || null;
        }
      } catch (e) { /* skip */ }

      // Count files in skill dir
      let fileCount = 0;
      try {
        fileCount = fs.readdirSync(path.join(SKILLS_DIR, dir.name)).length;
      } catch (e) { /* skip */ }

      results.push({
        name: dir.name,
        has_skill_file: hasSkillFile,
        description,
        file_count: fileCount,
      });
    }
  } catch (e) {
    console.error('skills-collector error:', e.message);
  }

  cache = results;
  cacheTime = now;
  return results;
}

module.exports = { listSkills };
