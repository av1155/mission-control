<p align="center">
  <img src="public/favicon.png" alt="Crawd Mission Control" width="120">
</p>

<h2 align="center">Crawd Mission Control</h2>

<p align="center">
  A self-hosted, real-time command center for <a href="https://openclaw.ai">OpenClaw</a> agents. Track tasks, cron jobs, memories, documents, and sub-agents from a single dark-themed dashboard with a pixel-art office that brings your AI team to life.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License">
  <img src="https://img.shields.io/badge/node-%3E%3D22-brightgreen?style=flat-square&logo=node.js" alt="Node 22+">
  <img src="https://img.shields.io/badge/docker-ready-2496ED?style=flat-square&logo=docker" alt="Docker Ready">
  <img src="https://img.shields.io/badge/tests-98%20passing-0EEBC0?style=flat-square" alt="Tests">
  <img src="https://img.shields.io/badge/dependencies-2-orange?style=flat-square" alt="Dependencies">
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Mission Control Office Screen" width="700">
</p>

## Why This Exists

OpenClaw agents run 24/7, spawning sub-agents, executing cron jobs, and generating memories. Without visibility into that activity, you're flying blind. Mission Control reads directly from your OpenClaw state directory (read-only) and gives you a live dashboard across 7 screens. No database to set up, no external services to configure. Point it at your `~/.openclaw` directory and go.

## Quick Start

```bash
# Clone and start with Docker Compose
git clone https://github.com/your-org/mission-control.git
cd mission-control
docker compose up -d --build
```

> Open **http://localhost:3333** to create your admin account and start monitoring.

<details>
<summary>Run without Docker</summary>

```bash
npm install
node server.js
# Reads from ~/.openclaw by default
# Open http://localhost:3333
```

</details>

## Features

| | Feature | Description |
|---|---------|-------------|
| :video_game: | **Office** | Pixel-art canvas with animated Crawdaunt sprites, dynamic time-of-day lighting, and agent tooltips |
| :zap: | **Activity** | Unified timeline of task runs (cron, subagent) and conversation sessions in one chronological feed |
| :calendar: | **Scheduled Jobs** | Live view of all cron jobs with human-readable schedules, last run status, and next fire time |
| :busts_in_silhouette: | **Team** | Agent monitoring dashboard with live status, current task, model, and sub-agent tracking |
| :brain: | **Memories** | Searchable journal of daily memory files and long-term facts, rendered as markdown |
| :page_facing_up: | **Documents** | Categorized document browser with a slide-in reading pane and copy-to-clipboard |
| :lock: | **Auth** | First-run setup page, session-based login with scrypt hashing and brute-force rate limiting |

## How It Works

```mermaid
graph LR
    OC["~/.openclaw<br/>(read-only)"] -->|agents, cron,<br/>memory, docs| Collectors
    SQLite["tasks/runs.sqlite<br/>(read-only)"] -->|task history| Collectors
    Collectors --> Server["Express<br/>server.js"]
    Server -->|SSE push<br/>every 5s| SPA["Vanilla JS<br/>SPA"]
    Server -->|JSON APIs| SPA
```

Eight **collector modules** read OpenClaw state (agents, cron jobs, memories, documents, session history, task runs) with 30-second caching. The server pushes updates to the browser via Server-Sent Events every 5 seconds, so the dashboard stays live without polling.

## Configuration

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3333` | Server port |
| `OPENCLAW_STATE_DIR` | `~/.openclaw` | Path to your OpenClaw state directory |
| `OPENCLAW_GATEWAY_URL` | `http://127.0.0.1:18789` | Gateway health check endpoint |

On first visit you'll see a setup page to create your admin account. Credentials are hashed with scrypt and stored in `data/auth.json`. Docker Compose mounts `~/.openclaw` as read-only at `/openclaw-state` and persists Mission Control's own data in a Docker volume (`mc-data`).

## Tech Stack

Vanilla JavaScript on both sides. No React, no bundler, no build step.

- **Backend**: Node.js 22, Express 4, 2 npm dependencies (`express`, `cron-parser`)
- **Frontend**: HTML5 Canvas, CSS custom properties, marked.js for markdown, SSE for live updates
- **Auth**: Node.js `crypto` module (scrypt + HMAC), zero auth dependencies
- **Data**: SQLite for task run history (read-only), OpenClaw state files (read-only)
- **Design**: JetBrains Mono + Space Grotesk, glass-morphism cards, teal accent (#0EEBC0)

## Roadmap

- [x] 6-screen dashboard with real OpenClaw data
- [x] Pixel-art Office with dynamic time-of-day lighting
- [x] SSE real-time updates (5s push, no polling)
- [x] First-run setup page and session-based auth
- [x] Activity timeline (task runs + sessions)
- [x] Mobile responsive with hamburger menu
- [ ] Dark/light theme toggle
- [ ] Notification badges from Discord delivery queue
- [ ] Agent task dispatch from the dashboard

## Running Tests

```bash
npm test
```

98 tests across 4 suites: entity CRUD, authentication, collector parsing, and full integration smoke tests. All tests use Node.js native test runner with temporary mock state, no test framework dependencies.

## Contributing

Contributions are welcome. If you find a bug or want to add a feature, open an issue first so we can discuss the approach. Pull requests should include tests for new functionality.

## License

MIT. See [LICENSE](./LICENSE) for details.

## Acknowledgements

- [OpenClaw](https://openclaw.ai) for the agent framework this dashboard is built around
- [Houndarr](https://github.com/av1155/houndarr) for the authentication patterns (scrypt hashing, rate limiting, session cookies)
- Crawdaunt sprite assets from the pixel art community
