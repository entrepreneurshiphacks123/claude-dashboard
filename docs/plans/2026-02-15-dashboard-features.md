# Dashboard Features Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add mic device selection with primary/fallback, and flexible grid layout with drag-to-span tiles.

**Architecture:** Two independent features. Mic config adds a settings modal with device dropdowns and localStorage persistence. Layout adds per-tile grid positioning with rowSpan/colSpan, drag-to-resize edge detection, and empty cell placeholders.

**Tech Stack:** Vanilla JS, CSS Grid, Web Audio API (navigator.mediaDevices), localStorage

---

## Task 1: Add Settings Button to Toolbar

**Files:**
- Modify: `public/index.html:24-28`
- Modify: `public/style.css:107-148`

**Step 1: Add settings button HTML**

In `public/index.html`, add a settings gear button before the mic button in `.toolbar-right`:

```html
<div class="toolbar-right">
  <button id="settings-btn" title="Audio settings">
    <span class="settings-icon">&#9881;</span>
  </button>
  <button id="mic-btn" title="Voice input (sends to active session)">
    <span class="mic-icon">&#9679;</span>
    <span class="mic-label">mic</span>
  </button>
  <span id="session-count">0 sessions</span>
</div>
```

**Step 2: Add settings button CSS**

In `public/style.css`, after `#mic-btn` styles (~line 148), add:

```css
/* ── Settings button ───────────────────── */

#settings-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: var(--text-dim);
  font-size: 14px;
  width: 26px;
  height: 26px;
  border-radius: 5px;
  cursor: pointer;
  transition: all 0.2s;
  -webkit-app-region: no-drag;
}

#settings-btn:hover {
  background: rgba(88, 166, 255, 0.12);
  border-color: rgba(88, 166, 255, 0.3);
  color: var(--blue);
}

#settings-btn.open {
  background: rgba(88, 166, 255, 0.2);
  border-color: var(--blue);
  color: var(--blue);
}
```

**Step 3: Verify manually**

Run: `npm start`
Expected: Settings gear icon visible in toolbar, hover turns blue

**Step 4: Commit**

```bash
git add public/index.html public/style.css
git commit -m "feat: add settings button to toolbar"
```

---

## Task 2: Add Settings Modal HTML/CSS

**Files:**
- Modify: `public/index.html:35-38`
- Modify: `public/style.css` (append)

**Step 1: Add modal HTML**

In `public/index.html`, after `#transcript-toast` div, add:

```html
<div id="settings-modal" class="modal">
  <div class="modal-content">
    <div class="modal-header">
      <span class="modal-title">Audio Settings</span>
      <button class="modal-close">&times;</button>
    </div>
    <div class="modal-body">
      <div class="setting-row">
        <label for="primary-mic">Primary Microphone</label>
        <select id="primary-mic">
          <option value="">System Default</option>
        </select>
      </div>
      <div class="setting-row">
        <label for="fallback-mic">Fallback Microphone</label>
        <select id="fallback-mic">
          <option value="">None</option>
        </select>
      </div>
      <div class="setting-hint">
        If primary mic is unavailable, fallback will be used automatically.
      </div>
    </div>
  </div>
</div>
```

**Step 2: Add modal CSS**

Append to `public/style.css`:

```css
/* ── Settings Modal ────────────────────── */

.modal {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.6);
  display: none;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.modal.visible {
  display: flex;
}

.modal-content {
  background: var(--header-bg);
  border: 1px solid var(--tile-border);
  border-radius: 8px;
  width: 360px;
  max-width: 90vw;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--tile-border);
}

.modal-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.modal-close {
  background: none;
  border: none;
  color: var(--text-dim);
  font-size: 18px;
  cursor: pointer;
  padding: 0 4px;
  line-height: 1;
  border-radius: 3px;
  transition: background 0.15s, color 0.15s;
}

.modal-close:hover {
  background: rgba(248, 81, 73, 0.15);
  color: var(--red);
}

.modal-body {
  padding: 16px;
}

.setting-row {
  margin-bottom: 16px;
}

.setting-row label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  margin-bottom: 6px;
}

.setting-row select {
  width: 100%;
  padding: 8px 10px;
  font-family: inherit;
  font-size: 13px;
  background: var(--tile-bg);
  border: 1px solid var(--tile-border);
  border-radius: 5px;
  color: var(--text);
  cursor: pointer;
}

.setting-row select:focus {
  outline: none;
  border-color: var(--blue);
}

.setting-hint {
  font-size: 11px;
  color: var(--text-dim);
  line-height: 1.4;
}
```

