/* =========================================
   Crawd Mission Control — Team Monitor
   Wired to GET /api/agents (real OpenClaw data)
   ========================================= */

const TeamScreen = {
  mount(container) {
    container.innerHTML = '<div id="team-content"></div>';
    this._initialLoad = true;
    this._lastAgentJson = '';
    this.loadAgents();
  },

  unmount() {},

  _lastAgentJson: '',
  _initialLoad: true,

  onAgentUpdate(agents) {
    const json = JSON.stringify(agents);
    if (json === this._lastAgentJson) return;
    this._lastAgentJson = json;
    this.renderAgents(agents);
  },

  async loadAgents() {
    try {
      const agents = await API.getRealAgents();
      this.renderAgents(agents);
    } catch (e) {
      console.error('Failed to load agents:', e);
    }
  },

  renderAgents(agents) {
    const content = document.getElementById('team-content');
    if (!content) return;

    if (!agents || agents.length === 0) {
      content.innerHTML = '<div class="empty-state"><div class="empty-state-icon">👥</div><div class="empty-state-text">No agents found</div></div>';
      return;
    }

    const anim = this._initialLoad;
    this._initialLoad = false;
    const f = anim ? 'fade-in' : '';

    const main = agents.filter(a => !a.parent);
    const subs = agents.filter(a => a.parent);
    const activeSubs = subs.filter(a => a.status === 'active' || a.status === 'idle' || a.status === 'finishing');
    const doneSubs = subs.filter(a => a.status === 'offline');

    let html = '';

    // Main agent — hero card
    if (main.length > 0) {
      html += main.map(a => this._renderMainAgent(a, anim)).join('');
    }

    // Live sub-agents
    if (activeSubs.length > 0) {
      html += `
        <div class="team-section ${f}" ${anim ? 'style="animation-delay:0.1s"' : ''}>
          <div class="team-monitor-header">
            <span class="team-monitor-pulse"></span>
            <span class="team-monitor-title">Active Sub-agents</span>
            <span class="team-monitor-count">${activeSubs.length}</span>
          </div>
          <div class="team-sub-grid">
            ${activeSubs.map((a, i) => this._renderSubAgent(a, i, anim)).join('')}
          </div>
        </div>
      `;
    }

    // Completed sub-agents
    if (doneSubs.length > 0) {
      html += `
        <div class="team-section ${f}" ${anim ? 'style="animation-delay:0.15s"' : ''}>
          <div class="team-monitor-header" style="cursor:pointer" onclick="TeamScreen.toggleCompleted()">
            <span class="team-monitor-title" style="color:var(--text-muted)">Completed</span>
            <span class="team-monitor-count" style="background:var(--bg-card);color:var(--text-muted)">${doneSubs.length}</span>
            <span id="bg-toggle-icon" style="color:var(--text-muted);margin-left:auto;font-size:12px">▸</span>
          </div>
          <div id="bg-tasks-completed" style="display:none">
            ${doneSubs.map((a, i) => this._renderSubAgent(a, i, false, true)).join('')}
          </div>
        </div>
      `;
    }

    // No sub-agents at all
    if (subs.length === 0) {
      html += `
        <div class="team-section ${f}" ${anim ? 'style="animation-delay:0.1s"' : ''}>
          <div class="team-monitor-header">
            <span class="team-monitor-title">Sub-agents</span>
          </div>
          <div style="padding:var(--space-lg);text-align:center;color:var(--text-muted);font-size:13px">
            No sub-agents running
          </div>
        </div>
      `;
    }

    content.innerHTML = html;
  },

  _renderMainAgent(a, anim) {
    const f = anim ? 'fade-in' : '';
    const status = a.status || 'offline';
    const statusMap = { active: 'status-active', idle: 'status-idle', offline: 'status-offline' };
    const name = a.name || 'Crawdaunt';
    const model = a.model || '';
    const tz = a.timezone || '';
    const sessions = a.session_count ?? 0;
    const lastAct = a.last_activity ? App.relativeTime(new Date(a.last_activity)) : '';
    const currentTask = a.current_session || '';

    return `
      <div class="team-hero ${f}" ${anim ? 'style="animation-delay:0.05s"' : ''}>
        <div class="team-hero-top">
          <div class="team-hero-identity">
            <div class="team-hero-name">
              <span class="status-dot ${statusMap[status] || 'status-gray'}"></span>
              ${App.escapeHtml(name)}
              <span class="badge ${status === 'active' ? 'badge-teal' : 'badge-muted'}" style="margin-left:8px;font-size:10px">${status}</span>
            </div>
            <div class="team-hero-role">Primary AI Agent</div>
          </div>
          <div class="team-hero-stats">
            <div class="team-hero-stat">
              <span class="team-hero-stat-val">${sessions}</span>
              <span class="team-hero-stat-label">sessions</span>
            </div>
            <div class="team-hero-stat">
              <span class="team-hero-stat-val">${lastAct || '--'}</span>
              <span class="team-hero-stat-label">last active</span>
            </div>
          </div>
        </div>
        <div class="team-hero-details">
          ${model ? `<span class="team-detail-chip"><span style="color:var(--text-muted)">model</span> ${App.escapeHtml(model)}</span>` : ''}
          ${tz ? `<span class="team-detail-chip"><span style="color:var(--text-muted)">tz</span> ${App.escapeHtml(tz)}</span>` : ''}
          <span class="team-detail-chip"><span style="color:var(--text-muted)">platform</span> discord</span>
        </div>
        ${currentTask ? `
          <div class="team-hero-current">
            <span style="color:var(--text-muted);font-size:11px;text-transform:uppercase;letter-spacing:1px;font-family:var(--font-display)">Current</span>
            <div class="team-hero-task-preview">${App.escapeHtml(currentTask)}</div>
          </div>
        ` : ''}
      </div>
    `;
  },

  _renderSubAgent(a, idx, anim, dimmed) {
    const status = a.status || 'offline';
    const statusMap = { active: 'status-active', idle: 'status-idle', offline: 'status-gray', finishing: 'status-idle' };
    const name = a.name || a.id || 'Sub-agent';
    const model = a.model || '';
    const lastAct = a.last_activity ? App.relativeTime(new Date(a.last_activity)) : '';
    const currentTask = a.current_session || '';
    const createdAt = a.created_at ? App.relativeTime(new Date(a.created_at)) : '';

    return `
      <div class="team-sub-card ${dimmed ? 'team-sub-dimmed' : ''} ${anim ? 'fade-in' : ''}" ${anim ? `style="animation-delay:${0.05 * idx}s"` : ''}>
        <div class="team-sub-top">
          <span class="status-dot ${statusMap[status] || 'status-gray'}"></span>
          <span class="team-sub-name">${App.escapeHtml(name)}</span>
          <span class="team-sub-time">${lastAct}</span>
        </div>
        ${currentTask ? `<div class="team-sub-task">${App.escapeHtml(currentTask)}</div>` : ''}
        <div class="team-sub-meta">
          ${model ? `<span class="team-sub-model">${App.escapeHtml(model)}</span>` : ''}
          ${createdAt ? `<span class="team-sub-created">spawned ${createdAt}</span>` : ''}
        </div>
      </div>
    `;
  },

  toggleCompleted() {
    const el = document.getElementById('bg-tasks-completed');
    const icon = document.getElementById('bg-toggle-icon');
    if (!el) return;
    const visible = el.style.display !== 'none';
    el.style.display = visible ? 'none' : 'block';
    if (icon) icon.textContent = visible ? '▾' : '▸';
  },
};

App.register('team', TeamScreen);
