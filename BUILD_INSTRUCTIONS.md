# Crawd Mission Control — Build Instructions

## Overview

Build a comprehensive Mission Control dashboard — a dark-themed command center web application with 7 screens, a persistent data layer, and pixel-art animations. This is a single-page web app served by a Node.js Express backend.

## Tech Stack

- **Backend**: Node.js + Express
- **Frontend**: Vanilla HTML/CSS/JS (no React, no build tooling, no bundler)
- **Data**: JSONL file-based storage at `data/graph.jsonl`
- **Fonts**: Google Fonts — "JetBrains Mono" for headings/display, "Space Grotesk" for body text
- **No external JS frameworks** — vanilla JS only. Use CSS animations, not JS animation libraries.
- **Single Page App** — client-side routing with hash-based navigation (`#/tasks`, `#/calendar`, etc.)

## Project Structure

```
mission-control/
├── server.js              # Express server + API routes
├── package.json           # Dependencies (express only)
├── data/
│   └── graph.jsonl        # Ontology data store (append-only JSONL)
├── public/
│   ├── index.html         # SPA shell with nav
│   ├── css/
│   │   └── styles.css     # All styles (CSS variables, animations)
│   ├── js/
│   │   ├── app.js         # Router + shared utilities
│   │   ├── api.js         # API client (fetch wrapper)
│   │   ├── tasks.js       # Task Board screen
│   │   ├── calendar.js    # Calendar screen
│   │   ├── team.js        # Team screen
│   │   ├── projects.js    # Projects screen
│   │   ├── memories.js    # Memory screen
│   │   ├── docs.js        # Docs screen
│   │   └── office.js      # Office pixel-art screen (canvas)
│   └── assets/
│       └── (any static assets)
└── seed.js                # Seed script to populate initial data
```

## Design System

### Colors (CSS Variables)

```css
:root {
  --bg-primary: #0B1117;
  --bg-secondary: #141B22;
  --bg-card: rgba(20, 27, 34, 0.85);
  --bg-card-hover: rgba(30, 40, 50, 0.95);
  --border-subtle: rgba(14, 235, 192, 0.15);
  --border-card: rgba(255, 255, 255, 0.06);

  --accent-teal: #0EEBC0;
  --accent-teal-dim: rgba(14, 235, 192, 0.3);
  --accent-amber: #F5A623;
  --accent-red: #E84855;
  --accent-blue: #4A9EFF;
  --accent-purple: #A78BFA;

  --text-primary: #E8ECF1;
  --text-secondary: #8B95A5;
  --text-muted: #5A6577;

  --glow-teal: 0 0 20px rgba(14, 235, 192, 0.25);
  --glow-amber: 0 0 20px rgba(245, 166, 35, 0.25);
  --glow-red: 0 0 20px rgba(232, 72, 85, 0.25);

  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 16px;

  --font-display: 'JetBrains Mono', monospace;
  --font-body: 'Space Grotesk', sans-serif;

  --space-xs: 4px;
  --space-sm: 8px;
  --space-md: 16px;
  --space-lg: 24px;
  --space-xl: 32px;
  --space-2xl: 48px;
}
```

### Visual Style