**Step 3: Verify manually**

Temporarily add `visible` class to modal in HTML, reload.
Expected: Modal appears centered with styled dropdowns.
Remove `visible` class after verification.

**Step 4: Commit**

```bash
git add public/index.html public/style.css
git commit -m "feat: add settings modal structure and styles"
```

---

## Task 3: Wire Settings Modal Open/Close

**Files:**
- Modify: `public/app.js:19-24`

**Step 1: Add modal toggle in constructor**

In `public/app.js`, after `this.setupVoiceInput();` (line 19), add:

```js
this.setupSettingsModal();
```

**Step 2: Add setupSettingsModal method**

After the `setupVoiceInput()` method (~line 922), add:

```js
/* ── Settings modal ────────────────────── */

setupSettingsModal() {
  const settingsBtn = document.getElementById('settings-btn');
  const modal = document.getElementById('settings-modal');
  const closeBtn = modal.querySelector('.modal-close');

  settingsBtn.addEventListener('click', () => {
    modal.classList.add('visible');
    settingsBtn.classList.add('open');
    this.populateMicDropdowns();
  });

  closeBtn.addEventListener('click', () => {
    modal.classList.remove('visible');
    settingsBtn.classList.remove('open');
  });

  // Close on backdrop click
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
      modal.classList.remove('visible');
      settingsBtn.classList.remove('open');
    }
  });

  // Close on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('visible')) {
      modal.classList.remove('visible');
      settingsBtn.classList.remove('open');
    }
  });
}

populateMicDropdowns() {
  // Placeholder - will implement in next task
  console.log('[settings] populate mic dropdowns');
}
```

**Step 3: Verify manually**

Run: `npm start`
Expected: Click settings gear opens modal, X or backdrop or Escape closes it

**Step 4: Commit**

```bash
git add public/app.js
git commit -m "feat: wire settings modal open/close behavior"
```

---

## Task 4: Enumerate Audio Devices and Populate Dropdowns

**Files:**
- Modify: `public/app.js` (populateMicDropdowns method)

**Step 1: Implement device enumeration**

Replace `populateMicDropdowns()` method:

```js
async populateMicDropdowns() {
  const primarySelect = document.getElementById('primary-mic');
  const fallbackSelect = document.getElementById('fallback-mic');

  try {
    // Request permission first (needed to get device labels)
    await navigator.mediaDevices.getUserMedia({ audio: true })
      .then(stream => stream.getTracks().forEach(t => t.stop()));

    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter(d => d.kind === 'audioinput');

    // Clear existing options (keep first default option)
    primarySelect.innerHTML = '<option value="">System Default</option>';
    fallbackSelect.innerHTML = '<option value="">None</option>';

    // Add device options
    audioInputs.forEach(device => {
      const label = device.label || `Microphone ${device.deviceId.slice(0, 8)}`;

      const opt1 = document.createElement('option');
      opt1.value = device.deviceId;
      opt1.textContent = label;
      primarySelect.appendChild(opt1);

      const opt2 = document.createElement('option');
      opt2.value = device.deviceId;
      opt2.textContent = label;
      fallbackSelect.appendChild(opt2);
    });

    // Restore saved selections
    const saved = this.loadMicSettings();
    if (saved.primaryId) primarySelect.value = saved.primaryId;
    if (saved.fallbackId) fallbackSelect.value = saved.fallbackId;

  } catch (err) {
    console.warn('[settings] mic enumeration failed:', err);
  }
}

loadMicSettings() {
  try {
    const data = localStorage.getItem('claude-dashboard-mic');
    return data ? JSON.parse(data) : {};
  } catch {
    return {};
  }
}
```

