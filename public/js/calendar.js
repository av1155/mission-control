/* =========================================
   Crawd Mission Control — Calendar
   Wired to GET /api/cron-jobs (real OpenClaw data)
   ========================================= */

const CalendarScreen = {
  view: 'week',

  mount(container) {
    container.innerHTML = `
      <div class="calendar-controls fade-in">
        <div class="btn-group">
          <button class="btn ${this.view === 'day' ? 'active' : ''}" data-view="day">Day</button>
          <button class="btn ${this.view === 'week' ? 'active' : ''}" data-view="week">Week</button>
          <button class="btn ${this.view === 'month' ? 'active' : ''}" data-view="month">Month</button>
        </div>
      </div>
      <div id="calendar-banner"></div>
      <div class="calendar-timeline" id="calendar-timeline"></div>
    `;
    container.querySelector('.btn-group').addEventListener('click', e => {
      const btn = e.target.closest('[data-view]');
      if (!btn) return;
      this.view = btn.dataset.view;
      container.querySelectorAll('.btn-group .btn').forEach(b => b.classList.toggle('active', b.dataset.view === this.view));
      this.loadCrons();
    });
    this.loadCrons();
  },

  unmount() {},

  async loadCrons() {
    try {
      const crons = await API.getCronJobs();
      const banner = document.getElementById('calendar-banner');
      const timeline = document.getElementById('calendar-timeline');

      if (!crons || crons.length === 0) {
        banner.innerHTML = '<div class="warning-banner fade-in">⚠️ No cron jobs scheduled. Crawd has no automated tasks.</div>';
        timeline.innerHTML = '';
        return;
      }
      banner.innerHTML = '';

      const grouped = this.groupByDay(crons);
      const days = Object.keys(grouped).sort();
      const visibleDays = this.filterDays(days);

      timeline.innerHTML = visibleDays.map((day, i) => `
        <div class="calendar-day-group fade-in" style="animation-delay:${0.05 * i}s">
          <div class="calendar-day-header">${this.formatDayHeader(day)}</div>
          ${grouped[day].map(c => this.renderEntry(c)).join('')}
        </div>
      `).join('') || '<div class="empty-state"><div class="empty-state-icon">📅</div><div class="empty-state-text">No entries for this view</div></div>';
    } catch (e) {
      console.error('Failed to load crons:', e);
      const timeline = document.getElementById('calendar-timeline');
      if (timeline) timeline.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📅</div><div class="empty-state-text">Error loading calendar data</div></div>';
    }
  },

  groupByDay(crons) {
    const groups = {};
    crons.forEach(c => {
      const nextRun = c.next_run;
      const day = nextRun ? new Date(nextRun).toISOString().split('T')[0] : 'unscheduled';
      if (!groups[day]) groups[day] = [];
      groups[day].push(c);
    });
    return groups;
  },

  filterDays(days) {
    const now = new Date();
    if (this.view === 'day') {
      const today = now.toISOString().split('T')[0];
      return days.filter(d => d === today || d === 'unscheduled');
    }
    if (this.view === 'week') {
      const weekEnd = new Date(now);
      weekEnd.setDate(weekEnd.getDate() + 7);
      const end = weekEnd.toISOString().split('T')[0];
      const start = now.toISOString().split('T')[0];
      return days.filter(d => d === 'unscheduled' || (d >= start && d <= end));
    }
    // month
    const monthEnd = new Date(now);
    monthEnd.setMonth(monthEnd.getMonth() + 1);
    const end = monthEnd.toISOString().split('T')[0];
    const start = now.toISOString().split('T')[0];
    return days.filter(d => d === 'unscheduled' || (d >= start && d <= end));
  },

  formatDayHeader(day) {
    if (day === 'unscheduled') return 'Unscheduled';
    const d = new Date(day + 'T00:00:00');
    const today = new Date().toISOString().split('T')[0];
    const label = d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    return day === today ? `${label} — Today` : label;
  },

  /** Convert schedule object to human-readable string */
  scheduleToHuman(schedule) {
    if (!schedule) return 'No schedule';
    const kind = schedule.kind;

    if (kind === 'cron' && schedule.expr) {
      return this.cronExprToHuman(schedule.expr);
    }
    if (kind === 'every' && schedule.everyMs) {
      return this.msToHuman(schedule.everyMs);
    }
    if (kind === 'at' && schedule.at) {
      const d = new Date(schedule.at);
      return `Once at ${d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}`;
    }
    return schedule.expr || 'Unknown';
  },

  /** Get raw schedule expression for display */
  scheduleRaw(schedule) {
    if (!schedule) return '';
    if (schedule.kind === 'cron') return schedule.expr || '';
    if (schedule.kind === 'every') return `every ${schedule.everyMs}ms`;
    if (schedule.kind === 'at') return schedule.at || '';
    return '';
  },

  /** Convert milliseconds to human-readable interval */
  msToHuman(ms) {
    if (ms < 60000) return `Every ${Math.round(ms / 1000)} seconds`;
    if (ms < 3600000) return `Every ${Math.round(ms / 60000)} minutes`;
    if (ms < 86400000) {
      const h = Math.round(ms / 3600000);
      return `Every ${h} hour${h > 1 ? 's' : ''}`;
    }
    const d = Math.round(ms / 86400000);
    return `Every ${d} day${d > 1 ? 's' : ''}`;
  },

  /** Convert cron expression to human-readable string */
  cronExprToHuman(expr) {
    if (!expr) return '';
    let parts = expr.split(' ');
    // Support 6-field cron expressions (seconds field first) — strip seconds
    if (parts.length === 6) {
      parts = parts.slice(1);
    }
    if (parts.length !== 5) return expr;
    const [min, hour, dom, mon, dow] = parts;

    if (min.startsWith('*/')) return `Every ${min.slice(2)} minutes`;
    if (min === '*' && hour === '*') return 'Every minute';

    if (min !== '*' && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
      return `Every hour at :${min.padStart(2, '0')}`;
    }

    if (hour !== '*' && min !== '*' && dom === '*' && mon === '*') {
      const timeStr = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
      if (dow === '*') return `Daily at ${timeStr}`;
      const dowStr = this.dowToNames(dow);
      return `${dowStr} at ${timeStr}`;
    }

    if (dom !== '*' && mon === '*' && dow === '*') {
      const suffix = dom === '1' ? 'st' : dom === '2' ? 'nd' : dom === '3' ? 'rd' : 'th';
      return `Monthly on the ${dom}${suffix}`;
    }

    return expr;
  },

  /** Convert dow field to readable names */
  dowToNames(dow) {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    // Handle ranges like 1-5
    if (dow.includes('-')) {
      const [start, end] = dow.split('-').map(Number);
      if (start === 1 && end === 5) return 'Weekdays';
      if (start === 0 && end === 6) return 'Daily';
      return `${days[start]}–${days[end]}`;
    }
    // Handle lists like 1,3,5
    if (dow.includes(',')) {
      return dow.split(',').map(d => days[parseInt(d)] || d).join(', ');
    }
    return `Weekly on ${days[parseInt(dow)] || dow}`;
  },

  renderEntry(cron) {
    const time = cron.next_run ? new Date(cron.next_run) : null;
    const enabled = cron.enabled !== false;
    const statusBadge = enabled ? 'badge-teal' : 'badge-amber';
    const dotStyle = !enabled ? 'background:var(--accent-amber);box-shadow:var(--glow-amber)' : '';

    // Last run status indicator
    let lastStatusHtml = '';
    if (cron.last_status) {
      const isOk = cron.last_status === 'ok';
      const statusColor = isOk ? 'color:var(--accent-teal)' : 'color:var(--accent-red, #E84855)';
      const statusIcon = isOk ? '✓' : '✗';
      let durationStr = '';
      if (cron.last_duration_ms) {
        durationStr = cron.last_duration_ms < 1000
          ? ` (${cron.last_duration_ms}ms)`
          : ` (${(cron.last_duration_ms / 1000).toFixed(1)}s)`;
      }
      lastStatusHtml = `<span style="${statusColor};font-size:12px;margin-left:8px">${statusIcon} Last: ${cron.last_status}${durationStr}</span>`;
    }

    // Delivery target
    let deliveryHtml = '';
    if (cron.delivery) {
      const target = typeof cron.delivery === 'string' ? cron.delivery : (cron.delivery.target || cron.delivery.channel || JSON.stringify(cron.delivery));
      deliveryHtml = `<div class="calendar-entry-linked" style="font-size:12px;color:var(--text-muted)">→ ${App.escapeHtml(target)}</div>`;
    }

    const scheduleHuman = this.scheduleToHuman(cron.schedule);
    const scheduleRaw = this.scheduleRaw(cron.schedule);

    return `
      <div class="calendar-entry fade-in">
        <div class="calendar-time">
          <div class="calendar-time-dot" style="${dotStyle}"></div>
          <div class="calendar-time-text">${time ? App.formatTime(time) : '—'}</div>
        </div>
        <div class="calendar-entry-content">
          <div class="calendar-entry-name"><span class="badge badge-muted" style="font-size:9px;margin-right:6px;vertical-align:middle">CRON</span>${App.escapeHtml(cron.name || cron.id || 'Unnamed')}</div>
          <div class="calendar-entry-schedule">
            <span class="calendar-entry-human">${App.escapeHtml(scheduleHuman)}</span>
            ${scheduleRaw ? `<span class="calendar-entry-raw" style="color:var(--text-muted);font-family:var(--font-display);font-size:11px;margin-left:8px">(${App.escapeHtml(scheduleRaw)})</span>` : ''}
          </div>
          <div class="calendar-entry-next">
            ${time ? 'Next: ' + App.relativeTime(time) : 'No upcoming run'}
            ${lastStatusHtml}
          </div>
          ${deliveryHtml}
        </div>
        <div class="calendar-entry-actions">
          ${cron.schedule?.kind === 'at' ? '<span class="badge badge-purple">one-shot</span>' : ''}
          <span class="badge ${statusBadge}">${enabled ? 'enabled' : 'disabled'}</span>
        </div>
      </div>
    `;
  }
};

App.register('calendar', CalendarScreen);
