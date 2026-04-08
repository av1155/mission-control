// gateway-collector.js — Checks OpenClaw gateway health endpoint
// Created 2026-04-08

const GATEWAY_URL = process.env.OPENCLAW_GATEWAY_URL || 'http://127.0.0.1:18789';

// Gateway start time — passed via GATEWAY_STARTED_AT env var (set by docker-compose)
// Falls back to container's own process start time if not provided
const gatewayStartedAt = process.env.GATEWAY_STARTED_AT
  ? new Date(process.env.GATEWAY_STARTED_AT).toISOString()
  : new Date(Date.now() - process.uptime() * 1000).toISOString();

let cache = null;
let cacheTime = 0;
const CACHE_TTL = 30_000;

async function getStatus() {
  const now = Date.now();
  if (cache && now - cacheTime < CACHE_TTL) return cache;

  const start = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const res = await fetch(`${GATEWAY_URL}/health`, { signal: controller.signal });
    clearTimeout(timeout);

    const data = await res.json();
    const result = {
      status: data.ok ? 'ok' : 'degraded',
      response_time_ms: Date.now() - start,
      started_at: gatewayStartedAt,
      details: data,
    };

    cache = result;
    cacheTime = now;
    return result;
  } catch (e) {
    const result = {
      status: 'down',
      response_time_ms: Date.now() - start,
      started_at: gatewayStartedAt,
      error: e.message,
    };
    cache = result;
    cacheTime = now;
    return result;
  }
}

module.exports = { getStatus };
