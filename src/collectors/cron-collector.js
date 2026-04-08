// cron-collector.js — Reads OpenClaw cron jobs from jobs.json
// Created 2026-04-08

const fs = require('fs');
const path = require('path');
const { CronExpressionParser } = require('cron-parser');

const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/home/openclaw/.openclaw';
const JOBS_FILE = path.join(STATE_DIR, 'cron', 'jobs.json');

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 30_000;

function getJobs() {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) return cache;

  try {
    if (!fs.existsSync(JOBS_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf-8'));
    const jobs = (raw.jobs || []).map(job => {
      let nextRun = null;
      try {
        if (job.schedule?.kind === 'cron' && job.schedule.expr) {
          const interval = CronExpressionParser.parse(job.schedule.expr, {
            currentDate: new Date(),
            tz: job.schedule.tz || 'UTC',
          });
          nextRun = interval.next().toISOString();
        } else if (job.schedule?.kind === 'at' && job.schedule.at) {
          // One-shot job: use the scheduled timestamp directly
          nextRun = new Date(job.schedule.at).toISOString();
        } else if (job.state?.nextRunAtMs) {
          // Interval-based or fallback
          nextRun = new Date(job.state.nextRunAtMs).toISOString();
        }
      } catch (e) {
        // fall back to stored nextRunAtMs
        if (job.state?.nextRunAtMs) {
          nextRun = new Date(job.state.nextRunAtMs).toISOString();
        }
      }

      return {
        id: job.id,
        name: job.name,
        enabled: job.enabled,
        schedule: job.schedule,
        next_run: nextRun,
        last_run: job.state?.lastRunAtMs ? new Date(job.state.lastRunAtMs).toISOString() : null,
        last_status: job.state?.lastRunStatus || job.state?.lastStatus || null,
        last_duration_ms: job.state?.lastDurationMs || null,
        consecutive_errors: job.state?.consecutiveErrors || 0,
        delivery: job.delivery || null,
      };
    });

    cache = jobs;
    cacheTime = now;
    return jobs;
  } catch (e) {
    console.error('cron-collector error:', e.message);
    return [];
  }
}

function getStats() {
  const jobs = getJobs();
  const active = jobs.filter(j => j.enabled);
  const nextJob = active
    .filter(j => j.next_run)
    .sort((a, b) => new Date(a.next_run) - new Date(b.next_run))[0] || null;

  return {
    active: active.length,
    total: jobs.length,
    next: nextJob ? { name: nextJob.name, next_run: nextJob.next_run } : null,
  };
}

module.exports = { getJobs, getStats };
