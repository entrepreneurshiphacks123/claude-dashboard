<p align="center">
  <img src="assets/icon.svg" width="128" height="128" alt="Claude Dashboard">
</p>

<h1 align="center">Claude Dashboard</h1>

<p align="center">
  A visual tiled terminal manager for Claude Code sessions.<br>
  Run multiple Claude sessions side-by-side. See which ones need your attention.
</p>

---

## What it does

Each tile is a **real Claude Code session** running in a native terminal (xterm.js + node-pty). Full functionality — tools, skills, MCP servers, everything works.

- **Tiled grid** — sessions auto-arrange: 1 = fullscreen, 2 = side-by-side, 3-4 = 2x2, etc.
- **Status indicators** — red glow when a session needs input, blue when running, green when idle
- **Page title notifications** — shows count of sessions needing attention: `(2) Claude Dashboard`
- **Drag to reorder** — grab the header bar to swap tile positions
- **Keyboard-first** — Tab to switch, Cmd+N for new, Cmd+W to close

## Install

```bash
git clone https://github.com/entrepreneurshiphacks123/claude-dashboard.git
cd claude-dashboard
npm install
```

Requires [Claude Code](https://docs.anthropic.com/en/docs/claude-code) installed and in your PATH.

## Usage

**Electron app (recommended):**

```bash
npm start
```

**Browser mode (no Electron):**

```bash
npm run server
# then open http://localhost:3333
```

## Shortcuts

| Key | Action |
|-----|--------|
| `Cmd+N` | New session |
| `Cmd+W` | Close session (with confirmation) |
| `Tab` / `Shift+Tab` | Next / previous session |
| `Cmd+]` / `Cmd+[` | Next / previous session |
| `Cmd+1-9` | Jump to session by number |
| Drag header | Reorder tiles |

In browser mode, use `Alt` instead of `Cmd` (browsers intercept Cmd shortcuts).

## Status colors

| Color | Meaning |
|-------|---------|
| Red glow (pulsing) | Session needs your input |
| Blue border | Actively running / outputting |
| Green border | Idle |
| Gray | Exited or connecting |

## How it works

- **Backend**: Express + WebSocket + node-pty spawns real `claude` CLI processes
- **Frontend**: xterm.js renders terminal output in a CSS Grid tiled layout
- **Status detection**: 2-second output timeout heuristic — when output stops, assumes waiting for input
- **Electron**: Native macOS window with custom menu for keyboard shortcuts

## Troubleshooting

**`posix_spawnp failed`** — Run `npm run postinstall` to fix spawn-helper permissions.

**`EADDRINUSE: address already in use`** — Kill the old process: `lsof -ti:3333 | xargs kill -9`

**node-pty issues in Electron** — Run `npx @electron/rebuild` to rebuild native modules.

## License

MIT
