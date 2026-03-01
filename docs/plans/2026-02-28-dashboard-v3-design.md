# Claude Dashboard v3 — UX Overhaul

**Date:** 2026-02-28
**Status:** Approved

---

## 1. Always-On Input (Interrupt + Stop)

**Problem:** `app.js:180` blocks input when `tile.status === 'running'`. User cannot send messages, interrupt, or stop Claude mid-thought.

**Fix:**
- Remove the `status === 'running'` guard from `sendMessage()`
- Input textarea is **always active** regardless of session state
- Add **Stop button** (red square icon) that appears alongside Send when status is `running`
- Stop sends SIGINT to the child process via a new `type: 'interrupt'` WebSocket message
- Server handles interrupt by sending `SIGINT` to the child process (graceful cancel)
- Pressing Enter while running sends the message (acts as redirect/interrupt)
- Clicking Stop just cancels without sending a message

**Server changes (`server.js`):**
- New `case 'interrupt'` handler that sends `SIGINT` to session's child process
- Existing `input` handler works as-is (stream-json stdin accepts messages any time)

**Frontend changes (`app.js`):**
- Remove `tile.status === 'running'` guard from `sendMessage()`
- Add stop button to tile input bar HTML
- Wire stop button to send `{ type: 'interrupt', id: sessionId }`
- Toggle visibility: stop button visible when running, hidden otherwise

---

## 2. Speech Recognition (Whisper API)

**Problem:** Electron lacks Google's speech recognition backend. `webkitSpeechRecognition.start()` fails silently.

**Fix:** Use OpenAI Whisper API with Web Speech API as browser-mode fallback.

**Architecture:**
1. `MediaRecorder` captures audio from microphone
2. On stop: send audio blob to server via WebSocket (`type: 'transcribe'`)
3. Server forwards to OpenAI Whisper API (`POST /v1/audio/transcriptions`)
4. Server returns transcript via WebSocket (`type: 'transcript'`)
5. Frontend inserts transcript into active textarea

**Server changes (`server.js`):**
- New `case 'transcribe'` handler
- Reads OpenAI key from `~/.env.openai`
- Sends audio to `https://api.openai.com/v1/audio/transcriptions` with model `whisper-1`
- Returns transcript to client

**Frontend changes (`app.js`):**
- Detect environment: if `webkitSpeechRecognition` works (Chrome browser), use it
- Otherwise, use MediaRecorder → WebSocket → Whisper pipeline
- Same UI (mic button, toast feedback, dictation insert)
- `startListening()` branches based on available backend

**Fallback chain:** Web Speech API (Chrome) → Whisper API (Electron/other) → disabled

---

## 3. Knowledge Graph Visualizer

**Problem:** Current visualizer is abstract orbs with no data awareness. Doesn't show what Claude is actually doing.

**Vision:** Obsidian-style force-directed graph showing files, tools, and connections in real-time.

### Node Types

| Type | Color | Icon | Created When |
|------|-------|------|-------------|
| **File** | Blue (read), Green (edit/write) | Circle | Read, Edit, Write tool fires |
| **Search** | Orange | Diamond | Grep, Glob tool fires |
| **Command** | Purple | Square | Bash tool fires |
| **Session brain** | White/Cyan | Large circle | Session created (central hub) |

### Edge Types

| Connection | Style | Created When |
|-----------|-------|-------------|
| Session → File | Thin line | Claude touches a file |
| Search → File | Dotted line | Grep/Glob result leads to file read |
| File → File | Solid line | Edit follows Read of same file, or files mentioned together |
| Sequential | Faded trail | Time-ordered tool chain |

### Visual Encoding

- **Size:** Nodes grow with interaction frequency (more touches = bigger)
- **Glow/pulse:** Active nodes pulse brightly, fade to dim after 10s of inactivity
- **Labels:** Filename basenames, truncated to 20 chars. Shown on hover or when zoomed in.
- **Layout:** Force-directed (Fruchterman-Reingold). Session brain anchored at center. Files orbit around it.
- **Camera:** Slow auto-orbit. Mouse drag to rotate. Scroll to zoom.

### Data Flow

The block renderer already fires callbacks:
- `onToolUse(toolName)` — fires when a tool starts
- `onToolResult(success)` — fires when a tool completes
- `onTextDelta(length)` — fires on streaming text

**Extend these to pass richer data:**
- `onToolUse(tileId, toolName, input)` — include the tool input (file_path, pattern, command)
- `onToolResult(tileId, success, toolName, input)` — include what tool completed

**New `KnowledgeGraph` class** replaces `NeuralVisualizer`:
- `addNode(id, type, label, metadata)` — create or update a node
- `addEdge(sourceId, targetId, type)` — create a connection
- `pulseNode(id)` — highlight recent activity
- `setGlobalState(state)` — adjust ambient energy (idle/processing/eureka)

### Technology

- Keep Three.js (already loaded)
- Simple force simulation in the render loop (no d3 dependency)
- Nodes: `THREE.Sprite` with glow texture + text labels via `THREE.CanvasTexture`
- Edges: `THREE.Line` with animated dash offset for "data flowing" effect
- Reuse existing `GLOW_TEX`, `POINT_TEX`, `SparkPool` for effects

---

## 4. Block Formatting Tightening

### Spacing
- Reduce block `margin-bottom` from 8px to 6px
- Reduce block `padding` from `8px 12px` to `6px 10px`
- Tighten assistant text `<p>` margin from 4px to 3px
- Reduce list item `margin-bottom` from 1px to 0

### Compact blocks (collapsed Read/Grep/Code)
- Add subtle left-border (2px solid, tool-color) so collapsed blocks are still visible
- Currently `background: transparent; border-color: transparent` makes them invisible

### Progress → Result transition
- Fix `removeProgressForTool` fallback logic — match by `toolUseId` more reliably
- Remove progress block immediately when result arrives (no animation delay)

### Markdown rendering
- Tighten heading margins (`h1-h4` from `4px 0 2px` to `3px 0 1px`)
- Inline code: reduce padding from `2px 6px` to `1px 4px`
- Blockquote: reduce margin from `8px 0` to `4px 0`

### Bash output
- Collapsed bash: show first 5 lines preview instead of cutting at 130px height
- Use line count for collapse threshold, not pixel height

---

## Implementation Priority

1. **Always-on input + stop** — highest impact, smallest change
2. **Block formatting** — quick CSS/rendering fixes
3. **Knowledge graph visualizer** — biggest build, highest wow-factor
4. **Whisper speech recognition** — server + frontend changes

---

## Files Modified

| File | Changes |
|------|---------|
| `server.js` | Add `interrupt` handler, add `transcribe` handler (Whisper) |
| `public/app.js` | Remove input guard, add stop button, Whisper fallback for speech |
| `public/block-renderer.js` | Extend callbacks with tool input data, fix progress removal |
| `public/style.css` | Spacing tightening, compact block indicators, stop button styles |
| `public/visualizer.js` | Full rewrite → `KnowledgeGraph` class |
| `public/index.html` | Update visualizer HUD elements for graph view |
