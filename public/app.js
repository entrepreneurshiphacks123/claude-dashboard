/* ──────────────────────────────────────────
   Claude Dashboard — Frontend
   ────────────────────────────────────────── */

class ClaudeDashboard {
  constructor() {
    this.tiles = new Map();
    this.tileOrder = [];
    this.activeTileId = null;
    this.ws = null;
    this.tileCounter = 0;

    this.gridEl = document.getElementById('grid');
    this.sessionCountEl = document.getElementById('session-count');
    this.indicatorsEl = document.getElementById('agent-indicators');

    this.connect();
    this.bindKeyboard();
    this.setupVoiceInput();
    this.setupSettingsModal();

    // "+" button in toolbar
    document.getElementById('new-session-btn').addEventListener('click', () => {
      this.createTile();
    });

    // Export button
    document.getElementById('export-btn').addEventListener('click', () => {
      if (!this.activeTileId) return;
      const tile = this.tiles.get(this.activeTileId);
      if (!tile) return;
      const md = tile.renderer.exportMarkdown();
      navigator.clipboard.writeText(md).then(() => {
        const btn = document.getElementById('export-btn');
        btn.querySelector('.export-icon').textContent = '✓';
        setTimeout(() => { btn.querySelector('.export-icon').textContent = '↗'; }, 1500);
      });
    });

    // Reposition resize handles on window resize
    window.addEventListener('resize', () => {
      if (this.resizeTimeout) clearTimeout(this.resizeTimeout);
      this.resizeTimeout = setTimeout(() => {
        this.createResizeHandles();
      }, 100);
    });
  }

  /* ── WebSocket ────────────────────────── */

  connect() {
    this.ws = new WebSocket(`ws://${location.host}`);

    this.ws.onopen = () => {
      console.log('[dashboard] connected');
      // Create first tile on initial connect
      if (this.tiles.size === 0) {
        this.createTile();
      }
      // Reconnect existing tiles that lost their sessions
      for (const tile of this.tiles.values()) {
        if (!tile.sessionId || tile.status === 'exited') continue;
        // Sessions are lost on reconnect — mark as exited
        this.setTileStatus(tile, 'exited');
        tile.renderer.addBlock('error', { text: 'Connection lost — session ended' });
      }
    };

    this.ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch (_) { return; }
      this.handleMessage(msg);
    };

    this.ws.onclose = () => {
      console.log('[dashboard] disconnected — reconnecting in 2s');
      setTimeout(() => this.connect(), 2000);
    };