**Step 2: Verify manually**

Run: `npm start`
Open settings modal.
Expected: Dropdowns populated with available microphones (e.g., "MacBook Pro Microphone", podcast mic name)

**Step 3: Commit**

```bash
git add public/app.js
git commit -m "feat: enumerate audio devices in settings modal"
```

---

## Task 5: Save Mic Settings to localStorage

**Files:**
- Modify: `public/app.js` (setupSettingsModal, add save handlers)

**Step 1: Add change listeners for dropdowns**

In `setupSettingsModal()`, after the escape key handler, add:

```js
// Save on dropdown change
const primarySelect = document.getElementById('primary-mic');
const fallbackSelect = document.getElementById('fallback-mic');

primarySelect.addEventListener('change', () => this.saveMicSettings());
fallbackSelect.addEventListener('change', () => this.saveMicSettings());
```

**Step 2: Add saveMicSettings method**

After `loadMicSettings()`, add:

```js
saveMicSettings() {
  const primaryId = document.getElementById('primary-mic').value;
  const fallbackId = document.getElementById('fallback-mic').value;

  localStorage.setItem('claude-dashboard-mic', JSON.stringify({
    primaryId,
    fallbackId,
  }));

  console.log('[settings] saved mic settings:', { primaryId, fallbackId });
}
```

**Step 3: Verify manually**

Run: `npm start`
Open settings, select a mic, close and reopen modal.
Expected: Selection persists

**Step 4: Commit**

```bash
git add public/app.js
git commit -m "feat: persist mic settings to localStorage"
```

---

## Task 6: Use Selected Mic for Voice Input

**Files:**
- Modify: `public/app.js` (startListening method)

**Step 1: Modify startListening to use saved device**

Replace `startListening()` method:

```js
async startListening() {
  if (!this.recognition || !this.activeTileId) return;

  const settings = this.loadMicSettings();
  let deviceId = settings.primaryId || null;

  // Test if primary device is available
  if (deviceId) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const available = devices.find(d => d.deviceId === deviceId);
      if (!available) {
        // Primary unavailable, try fallback
        if (settings.fallbackId) {
          deviceId = settings.fallbackId;
          this.showMicToast('Using fallback mic');
        } else {
          deviceId = null; // Use system default
        }
      }
    } catch {
      deviceId = null;
    }
  }

  // Configure audio constraints
  const constraints = {
    audio: deviceId ? { deviceId: { exact: deviceId } } : true
  };

  try {
    // Get mic stream to verify access (SpeechRecognition uses it internally)
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    stream.getTracks().forEach(t => t.stop());
  } catch (err) {
    console.warn('[voice] mic access failed:', err);
    // Try fallback
    if (settings.fallbackId && deviceId !== settings.fallbackId) {
      try {
        const fallbackStream = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: settings.fallbackId } }
        });
        fallbackStream.getTracks().forEach(t => t.stop());
        this.showMicToast('Using fallback mic');
      } catch {
        console.warn('[voice] fallback mic also failed');
      }
    }
  }

  this.isListening = true;
  document.getElementById('mic-btn').classList.add('listening');

  const toast = document.getElementById('transcript-toast');
  toast.querySelector('.toast-text').textContent = '';
  toast.querySelector('.toast-label').textContent = 'listening';
  toast.classList.add('visible');

  this.recognition.start();
}

showMicToast(message) {
  const toast = document.getElementById('transcript-toast');
  toast.querySelector('.toast-label').textContent = message;
  toast.classList.add('visible');
  setTimeout(() => {
    if (!this.isListening) {
      toast.classList.remove('visible');
    }
  }, 2000);
}
```

**Step 2: Verify manually**

Run: `npm start`
Select podcast mic as primary, test voice input.
Expected: Uses selected device (check console logs)

**Step 3: Commit**

```bash
git add public/app.js
git commit -m "feat: use selected mic device for voice input with fallback"
```

