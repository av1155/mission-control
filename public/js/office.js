/* =============================================
   Crawd Mission Control — Pixel Art Office
   ROOM-FIRST LAYOUT 🦞
   Fixed furniture, 1-4 agents look great
   Wired to GET /api/agents (real OpenClaw data)
   ============================================= */

const OfficeScreen = {
  canvas: null,
  ctx: null,
  animId: null,
  _running: false,
  agents: [],
  lastFetch: 0,
  scale: 4,
  width: 240,
  height: 160,
  frame: 0,
  particles: [],
  scanlines: true,
  _visHandler: null,
  _paused: false,
  _targetFps: 24,
  _lastFrameTime: 0,
  _hoveredAgent: null,
  _mouseX: 0,
  _mouseY: 0,
  _deskHitboxes: [],     // [{x,y,w,h, agent}] in pixel coords
  _mouseHandler: null,
  _mouseMoveHandler: null,
  _crawdauntActive: null,   // PNG sprite for active (side-facing, toward monitor)
  _crawdauntIdle: null,     // PNG sprite for idle/offline (front-facing viewer)

  /* ============================================================
     FIXED DESK POSITIONS — furniture in the room
     These exist whether agents are present or not.
     ============================================================ */

  // Hero desk: Crawdaunt's workstation, front-and-center
  HERO_DESK: { x: 90, y: 120, w: 56, h: 50, size: 'large', id: 'hero' },

  // Subagent desks: flanking the hero, on the floor
  SUB_DESKS: [
    { x: 28,  y: 116, w: 48, h: 42, size: 'medium', id: 'sub-left' },
    { x: 160, y: 116, w: 48, h: 42, size: 'medium', id: 'sub-right' },
    { x: 118, y: 92,  w: 40, h: 36, size: 'small',  id: 'sub-back-right' },
  ],

  // Atmospheric back-row desks (always empty, just for depth)
  ATMO_DESKS: [
    { x: 42,  y: 82, w: 32, h: 28, size: 'tiny', id: 'atmo-back-left' },
    { x: 170, y: 82, w: 32, h: 28, size: 'tiny', id: 'atmo-back-right' },
  ],

  /* -------- time-of-day lighting -------- */

  _lerpColor(c1, c2, t) {
    return [
      Math.round(c1[0] + (c2[0] - c1[0]) * t),
      Math.round(c1[1] + (c2[1] - c1[1]) * t),
      Math.round(c1[2] + (c2[2] - c1[2]) * t),
    ];
  },

  _lerpVal(a, b, t) { return a + (b - a) * t; },

  _rgb(c, a) {
    return a !== undefined ? `rgba(${c[0]},${c[1]},${c[2]},${a})` : `rgb(${c[0]},${c[1]},${c[2]})`;
  },

  _smoothstep(t) { return t * t * (3 - 2 * t); },

  _getTimeColors() {
    const now = new Date();
    const h = now.getHours() + now.getMinutes() / 60;

    // Phase definitions: [startHour, endHour]
    // Night: 20-5, Sunrise: 5-8, Day: 8-17, Sunset: 17-20
    const phases = {
      night:   { wallTop: [8,13,20],   wallBot: [13,21,32],  floor: [14,22,32],
                 skyTop: [10,15,40],    skyBot: [15,25,50],   lightCone: [200,220,255],
                 lightInt: 0.06,        particle: [14,235,192], reflect: [14,235,192],
                 ambient: [5,10,30],    ambientA: 0.15,       starsA: 1.0,
                 spillA: 0,             spillColor: [0,0,0],
                 baseboard: [18,28,40], floorLine: [10,16,24], wallSeam: 0.015 },

      sunrise: { wallTop: [26,16,8],   wallBot: [28,22,16],  floor: [22,18,14],
                 skyTop: [40,25,15],    skyBot: [255,140,50], lightCone: [255,220,160],
                 lightInt: 0.08,        particle: [255,200,100], reflect: [255,180,80],
                 ambient: [40,25,5],    ambientA: 0.08,       starsA: 0.0,
                 spillA: 0.12,          spillColor: [255,180,60],
                 baseboard: [30,22,14], floorLine: [18,14,10], wallSeam: 0.025 },

      day:     { wallTop: [15,19,24],  wallBot: [20,26,34],  floor: [18,24,30],
                 skyTop: [40,80,160],   skyBot: [80,140,220], lightCone: [240,240,255],
                 lightInt: 0.04,        particle: [200,220,255], reflect: [100,180,200],
                 ambient: [0,0,0],      ambientA: 0.0,        starsA: 0.0,
                 spillA: 0.04,          spillColor: [200,220,255],
                 baseboard: [22,28,36], floorLine: [14,18,24], wallSeam: 0.02 },

      sunset:  { wallTop: [26,14,12],  wallBot: [28,20,16],  floor: [22,16,14],
                 skyTop: [60,20,40],    skyBot: [255,100,40], lightCone: [255,190,130],
                 lightInt: 0.07,        particle: [255,160,60], reflect: [255,140,60],
                 ambient: [40,15,5],    ambientA: 0.10,       starsA: 0.0,
                 spillA: 0.15,          spillColor: [255,120,40],
                 baseboard: [28,18,12], floorLine: [16,12,10], wallSeam: 0.025 },
    };

    // Determine blend between two phases
    let from, to, t;
    if (h >= 5 && h < 8) {
      // Sunrise transition (night -> sunrise -> day)
      if (h < 6.5) { from = phases.night; to = phases.sunrise; t = this._smoothstep((h - 5) / 1.5); }
      else { from = phases.sunrise; to = phases.day; t = this._smoothstep((h - 6.5) / 1.5); }
    } else if (h >= 8 && h < 17) {
      from = phases.day; to = phases.day; t = 0;
    } else if (h >= 17 && h < 20) {
      if (h < 18.5) { from = phases.day; to = phases.sunset; t = this._smoothstep((h - 17) / 1.5); }
      else { from = phases.sunset; to = phases.night; t = this._smoothstep((h - 18.5) / 1.5); }
    } else {
      from = phases.night; to = phases.night; t = 0;
    }

    // Interpolate everything
    const lerp = (a, b) => this._lerpColor(a, b, t);
    return {
      wallTop:    lerp(from.wallTop, to.wallTop),
      wallBot:    lerp(from.wallBot, to.wallBot),
      floor:      lerp(from.floor, to.floor),
      skyTop:     lerp(from.skyTop, to.skyTop),
      skyBot:     lerp(from.skyBot, to.skyBot),
      lightCone:  lerp(from.lightCone, to.lightCone),
      lightInt:   this._lerpVal(from.lightInt, to.lightInt, t),
      particle:   lerp(from.particle, to.particle),
      reflect:    lerp(from.reflect, to.reflect),
      ambient:    lerp(from.ambient, to.ambient),
      ambientA:   this._lerpVal(from.ambientA, to.ambientA, t),
      starsA:     this._lerpVal(from.starsA, to.starsA, t),
      spillA:     this._lerpVal(from.spillA, to.spillA, t),
      spillColor: lerp(from.spillColor, to.spillColor),
      baseboard:  lerp(from.baseboard, to.baseboard),
      floorLine:  lerp(from.floorLine, to.floorLine),
      wallSeam:   this._lerpVal(from.wallSeam, to.wallSeam, t),
    };
  },

  /* -------- lifecycle -------- */

  mount(container) {
    this._stopLoop();

    container.innerHTML = `
      <div class="office-container" style="position:relative">
        <canvas class="office-canvas" id="office-canvas"></canvas>
        <div class="office-label">🦞 Pixel-Art Office — Live Agent Status</div>
        <div id="office-tooltip" style="
          display:none; position:absolute; pointer-events:none;
          background:rgba(11,17,23,0.95); border:1px solid #0EEBC0;
          color:#E8ECF1; padding:6px 10px; border-radius:4px;
          font-family:'JetBrains Mono',monospace; font-size:11px;
          line-height:1.5; z-index:100; max-width:220px;
          box-shadow:0 4px 12px rgba(0,0,0,0.5);
        "></div>
      </div>
    `;
    this.canvas = document.getElementById('office-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.canvas.width = this.width * this.scale;
    this.canvas.height = this.height * this.scale;
    this.ctx.imageSmoothingEnabled = false;
    this.frame = 0;
    this._lastFrameTime = 0;
    this._deskHitboxes = [];
    this._hoveredAgent = null;
    this.initParticles();
    this._crawdauntActive = new Image();
    this._crawdauntActive.src = '/crawdunt-back.png';   // back to viewer, facing monitor
    this._crawdauntIdle = new Image();
    this._crawdauntIdle.src = '/crawdunt-front.png';    // facing viewer
    this.fetchAgents();

    // Visibility handler
    this._visHandler = () => {
      if (document.hidden) {
        this._paused = true;
      } else if (this._running) {
        this._paused = false;
        this._lastFrameTime = 0;
        this.animId = requestAnimationFrame((t) => this.loop(t));
      }
    };
    document.addEventListener('visibilitychange', this._visHandler);

    // Mouse hover for tooltips
    const tooltip = document.getElementById('office-tooltip');
    this._mouseMoveHandler = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvas.width / rect.width;
      const scaleY = this.canvas.height / rect.height;
      const mx = (e.clientX - rect.left) * scaleX / this.scale;
      const my = (e.clientY - rect.top) * scaleY / this.scale;
      this._mouseX = mx;
      this._mouseY = my;

      let found = null;
      for (const hb of this._deskHitboxes) {
        if (mx >= hb.x && mx <= hb.x + hb.w && my >= hb.y && my <= hb.y + hb.h) {
          found = hb.agent;
          break;
        }
      }
      this._hoveredAgent = found;

      if (found) {
        const a = found;
        const status = a.status || 'offline';
        const statusColors = { active: '#0EEBC0', idle: '#F5A623', offline: '#5A6577' };
        const lastAct = a.last_activity
          ? new Date(a.last_activity).toLocaleString()
          : 'Unknown';
        tooltip.innerHTML = `
          <div style="color:${statusColors[status] || '#5A6577'};font-weight:bold;margin-bottom:2px">
            ${a.name || a.id}
          </div>
          <div>Status: <span style="color:${statusColors[status]}">${status}</span></div>
          <div>Role: ${a.role || '—'}</div>
          ${a.model ? `<div>Model: ${a.model}</div>` : ''}
          ${a.platform ? `<div>Platform: ${a.platform}</div>` : ''}
          <div style="color:#5A6577;font-size:10px;margin-top:2px">Last: ${lastAct}</div>
        `;
        tooltip.style.display = 'block';
        tooltip.style.left = (e.clientX - this.canvas.parentElement.getBoundingClientRect().left + 12) + 'px';
        tooltip.style.top = (e.clientY - this.canvas.parentElement.getBoundingClientRect().top - 10) + 'px';
      } else {
        tooltip.style.display = 'none';
      }
    };
    this._mouseHandler = () => {
      if (tooltip) tooltip.style.display = 'none';
      this._hoveredAgent = null;
    };
    this.canvas.addEventListener('mousemove', this._mouseMoveHandler);
    this.canvas.addEventListener('mouseleave', this._mouseHandler);

    this._running = true;
    this._paused = false;
    this.animId = requestAnimationFrame((t) => this.loop(t));
    console.log('office mounted (room-first layout 🦞)');
  },

  _stopLoop() {
    this._running = false;
    this._paused = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
    }
    this.animId = null;
    if (this._visHandler) {
      document.removeEventListener('visibilitychange', this._visHandler);
      this._visHandler = null;
    }
    if (this.canvas && this._mouseMoveHandler) {
      this.canvas.removeEventListener('mousemove', this._mouseMoveHandler);
      this.canvas.removeEventListener('mouseleave', this._mouseHandler);
    }
    this._mouseMoveHandler = null;
    this._mouseHandler = null;
  },

  unmount() {
    this._stopLoop();
    this.canvas = null;
    this.ctx = null;
  },

  _mapAgents(data) {
    return data.map(a => ({
      id: a.id,
      name: a.name || a.id || 'Agent',
      status: a.status || 'offline',
      role: a.role || '',
      platform: a.platform || '',
      model: a.model || '',
      last_activity: a.last_activity || null,
      parent: a.parent || null,
      session_count: a.session_count || 0,
      current_session: a.current_session || null,
    }));
  },

  async fetchAgents() {
    try {
      const data = await API.getRealAgents();
      if (data && data.length) this.agents = this._mapAgents(data);
    } catch (_) { /* keep existing */ }
    this.lastFetch = Date.now();
  },

  // Called by SSE via App
  onAgentUpdate(data) {
    if (data && data.length) {
      this.agents = this._mapAgents(data);
      this.lastFetch = Date.now();
    }
  },

  initParticles() {
    this.particles = [];
    for (let i = 0; i < 15; i++) {
      this.particles.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        vx: (Math.random() - 0.5) * 0.03,
        vy: -(0.015 + Math.random() * 0.04),
        size: Math.random() < 0.4 ? 1 : 0.5,
        alpha: 0.12 + Math.random() * 0.2,
        phase: Math.random() * Math.PI * 2,
      });
    }
  },

  /* -------- main loop -------- */

  loop(timestamp) {
    if (!this._running || this._paused) return;
    if (!this.canvas || !this.canvas.parentNode) {
      this._stopLoop();
      return;
    }

    if (timestamp && this._lastFrameTime) {
      const elapsed = timestamp - this._lastFrameTime;
      if (elapsed < (1000 / this._targetFps)) {
        this.animId = requestAnimationFrame((t) => this.loop(t));
        return;
      }
    }
    this._lastFrameTime = timestamp || performance.now();

    this.frame++;
    // SSE pushes agent updates; fall back to polling if SSE is down
    if (!App._eventSource || App._eventSource.readyState === 2) {
      if (Date.now() - this.lastFetch > 30000) this.fetchAgents();
    }
    this.draw();
    this.animId = requestAnimationFrame((t) => this.loop(t));
  },

  /* -------- drawing helpers -------- */

  px(x, y, color) {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(
      Math.round(x) * this.scale,
      Math.round(y) * this.scale,
      this.scale,
      this.scale
    );
  },

  rect(x, y, w, h, color) {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x * this.scale, y * this.scale, w * this.scale, h * this.scale);
  },

  /* ============================================================
     LAYOUT ENGINE — Fixed furniture, agents assigned to desks
     Room-first: desks are furniture that exist always.
     Agents are assigned to desks, not the other way around.
     ============================================================ */

  _layoutDesks() {
    // Sort agents: main first, then active > idle > offline
    const statusOrder = { active: 0, idle: 1, offline: 2 };
    const sorted = [...this.agents];
    sorted.sort((a, b) => {
      if (a.id === 'main') return -1;
      if (b.id === 'main') return 1;
      return (statusOrder[a.status] || 2) - (statusOrder[b.status] || 2);
    });

    // Main agent always gets the hero desk
    const mainAgent = sorted.find(a => a.id === 'main' || !a.parent) || sorted[0] || null;
    const subs = sorted.filter(a => a !== mainAgent);

    const desks = [];

    // Hero desk — always present, Crawdaunt sits here
    desks.push({
      ...this.HERO_DESK,
      agent: mainAgent,       // null if no agents at all (fallback renders empty)
      occupied: !!mainAgent,
    });

    // Subagent desks — always present as furniture, occupied if subagents exist
    this.SUB_DESKS.forEach((deskDef, i) => {
      desks.push({
        ...deskDef,
        agent: subs[i] || null,
        occupied: !!subs[i],
      });
    });

    // Atmospheric back-row desks — always empty, just scenery
    this.ATMO_DESKS.forEach((deskDef) => {
      desks.push({
        ...deskDef,
        agent: null,
        occupied: false,
        atmosphere: true,     // never gets an agent
      });
    });

    // Overflow: if somehow 4+ subagents, add dynamic desks
    if (subs.length > this.SUB_DESKS.length) {
      const overflow = subs.slice(this.SUB_DESKS.length);
      const overflowY = 80;
      const spacing = Math.floor(this.width / (overflow.length + 1));
      overflow.forEach((agent, i) => {
        desks.push({
          x: spacing * (i + 1) - 16,
          y: overflowY,
          w: 32,
          h: 28,
          size: 'tiny',
          id: `overflow-${i}`,
          agent,
          occupied: true,
        });
      });
    }

    return { desks, agents: sorted };
  },

  /* -------- orchestrator -------- */

  draw() {
    const W = this.width;
    const H = this.height;
    const f = this.frame;

    const tc = this._getTimeColors();

    // Clear
    this.rect(0, 0, W, H, '#0B1117');

    this.drawBackground(W, H, f, tc);
    this._drawWindowLight(f, tc);
    this.drawCeilingLights(W, f, tc);
    this.drawWindow(f, tc);
    this.drawWallClock(204, 22);
    this.drawShelf(180, 52, f);
    this.drawPoster(78, 18);

    // Use real agents, or a sensible fallback for preview
    const fallback = [
      { id: 'main', name: 'Crawdaunt', status: 'active', role: 'Primary AI Agent', parent: null },
    ];
    const origAgents = this.agents;
    if (this.agents.length === 0) this.agents = fallback;
    const layout = this._layoutDesks();
    if (origAgents.length > 0) this.agents = origAgents;

    // Reset hitboxes each frame
    this._deskHitboxes = [];

    // Draw desks back-to-front (lower Y = further back = drawn first)
    const sortedDesks = [...layout.desks].sort((a, b) => a.y - b.y);
    sortedDesks.forEach((desk) => {
      if (desk.occupied) {
        this.drawDeskUnit(desk, f);
      } else {
        this.drawEmptyDesk(desk, f);
      }
    });

    this.drawParticles(f, tc);
    this.drawFloorReflections(W, f, tc);
    this._drawAmbientOverlay(W, H, tc);
    if (this.scanlines) this.drawScanlines(W, H, this.scale);
  },

  /* ============================================================
     EMPTY DESK — unoccupied workstation (monitor off, no lobster)
     Makes the room feel like a real office with capacity.
     ============================================================ */

  drawEmptyDesk(desk, f) {
    const { x, y, size } = desk;

    if (size === 'tiny') {
      this._drawEmptyTinyDesk(x, y, f);
      return;
    }
    if (size === 'small') {
      this._drawEmptySmallDesk(x, y, f);
      return;
    }

    // Medium / large empty desk
    const deskW = size === 'large' ? 56 : 48;
    const monW = size === 'large' ? 22 : 18;
    const monH = size === 'large' ? 16 : 13;
    const monX = x + Math.floor((deskW - monW) / 2);

    // Desk surface
    this.rect(x + 2, y, deskW, 3, '#1a2530');
    this.rect(x + 2, y + 3, deskW, 1, '#141e28');
    this.rect(x + 4, y, 16, 1, 'rgba(255,255,255,0.02)');

    // Desk legs
    this.rect(x + 5, y + 3, 3, 16, '#162028');
    this.rect(x + deskW - 4, y + 3, 3, 16, '#162028');
    this.rect(x + 8, y + 12, deskW - 14, 1, '#0f1820');

    // Chair — tucked in (closer to desk, no gap)
    const chairX = x + Math.floor(deskW / 2) - 8;
    const chairY = y + 5;
    this.rect(chairX, chairY, 16, 3, '#1e2830');
    this.rect(chairX + 1, chairY, 14, 1, '#252f3a');
    this.rect(chairX + 2, chairY - 7, 12, 7, '#1e2830');
    this.rect(chairX + 3, chairY - 6, 10, 5, '#252f3a');
    // Chair legs
    this.rect(chairX + 6, chairY + 3, 4, 7, '#162028');
    this.rect(chairX + 2, chairY + 10, 3, 2, '#141e28');
    this.rect(chairX + 11, chairY + 10, 3, 2, '#141e28');

    // Monitor — OFF (dark screen, dim bezel)
    const monY = y - monH - 4;
    this.rect(monX, monY, monW, monH, '#10161e');
    this.rect(monX + 1, monY + 1, monW - 2, 1, '#141e28');
    // Dark screen
    this.rect(monX + 1, monY + 2, monW - 2, monH - 4, '#060a0e');
    // Occasional static flicker on off monitor
    if (f % 120 < 3) {
      const nx = monX + 2 + Math.floor(Math.random() * (monW - 4));
      const ny = monY + 3 + Math.floor(Math.random() * (monH - 6));
      this.px(nx, ny, 'rgba(80,80,80,0.08)');
    }
    // Monitor stand
    const standW = Math.max(4, Math.floor(monW / 5));
    const standX = monX + Math.floor((monW - standW) / 2);
    this.rect(standX, monY + monH, standW, 2, '#1a2530');
    this.rect(standX - 2, monY + monH + 2, standW + 4, 1, '#1a2530');

    // Keyboard (pushed back slightly)
    const kbW = Math.min(16, deskW - 18);
    const kbX = x + Math.floor((deskW - kbW) / 2);
    this.rect(kbX, y - 2, kbW, 2, '#1a2530');
    this.rect(kbX + 1, y - 2, kbW - 2, 1, '#1e2830');
    const keyCount = Math.floor(kbW / 2) - 1;
    for (let k = 0; k < keyCount; k++) {
      this.px(kbX + 2 + k * 2, y - 1, '#141e28');
    }

    // Mouse
    this.rect(x + deskW - 10, y - 2, 3, 2, '#1e2830');

    // Small plant (desks always have a plant — it's decor)
    if (size === 'large') {
      this.rect(x + 4, y - 4, 4, 3, '#2a1e18');
      this.px(x + 5, y - 5, '#1e6e3a');
      this.px(x + 6, y - 5, '#1e6e3a');
      this.px(x + 5, y - 6, '#287a48');
    }
  },

  /* ---- Empty tiny desk (atmospheric back-row) ---- */
  _drawEmptyTinyDesk(x, y, f) {
    // Small desk surface
    this.rect(x, y, 28, 2, '#162028');
    this.rect(x + 2, y + 2, 2, 9, '#0f1820');
    this.rect(x + 24, y + 2, 2, 9, '#0f1820');

    // Tiny chair tucked in
    this.rect(x + 9, y + 2, 10, 2, '#1a2530');
    this.rect(x + 10, y - 3, 8, 5, '#1a2530');

    // Small monitor — off
    this.rect(x + 8, y - 11, 12, 9, '#0e141c');
    this.rect(x + 9, y - 10, 10, 7, '#060a0e');
    this.rect(x + 13, y - 2, 2, 1, '#141e28');

    // Tiny keyboard
    this.rect(x + 9, y - 1, 10, 1, '#141e28');
  },

  /* ---- Empty small desk ---- */
  _drawEmptySmallDesk(x, y, f) {
    // Desk surface
    this.rect(x, y, 36, 2, '#162028');
    this.rect(x + 3, y + 2, 2, 12, '#0f1820');
    this.rect(x + 31, y + 2, 2, 12, '#0f1820');
    this.rect(x + 6, y + 8, 24, 1, '#0f1820');

    // Small chair tucked in
    const chairX = x + 12;
    this.rect(chairX, y + 3, 12, 2, '#1a2530');
    this.rect(chairX + 1, y - 3, 10, 6, '#1a2530');
    this.rect(chairX + 4, y + 5, 4, 6, '#141e28');

    // Monitor — off
    this.rect(x + 10, y - 13, 16, 11, '#0e141c');
    this.rect(x + 11, y - 12, 14, 9, '#060a0e');
    const standX = x + 16;
    this.rect(standX, y - 2, 4, 1, '#141e28');
    this.rect(standX - 1, y - 1, 6, 1, '#141e28');

    // Keyboard
    this.rect(x + 11, y - 1, 14, 1, '#141e28');
  },

  /* ============================================================
     OCCUPIED DESK — desk + monitor + lobster (existing logic)
     ============================================================ */

  drawDeskUnit(desk, f) {
    const { x, y, w, h, size, agent } = desk;
    const s = this.scale;
    const status = agent.status || 'offline';
    const isActive = status === 'active';
    const isIdle = status === 'idle';
    const isMain = agent.id === 'main' || !agent.parent;
    const isHovered = this._hoveredAgent && this._hoveredAgent.id === agent.id;

    // Register hitbox for hover
    this._deskHitboxes.push({ x, y: y - h + 10, w: w || 56, h: h + 5, agent });

    if (size === 'micro') {
      this._drawMicroDesk(x, y, agent, f);
      return;
    }
    if (size === 'tiny') {
      this._drawTinyDesk(x, y, agent, f);
      return;
    }
    if (size === 'small') {
      this._drawSmallDesk(x, y, agent, f);
      return;
    }

    // Large / medium desk
    const deskW = size === 'large' ? 56 : 48;
    const monW = size === 'large' ? 22 : 18;
    const monH = size === 'large' ? 16 : 13;
    const monX = x + Math.floor((deskW - monW) / 2);
    const deskTop = y;

    // Desk surface
    this.rect(x + 2, deskTop, deskW, 3, '#1e2a36');
    this.rect(x + 2, deskTop + 3, deskW, 1, '#162028');
    this.rect(x + 4, deskTop, 20, 1, 'rgba(255,255,255,0.03)');
    // Desk legs
    this.rect(x + 5, deskTop + 3, 3, 16, '#1a2530');
    this.rect(x + deskW - 4, deskTop + 3, 3, 16, '#1a2530');
    this.rect(x + 8, deskTop + 12, deskW - 14, 1, '#141e28');

    // Chair (pulled out — someone is sitting here)
    const chairX = x + Math.floor(deskW / 2) - 8;
    const chairY = deskTop + 8;
    this.rect(chairX, chairY, 16, 3, '#252f3a');
    this.rect(chairX + 1, chairY, 14, 1, '#2d3a48');
    this.rect(chairX + 2, chairY - 8, 12, 8, '#252f3a');
    this.rect(chairX + 3, chairY - 7, 10, 6, '#2d3a48');
    this.rect(chairX + 6, chairY + 3, 4, 8, '#1e2830');
    this.rect(chairX + 2, chairY + 11, 3, 2, '#1a2530');
    this.rect(chairX + 11, chairY + 11, 3, 2, '#1a2530');

    // Monitor
    const monY = deskTop - monH - 4;
    this.drawMonitor(monX, monY, monW, monH, agent, f);

    // Keyboard
    const kbW = Math.min(18, deskW - 16);
    const kbX = x + Math.floor((deskW - kbW) / 2);
    this.rect(kbX, deskTop - 2, kbW, 2, '#252f3a');
    this.rect(kbX + 1, deskTop - 2, kbW - 2, 1, '#2d3a48');
    const keyCount = Math.floor(kbW / 2) - 1;
    for (let k = 0; k < keyCount; k++) {
      this.px(kbX + 2 + k * 2, deskTop - 1, '#1e2830');
    }
    if (isActive) {
      const keyIdx = (f >> 2) % keyCount;
      this.px(kbX + 2 + keyIdx * 2, deskTop - 1, 'rgba(14, 235, 192, 0.35)');
    }

    // Mouse
    this.rect(x + deskW - 10, deskTop - 2, 3, 2, '#2d3a48');

    // Desk plant
    if (size === 'large') {
      this.rect(x + 4, deskTop - 4, 4, 3, '#3a2820');
      this.px(x + 5, deskTop - 5, '#2d8a4e');
      this.px(x + 6, deskTop - 5, '#2d8a4e');
      this.px(x + 5, deskTop - 6, '#38a85c');
    }

    // THE LOBSTER 🦞 — drawn last, sitting at desk with claws at keyboard level
    const lobX = x + Math.floor(deskW / 2) - 4;
    if (isMain) {
      this.drawMainLobster(lobX - 1, deskTop - 2, f, status);
    } else {
      this.drawAgentLobster(lobX, deskTop - 3, f, status, size);
    }

    // Monitor glow on desk surface
    if (isActive) {
      const glow = 0.04 + 0.02 * Math.sin(f * 0.06);
      this.ctx.fillStyle = `rgba(14, 235, 192, ${glow})`;
      this.ctx.fillRect((x + 6) * s, (deskTop - 2) * s, (deskW - 12) * s, 4 * s);
    } else if (isIdle) {
      this.ctx.fillStyle = 'rgba(245, 166, 35, 0.02)';
      this.ctx.fillRect((x + 6) * s, (deskTop - 2) * s, (deskW - 12) * s, 4 * s);
    }

    // Hover highlight
    if (isHovered) {
      this.ctx.strokeStyle = '#0EEBC0';
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(x * s, (deskTop - monH - 20) * s, deskW * s, (monH + 40) * s);
    }

    // Name label
    const maxLabelW = deskW * s;
    this.ctx.fillStyle = '#8B95A5';
    const fontSize = size === 'large' ? 3 : 2.5;
    this.ctx.font = `${fontSize * s}px "JetBrains Mono", monospace`;
    this.ctx.textAlign = 'center';
    let label = agent.name || agent.id;
    if (label.length > 12) label = label.substring(0, 11) + '…';
    this.ctx.fillText(label, (x + deskW / 2) * s, (deskTop + 22) * s, maxLabelW);
    this.ctx.textAlign = 'left';
  },

  /* -------- MONITOR -------- */

  drawMonitor(x, y, w, h, agent, f) {
    const s = this.scale;
    const status = agent.status || 'offline';
    const isActive = status === 'active';
    const isIdle = status === 'idle';

    // Bezel
    this.rect(x, y, w, h, '#141B22');
    this.rect(x + 1, y + 1, w - 2, 1, '#1e2830');

    const screenX = x + 1, screenY = y + 2, screenW = w - 2, screenH = h - 4;

    const flicker = isActive ? (0.85 + 0.15 * Math.sin(f * 0.12)) : 1;

    if (isActive) {
      // Green terminal screen
      const screenGrad = this.ctx.createLinearGradient(
        screenX * s, screenY * s, screenX * s, (screenY + screenH) * s
      );
      screenGrad.addColorStop(0, `rgba(8, 45, 38, ${flicker})`);
      screenGrad.addColorStop(1, `rgba(5, 30, 25, ${flicker})`);
      this.ctx.fillStyle = screenGrad;
      this.ctx.fillRect(screenX * s, screenY * s, screenW * s, screenH * s);

      // Code lines
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(screenX * s, screenY * s, screenW * s, screenH * s);
      this.ctx.clip();

      const lineCount = Math.floor(screenH / 2);
      for (let i = 0; i < lineCount; i++) {
        const lineW = 3 + ((i * 7 + (agent.id.charCodeAt ? agent.id.charCodeAt(0) : 0) * 3) % Math.max(1, screenW - 4));
        const ly = screenY + 1 + i * 2;
        const indent = (i % 3 === 0) ? 0 : ((i % 3 === 1) ? 2 : 4);
        const alpha = 0.25 + 0.15 * Math.sin(f * 0.04 + i * 0.8);
        this.rect(screenX + 1 + indent, ly, Math.min(lineW, screenW - 2 - indent), 1, `rgba(14, 235, 192, ${alpha * flicker})`);
      }

      // Blinking cursor
      if (Math.sin(f * 0.1) > 0) {
        const cursorLine = (f >> 5) % lineCount;
        const cursorIndent = (cursorLine % 3 === 0) ? 0 : 2;
        const cursorLineW = 3 + ((cursorLine * 7) % Math.max(1, screenW - 4));
        this.px(screenX + 1 + cursorIndent + cursorLineW, screenY + 1 + cursorLine * 2, `rgba(14, 235, 192, ${0.8 * flicker})`);
      }

      this.ctx.restore();

      // Screen glow
      const glowR = 0.04 + 0.02 * Math.sin(f * 0.05);
      this.ctx.fillStyle = `rgba(14, 235, 192, ${glowR})`;
      this.ctx.fillRect((x - 1) * s, (y - 1) * s, (w + 2) * s, (h + 2) * s);

    } else if (isIdle) {
      // Screensaver — bouncing dot
      this.rect(screenX, screenY, screenW, screenH, 'rgba(30, 25, 15, 0.7)');
      const dotX = screenX + 2 + Math.sin(f * 0.02) * (screenW / 2 - 2);
      const dotY = screenY + Math.floor(screenH / 2) + Math.cos(f * 0.03) * (screenH / 3);
      this.px(Math.round(dotX), Math.round(dotY), 'rgba(245, 166, 35, 0.4)');
      this.px(Math.round(dotX) + 1, Math.round(dotY), 'rgba(245, 166, 35, 0.2)');

    } else {
      // Offline — black with occasional static
      this.rect(screenX, screenY, screenW, screenH, '#060a0e');
      if (f % 30 < 5) {
        const nx = screenX + Math.floor(Math.random() * screenW);
        const ny = screenY + Math.floor(Math.random() * screenH);
        this.px(nx, ny, 'rgba(100,100,100,0.15)');
      }
    }

    // Stand
    const standW = Math.max(4, Math.floor(w / 5));
    const standX = x + Math.floor((w - standW) / 2);
    this.rect(standX, y + h, standW, 2, '#252f3a');
    this.rect(standX - 2, y + h + 2, standW + 4, 1, '#252f3a');

    // Power LED
    if (isActive) {
      this.px(x + w - 2, y + h - 1, '#0EEBC0');
    } else if (isIdle) {
      this.px(x + w - 2, y + h - 1, f % 60 < 30 ? '#F5A623' : '#1a1a1a');
    }
  },

  /* ============================================================
     CRAWDAUNT DRAWING — Main (PNG sprite, scaled down)
     Active: crawdunt-back.png (back to viewer, facing monitor)
     Idle/Offline: crawdunt-front.png (front-facing viewer)
     ============================================================ */

  drawMainLobster(x, y, f, status) {
    const isActive = status === 'active';
    const isOffline = status === 'offline';
    const s = this.scale;

    const bounce = isActive ? Math.round(Math.sin(f * 0.08) * 1.5) : 0;
    const by = y + bounce;

    const img = isActive ? this._crawdauntActive : this._crawdauntIdle;
    if (img && img.complete && img.naturalWidth > 0) {
      const sz = isActive ? 20 : 16;
      const cx = x + 5;
      this.ctx.imageSmoothingEnabled = true;
      if (isOffline) this.ctx.globalAlpha = 0.35;
      const yOff = isActive ? -7 : -5;
      this.ctx.drawImage(img,
        (cx - sz / 2) * s, (by + yOff) * s,
        sz * s, sz * s
      );
      this.ctx.globalAlpha = 1.0;
      this.ctx.imageSmoothingEnabled = false;
    }

    if (isActive) {
      const glow = 0.08 + 0.04 * Math.sin(f * 0.08);
      this.ctx.fillStyle = `rgba(14, 235, 192, ${glow})`;
      this.ctx.beginPath();
      this.ctx.arc((x + 5) * s, (by + 2) * s, 12 * s, 0, Math.PI * 2);
      this.ctx.fill();
    }

    if (isOffline) {
      this._drawZzz(x + 10, by - 4, f);
    }
  },

  /* ============================================================
     CRAWDAUNT DRAWING — Sub-agents (smaller PNG sprite)
     ============================================================ */

  drawAgentLobster(x, y, f, status, size) {
    const isActive = status === 'active';
    const isOffline = status === 'offline';
    const s = this.scale;

    const bounce = isActive ? Math.round(Math.sin(f * 0.1 + x * 0.1) * 1) : 0;
    const by = y + bounce;

    const img = isActive ? this._crawdauntActive : this._crawdauntIdle;
    if (img && img.complete && img.naturalWidth > 0) {
      const sz = 10;
      const cx = x + 4;
      this.ctx.imageSmoothingEnabled = true;
      if (isOffline) this.ctx.globalAlpha = 0.35;
      this.ctx.drawImage(img,
        (cx - sz / 2) * s, (by - 3) * s,
        sz * s, sz * s
      );
      this.ctx.globalAlpha = 1.0;
      this.ctx.imageSmoothingEnabled = false;
    }

    if (isActive) {
      const glow = 0.05 + 0.03 * Math.sin(f * 0.1 + x);
      this.ctx.fillStyle = `rgba(14, 235, 192, ${glow})`;
      this.ctx.beginPath();
      this.ctx.arc((x + 4) * s, (by + 2) * s, 8 * s, 0, Math.PI * 2);
      this.ctx.fill();
    }

    if (isOffline) {
      this._drawZzz(x + 7, by - 2, f);
    }
  },

  /* -------- small desk variants (occupied) -------- */

  _drawSmallDesk(x, y, agent, f) {
    const s = this.scale;
    const status = agent.status || 'offline';
    const isActive = status === 'active';

    // Desk
    this.rect(x, y, 36, 2, '#1a2530');
    this.rect(x + 3, y + 2, 2, 12, '#141e28');
    this.rect(x + 31, y + 2, 2, 12, '#141e28');
    this.rect(x + 6, y + 8, 24, 1, '#141e28');

    // Small chair
    const chairX = x + 12;
    this.rect(chairX, y + 4, 12, 2, '#252f3a');
    this.rect(chairX + 1, y - 2, 10, 6, '#252f3a');
    this.rect(chairX + 4, y + 6, 4, 6, '#1e2830');

    // Monitor
    this.drawMonitor(x + 10, y - 14, 16, 12, agent, f);

    // Keyboard
    this.rect(x + 11, y - 2, 14, 2, '#252f3a');
    for (let k = 0; k < 6; k++) this.px(x + 12 + k * 2, y - 1, '#1e2830');
    if (isActive) {
      const ki = (f >> 2) % 6;
      this.px(x + 12 + ki * 2, y - 1, 'rgba(14, 235, 192, 0.35)');
    }

    // Lobster — sitting at desk, claws at keyboard level
    this.drawAgentLobster(x + 15, y - 3, f, status, 'small');

    // Name
    let label = agent.name || agent.id;
    if (label.length > 10) label = label.substring(0, 9) + '…';
    this.ctx.fillStyle = '#8B95A5';
    this.ctx.font = `${2.5 * s}px "JetBrains Mono", monospace`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(label, (x + 18) * s, (y + 17) * s);
    this.ctx.textAlign = 'left';

    this._deskHitboxes.push({ x, y: y - 26, w: 36, h: 42, agent });
  },

  _drawTinyDesk(x, y, agent, f) {
    const s = this.scale;
    const status = agent.status || 'offline';
    const isActive = status === 'active';

    // Tiny desk
    this.rect(x, y, 28, 2, '#1a2530');
    this.rect(x + 2, y + 2, 2, 10, '#141e28');
    this.rect(x + 24, y + 2, 2, 10, '#141e28');

    // Tiny chair
    this.rect(x + 9, y + 3, 10, 2, '#252f3a');
    this.rect(x + 10, y - 3, 8, 6, '#252f3a');

    // Small monitor
    this.drawMonitor(x + 8, y - 12, 12, 10, agent, f);

    // Keyboard
    this.rect(x + 9, y - 2, 10, 1, '#252f3a');
    if (isActive) {
      const ki = (f >> 3) % 4;
      this.px(x + 10 + ki * 2, y - 2, 'rgba(14, 235, 192, 0.3)');
    }

    // Mini lobster — sitting at desk
    this._drawMiniLobster(x + 11, y - 3, f, status);

    // Name
    let label = agent.name || agent.id;
    if (label.length > 8) label = label.substring(0, 7) + '…';
    this.ctx.fillStyle = '#6B7585';
    this.ctx.font = `${2 * s}px "JetBrains Mono", monospace`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(label, (x + 14) * s, (y + 15) * s);
    this.ctx.textAlign = 'left';

    this._deskHitboxes.push({ x, y: y - 22, w: 28, h: 36, agent });
  },

  _drawMicroDesk(x, y, agent, f) {
    const s = this.scale;
    const status = agent.status || 'offline';
    const isActive = status === 'active';

    // Micro desk
    this.rect(x, y, 22, 2, '#1a2530');
    this.rect(x + 2, y + 2, 1, 8, '#141e28');
    this.rect(x + 19, y + 2, 1, 8, '#141e28');

    // Micro monitor
    const mw = 10, mh = 8;
    this.rect(x + 6, y - mh - 2, mw, mh, '#141B22');
    const screenColor = isActive ? 'rgba(14, 235, 192, 0.2)'
                      : status === 'idle' ? 'rgba(245, 166, 35, 0.1)'
                      : '#060a0e';
    this.rect(x + 7, y - mh - 1, mw - 2, mh - 2, screenColor);
    this.rect(x + 10, y - 2, 2, 1, '#252f3a');

    if (isActive) {
      for (let i = 0; i < 3; i++) {
        this.rect(x + 8, y - mh + i * 2, 3 + (i * 2 % 5), 1, 'rgba(14, 235, 192, 0.25)');
      }
    }

    // Tiny lobster — sitting at desk
    this._drawMiniLobster(x + 8, y - 3, f, status);

    // Name
    let label = agent.name || agent.id;
    if (label.length > 6) label = label.substring(0, 5) + '…';
    this.ctx.fillStyle = '#5A6577';
    this.ctx.font = `${1.5 * s}px "JetBrains Mono", monospace`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(label, (x + 11) * s, (y + 13) * s);
    this.ctx.textAlign = 'left';

    this._deskHitboxes.push({ x, y: y - mh - 10, w: 22, h: 22, agent });
  },

  /* -------- mini Crawdaunt (for tiny/micro desks, PNG) -------- */

  _drawMiniLobster(x, y, f, status) {
    const isActive = status === 'active';
    const isOffline = status === 'offline';
    const s = this.scale;

    const bounce = isActive ? Math.round(Math.sin(f * 0.12 + x * 0.1) * 0.8) : 0;
    const by = y + bounce;

    const img = isActive ? this._crawdauntActive : this._crawdauntIdle;
    if (img && img.complete && img.naturalWidth > 0) {
      const sz = 7;
      const cx = x + 2;
      this.ctx.imageSmoothingEnabled = true;
      if (isOffline) this.ctx.globalAlpha = 0.35;
      this.ctx.drawImage(img,
        (cx - sz / 2) * s, (by - 1) * s,
        sz * s, sz * s
      );
      this.ctx.globalAlpha = 1.0;
      this.ctx.imageSmoothingEnabled = false;
    }

    if (isOffline) {
      const za = 0.3 + 0.25 * Math.sin(f * 0.06);
      const zo = Math.sin(f * 0.04) * 1;
      this.ctx.fillStyle = `rgba(139, 149, 165, ${za})`;
      this.ctx.font = `${1.5 * s}px monospace`;
      this.ctx.fillText('z', (x + 4) * s, (by + zo) * s);
    }
  },

  /* -------- zzz bubbles -------- */

  _drawZzz(x, y, f) {
    const s = this.scale;
    const zOff = Math.sin(f * 0.04) * 2;
    const zAlpha = 0.3 + 0.3 * Math.sin(f * 0.06);
    this.ctx.fillStyle = `rgba(139, 149, 165, ${zAlpha})`;
    this.ctx.font = `${2 * s}px "JetBrains Mono", monospace`;
    this.ctx.fillText('z', x * s, (y + zOff) * s);
    this.ctx.font = `${2.5 * s}px "JetBrains Mono", monospace`;
    this.ctx.fillText('z', (x + 2) * s, (y - 3 + zOff * 0.7) * s);
    this.ctx.font = `${1.5 * s}px "JetBrains Mono", monospace`;
    this.ctx.fillText('Z', (x + 4) * s, (y - 6 + zOff * 0.4) * s);
  },

  /* -------- background -------- */

  drawBackground(W, H, f, tc) {
    const s = this.scale;

    // Wall gradient — tinted by time of day
    const grad = this.ctx.createLinearGradient(0, 0, 0, 85 * s);
    grad.addColorStop(0, this._rgb(tc.wallTop));
    grad.addColorStop(1, this._rgb(tc.wallBot));
    this.ctx.fillStyle = grad;
    this.ctx.fillRect(0, 0, W * s, 85 * s);

    // Wall seams
    for (let x = 0; x < W; x += 20) {
      this.rect(x, 0, 1, 85, `rgba(255,255,255,${tc.wallSeam})`);
    }

    // Floor
    this.rect(0, 85, W, H - 85, this._rgb(tc.floor));

    // Floor tile grid
    for (let x = 0; x < W; x += 8) {
      for (let y = 85; y < H; y += 8) {
        this.px(x, y, this._rgb(tc.reflect, 0.025));
      }
    }
    this.rect(0, 84, W, 1, this._rgb(tc.baseboard));
    this.rect(0, 85, W, 1, this._rgb(tc.floorLine));
    this.rect(0, 82, W, 2, this._rgb(tc.baseboard));
  },

  /* -------- ceiling lights -------- */

  drawCeilingLights(W, f, tc) {
    const s = this.scale;
    const positions = [60, 120, 180];
    const lc = tc.lightCone;
    positions.forEach((cx, i) => {
      this.rect(cx - 3, 0, 6, 2, '#1e2a36');
      this.rect(cx - 1, 2, 2, 1, '#252f3a');

      const pulse = tc.lightInt + 0.015 * Math.sin(f * 0.02 + i * 1.5);
      const coneGrad = this.ctx.createRadialGradient(
        cx * s, 3 * s, 2 * s,
        cx * s, 50 * s, 60 * s
      );
      coneGrad.addColorStop(0, this._rgb(lc, pulse));
      coneGrad.addColorStop(1, this._rgb(lc, 0));
      this.ctx.fillStyle = coneGrad;
      this.ctx.beginPath();
      this.ctx.moveTo((cx - 2) * s, 3 * s);
      this.ctx.lineTo((cx - 30) * s, 83 * s);
      this.ctx.lineTo((cx + 30) * s, 83 * s);
      this.ctx.lineTo((cx + 2) * s, 3 * s);
      this.ctx.closePath();
      this.ctx.fill();
    });
  },

  /* -------- window -------- */

  drawWindow(f, tc) {
    // Window frame
    this.rect(8, 12, 34, 30, '#0a1018');
    this.rect(9, 13, 32, 28, '#0c1828');
    this.rect(25, 13, 1, 28, '#1a2a38');
    this.rect(9, 27, 32, 1, '#1a2a38');
    this.rect(9, 13, 32, 1, '#1e3050');

    // Sky gradient — changes with time of day
    const skyGrad = this.ctx.createLinearGradient(0, 13 * this.scale, 0, 41 * this.scale);
    skyGrad.addColorStop(0, this._rgb(tc.skyTop, 0.8));
    skyGrad.addColorStop(1, this._rgb(tc.skyBot, 0.6));
    this.ctx.fillStyle = skyGrad;
    this.ctx.fillRect(10 * this.scale, 14 * this.scale, 30 * this.scale, 26 * this.scale);

    // Stars — fade out during day
    if (tc.starsA > 0.01) {
      const stars = [
        [14, 18], [20, 16], [30, 19], [35, 22], [17, 32], [28, 35], [33, 30], [12, 25],
      ];
      stars.forEach(([sx, sy], i) => {
        const twinkle = (0.3 + 0.7 * Math.abs(Math.sin(f * 0.03 + i * 1.1))) * tc.starsA;
        this.px(sx, sy, `rgba(255, 255, 255, ${twinkle})`);
      });

      // Moon — only at night
      const moonA = tc.starsA;
      this.px(32, 16, `rgba(200,212,224,${moonA})`);
      this.px(33, 16, `rgba(200,212,224,${moonA})`);
      this.px(32, 17, `rgba(200,212,224,${moonA})`);
      this.px(33, 17, `rgba(176,188,200,${moonA * 0.8})`);
    }

    // Sun glow during sunrise/sunset (horizon line at bottom of window)
    if (tc.starsA < 0.5) {
      const sunGlow = this.ctx.createRadialGradient(
        25 * this.scale, 38 * this.scale, 2 * this.scale,
        25 * this.scale, 38 * this.scale, 18 * this.scale
      );
      const sunA = (1 - tc.starsA) * 0.3 * (tc.spillA > 0.02 ? 1 : 0.3);
      sunGlow.addColorStop(0, this._rgb(tc.skyBot, sunA));
      sunGlow.addColorStop(1, this._rgb(tc.skyBot, 0));
      this.ctx.fillStyle = sunGlow;
      this.ctx.fillRect(10 * this.scale, 14 * this.scale, 30 * this.scale, 26 * this.scale);
    }
  },

  /* -------- wall clock -------- */

  drawWallClock(cx, cy) {
    const s = this.scale;
    const r = 9;

    this.ctx.beginPath();
    this.ctx.arc(cx * s, cy * s, (r + 1) * s, 0, Math.PI * 2);
    this.ctx.fillStyle = '#1a2530';
    this.ctx.fill();

    this.ctx.beginPath();
    this.ctx.arc(cx * s, cy * s, r * s, 0, Math.PI * 2);
    this.ctx.fillStyle = '#101820';
    this.ctx.fill();
    this.ctx.strokeStyle = '#0EEBC0';
    this.ctx.lineWidth = s * 0.8;
    this.ctx.stroke();

    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
      const len = i % 3 === 0 ? 2 : 1;
      const ox = cx + Math.cos(a) * (r - 1);
      const oy = cy + Math.sin(a) * (r - 1);
      const ix = cx + Math.cos(a) * (r - 1 - len);
      const iy = cy + Math.sin(a) * (r - 1 - len);
      this.ctx.beginPath();
      this.ctx.moveTo(ox * s, oy * s);
      this.ctx.lineTo(ix * s, iy * s);
      this.ctx.strokeStyle = i % 3 === 0 ? '#0EEBC0' : '#1e3a4a';
      this.ctx.lineWidth = s * 0.5;
      this.ctx.stroke();
    }

    const now = new Date();
    const h = now.getHours() % 12;
    const m = now.getMinutes();
    const sec = now.getSeconds();

    const ha = ((h + m / 60) / 12) * Math.PI * 2 - Math.PI / 2;
    this._hand(cx, cy, ha, r - 5, '#E8ECF1', 1.8);
    const ma = ((m + sec / 60) / 60) * Math.PI * 2 - Math.PI / 2;
    this._hand(cx, cy, ma, r - 3, '#8B95A5', 1.2);
    const sa = (sec / 60) * Math.PI * 2 - Math.PI / 2;
    this._hand(cx, cy, sa, r - 2, '#E84855', 0.6);

    this.ctx.beginPath();
    this.ctx.arc(cx * s, cy * s, s * 0.8, 0, Math.PI * 2);
    this.ctx.fillStyle = '#0EEBC0';
    this.ctx.fill();
  },

  _hand(cx, cy, angle, length, color, width) {
    const s = this.scale;
    const ex = cx + Math.cos(angle) * length;
    const ey = cy + Math.sin(angle) * length;
    this.ctx.beginPath();
    this.ctx.moveTo(cx * s, cy * s);
    this.ctx.lineTo(ex * s, ey * s);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width * s * 0.5;
    this.ctx.lineCap = 'round';
    this.ctx.stroke();
    this.ctx.lineCap = 'butt';
  },

  /* -------- shelf + mascot lobster -------- */

  drawShelf(x, y, f) {
    this.rect(x, y - 2, 2, 4, '#1e2a36');
    this.rect(x + 42, y - 2, 2, 4, '#1e2a36');
    this.rect(x, y, 44, 2, '#1e2a36');
    this.rect(x, y + 2, 44, 1, '#141e28');

    const books = [
      { x: 3,  w: 3, h: 7, c: '#E84855' },
      { x: 7,  w: 3, h: 6, c: '#4A9EFF' },
      { x: 11, w: 2, h: 8, c: '#A78BFA' },
      { x: 14, w: 3, h: 7, c: '#F5A623' },
      { x: 18, w: 3, h: 6, c: '#0EEBC0' },
    ];
    books.forEach(b => {
      this.rect(x + b.x, y - b.h, b.w, b.h, b.c);
      this.rect(x + b.x, y - b.h, 1, b.h, 'rgba(255,255,255,0.1)');
    });

    // Coffee mug
    this.rect(x + 24, y - 4, 3, 4, '#3a3a3a');
    this.rect(x + 27, y - 3, 1, 2, '#3a3a3a');
    if (f % 60 < 40) {
      const so = Math.sin(f * 0.08) * 0.5;
      this.px(x + 25 + so, y - 5, 'rgba(200,200,200,0.2)');
      this.px(x + 25 - so, y - 7, 'rgba(200,200,200,0.12)');
    }

    // 🦞 Shelf mascot lobster
    this._drawShelfLobster(x + 32, y - 10, f);
  },

  _drawShelfLobster(x, y, f) {
    const r1 = '#E84855';
    const r2 = '#c03040';
    const r3 = '#ff6b6b';
    const eye = '#ffffff';

    const sway = Math.sin(f * 0.04) * 0.8;
    this.px(x + 1 + sway, y, r1);
    this.px(x + 0 + sway, y - 1, r1);
    this.px(x + 6 - sway, y, r1);
    this.px(x + 7 - sway, y - 1, r1);

    this.px(x + 2, y + 1, r1);
    this.px(x + 3, y + 1, r1);
    this.px(x + 4, y + 1, r1);
    this.px(x + 5, y + 1, r1);
    this.ctx.fillStyle = eye;
    this.ctx.fillRect((x + 2) * this.scale + 1, (y + 1) * this.scale, this.scale - 1, this.scale);
    this.ctx.fillRect((x + 5) * this.scale, (y + 1) * this.scale, this.scale - 1, this.scale);

    this.px(x + 2, y + 2, r1);
    this.px(x + 3, y + 2, r3);
    this.px(x + 4, y + 2, r3);
    this.px(x + 5, y + 2, r1);
    this.px(x + 2, y + 3, r1);
    this.px(x + 3, y + 3, r2);
    this.px(x + 4, y + 3, r2);
    this.px(x + 5, y + 3, r1);
    this.px(x + 3, y + 4, r1);
    this.px(x + 4, y + 4, r1);
    this.px(x + 2, y + 5, r2);
    this.px(x + 3, y + 5, r1);
    this.px(x + 4, y + 5, r1);
    this.px(x + 5, y + 5, r2);

    const pinch = (f % 90) < 15;
    const co = pinch ? 0 : 1;
    this.px(x + 1, y + 2, r1);
    this.px(x + 0, y + 2, r1);
    this.px(x - 1, y + 1, r1);
    this.px(x - 1, y + 1 + co, r1);
    this.px(x + 6, y + 2, r1);
    this.px(x + 7, y + 2, r1);
    this.px(x + 8, y + 1, r1);
    this.px(x + 8, y + 1 + co, r1);

    this.px(x + 2, y + 4, r2);
    this.px(x + 5, y + 4, r2);
    this.px(x + 1, y + 4, r2);
    this.px(x + 6, y + 4, r2);
  },

  /* -------- poster -------- */

  drawPoster(x, y) {
    this.rect(x, y, 24, 16, '#141B22');
    this.rect(x + 1, y + 1, 22, 14, '#0e1620');
    this.ctx.fillStyle = '#0EEBC0';
    this.ctx.font = `${3 * this.scale}px "JetBrains Mono", monospace`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText('CRAWD', (x + 12) * this.scale, (y + 9) * this.scale);
    this.ctx.fillStyle = '#5A6577';
    this.ctx.font = `${1.5 * this.scale}px "JetBrains Mono", monospace`;
    this.ctx.fillText('MISSION CTRL', (x + 12) * this.scale, (y + 13) * this.scale);
    this.ctx.textAlign = 'left';
    this.rect(x, y, 24, 1, 'rgba(14, 235, 192, 0.08)');
  },

  /* -------- particles -------- */

  drawParticles(f, tc) {
    const s = this.scale;
    const pc = tc.particle;
    this.particles.forEach(p => {
      p.y += p.vy;
      p.x += p.vx + Math.sin(f * 0.01 + p.phase) * 0.01;
      if (p.y < 0) { p.y = this.height; p.x = Math.random() * this.width; }
      if (p.x < 0) p.x = this.width;
      if (p.x > this.width) p.x = 0;
      const a = p.alpha * (0.4 + 0.6 * Math.abs(Math.sin(f * 0.02 + p.phase)));
      this.ctx.fillStyle = this._rgb(pc, a);
      this.ctx.fillRect(p.x * s, p.y * s, p.size * s, p.size * s);
    });
  },

  /* -------- floor reflections -------- */

  drawFloorReflections(W, f, tc) {
    const rc = tc.reflect;
    for (let x = 0; x < W; x += 2) {
      const shine = Math.sin(f * 0.015 + x * 0.08) * 0.015 + 0.015;
      this.px(x, 145 + (x % 7), this._rgb(rc, shine));
    }
  },

  /* -------- window light spill (sunrise/sunset) -------- */

  _drawWindowLight(f, tc) {
    if (tc.spillA < 0.01) return;
    const s = this.scale;
    const sc = tc.spillColor;

    // Light beam from window (bottom-right of window) cast onto the floor
    const pulse = tc.spillA + 0.02 * Math.sin(f * 0.008);
    const beamGrad = this.ctx.createLinearGradient(42 * s, 42 * s, 120 * s, 120 * s);
    beamGrad.addColorStop(0, this._rgb(sc, pulse));
    beamGrad.addColorStop(0.4, this._rgb(sc, pulse * 0.5));
    beamGrad.addColorStop(1, this._rgb(sc, 0));

    this.ctx.fillStyle = beamGrad;
    this.ctx.beginPath();
    this.ctx.moveTo(42 * s, 42 * s);  // bottom-right of window
    this.ctx.lineTo(50 * s, 85 * s);  // hits floor left
    this.ctx.lineTo(130 * s, 130 * s); // stretches across floor
    this.ctx.lineTo(80 * s, 85 * s);  // hits floor right
    this.ctx.closePath();
    this.ctx.fill();

    // Soft glow around window frame
    const frameGlow = this.ctx.createRadialGradient(
      25 * s, 27 * s, 10 * s,
      25 * s, 27 * s, 50 * s
    );
    frameGlow.addColorStop(0, this._rgb(sc, pulse * 0.4));
    frameGlow.addColorStop(1, this._rgb(sc, 0));
    this.ctx.fillStyle = frameGlow;
    this.ctx.fillRect(0, 0, 100 * s, 85 * s);
  },

  /* -------- ambient overlay -------- */

  _drawAmbientOverlay(W, H, tc) {
    if (tc.ambientA < 0.005) return;
    this.rect(0, 0, W, H, this._rgb(tc.ambient, tc.ambientA));
  },

  /* -------- scanlines -------- */

  drawScanlines(W, H, s) {
    if (!this._scanlinePattern) {
      const patCanvas = document.createElement('canvas');
      patCanvas.width = 1;
      patCanvas.height = 2;
      const patCtx = patCanvas.getContext('2d');
      patCtx.fillStyle = 'rgba(0, 0, 0, 0.03)';
      patCtx.fillRect(0, 0, 1, 1);
      this._scanlinePattern = this.ctx.createPattern(patCanvas, 'repeat');
    }
    this.ctx.fillStyle = this._scanlinePattern;
    this.ctx.fillRect(0, 0, W * s, H * s);
  },
};

App.register('office', OfficeScreen);
