/* =========================================
   Crawd Mission Control — App Router
   ========================================= */

const App = {
  routes: {},
  currentRoute: null,
  startTime: Date.now(),

  init() {
    window.addEventListener('hashchange', () => this.navigate());
    this.startClock();
    this.startUptime();
    this.connectSSE();
    this.initMobileMenu();
    // Initialize Lucide icons
    if (typeof lucide !== 'undefined') lucide.createIcons();
    if (!location.hash || location.hash === '#/') {
      location.hash = '#/office';
    } else {
      this.navigate();
    }
  },

  initMobileMenu() {
    const hamburger = document.getElementById('hamburger');
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    if (!hamburger || !sidebar) return;

    const toggle = () => {
      const open = sidebar.classList.toggle('open');
      hamburger.classList.toggle('active', open);
      if (overlay) overlay.classList.toggle('visible', open);
    };

    const close = () => {
      sidebar.classList.remove('open');
      hamburger.classList.remove('active');
      if (overlay) overlay.classList.remove('visible');
    };

    hamburger.addEventListener('click', toggle);
    if (overlay) overlay.addEventListener('click', close);

    // Close sidebar when a nav item is tapped
    sidebar.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', close);
    });
  },

  register(name, screen) {
    this.routes[name] = screen;
  },

  navigate() {
    const hash = location.hash.replace('#/', '') || 'tasks';
    const route = hash.split('?')[0];
    if (route === this.currentRoute) return;

    // Unmount previous
    if (this.currentRoute && this.routes[this.currentRoute] && this.routes[this.currentRoute].unmount) {
      this.routes[this.currentRoute].unmount();
    }

    this.currentRoute = route;
    const content = document.getElementById('content');

    // Fade transition
    content.classList.remove('screen-enter');
    content.innerHTML = '';
    void content.offsetWidth;
    content.classList.add('screen-enter');

    // Update nav
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.route === route);
    });

    // Update title
    const titles = {
      office: 'Office', activity: 'Activity', calendar: 'Scheduled Jobs', team: 'Team',
      memories: 'Memories', docs: 'Documents'
    };
    document.getElementById('header-title').textContent = titles[route] || route;

    // Mount screen
    if (this.routes[route]) {
      this.routes[route].mount(content);
    }
  },

  startClock() {
    const el = document.getElementById('clock');
    const tick = () => {
      const now = new Date();
      el.textContent = now.toLocaleTimeString('en-US', { hour12: false });
    };
    tick();
    setInterval(tick, 1000);
  },

  startUptime() {
    const el = document.getElementById('uptime');
    let startedAt = null;

    const render = () => {
      if (!startedAt) { el.textContent = 'Uptime: —'; return; }
      const diff = Date.now() - startedAt;
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      el.textContent = d > 0 ? `Uptime: ${d}d ${h}h ${m}m` : `Uptime: ${h}h ${m}m`;
    };

    const fetchUptime = async () => {
      try {
        const res = await fetch('/api/gateway-status');
        const data = await res.json();
        if (data.started_at) startedAt = new Date(data.started_at).getTime();
      } catch (_) { startedAt = null; }
      render();
    };

    fetchUptime();
    setInterval(fetchUptime, 60000);
  },

  connectSSE() {
    // Initial stats fetch (before SSE connects)
    API.getStats().then(s => this.updateStats(s)).catch(() => {});

    const es = new EventSource('/api/events');

    es.addEventListener('stats', (e) => {
      this.updateStats(JSON.parse(e.data));
    });

    es.addEventListener('agents', (e) => {
      const agents = JSON.parse(e.data);
      const screen = this.routes[this.currentRoute];
      if (screen && screen.onAgentUpdate) screen.onAgentUpdate(agents);
    });

    es.addEventListener('task-runs', (e) => {
      const runs = JSON.parse(e.data);
      const screen = this.routes[this.currentRoute];
      if (screen && screen.onTaskRunsUpdate) screen.onTaskRunsUpdate(runs);
    });

    es.addEventListener('sessions', (e) => {
      const sessions = JSON.parse(e.data);
      const screen = this.routes[this.currentRoute];
      if (screen && screen.onSessionsUpdate) screen.onSessionsUpdate(sessions);
    });

    es.onerror = () => console.warn('SSE connection lost, will auto-reconnect');
    this._eventSource = es;
  },

  updateStats(stats) {
    try {
      document.getElementById('stat-in-progress').textContent = stats.tasks_in_progress ?? 0;
      document.getElementById('stat-agents').textContent = stats.online_agents ?? stats.active_agents ?? 0;
      document.getElementById('stat-next-cron').textContent = stats.next_cron
        ? this.relativeTime(new Date(stats.next_cron.next_run))
        : '—';

      const setBadge = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
      setBadge('badge-team', stats.online_agents || stats.total_agents || 0);
      setBadge('badge-calendar', stats.cron_jobs_active || stats.cron_jobs_total || '');
      setBadge('badge-memories', stats.memories_count || '');
      setBadge('badge-docs', stats.total_docs || '');
      setBadge('badge-activity', stats.task_runs_total || '');

      const gwDot = document.getElementById('gateway-status-dot');
      if (gwDot) {
        const gwOk = stats.gateway_status === 'ok' || stats.gateway_status === 'live' || stats.gateway_status === true;
        gwDot.className = 'status-dot ' + (gwOk ? 'status-active' : 'status-offline');
        gwDot.title = gwOk ? 'Gateway live' : 'Gateway down';
      }

      const sessEl = document.getElementById('stat-sessions');
      if (sessEl) sessEl.textContent = stats.sessions_today ?? '—';
    } catch (e) { /* ignore */ }
  },

  relativeTime(date) {
    const now = Date.now();
    const diff = date - now;
    const absDiff = Math.abs(diff);
    const past = diff < 0;

    if (absDiff < 60000) return past ? 'just now' : 'now';
    if (absDiff < 3600000) {
      const m = Math.floor(absDiff / 60000);
      return past ? `${m}m ago` : `in ${m}m`;
    }
    if (absDiff < 86400000) {
      const h = Math.floor(absDiff / 3600000);
      return past ? `${h}h ago` : `in ${h}h`;
    }
    const d = Math.floor(absDiff / 86400000);
    return past ? `${d}d ago` : `in ${d}d`;
  },

  formatDate(dateStr) {
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  },

  formatTime(dateStr) {
    const d = new Date(dateStr);
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  },

  escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  },

  /** Copy text to clipboard with fallback for non-HTTPS contexts */
  async copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        // Fallback for HTTP
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
    } catch (e) {
      console.error('Copy failed:', e);
    }
  },

  /**
   * Shared markdown renderer using marked.js library.
   * Used by memories.js and docs.js.
   */
  renderMarkdown(text) {
    if (!text) return '<p class="text-muted">No content</p>';
    try {
      // Configure marked for dark theme dashboard
      marked.setOptions({
        breaks: true,        // Convert \n to <br>
        gfm: true,           // GitHub Flavored Markdown
        headerIds: false,     // No auto-generated IDs
        mangle: false,        // Don't mangle email addresses
      });
      return marked.parse(text);
    } catch (e) {
      // Fallback to escaped text
      return '<pre>' + this.escapeHtml(text) + '</pre>';
    }
  }
};

document.addEventListener('DOMContentLoaded', () => {
  App.init();
  // Re-render Lucide icons after DOM is ready
  if (typeof lucide !== 'undefined') lucide.createIcons();
});