---

## Task 7: Add Tile Grid Position Data Model

**Files:**
- Modify: `public/app.js` (tile data in createTile)

**Step 1: Extend tile data model**

In `createTile()`, modify the tile object (~line 150) to include grid position:

```js
// Tile data
const tile = {
  id: tileId,
  num,
  el,
  term,
  fitAddon,
  bodyEl,
  sessionId: null,
  status: 'connecting',
  lastOutputTime: 0,
  statusTimer: null,
  resizeObserver: null,
  // Grid position
  gridRow: 1,
  gridCol: 1,
  rowSpan: 1,
  colSpan: 1,
};
```

**Step 2: Commit**

```bash
git add public/app.js
git commit -m "feat: add grid position properties to tile data model"
```

---

## Task 8: Calculate Grid Positions on Layout Update

**Files:**
- Modify: `public/app.js` (updateLayout method)

**Step 1: Replace updateLayout with position-aware version**

Replace `updateLayout()` method:

```js
updateLayout() {
  const count = this.tileOrder.length;
  if (count === 0) return;

  // Calculate grid bounds from tile positions
  let maxRow = 1;
  let maxCol = 1;

  for (const tileId of this.tileOrder) {
    const tile = this.tiles.get(tileId);
    if (!tile) continue;
    maxRow = Math.max(maxRow, tile.gridRow + tile.rowSpan - 1);
    maxCol = Math.max(maxCol, tile.gridCol + tile.colSpan - 1);
  }

  // Auto-assign positions for tiles without explicit placement
  const occupied = new Set();
  for (const tileId of this.tileOrder) {
    const tile = this.tiles.get(tileId);
    if (!tile) continue;
    for (let r = tile.gridRow; r < tile.gridRow + tile.rowSpan; r++) {
      for (let c = tile.gridCol; c < tile.gridCol + tile.colSpan; c++) {
        occupied.add(`${r},${c}`);
      }
    }
  }

  // Default layout: simple grid assignment for new tiles
  let nextRow = 1, nextCol = 1;
  for (const tileId of this.tileOrder) {
    const tile = this.tiles.get(tileId);
    if (!tile) continue;

    // If tile has default position and overlaps, find next free slot
    if (tile.gridRow === 1 && tile.gridCol === 1 && occupied.has('1,1') &&
        this.tileOrder.indexOf(tileId) > 0) {
      // Find next free cell
      while (occupied.has(`${nextRow},${nextCol}`)) {
        nextCol++;
        if (nextCol > Math.ceil(Math.sqrt(count))) {
          nextCol = 1;
          nextRow++;
        }
      }
      tile.gridRow = nextRow;
      tile.gridCol = nextCol;
      occupied.add(`${nextRow},${nextCol}`);
    }

    // Apply CSS grid position
    tile.el.style.gridRow = `${tile.gridRow} / span ${tile.rowSpan}`;
    tile.el.style.gridColumn = `${tile.gridCol} / span ${tile.colSpan}`;

    maxRow = Math.max(maxRow, tile.gridRow + tile.rowSpan - 1);
    maxCol = Math.max(maxCol, tile.gridCol + tile.colSpan - 1);
  }

  // Set grid template
  this.gridCols = maxCol;
  this.gridRows = maxRow;

  if (!this.colSizes || this.colSizes.length !== maxCol) {
    this.colSizes = Array(maxCol).fill(1);
  }
  if (!this.rowSizes || this.rowSizes.length !== maxRow) {
    this.rowSizes = Array(maxRow).fill(1);
  }

  this.applyGridSizes();
  this.createResizeHandles();
  this.renderEmptyCells();

  // Refit terminals
  requestAnimationFrame(() => {
    for (const tile of this.tiles.values()) {
      try { tile.fitAddon.fit(); } catch (_) {}
    }
  });
}
```

**Step 2: Add empty cells renderer stub**

After `updateLayout()`, add:

```js
renderEmptyCells() {
  // Remove existing empty cells
  document.querySelectorAll('.empty-cell').forEach(el => el.remove());
  // Will implement in later task
}
```