    this.ws.onerror = () => {};
  }

  handleMessage(msg) {
    switch (msg.type) {
      case 'created':
        this.onSessionCreated(msg.id, msg.tempId);
        break;
      case 'event':
        this.onEvent(msg.id, msg.event);
        break;
      case 'exit':
        this.onExit(msg.id);
        break;
      case 'error':
        this.onError(msg.tempId, msg.message);
        break;
    }
  }

  /* ── Tile creation ────────────────────── */

  createTile() {
    this.tileCounter++;
    const tileId = `tile-${this.tileCounter}`;
    const num = this.tileCounter;

    // Build DOM
    const el = document.createElement('div');
    el.className = 'tile';
    el.dataset.id = tileId;

    el.innerHTML = `
      <div class="tile-header" draggable="true">
        <span class="tile-number">${num}</span>
        <span class="tile-title">Session ${num}</span>
        <span class="tile-status-badge connecting">connecting</span>
        <button class="tile-close">&times;</button>
      </div>
      <div class="search-bar" style="display:none">
        <input type="text" class="search-input" placeholder="Search blocks...">
        <span class="search-count"></span>
        <button class="search-prev">&uarr;</button>
        <button class="search-next">&darr;</button>
        <button class="search-close">&times;</button>
      </div>
      <div class="files-strip"></div>
      <div class="tile-body">
        <div class="block-container"></div>
        <div class="scroll-to-bottom" style="display:none">&darr; Jump to latest</div>
      </div>
      <div class="tile-input">
        <textarea placeholder="Type a message..." rows="1"></textarea>
        <button class="send-btn" title="Send (Enter)">&uarr;</button>
      </div>
    `;

    this.gridEl.appendChild(el);

    // Create BlockRenderer
    const blockContainer = el.querySelector('.block-container');
    const renderer = new BlockRenderer(blockContainer, {
      onStatusChange: (status) => this.setTileStatus(tile, status),
      onFilesTouchedChange: (files) => this.updateFilesStrip(tile, files),
    });

    // Tile data
    const tile = {
      id: tileId,
      num,
      el,
      renderer,
      blockContainer,
      inputEl: el.querySelector('.tile-input textarea'),
      sessionId: null,
      status: 'connecting',
      lastOutputTime: 0,
      statusTimer: null,
      resizeObserver: null,
      messageHistory: [],
      historyIndex: -1,
      // Grid position
      gridRow: 1,
      gridCol: 1,
      rowSpan: 1,
      colSpan: 1,
    };

    this.tiles.set(tileId, tile);
    this.tileOrder.push(tileId);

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

    // Create footer indicator
    this.createIndicator(tile);

    // Wire up events
    this.setupTileEvents(tile);

    // Wire chat input
    const textarea = tile.inputEl;
    const sendBtn = el.querySelector('.send-btn');

    const sendMessage = () => {
      const text = textarea.value.trim();
      if (!text || tile.status === 'running') return;
      tile.messageHistory.push(text);
      tile.historyIndex = tile.messageHistory.length;
      if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'input', id: tile.sessionId, text }));
      }
      tile.renderer.addBlock('user', { text });
      textarea.value = '';
      textarea.style.height = 'auto';
      this.setTileStatus(tile, 'running');
    };

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
      if (e.key === 'ArrowUp' && textarea.selectionStart === 0) {
        if (tile.historyIndex > 0) {
          tile.historyIndex--;
          textarea.value = tile.messageHistory[tile.historyIndex];
        }
      }
    });

    sendBtn.addEventListener('click', sendMessage);

    textarea.addEventListener('input', () => {
      textarea.style.height = 'auto';
      textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
    });

    // Set active
    this.setActive(tileId);
    this.updateLayout();
    this.updateSessionCount();

    // Request session from server
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'create', tempId: tileId }));
    }

    return tileId;
  }

  /* ── Tile events ──────────────────────── */

  setupTileEvents(tile) {
    const { el } = tile;
    const header = el.querySelector('.tile-header');

    // Click to focus
    el.addEventListener('mousedown', (e) => {
      if (!e.target.closest('.tile-close')) {
        this.setActive(tile.id);
      }
    });

    // Close button
    el.querySelector('.tile-close').addEventListener('click', () => {
      this.closeTile(tile.id);
    });

    // ── Drag to reorder ──

    header.addEventListener('dragstart', (e) => {
      el.classList.add('dragging');
      e.dataTransfer.setData('text/plain', tile.id);
      e.dataTransfer.effectAllowed = 'move';
      // Slight delay so the drag ghost renders
      requestAnimationFrame(() => {
        el.style.opacity = '0.35';
      });
    });

    header.addEventListener('dragend', () => {
      el.classList.remove('dragging');
      el.style.opacity = '';
      document.querySelectorAll('.tile.drag-over').forEach(t =>
        t.classList.remove('drag-over')
      );
    });

    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (!el.classList.contains('dragging')) {
        el.classList.add('drag-over');
      }
    });

    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget)) {
        el.classList.remove('drag-over');
      }
    });

    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const draggedId = e.dataTransfer.getData('text/plain');
      if (draggedId && draggedId !== tile.id) {
        this.swapTiles(draggedId, tile.id);
      }
    });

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

    // ── Smart auto-scroll ──
    const scrollContainer = tile.el.querySelector('.tile-body');
    const jumpBtn = tile.el.querySelector('.scroll-to-bottom');

    scrollContainer.addEventListener('scroll', () => {
      const atBottom = scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight < 50;
      tile.renderer.autoScroll = atBottom;
      jumpBtn.style.display = atBottom ? 'none' : '';
    });

    jumpBtn.addEventListener('click', () => {
      tile.renderer.autoScroll = true;
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
      jumpBtn.style.display = 'none';
    });

    // ── Cmd+F block search ──
    tile.el.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        e.preventDefault();
        e.stopPropagation();
        this.openTileSearch(tile);
      }
    });
  }

  /* ── Tile management ──────────────────── */

  closeTile(tileId, force = false) {
    const tile = this.tiles.get(tileId);
    if (!tile) return;

    // Confirm before closing an active session
    if (!force && tile.status !== 'exited') {
      if (!confirm(`Close Session ${tile.num}? This will end the Claude session.`)) {
        return;
      }
    }

    // Kill server-side session
    if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'close', id: tile.sessionId }));
    }

    // Clean up
    if (tile.resizeObserver) tile.resizeObserver.disconnect();
    if (tile.statusTimer) clearTimeout(tile.statusTimer);
    this.removeIndicator(tile);
    tile.el.remove();

    this.tiles.delete(tileId);
    this.tileOrder = this.tileOrder.filter(id => id !== tileId);

    // Move focus
    if (this.activeTileId === tileId) {
      this.activeTileId = null;
      if (this.tileOrder.length > 0) {
        this.setActive(this.tileOrder[0]);
      }
    }

    this.updateLayout();
    this.saveLayout();
    this.updateSessionCount();
  }

  setActive(tileId) {
    // Deactivate current
    if (this.activeTileId && this.activeTileId !== tileId) {
      const prev = this.tiles.get(this.activeTileId);
      if (prev) prev.el.classList.remove('active');
    }

    this.activeTileId = tileId;
    const tile = this.tiles.get(tileId);
    if (tile) {
      tile.el.classList.add('active');
      tile.inputEl.focus();
    }
  }

  swapTiles(draggedId, targetId) {
    const dragIdx = this.tileOrder.indexOf(draggedId);
    const targetIdx = this.tileOrder.indexOf(targetId);
    if (dragIdx === -1 || targetIdx === -1) return;

    // Swap in order array
    [this.tileOrder[dragIdx], this.tileOrder[targetIdx]] =
      [this.tileOrder[targetIdx], this.tileOrder[dragIdx]];

    // Reorder DOM to match
    this.tileOrder.forEach(id => {
      const tile = this.tiles.get(id);
      if (tile) this.gridEl.appendChild(tile.el);
    });

    // Update tile numbers in headers
    this.tileOrder.forEach((id, idx) => {
      const tile = this.tiles.get(id);
      if (tile) {
        tile.el.querySelector('.tile-number').textContent = idx + 1;
      }
    });
  }

  /* ── Session events ───────────────────── */

  onSessionCreated(sessionId, tempId) {
    const tile = this.tiles.get(tempId);
    if (!tile) return;

    tile.sessionId = sessionId;
    this.setTileStatus(tile, 'idle');
  }

  onEvent(sessionId, event) {
    const tile = this.findTileBySession(sessionId);
    if (!tile) return;
    tile.lastOutputTime = Date.now();
    tile.renderer.handleEvent(event);
  }

  onExit(sessionId) {
    const tile = this.findTileBySession(sessionId);
    if (!tile) return;

    if (tile.statusTimer) clearTimeout(tile.statusTimer);
    this.setTileStatus(tile, 'exited');
    tile.renderer.addBlock('error', { text: 'Session ended' });
  }

  onError(tempId, message) {
    const tile = this.tiles.get(tempId);
    if (!tile) return;

    this.setTileStatus(tile, 'exited');
    tile.renderer.addBlock('error', { text: message || 'Make sure "claude" is installed and in your PATH.' });
  }

  findTileBySession(sessionId) {
    for (const tile of this.tiles.values()) {
      if (tile.sessionId === sessionId) return tile;
    }
    return null;
  }

  /* ── Status ───────────────────────────── */

  setTileStatus(tile, status) {
    tile.status = status;

    // CSS classes
    tile.el.classList.remove(
      'status-connecting',
      'status-running',
      'status-needs-input',
      'status-idle',
      'status-exited'
    );
    tile.el.classList.add(`status-${status}`);

    // Badge
    const badge = tile.el.querySelector('.tile-status-badge');
    badge.className = `tile-status-badge ${status}`;

    const labels = {
      connecting: 'connecting',
      running: 'running',
      'needs-input': 'needs input',
      idle: 'idle',
      exited: 'exited',
    };
    badge.textContent = labels[status] || status;

    // Update footer indicator
    this.updateIndicator(tile);

    // Page title notification
    this.updatePageTitle();
  }

  updatePageTitle() {
    let needsInput = 0;
    for (const tile of this.tiles.values()) {
      if (tile.status === 'needs-input') needsInput++;
    }
    if (needsInput > 0) {
      document.title = `(${needsInput}) Claude Dashboard`;
    } else {
      document.title = 'Claude Dashboard';
    }
  }

  /* ── Layout ───────────────────────────── */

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
  }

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
    // Include one extra row/col for expansion
    const maxDisplayRows = Math.max(this.gridRows, 1) + 1;
    const maxDisplayCols = Math.max(this.gridCols, 1) + 1;

    for (let r = 1; r <= maxDisplayRows; r++) {
      for (let c = 1; c <= maxDisplayCols; c++) {
        if (!occupied.has(`${r},${c}`)) {
          const emptyCell = document.createElement('div');
          const isExpansionZone = r > this.gridRows || c > this.gridCols;
          emptyCell.className = 'empty-cell' + (isExpansionZone ? ' expand-zone' : '');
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

          // ── Drop tile onto empty cell to move it ──
          emptyCell.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            emptyCell.classList.add('drag-over');
          });

          emptyCell.addEventListener('dragleave', (e) => {
            if (!emptyCell.contains(e.relatedTarget)) {
              emptyCell.classList.remove('drag-over');
            }
          });

          emptyCell.addEventListener('drop', (e) => {
            e.preventDefault();
            emptyCell.classList.remove('drag-over');
            const draggedId = e.dataTransfer.getData('text/plain');
            if (draggedId) {
              this.moveTileToCell(draggedId, r, c);
            }
          });

          this.gridEl.appendChild(emptyCell);
        }
      }
    }
  }

  moveTileToCell(tileId, row, col) {
    const tile = this.tiles.get(tileId);
    if (!tile) return;

    // Move tile to new position
    tile.gridRow = row;
    tile.gridCol = col;

    // Reset span if moving to a single cell
    // (user can expand again if needed)
    tile.rowSpan = 1;
    tile.colSpan = 1;

    this.updateLayout();
    this.saveLayout();
    this.setActive(tileId);
  }

  applyGridSizes() {
    // Main grid tracks
    const colTemplate = this.colSizes.map(s => `${s}fr`).join(' ');
    const rowTemplate = this.rowSizes.map(s => `${s}fr`).join(' ');

    // Add expansion zone (smaller track for dropping into new row/col)
    const expandSize = 'minmax(24px, 0.15fr)';
    this.gridEl.style.gridTemplateColumns = colTemplate + ' ' + expandSize;
    this.gridEl.style.gridTemplateRows = rowTemplate + ' ' + expandSize;
  }

  createResizeHandles() {
    // Remove existing handles
    document.querySelectorAll('.resize-handle').forEach(h => h.remove());

    // Don't create handles if only 1 tile or not initialized
    if (!this.gridCols || !this.gridRows || (this.gridCols === 1 && this.gridRows === 1)) {
      return;
    }

    const gridRect = this.gridEl.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--grid-gap')) || 6;

    // Calculate column positions - account for grid's left offset
    const totalColFr = this.colSizes.reduce((a, b) => a + b, 0);
    const availableWidth = gridRect.width - gap * 2 - gap * (this.gridCols - 1);
    let colX = gridRect.left + gap;

    for (let i = 0; i < this.gridCols - 1; i++) {
      colX += (this.colSizes[i] / totalColFr) * availableWidth;

      const handle = document.createElement('div');
      handle.className = 'resize-handle resize-handle-col';
      handle.style.left = `${colX}px`;
      handle.style.top = `${gridRect.top}px`;
      handle.style.height = `${gridRect.height}px`;
      handle.dataset.colIndex = i;

      this.setupColResizeHandle(handle, i);
      document.body.appendChild(handle);

      colX += gap;
    }

    // Calculate row positions - account for grid's top offset
    const totalRowFr = this.rowSizes.reduce((a, b) => a + b, 0);
    const availableHeight = gridRect.height - gap * 2 - gap * (this.gridRows - 1);
    let rowY = gridRect.top + gap;

    for (let i = 0; i < this.gridRows - 1; i++) {
      rowY += (this.rowSizes[i] / totalRowFr) * availableHeight;

      const handle = document.createElement('div');
      handle.className = 'resize-handle resize-handle-row';
      handle.style.top = `${rowY}px`;
      handle.style.left = `${gridRect.left + gap}px`;
      handle.style.width = `${gridRect.width - gap * 2}px`;
      handle.dataset.rowIndex = i;

      this.setupRowResizeHandle(handle, i);
      document.body.appendChild(handle);

      rowY += gap;
    }
  }

  setupColResizeHandle(handle, colIndex) {
    let startX, startSizes, rafId, lastDelta;

    const onMouseMove = (e) => {
      e.preventDefault();
      const delta = e.clientX - startX;

      // Skip if delta hasn't changed enough (reduces jitter)
      if (lastDelta !== undefined && Math.abs(delta - lastDelta) < 2) return;
      lastDelta = delta;

      // Throttle updates with requestAnimationFrame
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;

        const gridRect = this.gridEl.getBoundingClientRect();
        const gap = 6;
        const availableWidth = gridRect.width - gap * 2 - gap * (this.gridCols - 1);

        const leftSize = startSizes[colIndex] || 1;
        const rightSize = startSizes[colIndex + 1] || 1;
        const totalSize = leftSize + rightSize;

        // Convert pixel delta to fr units
        const deltaFr = (delta / availableWidth) * totalSize;

        const newLeft = Math.max(0.15, Math.min(totalSize - 0.15, leftSize + deltaFr));
        const newRight = totalSize - newLeft;

        this.colSizes[colIndex] = newLeft;
        if (colIndex + 1 < this.colSizes.length) {
          this.colSizes[colIndex + 1] = newRight;
        }

        this.applyGridSizes();
      });
    };

    const onMouseUp = () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.body.classList.remove('resizing-col');
      handle.classList.remove('active');
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      this.createResizeHandles();
      this.saveLayout();
    };

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      startX = e.clientX;
      startSizes = [...this.colSizes];
      lastDelta = undefined;
      document.body.classList.add('resizing-col');
      handle.classList.add('active');
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  setupRowResizeHandle(handle, rowIndex) {
    let startY, startSizes, rafId, lastDelta;

    const onMouseMove = (e) => {
      e.preventDefault();
      const delta = e.clientY - startY;

      // Skip if delta hasn't changed enough
      if (lastDelta !== undefined && Math.abs(delta - lastDelta) < 2) return;
      lastDelta = delta;

      // Throttle with requestAnimationFrame
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;

        const gridRect = this.gridEl.getBoundingClientRect();
        const gap = 6;
        const availableHeight = gridRect.height - gap * 2 - gap * (this.gridRows - 1);

        const topSize = startSizes[rowIndex] || 1;
        const bottomSize = startSizes[rowIndex + 1] || 1;
        const totalSize = topSize + bottomSize;

        const deltaFr = (delta / availableHeight) * totalSize;

        const newTop = Math.max(0.15, Math.min(totalSize - 0.15, topSize + deltaFr));
        const newBottom = totalSize - newTop;

        this.rowSizes[rowIndex] = newTop;
        if (rowIndex + 1 < this.rowSizes.length) {
          this.rowSizes[rowIndex + 1] = newBottom;
        }

        this.applyGridSizes();
      });
    };

    const onMouseUp = () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.body.classList.remove('resizing-row');
      handle.classList.remove('active');
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      this.createResizeHandles();
      this.saveLayout();
    };

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      startY = e.clientY;
      startSizes = [...this.rowSizes];
      lastDelta = undefined;
      document.body.classList.add('resizing-row');
      handle.classList.add('active');
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  updateSessionCount() {
    const count = this.tileOrder.length;
    this.sessionCountEl.textContent = `${count} session${count !== 1 ? 's' : ''}`;
  }

  /* ── Footer indicators ──────────────────── */

  createIndicator(tile) {
    const indicator = document.createElement('div');
    indicator.className = 'agent-indicator connecting';
    indicator.dataset.tileId = tile.id;
    indicator.innerHTML = `
      <span class="indicator-num">${tile.num}</span>
      <div class="indicator-bar">
        <div class="indicator-progress"></div>
      </div>
    `;

    // Click to focus that tile
    indicator.addEventListener('click', () => {
      this.setActive(tile.id);
    });

    this.indicatorsEl.appendChild(indicator);
    tile.indicatorEl = indicator;
  }

  updateIndicator(tile) {
    if (!tile.indicatorEl) return;

    const indicator = tile.indicatorEl;
    indicator.className = `agent-indicator ${tile.status}`;
  }

  removeIndicator(tile) {
    if (tile.indicatorEl) {
      tile.indicatorEl.remove();
      tile.indicatorEl = null;
    }
  }

  /* ── Keyboard shortcuts ───────────────── */
  // In Electron, Cmd shortcuts are handled by the native menu (main.js).
  // This handler is a fallback for browser mode (Alt key) and
  // catches anything the menu doesn't cover.

  bindKeyboard() {
    // ── Long-press Shift (2s) to toggle mic ──
    let shiftTimer = null;
    let shiftPure = false; // true if no other key pressed while Shift held

    document.addEventListener('keydown', (e) => {
      // Track Shift long-press
      if (e.key === 'Shift' && !e.repeat) {
        shiftPure = true;
        shiftTimer = setTimeout(() => {
          if (shiftPure) {
            // 1 second hold — toggle mic
            if (this.isListening) {
              this.stopListening();
            } else {
              this.startListening();
            }
          }
          shiftTimer = null;
        }, 1000);
        return;
      }

      // Any other key while Shift is held — it's a modifier, not a long-press
      if (e.shiftKey && e.key !== 'Shift') {
        shiftPure = false;
        if (shiftTimer) { clearTimeout(shiftTimer); shiftTimer = null; }
      }

      const mod = e.metaKey || e.ctrlKey;

      // Tab / Shift+Tab: cycle between tiles
      // Cycle between tiles
      if (e.key === 'Tab' && !mod && !e.altKey && this.tileOrder.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        this.cycleActive(e.shiftKey ? -1 : 1);
        return;
      }

      // Cmd+N / Cmd+W / Cmd+] / Cmd+[ / Cmd+1-9
      // Handled by Electron menu in app mode.
      // In browser fallback mode, use Alt key:
      if (e.altKey) {
        switch (e.key) {
          case 'n':
            e.preventDefault();
            e.stopPropagation();
            this.createTile();
            return;
          case 'w':
            e.preventDefault();
            e.stopPropagation();
            if (this.activeTileId) this.closeTile(this.activeTileId);
            return;
          case ']':
            e.preventDefault();
            e.stopPropagation();
            this.cycleActive(1);
            return;
          case '[':
            e.preventDefault();
            e.stopPropagation();
            this.cycleActive(-1);
            return;
        }
        if (e.key >= '1' && e.key <= '9') {
          e.preventDefault();
          e.stopPropagation();
          const idx = parseInt(e.key) - 1;
          if (idx < this.tileOrder.length) this.setActive(this.tileOrder[idx]);
          return;
        }
      }
    }, true);

    document.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') {
        shiftPure = false;
        if (shiftTimer) { clearTimeout(shiftTimer); shiftTimer = null; }
      }
    }, true);
  }

  cycleActive(direction) {
    if (this.tileOrder.length === 0) return;

    const currentIdx = this.activeTileId
      ? this.tileOrder.indexOf(this.activeTileId)
      : -1;

    let nextIdx = currentIdx + direction;
    if (nextIdx >= this.tileOrder.length) nextIdx = 0;
    if (nextIdx < 0) nextIdx = this.tileOrder.length - 1;

    this.setActive(this.tileOrder[nextIdx]);
  }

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

  loadLayout() {
    try {
      const data = localStorage.getItem('claude-dashboard-layout');
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  }

  /* ── Voice input ──────────────────────── */

  setupVoiceInput() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      // Hide mic button if not supported
      document.getElementById('mic-btn').style.display = 'none';
      return;
    }

    this.recognition = new SpeechRecognition();
    this.recognition.continuous = true;
    this.recognition.interimResults = true;
    this.recognition.lang = 'en-US';
    this.isListening = false;

    const micBtn = document.getElementById('mic-btn');
    const toast = document.getElementById('transcript-toast');
    const toastText = toast.querySelector('.toast-text');
    let finalTranscript = '';

    micBtn.addEventListener('click', () => {
      if (this.isListening) {
        this.stopListening();
      } else {
        this.startListening();
      }
    });

    this.recognition.onresult = (event) => {
      let interim = '';
      finalTranscript = '';

      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalTranscript += result[0].transcript;
        } else {
          interim += result[0].transcript;
        }
      }

      // Show live transcript in toast
      toastText.textContent = finalTranscript + (interim ? interim : '');
      toast.classList.add('visible');
    };

    this.recognition.onend = () => {
      // Send final transcript to active tile
      if (finalTranscript.trim() && this.activeTileId) {
        const tile = this.tiles.get(this.activeTileId);
        if (tile) {
          this.sendToTile(tile, finalTranscript.trim());
        }
      }

      this.isListening = false;
      micBtn.classList.remove('listening');
      toast.querySelector('.toast-label').textContent = 'sent';

      // Hide toast after a moment
      setTimeout(() => {
        toast.classList.remove('visible');
        toast.querySelector('.toast-label').textContent = 'listening';
        toastText.textContent = '';
      }, 1500);

      finalTranscript = '';
    };

    this.recognition.onerror = (event) => {
      console.warn('[voice] error:', event.error);
      this.isListening = false;
      micBtn.classList.remove('listening');
      toast.classList.remove('visible');
    };
  }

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

  stopListening() {
    if (!this.recognition) return;
    this.recognition.stop();
  }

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

    // Save on dropdown change
    const primarySelect = document.getElementById('primary-mic');
    const fallbackSelect = document.getElementById('fallback-mic');

    primarySelect.addEventListener('change', () => this.saveMicSettings());
    fallbackSelect.addEventListener('change', () => this.saveMicSettings());
  }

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

  saveMicSettings() {
    const primaryId = document.getElementById('primary-mic').value;
    const fallbackId = document.getElementById('fallback-mic').value;

    localStorage.setItem('claude-dashboard-mic', JSON.stringify({
      primaryId,
      fallbackId,
    }));

    console.log('[settings] saved mic settings:', { primaryId, fallbackId });
  }

  /* ── Chat helpers ──────────────────────── */

  sendToTile(tile, text) {
    if (!tile || tile.status === 'running') return;
    tile.messageHistory.push(text);
    tile.historyIndex = tile.messageHistory.length;
    if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'input', id: tile.sessionId, text }));
    }
    tile.renderer.addBlock('user', { text });
    this.setTileStatus(tile, 'running');
  }

  updateFilesStrip(tile, filesTouched) {
    const strip = tile.el.querySelector('.files-strip');
    if (!strip) return;
    strip.innerHTML = '';
    for (const [path, info] of filesTouched) {
      const pill = document.createElement('span');
      pill.className = `file-pill ${info.action}`;
      pill.textContent = path.split('/').pop();
      pill.title = path;
      if (info.blockId) {
        pill.addEventListener('click', () => {
          const block = document.getElementById(info.blockId);
          if (block) block.scrollIntoView({ behavior: 'smooth' });
        });
      }
      strip.appendChild(pill);
    }
  }

  /* ── Block search ────────────────────── */

  openTileSearch(tile) {
    const searchBar = tile.el.querySelector('.search-bar');
    const input = searchBar.querySelector('.search-input');
    const countEl = searchBar.querySelector('.search-count');
    const prevBtn = searchBar.querySelector('.search-prev');
    const nextBtn = searchBar.querySelector('.search-next');
    const closeBtn = searchBar.querySelector('.search-close');

    searchBar.style.display = 'flex';
    input.focus();
    input.select();

    let matches = [];
    let currentMatch = -1;

    const clearHighlights = () => {
      tile.blockContainer.querySelectorAll('mark.search-highlight').forEach(m => {
        const parent = m.parentNode;
        parent.replaceChild(document.createTextNode(m.textContent), m);
        parent.normalize();
      });
      matches = [];
      currentMatch = -1;
      countEl.textContent = '';
    };

    const doSearch = () => {
      clearHighlights();
      const query = input.value.trim();
      if (!query) return;

      const searchTargets = tile.blockContainer.querySelectorAll(
        '.block-content, .assistant-text, .code-content, .bash-command, .bash-output, .diff-content'
      );

      const walker = (node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = node.textContent;
          const lower = text.toLowerCase();
          const queryLower = query.toLowerCase();
          const idx = lower.indexOf(queryLower);
          if (idx === -1) return;

          const before = text.substring(0, idx);
          const match = text.substring(idx, idx + query.length);
          const after = text.substring(idx + query.length);

          const mark = document.createElement('mark');
          mark.className = 'search-highlight';
          mark.textContent = match;

          const frag = document.createDocumentFragment();
          if (before) frag.appendChild(document.createTextNode(before));
          frag.appendChild(mark);
          if (after) frag.appendChild(document.createTextNode(after));

          node.parentNode.replaceChild(frag, node);
          matches.push(mark);

          // Continue searching in the "after" text node
          if (after) walker(mark.nextSibling);
        } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== 'MARK') {
          // Copy childNodes to array to avoid mutation issues
          [...node.childNodes].forEach(walker);
        }
      };

      searchTargets.forEach(target => walker(target));

      if (matches.length > 0) {
        currentMatch = 0;
        matches[0].classList.add('current');
        matches[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
        countEl.textContent = `1 of ${matches.length}`;
      } else {
        countEl.textContent = '0 matches';
      }
    };

    const goToMatch = (dir) => {
      if (matches.length === 0) return;
      matches[currentMatch]?.classList.remove('current');
      currentMatch = (currentMatch + dir + matches.length) % matches.length;
      matches[currentMatch].classList.add('current');
      matches[currentMatch].scrollIntoView({ behavior: 'smooth', block: 'center' });
      countEl.textContent = `${currentMatch + 1} of ${matches.length}`;
    };

    const closeSearch = () => {
      clearHighlights();
      searchBar.style.display = 'none';
      // Remove listeners to avoid stacking
      input.removeEventListener('input', doSearch);
      input.removeEventListener('keydown', onKeydown);
      prevBtn.removeEventListener('click', onPrev);
      nextBtn.removeEventListener('click', onNext);
      closeBtn.removeEventListener('click', closeSearch);
    };

    const onPrev = () => goToMatch(-1);
    const onNext = () => goToMatch(1);
    const onKeydown = (e) => {
      if (e.key === 'Escape') { closeSearch(); return; }
      if (e.key === 'Enter') { e.preventDefault(); goToMatch(e.shiftKey ? -1 : 1); }
    };

    input.addEventListener('input', doSearch);
    input.addEventListener('keydown', onKeydown);
    prevBtn.addEventListener('click', onPrev);
    nextBtn.addEventListener('click', onNext);
    closeBtn.addEventListener('click', closeSearch);
  }
}

/* ── Boot ─────────────────────────────── */

document.addEventListener('DOMContentLoaded', () => {
  window.dashboard = new ClaudeDashboard();
});
