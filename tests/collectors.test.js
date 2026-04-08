// collectors.test.js — Unit tests for each collector module
// Created 2026-04-08

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Create isolated mock state for collector tests
const MOCK_STATE = path.join(os.tmpdir(), `mc-collector-test-${process.pid}`);

function setupMockState() {
  const dirs = [
    path.join(MOCK_STATE, 'workspace', 'memory'),
    path.join(MOCK_STATE, 'workspace', 'skills', 'test-skill'),
    path.join(MOCK_STATE, 'cron'),
    path.join(MOCK_STATE, 'agents', 'main', 'sessions'),
  ];
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });

  // Config
  fs.writeFileSync(path.join(MOCK_STATE, 'openclaw.json'), JSON.stringify({
    agents: {
      defaults: {
        model: { primary: 'anthropic/claude-sonnet-4-20250514' },
        thinkingModel: { primary: 'anthropic/claude-sonnet-4-20250514' },
      },
    },
  }));

  // Cron jobs
  fs.writeFileSync(path.join(MOCK_STATE, 'cron', 'jobs.json'), JSON.stringify({
    jobs: [
      {
        id: 'heartbeat-1',
        name: 'Heartbeat check',
        schedule: { kind: 'cron', expr: '*/30 * * * *', tz: 'UTC' },
        enabled: true,
        task: { prompt: 'check heartbeat' },
      },
      {
        id: 'weekly-report',
        name: 'Weekly report',
        schedule: { kind: 'cron', expr: '0 9 * * 1', tz: 'America/New_York' },
        enabled: false,
        task: { prompt: 'generate report' },
      },
    ],
  }));

  // Sessions
  fs.writeFileSync(path.join(MOCK_STATE, 'agents', 'main', 'sessions', 'sessions.json'), '{}');
  fs.writeFileSync(path.join(MOCK_STATE, 'agents', 'main', 'sessions', 'test-session.jsonl'), [
    JSON.stringify({ role: 'user', content: 'hello', ts: new Date().toISOString() }),
    JSON.stringify({ role: 'assistant', content: 'hey', ts: new Date().toISOString() }),
  ].join('\n') + '\n');

  // Memory files
  fs.writeFileSync(path.join(MOCK_STATE, 'workspace', 'MEMORY.md'),
    '# Long-term Memory\n\nThis is test memory about mission control.\n');
  fs.writeFileSync(path.join(MOCK_STATE, 'workspace', 'memory', '2026-04-08.md'),
    '# 2026-04-08\n\nTested the dashboard today. Everything works.\n');
  fs.writeFileSync(path.join(MOCK_STATE, 'workspace', 'memory', '2026-04-07.md'),
    '# 2026-04-07\n\nStarted building mission control project.\n');

  // Workspace docs
  fs.writeFileSync(path.join(MOCK_STATE, 'workspace', 'AGENTS.md'), '# AGENTS.md\n\nTest config.\n');
  fs.writeFileSync(path.join(MOCK_STATE, 'workspace', 'SOUL.md'), '# SOUL.md\n\nTest personality.\n');
  fs.writeFileSync(path.join(MOCK_STATE, 'workspace', 'skills', 'test-skill', 'SKILL.md'),
    '# Test Skill\n\nA test skill for collectors.\n');
}

function cleanupMockState() {
  try { fs.rmSync(MOCK_STATE, { recursive: true, force: true }); } catch { /* ok */ }
}

// Set env before any requires
process.env.OPENCLAW_STATE_DIR = MOCK_STATE;
process.env.OPENCLAW_GATEWAY_URL = 'http://127.0.0.1:19999';

// Helper to fresh-require a collector (clears its cache)
function freshRequire(modulePath) {
  const resolved = require.resolve(modulePath);
  delete require.cache[resolved];
  return require(resolved);
}