**Step 3: Verify manually**

Run: `npm start`
Create 3-4 tiles.
Expected: Tiles positioned in grid correctly

**Step 4: Commit**

```bash
git add public/app.js
git commit -m "feat: calculate and apply grid positions per tile"
```

---

## Task 9: Add Tile Edge Resize Zones

**Files:**
- Modify: `public/app.js` (setupTileEvents)
- Modify: `public/style.css` (append)

**Step 1: Add edge detection to tile events**

In `setupTileEvents()`, after the drop handler (~line 290), add:

```js
// ── Edge drag to span ──
const EDGE_ZONE = 12; // pixels from edge to trigger resize

el.addEventListener('mousemove', (e) => {
  if (tile.status === 'exited') return;

  const rect = el.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  const nearRight = rect.width - x < EDGE_ZONE;
  const nearBottom = rect.height - y < EDGE_ZONE;

  el.classList.toggle('resize-right', nearRight && !nearBottom);
  el.classList.toggle('resize-bottom', nearBottom && !nearRight);
  el.classList.toggle('resize-corner', nearRight && nearBottom);
});

el.addEventListener('mouseleave', () => {
  el.classList.remove('resize-right', 'resize-bottom', 'resize-corner');
});

// Span resize drag
el.addEventListener('mousedown', (e) => {
  const isResizeRight = el.classList.contains('resize-right');
  const isResizeBottom = el.classList.contains('resize-bottom');
  const isResizeCorner = el.classList.contains('resize-corner');

  if (!isResizeRight && !isResizeBottom && !isResizeCorner) return;
  if (e.target.closest('.tile-header')) return; // Don't interfere with drag-reorder

  e.preventDefault();
  e.stopPropagation();

  this.startSpanResize(tile, {
    resizeCol: isResizeRight || isResizeCorner,
    resizeRow: isResizeBottom || isResizeCorner,
    startX: e.clientX,
    startY: e.clientY,
    startColSpan: tile.colSpan,
    startRowSpan: tile.rowSpan,
  });
});
```

**Step 2: Add resize cursor CSS**

Append to `public/style.css`:

```css
/* ── Tile edge resize zones ────────────── */

.tile.resize-right {
  cursor: e-resize;
}

.tile.resize-bottom {
  cursor: s-resize;
}

.tile.resize-corner {
  cursor: se-resize;
}

.tile.span-resizing {
  z-index: 100;
  opacity: 0.9;
}
```

**Step 3: Add startSpanResize stub**

After `cycleActive()` method, add:

```js
startSpanResize(tile, opts) {
  console.log('[resize] start span resize', opts);
  // Will implement in next task
}
```

**Step 4: Verify manually**

Run: `npm start`
Hover near tile edges.
Expected: Cursor changes to resize arrows near edges

**Step 5: Commit**

```bash
git add public/app.js public/style.css
git commit -m "feat: detect tile edge hover for span resizing"
```

---

## Task 10: Implement Span Resize Drag Logic

**Files:**
- Modify: `public/app.js` (startSpanResize method)

**Step 1: Implement span resize**

Replace `startSpanResize()`:

```js
startSpanResize(tile, opts) {
  tile.el.classList.add('span-resizing');
  document.body.classList.add('resizing-span');

  const gridRect = this.gridEl.getBoundingClientRect();
  const cellWidth = gridRect.width / this.gridCols;
  const cellHeight = gridRect.height / this.gridRows;

  const onMouseMove = (e) => {
    const deltaX = e.clientX - opts.startX;
    const deltaY = e.clientY - opts.startY;

    if (opts.resizeCol) {
      const colDelta = Math.round(deltaX / cellWidth);
      const newColSpan = Math.max(1, opts.startColSpan + colDelta);
      // Limit to grid bounds
      const maxColSpan = this.gridCols - tile.gridCol + 2; // Allow one column expansion
      tile.colSpan = Math.min(newColSpan, maxColSpan);
    }

    if (opts.resizeRow) {
      const rowDelta = Math.round(deltaY / cellHeight);
      const newRowSpan = Math.max(1, opts.startRowSpan + rowDelta);
      const maxRowSpan = this.gridRows - tile.gridRow + 2;
      tile.rowSpan = Math.min(newRowSpan, maxRowSpan);
    }

    this.updateLayout();
  };

  const onMouseUp = () => {
    tile.el.classList.remove('span-resizing');
    document.body.classList.remove('resizing-span');
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);

    // Save layout
    this.saveLayout();
  };

  document.addEventListener('mousemove', onMouseMove);
  document.addEventListener('mouseup', onMouseUp);
}
```

