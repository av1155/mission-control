/* =========================================
   Crawd Mission Control — API Client
   ========================================= */

const API = {
  base: '/api',

  async request(path, options = {}) {
    const url = this.base + path;
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || res.statusText);
    }
    return res.json();
  },

  // Entities (custom task/project store — still used)
  getEntities(type, filters = {}) {
    const params = new URLSearchParams({ type, ...filters });
    return this.request(`/entities?${params}`);
  },

  getEntity(id) {
    return this.request(`/entities/${id}`);
  },

  createEntity(entity) {
    return this.request('/entities', { method: 'POST', body: entity });
  },

  updateEntity(id, properties) {
    return this.request(`/entities/${id}`, { method: 'PUT', body: { properties } });
  },

  deleteEntity(id) {
    return this.request(`/entities/${id}`, { method: 'DELETE' });
  },

  // Relations
  getRelations(params = {}) {
    const qs = new URLSearchParams(params);
    return this.request(`/relations?${qs}`);
  },

  createRelation(from, rel, to) {
    return this.request('/relations', { method: 'POST', body: { from, rel, to } });
  },

  // Search (custom entities)
  search(q, type) {
    const params = new URLSearchParams({ q });
    if (type) params.set('type', type);
    return this.request(`/search?${params}`);
  },

  // Stats (aggregated from all real sources)
  getStats() {
    return this.request('/stats');
  },

  // === Real data routes (OpenClaw native) ===

  getCronJobs() {
    return this.request('/cron-jobs');
  },

  getRealAgents() {
    return this.request('/agents');
  },

  getMemories() {
    return this.request('/memories');
  },

  getMemoryContent(filename) {
    return this.request(`/memories/${encodeURIComponent(filename)}`);
  },

  searchMemories(q) {
    return this.request(`/memories/search?q=${encodeURIComponent(q)}`);
  },

  getDocuments() {
    return this.request('/documents');
  },

  getDocumentContent(path) {
    return this.request(`/documents/${path.split('/').map(encodeURIComponent).join('/')}`);
  },

  getSkills() {
    return this.request('/skills');
  },

  getRecentSessions() {
    return this.request('/sessions/recent');
  },

  getTaskRuns(limit = 30) {
    return this.request(`/task-runs?limit=${limit}`);
  },

  getTaskRunStats() {
    return this.request('/task-runs/stats');
  },

  getGatewayStatus() {
    return this.request('/gateway-status');
  },

  // === AI-powered suggestions ===

  postWhatsNext(projectId) {
    return this.request('/whats-next', {
      method: 'POST',
      body: { project_id: projectId },
    });
  },

  // === Convenience (entity store — tasks & projects) ===

  getTasks(filters = {}) { return this.getEntities('Task', filters); },
  getProjects(filters = {}) { return this.getEntities('Project', filters); },
};