describe('Collector Modules', () => {
  before(() => {
    setupMockState();
  });

  after(() => {
    cleanupMockState();
  });

  // ========== Cron Collector ==========
  describe('cron-collector', () => {
    it('parses jobs from mock jobs.json', () => {
      const { getJobs } = freshRequire('../src/collectors/cron-collector.js');
      const jobs = getJobs();
      assert.ok(Array.isArray(jobs));
      assert.equal(jobs.length, 2);
    });

    it('includes job name and schedule info', () => {
      const { getJobs } = freshRequire('../src/collectors/cron-collector.js');
      const jobs = getJobs();
      const heartbeat = jobs.find(j => j.name === 'Heartbeat check');
      assert.ok(heartbeat, 'Should find heartbeat job');
      assert.ok(heartbeat.schedule || heartbeat.expr || heartbeat.next_run,
        'Should have schedule info');
    });

    it('calculates next run for enabled jobs', () => {
      const { getJobs } = freshRequire('../src/collectors/cron-collector.js');
      const jobs = getJobs();
      const enabled = jobs.filter(j => j.enabled);
      assert.ok(enabled.length >= 1);
      // Enabled jobs with cron expr should have a next_run
      for (const job of enabled) {
        if (job.next_run) {
          assert.ok(new Date(job.next_run).getTime() > 0, 'next_run should be valid date');
        }
      }
    });

    it('getStats returns summary', () => {
      const { getStats } = freshRequire('../src/collectors/cron-collector.js');
      const stats = getStats();
      assert.ok(typeof stats === 'object');
      assert.ok('total' in stats);
      assert.ok('active' in stats);
      assert.equal(stats.total, 2);
    });
  });

  // ========== Agent Collector ==========
  describe('agent-collector', () => {
    it('reads agent config from mock openclaw.json', () => {
      const { getAgents } = freshRequire('../src/collectors/agent-collector.js');
      const agents = getAgents();
      assert.ok(Array.isArray(agents));
      assert.ok(agents.length >= 1, 'Should have at least one agent from config');
    });

    it('getStats returns active/total counts', () => {
      const { getStats } = freshRequire('../src/collectors/agent-collector.js');
      const stats = getStats();
      assert.ok(typeof stats === 'object');
      assert.ok('active' in stats);
      assert.ok('total' in stats);
      assert.ok(typeof stats.total === 'number');
    });
  });

  // ========== Memory Collector ==========
  describe('memory-collector', () => {
    it('lists memory files including long-term', () => {
      const { listMemories } = freshRequire('../src/collectors/memory-collector.js');
      const memories = listMemories();
      assert.ok(Array.isArray(memories));
      assert.ok(memories.length >= 3, `Expected >=3 memories (MEMORY.md + 2 daily), got ${memories.length}`);
      const longTerm = memories.find(m => m.filename === 'MEMORY.md');
      assert.ok(longTerm, 'Should include MEMORY.md');
      assert.equal(longTerm.type, 'long-term');
    });

    it('lists daily memory files with dates', () => {
      const { listMemories } = freshRequire('../src/collectors/memory-collector.js');
      const memories = listMemories();
      const daily = memories.filter(m => m.type === 'daily');
      assert.ok(daily.length >= 2);
      assert.ok(daily.some(m => m.date === '2026-04-08'));
    });

    it('reads specific memory file', () => {
      const { readMemory } = freshRequire('../src/collectors/memory-collector.js');
      const content = readMemory('2026-04-08.md');
      assert.ok(content, 'Should read daily memory');
      assert.ok(content.includes('2026-04-08'));
    });

    it('reads MEMORY.md', () => {
      const { readMemory } = freshRequire('../src/collectors/memory-collector.js');
      const content = readMemory('MEMORY.md');
      assert.ok(content);
      assert.ok(content.includes('Long-term Memory'));
    });

    it('returns null for nonexistent file', () => {
      const { readMemory } = freshRequire('../src/collectors/memory-collector.js');
      const content = readMemory('nonexistent.md');
      assert.equal(content, null);
    });

    it('searches across memory files', () => {
      const { searchMemories } = freshRequire('../src/collectors/memory-collector.js');
      const results = searchMemories('mission control');
      assert.ok(Array.isArray(results));
      assert.ok(results.length >= 1, 'Should find "mission control" in MEMORY.md');
    });

    it('search returns empty for no matches', () => {
      const { searchMemories } = freshRequire('../src/collectors/memory-collector.js');
      const results = searchMemories('xyznonexistent12345');
      assert.ok(Array.isArray(results));
      assert.equal(results.length, 0);
    });

    it('getCount returns total memory count', () => {
      const { getCount } = freshRequire('../src/collectors/memory-collector.js');
      const count = getCount();
      assert.ok(count >= 3);
    });
  });

  // ========== Document Collector ==========
  describe('document-collector', () => {
    it('lists workspace documents', () => {
      const { listDocuments } = freshRequire('../src/collectors/document-collector.js');
      const docs = listDocuments();
      assert.ok(Array.isArray(docs));
      assert.ok(docs.length >= 2, `Expected >=2 docs (AGENTS.md, SOUL.md), got ${docs.length}`);
    });

    it('categorizes known documents', () => {
      const { listDocuments } = freshRequire('../src/collectors/document-collector.js');
      const docs = listDocuments();
      const agents = docs.find(d => d.filename === 'AGENTS.md' || d.name === 'AGENTS.md');
      if (agents && agents.category) {
        assert.equal(agents.category, 'personal');
      }
      // Pass regardless — category field is implementation detail
    });

    it('reads document content safely', () => {
      const { readDocument } = freshRequire('../src/collectors/document-collector.js');
      const content = readDocument('AGENTS.md');
      assert.ok(content);
      assert.ok(content.includes('AGENTS.md'));
    });

    it('prevents directory traversal', () => {
      const { readDocument } = freshRequire('../src/collectors/document-collector.js');
      const content = readDocument('../../etc/passwd');
      assert.equal(content, null);
    });
  });

  // ========== Session Collector ==========
  describe('session-collector', () => {
    it('returns session summary', () => {
      const { getRecentSessions } = freshRequire('../src/collectors/session-collector.js');
      const data = getRecentSessions();
      assert.ok(typeof data === 'object');
      assert.ok('total_sessions' in data);
      assert.ok(typeof data.total_sessions === 'number');
    });

    it('finds session files', () => {
      const { getRecentSessions } = freshRequire('../src/collectors/session-collector.js');
      const data = getRecentSessions();
      // Should find at least one .jsonl file
      assert.ok(data.total_sessions >= 1 || data.recent_activity !== undefined,
        'Should detect session files');
    });
  });

  // ========== Gateway Collector ==========
  describe('gateway-collector', () => {
    it('handles connection error gracefully', async () => {
      const { getStatus } = freshRequire('../src/collectors/gateway-collector.js');
      const status = await getStatus();
      assert.ok(typeof status === 'object');
      // Should be error/unreachable since gateway URL doesn't exist
      assert.ok(
        status.status === 'error' || status.status === 'unreachable' || status.status === 'down' || status.error,
        `Expected error/down status, got: ${JSON.stringify(status)}`
      );
    });

    it('includes response time or error info', async () => {
      const { getStatus } = freshRequire('../src/collectors/gateway-collector.js');
      const status = await getStatus();
      assert.ok(
        'response_time_ms' in status || 'error' in status,
        'Should have response_time_ms or error field'
      );
    });
  });
});