**Step 2: Add body cursor CSS**

Append to `public/style.css`:

```css
body.resizing-span,
body.resizing-span * {
  cursor: grabbing !important;
}
```

**Step 3: Add saveLayout stub**

After `startSpanResize()`, add:

```js
saveLayout() {
  // Will implement in later task
  console.log('[layout] saving layout');
}
```

**Step 4: Verify manually**

Run: `npm start`
Create 2 tiles, drag right edge of first tile to span 2 columns.
Expected: Tile expands to cover 2 columns

**Step 5: Commit**

```bash
git add public/app.js public/style.css
git commit -m "feat: implement span resize drag behavior"
```

---

## Task 11: Render Empty Grid Cells

**Files:**
- Modify: `public/app.js` (renderEmptyCells method)
- Modify: `public/style.css` (append)

**Step 1: Implement renderEmptyCells**

Replace `renderEmptyCells()`:

```js
renderEmptyCells() {
  // Remove existing empty cells
  document.querySelectorAll('.empty-cell').forEach(el => el.remove());

  // Build occupancy map
  const occupied = new Set();
  for (const tile of this.tiles.values()) {
    for (let r = tile.gridRow; r < tile.gridRow + tile.rowSpan; r++) {
      for (let c = tile.gridCol; c < tile.gridCol + tile.colSpan; c++) {
        occupied.add(`${r},${c}`);
      }
    }
  }

  // Create empty cell placeholders
  for (let r = 1; r <= this.gridRows; r++) {
    for (let c = 1; c <= this.gridCols; c++) {
      if (!occupied.has(`${r},${c}`)) {
        const emptyCell = document.createElement('div');
        emptyCell.className = 'empty-cell';
        emptyCell.style.gridRow = `${r}`;
        emptyCell.style.gridColumn = `${c}`;
        emptyCell.dataset.row = r;
        emptyCell.dataset.col = c;

        // Click to create new tile in this cell
        emptyCell.addEventListener('click', () => {
          const tileId = this.createTile();
          const tile = this.tiles.get(tileId);
          if (tile) {
            tile.gridRow = r;
            tile.gridCol = c;
            this.updateLayout();
          }
        });

        this.gridEl.appendChild(emptyCell);
      }
    }
  }
}
```

**Step 2: Add empty cell CSS**

Append to `public/style.css`:

```css
/* ── Empty grid cells ──────────────────── */

.empty-cell {
  background: rgba(255, 255, 255, 0.02);
  border: 1px dashed rgba(255, 255, 255, 0.08);
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-cell:hover {
  background: rgba(88, 166, 255, 0.08);
  border-color: rgba(88, 166, 255, 0.3);
}

.empty-cell::after {
  content: '+';
  font-size: 24px;
  color: var(--text-dim);
  opacity: 0;
  transition: opacity 0.2s;
}

.empty-cell:hover::after {
  opacity: 0.5;
}
```

**Step 3: Verify manually**

Run: `npm start`
Create 1 tile, expand it to span 2 columns.
Expected: Empty cell appears in the gap, click creates new tile there

**Step 4: Commit**

```bash
git add public/app.js public/style.css
git commit -m "feat: render empty cells as placeholders"
```

---

## Task 12: Persist Layout to localStorage

**Files:**
- Modify: `public/app.js` (saveLayout, add loadLayout)

**Step 1: Implement saveLayout**

Replace `saveLayout()`:

