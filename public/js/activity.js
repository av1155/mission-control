/* =========================================
   Crawd Mission Control — Activity Feed
   Unified timeline of task runs + sessions
   ========================================= */

const ActivityScreen = {
  _entries: [],

  mount(container) {
    container.innerHTML = `
      <div class="activity-page">
        <div class="activity-header">
          <div class="activity-header-left">
            <span class="activity-pulse"></span>
            <span class="activity-header-label">Live Feed</span>
          </div>
          <div class="activity-filters">
            <button class="activity-filter active" data-filter="all">All</button>
            <button class="activity-filter" data-filter="task-run">Runs</button>
            <button class="activity-filter" data-filter="session">Sessions</button>
          </div>
        </div>
        <div class="activity-timeline" id="activity-timeline">
          <div class="activity-loading">Loading...</div>
        </div>
      </div>
    `;
    this._currentFilter = 'all';

    container.querySelector('.activity-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('.activity-filter');
      if (!btn) return;
      container.querySelectorAll('.activity-filter').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      this._currentFilter = btn.dataset.filter;
      this.renderTimeline();
    });

    this._initialLoad = true;
    this._lastHash = '';
    this.loadData();
  },

  unmount() {},

  _lastHash: '',
  _initialLoad: true,

  // SSE handlers — only re-render if data changed
  onTaskRunsUpdate(runs) {
    this._mergeTaskRuns(runs);
    this._renderIfChanged();
  },

  onSessionsUpdate(sessions) {
    this._mergeSessions(sessions);
    this._renderIfChanged();
  },

  _renderIfChanged() {
    const hash = JSON.stringify(this._entries.map(e => e.data));
    if (hash === this._lastHash) return;
    this._lastHash = hash;
    this.renderTimeline();
  },

  async loadData() {
    try {
      const [runs, sessions] = await Promise.all([
        API.getTaskRuns(50),
        API.getRecentSessions(),
      ]);
      this._mergeTaskRuns(runs);
      this._mergeSessions(sessions);
      this.renderTimeline();
    } catch (e) {
      console.error('Activity load failed:', e);
      document.getElementById('activity-timeline').innerHTML =
        '<div class="activity-empty">Failed to load activity</div>';
    }
  },

  _mergeTaskRuns(runs) {
    // Remove old task-run entries, add new ones
    this._entries = this._entries.filter(e => e.kind !== 'task-run');
    (runs || []).filter(r => r.runtime !== 'cli').forEach(r => {
      this._entries.push({
        kind: 'task-run',
        time: new Date(r.created_at),
        data: r,
      });
    });
  },

  _mergeSessions(sessions) {
    this._entries = this._entries.filter(e => e.kind !== 'session');
    const activity = sessions && sessions.recent_activity ? sessions.recent_activity : [];
    activity.forEach(a => {
      this._entries.push({
        kind: 'session',
        time: new Date(a.timestamp),
        data: a,
      });
    });
  },

  renderTimeline() {
    const timeline = document.getElementById('activity-timeline');
    if (!timeline) return;

    let entries = [...this._entries].sort((a, b) => b.time - a.time);

    if (this._currentFilter !== 'all') {
      entries = entries.filter(e => e.kind === this._currentFilter);
    }

    if (entries.length === 0) {
      timeline.innerHTML = '<div class="activity-empty">No activity yet</div>';
      return;
    }

    // Group by relative day
    const groups = {};
    const now = new Date();
    const today = now.toDateString();
    const yesterday = new Date(now - 86400000).toDateString();

    entries.forEach(e => {
      const ds = e.time.toDateString();
      const label = ds === today ? 'Today' : ds === yesterday ? 'Yesterday' : App.formatDate(e.time.toISOString());
      if (!groups[label]) groups[label] = [];
      groups[label].push(e);
    });

    const anim = this._initialLoad;
    this._initialLoad = false;

    timeline.innerHTML = Object.entries(groups).map(([day, items], gi) => `
      <div class="activity-day${anim ? ' fade-in' : ''}" ${anim ? `style="animation-delay:${gi * 0.05}s"` : ''}>
        <div class="activity-day-label">${day}</div>
        ${items.map((e, i) => this.renderEntry(e, i, anim)).join('')}
      </div>
    `).join('');
  },

  renderEntry(entry, idx, anim) {
    if (entry.kind === 'task-run') return this.renderTaskRun(entry.data, idx, anim);
    return this.renderSession(entry.data, idx, anim);
  },

  renderTaskRun(r, idx, anim) {
    const label = r.label || (r.task_id ? r.task_id.substring(0, 8) : '???');
    const succeeded = r.status === 'succeeded';
    const failed = r.status === 'failed';
    const running = r.status === 'running';

    const statusIcon = succeeded ? '&#10003;' : failed ? '&#10007;' : running ? '&#9679;' : '&#9675;';
    const statusClass = succeeded ? 'run-ok' : failed ? 'run-fail' : running ? 'run-active' : 'run-queued';

    const runtimeColors = { cron: 'var(--accent-amber)', subagent: 'var(--accent-purple)' };
    const runtimeColor = runtimeColors[r.runtime] || 'var(--accent-teal)';

    const duration = r.duration_ms != null
      ? (r.duration_ms < 60000 ? Math.floor(r.duration_ms / 1000) + 's' : Math.floor(r.duration_ms / 60000) + 'm ' + Math.floor((r.duration_ms % 60000) / 1000) + 's')
      : '';

    const time = App.formatTime ? App.formatTime(new Date(r.created_at).toISOString()) : new Date(r.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    const summary = r.terminal_summary ? App.escapeHtml(r.terminal_summary.substring(0, 140)) : '';

    return `
      <div class="activity-entry activity-run${anim ? ' fade-in' : ''}" ${anim ? `style="animation-delay:${0.02 * idx}s"` : ''}>
        <div class="activity-entry-gutter">
          <span class="activity-entry-time">${time}</span>
          <span class="activity-entry-line"></span>
        </div>
        <div class="activity-entry-body">
          <div class="activity-entry-row">
            <span class="activity-status ${statusClass}">${statusIcon}</span>
            <span class="activity-entry-label">${App.escapeHtml(label)}</span>
            <span class="activity-runtime-pill" style="color:${runtimeColor};border-color:${runtimeColor}">${App.escapeHtml(r.runtime)}</span>
            ${duration ? `<span class="activity-duration">${duration}</span>` : ''}
          </div>
          ${summary ? `<div class="activity-entry-summary">${summary}</div>` : ''}
          ${r.error ? `<div class="activity-entry-error">${App.escapeHtml(r.error.substring(0, 100))}</div>` : ''}
        </div>
      </div>
    `;
  },

  renderSession(a, idx, anim) {
    const isUser = a.role === 'user';
    const time = App.formatTime ? App.formatTime(new Date(a.timestamp).toISOString()) : new Date(a.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    const preview = a.preview ? App.escapeHtml(a.preview.substring(0, 160)) : '';
    const model = a.model ? App.escapeHtml(a.model) : '';

    return `
      <div class="activity-entry activity-session${anim ? ' fade-in' : ''}" ${anim ? `style="animation-delay:${0.02 * idx}s"` : ''}>
        <div class="activity-entry-gutter">
          <span class="activity-entry-time">${time}</span>
          <span class="activity-entry-line"></span>
        </div>
        <div class="activity-entry-body">
          <div class="activity-entry-row">
            <span class="activity-role ${isUser ? 'role-user' : 'role-agent'}">${isUser ? 'YOU' : 'AI'}</span>
            ${model ? `<span class="activity-model">${model}</span>` : ''}
          </div>
          ${preview ? `<div class="activity-entry-preview">${preview}</div>` : ''}
        </div>
      </div>
    `;
  },
};

App.register('activity', ActivityScreen);
