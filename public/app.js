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

    this.connect();
    this.bindKeyboard();
    this.setupVoiceInput();

    // "+" button in toolbar
    document.getElementById('new-session-btn').addEventListener('click', () => {
      this.createTile();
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
    };

    this.tiles.set(tileId, tile);
    this.tileOrder.push(tileId);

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

    if (count <= 1) {
      this.gridEl.style.gridTemplateColumns = '1fr';
      this.gridEl.style.gridTemplateRows = '1fr';
    } else if (count === 2) {
      this.gridEl.style.gridTemplateColumns = '1fr 1fr';
      this.gridEl.style.gridTemplateRows = '1fr';
    } else if (count <= 4) {
      this.gridEl.style.gridTemplateColumns = '1fr 1fr';
      this.gridEl.style.gridTemplateRows = '1fr 1fr';
    } else if (count <= 6) {
      this.gridEl.style.gridTemplateColumns = '1fr 1fr 1fr';
      this.gridEl.style.gridTemplateRows = '1fr 1fr';
    } else if (count <= 9) {
      this.gridEl.style.gridTemplateColumns = '1fr 1fr 1fr';
      this.gridEl.style.gridTemplateRows = '1fr 1fr 1fr';
    } else {
      // 4 columns for 10+
      this.gridEl.style.gridTemplateColumns = 'repeat(4, 1fr)';
      const rows = Math.ceil(count / 4);
      this.gridEl.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    }

    // Refit all terminals after layout change
    requestAnimationFrame(() => {
      for (const tile of this.tiles.values()) {
        try { tile.fitAddon.fit(); } catch (_) {}
      }
    });
  }

  updateSessionCount() {
    const count = this.tileOrder.length;
    this.sessionCountEl.textContent = `${count} session${count !== 1 ? 's' : ''}`;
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
            // 2 second hold — toggle mic
            if (this.isListening) {
              this.stopListening();
            } else {
              this.startListening();
            }
          }
          shiftTimer = null;
        }, 2000);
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

  startListening() {
    if (!this.recognition || !this.activeTileId) return;

    this.isListening = true;
    document.getElementById('mic-btn').classList.add('listening');

    const toast = document.getElementById('transcript-toast');
    toast.querySelector('.toast-text').textContent = '';
    toast.querySelector('.toast-label').textContent = 'listening';
    toast.classList.add('visible');

    this.recognition.start();
  }

  stopListening() {
    if (!this.recognition) return;
    this.recognition.stop();
  }
}

/* ── Boot ─────────────────────────────── */

document.addEventListener('DOMContentLoaded', () => {
  window.dashboard = new ClaudeDashboard();
});