```js
saveLayout() {
  const layout = {
    tiles: this.tileOrder.map(id => {
      const tile = this.tiles.get(id);
      return {
        id,
        gridRow: tile.gridRow,
        gridCol: tile.gridCol,
        rowSpan: tile.rowSpan,
        colSpan: tile.colSpan,
      };
    }),
    colSizes: this.colSizes,
    rowSizes: this.rowSizes,
  };

  localStorage.setItem('claude-dashboard-layout', JSON.stringify(layout));
}
```

**Step 2: Add loadLayout method**

After `saveLayout()`:

```js
loadLayout() {
  try {
    const data = localStorage.getItem('claude-dashboard-layout');
    return data ? JSON.parse(data) : null;
  } catch {
    return null;
  }
}
```

**Step 3: Apply saved layout on tile creation**

In `createTile()`, after the tile is added to `this.tiles` (~line 166), add:

```js
// Apply saved layout position if available
const savedLayout = this.loadLayout();
if (savedLayout) {
  const savedTile = savedLayout.tiles.find((_, idx) => idx === this.tileOrder.length - 1);
  if (savedTile) {
    tile.gridRow = savedTile.gridRow || 1;
    tile.gridCol = savedTile.gridCol || 1;
    tile.rowSpan = savedTile.rowSpan || 1;
    tile.colSpan = savedTile.colSpan || 1;
  }
  if (savedLayout.colSizes) this.colSizes = savedLayout.colSizes;
  if (savedLayout.rowSizes) this.rowSizes = savedLayout.rowSizes;
}
```

**Step 4: Save layout after column/row resize**

In `setupColResizeHandle()` and `setupRowResizeHandle()` onMouseUp handlers, add:

```js
this.saveLayout();
```

**Step 5: Save layout after tile close**

In `closeTile()`, after `this.updateLayout()`, add:

```js
this.saveLayout();
```

**Step 6: Verify manually**

Run: `npm start`
Create tiles, resize spans, close app, reopen.
Expected: Layout restored

**Step 7: Commit**

```bash
git add public/app.js
git commit -m "feat: persist and restore layout from localStorage"
```

---

## Task 13: Final Cleanup and Polish

**Files:**
- Modify: `public/app.js` (minor fixes)

**Step 1: Ensure new tiles get unique grid positions**

In `createTile()`, after applying saved layout, ensure new tiles beyond saved count get placed properly:

```js
// If no saved position, find next available cell
if (!savedLayout || this.tileOrder.length > (savedLayout.tiles?.length || 0)) {
  const occupied = new Set();
  for (const tid of this.tileOrder) {
    if (tid === tileId) continue;
    const t = this.tiles.get(tid);
    if (!t) continue;
    for (let r = t.gridRow; r < t.gridRow + t.rowSpan; r++) {
      for (let c = t.gridCol; c < t.gridCol + t.colSpan; c++) {
        occupied.add(`${r},${c}`);
      }
    }
  }

  // Find first free cell
  let placed = false;
  for (let r = 1; r <= 10 && !placed; r++) {
    for (let c = 1; c <= 10 && !placed; c++) {
      if (!occupied.has(`${r},${c}`)) {
        tile.gridRow = r;
        tile.gridCol = c;
        placed = true;
      }
    }
  }
}
```

**Step 2: Verify full workflow**

Run: `npm start`
1. Create 2 tiles
2. Expand first to span 2 rows
3. Check empty cell appears in gap
4. Click empty cell to create tile there
5. Open settings, select mic devices
6. Close app, reopen
7. Verify layout and mic settings restored

**Step 3: Commit**

```bash
git add public/app.js
git commit -m "feat: ensure new tiles find available grid position"
```

---

## Summary

13 tasks completing two features:
- **Mic Configuration (Tasks 1-6):** Settings button, modal, device enumeration, persistence, fallback behavior
- **Flexible Layout (Tasks 7-13):** Grid position data model, drag-to-span, empty cells, persistence

All changes in `public/app.js`, `public/index.html`, and `public/style.css`.
