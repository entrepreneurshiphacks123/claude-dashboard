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

    // Reposition resize handles on window resize
    window.addEventListener('resize', () => {
      if (this.resizeTimeout) clearTimeout(this.resizeTimeout);
      this.resizeTimeout = setTimeout(() => {
        this.createResizeHandles();
        this.refitAllTerminals();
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
        tile.term.write('\r\n\x1b[90m[Connection lost — session ended]\x1b[0m\r\n');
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
      case 'output':
        this.onOutput(msg.id, msg.data);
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
      <div class="tile-body"></div>
    `;

    this.gridEl.appendChild(el);

    // Create xterm
    const bodyEl = el.querySelector('.tile-body');
    const term = new Terminal({
      theme: {
        background: '#0d1117',
        foreground: '#e6edf3',
        cursor: '#e6edf3',
        cursorAccent: '#0d1117',
        selectionBackground: 'rgba(56, 139, 253, 0.4)',
        black: '#484f58',
        red: '#ff7b72',
        green: '#3fb950',
        yellow: '#d29922',
        blue: '#58a6ff',
        magenta: '#bc8cff',
        cyan: '#39d2c0',
        white: '#b1bac4',
        brightBlack: '#6e7681',
        brightRed: '#ffa198',
        brightGreen: '#56d364',
        brightYellow: '#e3b341',
        brightBlue: '#79c0ff',
        brightMagenta: '#d2a8ff',
        brightCyan: '#56d4dd',
        brightWhite: '#f0f6fc',
      },
      fontFamily: '"SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 10000,
    });

    const fitAddon = new FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(bodyEl);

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

    // Resize observer — refit terminal when tile resizes
    const ro = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
          const dims = fitAddon.proposeDimensions();
          if (dims) {
            this.ws.send(JSON.stringify({
              type: 'resize',
              id: tile.sessionId,
              cols: dims.cols,
              rows: dims.rows,
            }));
          }
        }
      } catch (_) {}
    });
    ro.observe(bodyEl);
    tile.resizeObserver = ro;

    // Set active
    this.setActive(tileId);
    this.updateLayout();
    this.updateSessionCount();

    // Fit after layout settles
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        fitAddon.fit();

        // Now request session from server with correct dimensions
        if (this.ws.readyState === WebSocket.OPEN) {
          const dims = fitAddon.proposeDimensions();
          this.ws.send(JSON.stringify({
            type: 'create',
            tempId: tileId,
            cols: dims?.cols || 80,
            rows: dims?.rows || 24,
          }));
        }
      });
    });

    return tileId;
  }

  /* ── Tile events ──────────────────────── */

  setupTileEvents(tile) {
    const { el, term } = tile;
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

    // Terminal input → server
    term.onData((data) => {
      if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({
          type: 'input',
          id: tile.sessionId,
          data,
        }));
      }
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
    tile.term.dispose();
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
      tile.term.focus();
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

    // Refit terminals after reorder
    requestAnimationFrame(() => {
      for (const tile of this.tiles.values()) {
        try { tile.fitAddon.fit(); } catch (_) {}
      }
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
    this.setTileStatus(tile, 'running');
  }

  onOutput(sessionId, data) {
    const tile = this.findTileBySession(sessionId);
    if (!tile) return;

    tile.term.write(data);
    tile.lastOutputTime = Date.now();

    // Mark as running while actively receiving output
    if (tile.status !== 'running') {
      this.setTileStatus(tile, 'running');
    }

    // Debounced: if output stops for 2s, likely waiting for input
    if (tile.statusTimer) clearTimeout(tile.statusTimer);
    tile.statusTimer = setTimeout(() => {
      if (tile.status === 'running') {
        this.setTileStatus(tile, 'needs-input');
      }
    }, 2000);
  }

  onExit(sessionId) {
    const tile = this.findTileBySession(sessionId);
    if (!tile) return;

    if (tile.statusTimer) clearTimeout(tile.statusTimer);
    this.setTileStatus(tile, 'exited');
    tile.term.write('\r\n\x1b[90m[Session ended]\x1b[0m\r\n');
  }

  onError(tempId, message) {
    const tile = this.tiles.get(tempId);
    if (!tile) return;

    this.setTileStatus(tile, 'exited');
    tile.term.write(`\r\n\x1b[31mError: ${message}\x1b[0m\r\n`);
    tile.term.write('\x1b[90mMake sure "claude" is installed and in your PATH.\x1b[0m\r\n');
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

    // Refit terminals
    requestAnimationFrame(() => {
      for (const tile of this.tiles.values()) {
        try { tile.fitAddon.fit(); } catch (_) {}
      }
    });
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

  applyGridSizes() {
    const colTemplate = this.colSizes.map(s => `${s}fr`).join(' ');
    const rowTemplate = this.rowSizes.map(s => `${s}fr`).join(' ');
    this.gridEl.style.gridTemplateColumns = colTemplate;
    this.gridEl.style.gridTemplateRows = rowTemplate;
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

    // Calculate column positions
    const totalColFr = this.colSizes.reduce((a, b) => a + b, 0);
    const availableWidth = gridRect.width - gap * 2 - gap * (this.gridCols - 1);
    let colX = gap;

    for (let i = 0; i < this.gridCols - 1; i++) {
      colX += (this.colSizes[i] / totalColFr) * availableWidth;

      const handle = document.createElement('div');
      handle.className = 'resize-handle resize-handle-col';
      handle.style.left = `${colX}px`;
      handle.style.top = '38px'; // Below toolbar
      handle.style.height = `calc(100vh - 38px - 28px)`; // Account for footer
      handle.dataset.colIndex = i;

      this.setupColResizeHandle(handle, i);
      document.body.appendChild(handle);

      colX += gap;
    }

    // Calculate row positions
    const totalRowFr = this.rowSizes.reduce((a, b) => a + b, 0);
    const availableHeight = gridRect.height - gap * 2 - gap * (this.gridRows - 1);
    let rowY = 38 + gap; // Below toolbar

    for (let i = 0; i < this.gridRows - 1; i++) {
      rowY += (this.rowSizes[i] / totalRowFr) * availableHeight;

      const handle = document.createElement('div');
      handle.className = 'resize-handle resize-handle-row';
      handle.style.top = `${rowY}px`;
      handle.style.left = `${gap}px`;
      handle.style.width = `calc(100vw - ${gap * 2}px)`;
      handle.dataset.rowIndex = i;

      this.setupRowResizeHandle(handle, i);
      document.body.appendChild(handle);

      rowY += gap;
    }
  }

  setupColResizeHandle(handle, colIndex) {
    let startX, startSizes;

    const onMouseMove = (e) => {
      const delta = e.clientX - startX;
      const gridRect = this.gridEl.getBoundingClientRect();
      const gap = 6;
      const availableWidth = gridRect.width - gap * 2 - gap * (this.gridCols - 1);
      const frPerPx = (startSizes[colIndex] + startSizes[colIndex + 1]) /
        ((startSizes[colIndex] + startSizes[colIndex + 1]) / (startSizes[0] + startSizes[1]) * availableWidth / this.gridCols * 2);

      const deltaFr = (delta / availableWidth) * (startSizes[colIndex] + startSizes[colIndex + 1]);

      const newLeft = Math.max(0.2, startSizes[colIndex] + deltaFr);
      const newRight = Math.max(0.2, startSizes[colIndex + 1] - deltaFr);

      this.colSizes[colIndex] = newLeft;
      this.colSizes[colIndex + 1] = newRight;

      this.applyGridSizes();
      this.refitAllTerminals();
    };

    const onMouseUp = () => {
      document.body.classList.remove('resizing-col');
      handle.classList.remove('active');
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      this.createResizeHandles(); // Reposition handles
      this.saveLayout();
    };

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      startX = e.clientX;
      startSizes = [...this.colSizes];
      document.body.classList.add('resizing-col');
      handle.classList.add('active');
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  setupRowResizeHandle(handle, rowIndex) {
    let startY, startSizes;

    const onMouseMove = (e) => {
      const delta = e.clientY - startY;
      const gridRect = this.gridEl.getBoundingClientRect();
      const gap = 6;
      const availableHeight = gridRect.height - gap * 2 - gap * (this.gridRows - 1);

      const deltaFr = (delta / availableHeight) * (startSizes[rowIndex] + startSizes[rowIndex + 1]);

      const newTop = Math.max(0.2, startSizes[rowIndex] + deltaFr);
      const newBottom = Math.max(0.2, startSizes[rowIndex + 1] - deltaFr);

      this.rowSizes[rowIndex] = newTop;
      this.rowSizes[rowIndex + 1] = newBottom;

      this.applyGridSizes();
      this.refitAllTerminals();
    };

    const onMouseUp = () => {
      document.body.classList.remove('resizing-row');
      handle.classList.remove('active');
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      this.createResizeHandles(); // Reposition handles
      this.saveLayout();
    };

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      startY = e.clientY;
      startSizes = [...this.rowSizes];
      document.body.classList.add('resizing-row');
      handle.classList.add('active');
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  refitAllTerminals() {
    for (const tile of this.tiles.values()) {
      try { tile.fitAddon.fit(); } catch (_) {}
    }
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
      // Captured before xterm.js gets it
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
        if (tile && tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
          const text = finalTranscript.trim();
          // Type the text then press Enter
          this.ws.send(JSON.stringify({
            type: 'input',
            id: tile.sessionId,
            data: text + '\r',
          }));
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
}

/* ── Boot ─────────────────────────────── */

document.addEventListener('DOMContentLoaded', () => {
  window.dashboard = new ClaudeDashboard();
});
