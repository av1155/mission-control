/* =========================================
   Crawd Mission Control — Memories
   Wired to GET /api/memories (real OpenClaw data)
   ========================================= */

const MemoriesScreen = {
  allMemories: [],
  searchTimeout: null,

  mount(container) {
    container.innerHTML = `
      <div class="memories-container">
        <div class="memories-search fade-in">
          <input type="text" class="search-bar" id="memory-search" placeholder="Search memories...">
        </div>
        <div id="memories-list"></div>
      </div>
    `;
    this.loadMemories();
    document.getElementById('memory-search').addEventListener('input', e => {
      this.handleSearch(e.target.value);
    });
  },

  unmount() {
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
  },

  async loadMemories() {
    try {
      this.allMemories = await API.getMemories();
      this.renderMemories(this.allMemories);
    } catch (e) {
      console.error('Failed to load memories:', e);
      const list = document.getElementById('memories-list');
      if (list) list.innerHTML = '<div class="empty-state"><div class="empty-state-icon">🧠</div><div class="empty-state-text">Error loading memories</div></div>';
    }
  },

  /** Debounced server-side search */
  handleSearch(q) {
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    const query = q.trim();
    if (!query) {
      this.renderMemories(this.allMemories);
      return;
    }
    this.searchTimeout = setTimeout(async () => {
      try {
        const results = await API.searchMemories(query);
        this.renderMemories(results, true);
      } catch (e) {
        console.error('Memory search failed:', e);
        // Fall back to showing all
        this.renderMemories(this.allMemories);
      }
    }, 300);
  },

  renderMemories(memories, isSearch) {
    const list = document.getElementById('memories-list');
    if (!list) return;

    if (!memories || memories.length === 0) {
      list.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🧠</div><div class="empty-state-text">${isSearch ? 'No matching memories' : 'No memories found'}</div></div>`;
      return;
    }

    // Separate long-term memory (MEMORY.md) and daily files
    const longTerm = memories.filter(m => m.type === 'long-term');
    const daily = memories.filter(m => m.type !== 'long-term');

    // Sort daily by date descending
    const sorted = [...daily].sort((a, b) => {
      const dateA = a.date || a.filename || '';
      const dateB = b.date || b.filename || '';
      return dateB.localeCompare(dateA);
    });

    // Group by date
    const groups = {};
    sorted.forEach(m => {
      const day = this.extractDate(m);
      if (!groups[day]) groups[day] = [];
      groups[day].push(m);
    });

    let html = '';

    // Pinned long-term memory at top
    if (longTerm.length > 0) {
      html += `
        <div class="memory-date-group fade-in" style="border-left:2px solid var(--accent-teal);padding-left:var(--space-md)">
          <div class="memory-date-header" style="color:var(--accent-teal)">📌 Long-term Memory</div>
          ${longTerm.map(m => this.renderEntry(m)).join('')}
        </div>
      `;
    }

    // Daily entries grouped by date
    const days = Object.keys(groups).sort().reverse();
    html += days.map((day, i) => `
      <div class="memory-date-group fade-in" style="animation-delay:${0.05 + i * 0.08}s">
        <div class="memory-date-header">${App.formatDate(day + 'T00:00:00')}</div>
        ${groups[day].map(m => this.renderEntry(m)).join('')}
      </div>
    `).join('');

    list.innerHTML = html;

    // Click to expand and fetch full content
    list.querySelectorAll('.memory-entry').forEach(entry => {
      entry.addEventListener('click', async () => {
        const contentEl = entry.querySelector('.memory-entry-content');
        if (!contentEl) return;

        // Toggle if already loaded
        if (contentEl.dataset.loaded === 'true') {
          contentEl.classList.toggle('expanded');
          return;
        }

        // Fetch full content
        const filename = entry.dataset.filename;
        if (!filename) return;

        contentEl.textContent = 'Loading...';
        contentEl.classList.add('expanded');

        try {
          const data = await API.getMemoryContent(filename);
          const rawContent = data.content || 'No content';
          contentEl.innerHTML = this.renderMarkdown(rawContent);
          contentEl.dataset.loaded = 'true';
          contentEl.dataset.rawContent = rawContent;

          // Add copy button inside the expanded content area
          if (!contentEl.querySelector('.btn-copy-float')) {
            const copyBtn = document.createElement('button');
            copyBtn.className = 'btn-copy btn-copy-float';
            copyBtn.innerHTML = '<i data-lucide="copy"></i>';
            copyBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              App.copyToClipboard(rawContent).then(() => {
                copyBtn.innerHTML = '<i data-lucide="check"></i>';
                if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [copyBtn] });
                setTimeout(() => {
                  copyBtn.innerHTML = '<i data-lucide="copy"></i>';
                  if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [copyBtn] });
                }, 2000);
              });
            });
            contentEl.prepend(copyBtn);
            if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [copyBtn] });
          }
        } catch (e) {
          contentEl.textContent = 'Failed to load content';
        }
      });
    });
  },

  /** Extract date from memory object */
  extractDate(mem) {
    if (mem.date) return mem.date;
    // Try to extract YYYY-MM-DD from filename
    const match = (mem.filename || '').match(/(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : 'unknown';
  },

  /** Delegate to shared markdown renderer */
  renderMarkdown(text) {
    return App.renderMarkdown(text);
  },

  _titleFromFilename(filename) {
    if (filename === 'MEMORY.md') return 'Long-Term Memory';
    return filename
      .replace(/^\d{4}-\d{2}-\d{2}-?/, '')
      .replace(/\.md$/, '')
      .replace(/-/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase()) || filename;
  },

  _formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    return (bytes / 1024).toFixed(1) + ' KB';
  },

  renderEntry(mem) {
    const filename = mem.filename || '';
    const preview = mem.preview || (mem.matches ? mem.matches.join(' / ') : '');
    const type = mem.type || 'daily';
    const typeBadge = type === 'long-term' ? 'badge-teal' : 'badge-muted';
    const title = this._titleFromFilename(filename);
    const relTime = mem.modified ? App.relativeTime(new Date(mem.modified)) : '';
    const size = this._formatSize(mem.size);

    return `
      <div class="memory-entry" data-filename="${App.escapeHtml(filename)}" data-type="${type}">
        <div class="memory-entry-header">
          <span class="memory-entry-title">${App.escapeHtml(title)}</span>
          <span class="memory-entry-chevron">&#x203A;</span>
        </div>
        <div class="memory-entry-meta">
          <span class="badge ${typeBadge}">${App.escapeHtml(type)}</span>
          ${relTime ? `<span class="memory-entry-time">${relTime}</span>` : ''}
          ${size ? `<span class="memory-entry-size">${size}</span>` : ''}
        </div>
        <div class="memory-entry-preview">${App.escapeHtml(preview)}</div>
        <div class="memory-entry-content"></div>
      </div>
    `;
  }
};

App.register('memories', MemoriesScreen);