- **Background**: Dark navy (#0B1117) with a subtle CSS dot-grid pattern overlay
- **Cards**: Glass-morphism effect — `backdrop-filter: blur(12px)`, semi-transparent backgrounds, subtle 1px borders
- **Status indicators**: Glowing dots (CSS box-shadow + animation pulse)
- **Animations**: Staggered fade-in on page load, smooth transitions on route changes
- **Typography**: JetBrains Mono for headings and status text, Space Grotesk for body content
- **No Inter, Roboto, Arial, or system fonts anywhere**

### Page Load Animation

Every screen should stagger-animate its cards/panels on mount:

```css
@keyframes fadeSlideIn {
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: translateY(0); }
}

.card { animation: fadeSlideIn 0.4s ease forwards; }
.card:nth-child(1) { animation-delay: 0.05s; }
.card:nth-child(2) { animation-delay: 0.1s; }
/* etc */
```

---

## Data Layer (Ontology)

### JSONL Format

Each line in `data/graph.jsonl` is a JSON object:

```json
{"op":"create","entity":{"id":"task_001","type":"Task","properties":{"title":"Build Task Board","status":"todo","assignee":"Crawd","created":"2026-04-07T23:00:00Z","updated":"2026-04-07T23:00:00Z","linked_project":"proj_005"}}}
{"op":"create","entity":{"id":"proj_001","type":"Project","properties":{"name":"BAI Capital Platform","description":"AI-assisted real estate investment platform, dual Reg D 506(c) + Reg S","status":"active","progress_pct":35}}}
{"op":"relate","from":"proj_001","rel":"has_task","to":"task_001"}
```

### Entity Types

```
Task: id, type="Task", properties: { title, status (todo|in_progress|review|done), assignee, created, updated, linked_project }
Project: id, type="Project", properties: { name, description, status (active|planning|completed), progress_pct }
Memory: id, type="Memory", properties: { date, summary, source, tags[], content }
Document: id, type="Document", properties: { title, doc_type (planning|research|comms|technical|personal), created, linked_project, content }
Agent: id, type="Agent", properties: { name, role, platform (discord|terminal|web), status (active|idle|offline), current_task }
CronJob: id, type="CronJob", properties: { name, schedule, next_run, linked_task, status (active|paused) }
```

### API Routes

```
GET    /api/entities?type=Task              # List entities by type
GET    /api/entities?type=Task&status=todo   # Filter by property
GET    /api/entities/:id                     # Get single entity
POST   /api/entities                         # Create entity
PUT    /api/entities/:id                     # Update entity
DELETE /api/entities/:id                     # Delete entity (soft delete via op:delete)
GET    /api/relations?from=:id               # Get relations from entity
GET    /api/relations?to=:id                 # Get relations to entity
POST   /api/relations                        # Create relation
GET    /api/search?q=keyword&type=Memory     # Full-text search across entities
GET    /api/stats                            # Aggregate stats for header bar
```

The server reads graph.jsonl on startup, builds an in-memory index, and appends new operations. It also writes back a compacted version periodically.

---

## Screens

### Navigation Shell (index.html)

- **Sidebar** (left, collapsible, ~240px wide):
  - Logo/title area: "CRAWD" in JetBrains Mono, teal color, with a small 🦞 emoji
  - Below: "MISSION CONTROL" in smaller text, muted color
  - Nav items, each with:
    - Icon (use Unicode/emoji: 📋 Tasks, 📅 Calendar, 👥 Team, 🚀 Projects, 🧠 Memories, 📄 Docs, 🏢 Office)
    - Label
    - Small badge/counter (task count, next cron time, etc.)
    - Active state: teal left border + teal text
  - Bottom of sidebar: Crawd status indicator (green dot + "Online") and uptime

- **Header bar** (top, spans content area):
  - Left: Current screen title in JetBrains Mono
  - Right: Live clock (updating every second), quick stats row:
    - Tasks in progress count
    - Next scheduled cron
    - Active agents count
  - Subtle bottom border with teal gradient

- **Content area**: Where each screen renders

### 1. Task Board (#/tasks)

A Kanban board with 4 columns.

**Layout**: 4 equal-width columns in a horizontal flex/grid layout. Each column has a header with count badge.

**Columns**: 
- "TO DO" — muted border
- "IN PROGRESS" — teal left border  
- "REVIEW" — amber left border
- "DONE" — dimmed appearance

**Task Cards**: Each card shows:
- Title (bold, JetBrains Mono)
- Assignee badge (small pill)
- Status dot (color matches column)
- Created date (relative: "2h ago")
- Time since last update

Cards have subtle hover lift effect (transform + shadow).

**Drag and Drop**: Implement native HTML5 drag-and-drop between columns. When a card is dropped in a new column, update its status via API.

**Activity Feed**: Collapsible right sidebar (toggled by a button) showing recent status changes with timestamps in a vertical timeline format.

### 2. Calendar (#/calendar)

A timeline/list view of scheduled items.

**Layout**: 
- Top: Week/Day/Month toggle buttons
- Warning banner (if no crons scheduled): amber background, "⚠️ Crawd has nothing scheduled. Something may be wrong."
- Main area: Timeline list grouped by day

**Each Entry**:
- Left: Time/schedule indicator (colored dot + time)
- Content: Name, human-readable schedule, next run time
- Right: Status badge (active=teal, paused=amber), linked task (if any)
- Action buttons: Pause/Resume toggle

**Week View (default)**: Shows 7 days in a vertical list, each day expandable with its scheduled items.

### 3. Team Screen (#/team)

Agent roster with organizational chart.

**Top Banner**: Mission statement in a styled box:
> "Crawd operates as Andrea's autonomous 24/7 digital collaborator: managing tasks, tracking projects, preserving memory, organizing documents, and coordinating sub-agents to make Andrea's work and life more efficient."

Banner has subtle teal border glow, glass-morphism background, italic text.

**Agent Cards**: Grid layout (2-3 per row). Each card:
- Agent name (JetBrains Mono, bold)
- Role description
- Platform badge (Discord/Terminal/Web)
- Status indicator: Glowing dot (green=active, amber=idle, gray=offline) with pulse animation for active
- Current task (if any) in muted text

**Connecting Lines**: CSS-drawn lines between parent and child agents (using ::before/::after pseudo-elements or SVG).

### 4. Project Screen (#/projects)

High-level project tracker.

**Layout**: Grid of project cards (2 per row on desktop).

**Each Project Card**:
- Project name (large, JetBrains Mono)
- Description (Space Grotesk, muted)
- Status badge (active=teal, planning=amber, completed=muted)
- **Progress bar**: Gradient fill from teal-dim to teal, percentage label
  - Progress calculated from linked tasks: done_count / total_count * 100
- Stats row: "X tasks · Y memories · Z docs" with small icons
- Expandable section (click to reveal):
  - Linked tasks list
  - Linked memories list
  - Linked documents list
  - **"What's Next?" button**: Generates 3 suggested next tasks (can be static/pre-computed suggestions based on project state)

**Seed Projects** (create in seed.js):
1. BAI Capital Platform — AI-assisted real estate investment platform, dual Reg D 506(c) + Reg S — active, 35%
2. Wedding Website — Bespoke Next.js site for Andrea and his fiancée — planning, 10%
3. Houndarr — Open-source Docker automation tool, 145+ GitHub stars — active, 70%
4. Homelab Infrastructure — 3-node Proxmox HA, 6-node Kubernetes, GitOps via Argo CD — active, 60%
5. Crawd Setup — Mission Control build and ongoing agent configuration — active, 15%

### 5. Memory Screen (#/memories)

Browsable journal of conversation memories.

**Layout**:
- Top: Full-width search bar with teal focus ring
- Below: Memories grouped by date (most recent first), each date is a collapsible section header

**Each Memory Entry**:
- Date and time
- Summary text (truncated, expandable on click to show full content)
- Source badge (conversation/heartbeat/system)
- Tags as small pills

**Search**: Client-side filtering as user types. Queries across summary, content, and tags.

### 6. Doc Screen (#/docs)

Document archive with filtering.

**Layout**:
- Top: Category filter tabs (All, Planning, Research, Comms, Technical, Personal)
  - Each tab color-coded: planning=teal, research=blue, comms=amber, technical=purple, personal=gray
- Below tabs: Search bar
- Grid of document cards (3 per row)

**Each Document Card**:
- Title (JetBrains Mono)
- Type badge (color-coded pill)
- Created date
- Linked project name (if any)
- Click to open: Expands into a reading pane (overlay or side panel) showing full content rendered as text

### 7. Office Screen (#/office) — THE SHOWPIECE

A 2D pixel-art office scene rendered on an HTML5 Canvas.

**Scene Layout**:
- Dark office background (dark blue-gray walls, subtle grid floor)
- 2-3 desks arranged in the scene, each with a monitor, keyboard, chair
- Ambient lighting: soft glowing monitors, maybe a desk lamp
- A wall clock showing real time
- A small 🦞 lobster mascot pixel art somewhere (on a desk, on a shelf, etc.)

**Agent Characters**:
Each agent from the Team Screen gets a pixel-art character at a desk.

- **Active agent**: Typing animation (hands moving on keyboard), monitor shows task title text
- **Idle agent**: Leaning back in chair, monitor shows "idle"
- **Offline agent**: Dark monitor, small "zzz" floating text animation

**Visual Details**:
- Flickering/glowing monitor effect (subtle brightness oscillation)
- The clock hands move in real-time
- Subtle ambient particle effects (like floating dust motes) — optional
- Color palette matches the app theme (dark background, teal accents on monitors)

**Implementation**:
- Use HTML5 Canvas 2D API
- Draw pixel art programmatically (rectangles/pixels at a fixed scale, e.g., 4px per pixel)
- Animation loop with requestAnimationFrame
- Pull agent data from API on mount, update periodically (every 30 seconds)

**This screen should be delightful to look at. It's the thing people screenshot.**

---

## Seed Data (seed.js)

Create a `seed.js` script that:
1. Clears `data/graph.jsonl`
2. Creates the 5 seed projects with IDs proj_001 through proj_005
3. Creates sample tasks for each project (3-5 per project, mix of statuses)
4. Creates the primary agent: Crawd (id: agent_001, role: "Primary AI Agent", platform: "discord", status: "active", current_task: "Building Mission Control")
5. Creates 2-3 sample cron jobs (inbox check, calendar reminder, workspace backup)
6. Creates 3-5 sample memories with dates from the past week
7. Creates 2-3 sample documents (a planning doc, a technical doc)
8. Creates all necessary relations (tasks linked to projects, etc.)
9. Can be run with `node seed.js`

---

## Server (server.js)

Express server that:
1. Serves static files from `public/`
2. On startup, reads `data/graph.jsonl` and builds an in-memory map of entities and relations
3. Provides all the API routes listed above
4. On entity create/update/delete, appends the operation to `data/graph.jsonl` AND updates the in-memory map
5. Listens on port 3333 (configurable via PORT env var)
6. Logs requests to console

---

## Quality Requirements

- Every screen must be fully functional with real data from the API
- All CSS animations must be smooth (use transform/opacity, avoid animating layout properties)
- The design must look intentional, polished, and memorable — NOT generic Bootstrap/Tailwind
- Glass-morphism cards, glowing status dots, staggered animations, teal accent throughout
- Responsive: works well at 1200px+ width (desktop-focused, but shouldn't break at smaller sizes)
- The Office Screen pixel art must have actual animated characters, not just static images
- All fonts must load from Google Fonts (JetBrains Mono + Space Grotesk)
- Dark theme only, no light mode
- The app should look like "NASA mission control meets cyberpunk terminal"

## Testing

After building everything:
1. Run `node seed.js` to populate data
2. Run `node server.js` to start the server
3. Visit http://localhost:3333
4. Verify every screen loads with data
5. Verify Task Board drag-and-drop works
6. Verify Calendar displays cron entries
7. Verify Project progress bars reflect linked task completion
8. Verify Memory search works
9. Verify Doc filtering works
10. Verify Office Screen shows animated pixel art characters
11. Verify the live clock updates
12. Verify navigation between all screens works
13. Verify creating/updating entities via the UI works

If ANY screen doesn't work or looks broken, fix it before finishing.

## Final Command

When completely finished and all screens are verified working, run:
```bash
openclaw system event --text "Done: Built Crawd Mission Control — 7-screen dark-themed command center dashboard with Task Board (drag-and-drop Kanban), Calendar, Team roster, Projects tracker, Memory journal, Doc archive, and pixel-art Office scene. All screens functional with seeded data. Server running on port 3333." --mode now
```
