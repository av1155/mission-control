/* =========================================
   Crawd Mission Control — Documents
   Wired to GET /api/documents (real OpenClaw data)
   ========================================= */

const DocsScreen = {
  activeFilter: 'all',
  allDocs: [],
  dynamicTypes: [],

  mount(container) {
    container.innerHTML = `
      <div class="docs-filters fade-in" id="docs-filters">
        <button class="docs-filter-tab active" data-type="all">All</button>
      </div>
      <div class="docs-search fade-in" style="animation-delay:0.05s">
        <input type="text" class="search-bar" id="docs-search" placeholder="Search documents...">
      </div>
      <div class="docs-grid" id="docs-grid"></div>
      <div class="doc-overlay" id="doc-overlay"></div>
      <div class="doc-reading-pane" id="doc-reading-pane">
        <div class="doc-reading-pane-header">
          <span class="doc-reading-pane-title" id="reading-pane-title"></span>
          <div style="display:flex;align-items:center;gap:8px">
            <button class="btn-copy" id="reading-pane-copy"><i data-lucide="copy"></i></button>
            <button class="doc-reading-pane-close" id="close-reading-pane">&times;</button>
          </div>
        </div>
        <div class="doc-reading-pane-body" id="reading-pane-body"></div>
      </div>
    `;
    document.getElementById('docs-filters').addEventListener('click', e => {
      const tab = e.target.closest('.docs-filter-tab');
      if (!tab) return;
      this.activeFilter = tab.dataset.type;
      document.querySelectorAll('.docs-filter-tab').forEach(t => t.classList.toggle('active', t.dataset.type === this.activeFilter));
      this.renderDocs();
    });
    document.getElementById('docs-search').addEventListener('input', () => this.renderDocs());
    document.getElementById('close-reading-pane').addEventListener('click', () => this.closePane());
    document.getElementById('doc-overlay').addEventListener('click', () => this.closePane());
    document.getElementById('reading-pane-copy').addEventListener('click', () => {
      if (this._currentRawContent) {
        const btn = document.getElementById('reading-pane-copy');
        App.copyToClipboard(this._currentRawContent).then(() => {
          btn.innerHTML = '<i data-lucide="check"></i>';
          if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [btn] });
          setTimeout(() => {
            btn.innerHTML = '<i data-lucide="copy"></i>';
            if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [btn] });
          }, 2000);
        });
      }
    });
    this._escHandler = (e) => { if (e.key === 'Escape') this.closePane(); };
    document.addEventListener('keydown', this._escHandler);
    this.loadDocs();
    // Render Lucide icons in the reading pane header
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  unmount() {
    this.closePane();
    if (this._escHandler) {
      document.removeEventListener('keydown', this._escHandler);
      this._escHandler = null;
    }
  },

  async loadDocs() {
    try {
      this.allDocs = await API.getDocuments();
      this.buildFilterTabs();
      this.renderDocs();
    } catch (e) {
      console.error('Failed to load docs:', e);
      const grid = document.getElementById('docs-grid');
      if (grid) grid.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📄</div><div class="empty-state-text">Error loading documents</div></div>';
    }
  },

  /** Build filter tabs from actual document types in the data */
  buildFilterTabs() {
    // Normalize: API returns 'category', frontend uses 'type'
    this.allDocs.forEach(d => {
      if (!d.type && d.category) d.type = d.category;
    });
    const types = new Set();
    this.allDocs.forEach(d => {
      if (d.type) types.add(d.type);
    });
    this.dynamicTypes = [...types].sort();

    const container = document.getElementById('docs-filters');
    if (!container) return;
    container.innerHTML = `
      <button class="docs-filter-tab ${this.activeFilter === 'all' ? 'active' : ''}" data-type="all">All</button>
      ${this.dynamicTypes.map(t => `
        <button class="docs-filter-tab ${this.activeFilter === t ? 'active' : ''}" data-type="${App.escapeHtml(t)}">${App.escapeHtml(t.charAt(0).toUpperCase() + t.slice(1))}</button>
      `).join('')}
    `;
  },

  renderDocs() {
    const grid = document.getElementById('docs-grid');
    if (!grid) return;
    const q = (document.getElementById('docs-search')?.value || '').toLowerCase();

    let docs = this.allDocs;
    if (this.activeFilter !== 'all') {
      docs = docs.filter(d => (d.type || d.category) === this.activeFilter);
    }
    if (q) {
      docs = docs.filter(d => {
        return [d.title || '', d.path || '', d.preview || '', d.type || ''].join(' ').toLowerCase().includes(q);
      });
    }

    if (!docs || docs.length === 0) {
      grid.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📄</div><div class="empty-state-text">No documents found</div></div>';
      return;
    }

    grid.innerHTML = docs.map((d, i) => this.renderCard(d, i)).join('');

    grid.querySelectorAll('.doc-card').forEach(card => {
      card.addEventListener('click', () => {
        const doc = this.allDocs.find(d => d.path === card.dataset.path);
        if (doc) this.openPane(doc);
      });
    });
  },

  renderCard(doc, idx) {
    const typeColors = {
      personal: 'badge-rose', technical: 'badge-purple', planning: 'badge-teal',
      research: 'badge-blue', comms: 'badge-amber'
    };
    const modified = doc.modified ? App.formatDate(doc.modified) : '';
    return `
      <div class="doc-card fade-in" style="animation-delay:${0.05 + idx * 0.06}s" data-path="${App.escapeHtml(doc.path || '')}">
        <div class="doc-card-title">${App.escapeHtml(doc.title || doc.path || 'Untitled')}</div>
        <div class="doc-card-meta">
          <span class="badge ${typeColors[doc.type] || 'badge-muted'}">${App.escapeHtml(doc.type || 'unknown')}</span>
          ${modified ? `<span>${modified}</span>` : ''}
        </div>
        ${doc.preview ? `<div class="doc-card-project" style="font-size:12px;color:var(--text-muted);margin-top:4px">${App.escapeHtml(doc.preview.substring(0, 120))}${doc.preview.length > 120 ? '…' : ''}</div>` : ''}
      </div>
    `;
  },

  renderMarkdown(text) {
    return App.renderMarkdown(text);
  },

  async openPane(doc) {
    document.getElementById('reading-pane-title').textContent = doc.title || doc.path || 'Document';
    document.getElementById('reading-pane-body').innerHTML = '<p style="color:var(--text-muted)">Loading...</p>';
    document.getElementById('doc-reading-pane').classList.add('open');
    document.getElementById('doc-overlay').classList.add('open');

    // Fetch full content
    try {
      const full = await API.getDocumentContent(doc.path);
      this._currentRawContent = full.content || '';
      document.getElementById('reading-pane-body').innerHTML = this.renderMarkdown(full.content);
    } catch (e) {
      this._currentRawContent = '';
      document.getElementById('reading-pane-body').innerHTML = '<p style="color:var(--accent-red, #E84855)">Failed to load document content</p>';
    }
  },

  closePane() {
    document.getElementById('doc-reading-pane')?.classList.remove('open');
    document.getElementById('doc-overlay')?.classList.remove('open');
  }
};

App.register('docs', DocsScreen);
