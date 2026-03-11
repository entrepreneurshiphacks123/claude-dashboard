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

    // Neural cortex visualizer
    const visContainer = document.getElementById('vis-window');
    this.visualizer = (typeof NeuralVisualizer !== 'undefined' && visContainer)
      ? new NeuralVisualizer(visContainer) : null;

    this.gridEl = document.getElementById('grid');
    this.sessionCountEl = document.getElementById('session-count');
    this.indicatorsEl = document.getElementById('agent-indicators');

    this.connect();
    this.bindKeyboard();
    this.setupVisResize();
    this.restoreVisHeight();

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
      case 'permission_request':
        this.onPermissionRequest(msg);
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
        <button class="stop-btn" title="Stop (Esc)" style="display:none">&#9632;</button>
        <button class="send-btn" title="Send (Enter)">&uarr;</button>
      </div>
    `;

    this.gridEl.appendChild(el);

    // Create BlockRenderer
    const blockContainer = el.querySelector('.block-container');
    const renderer = new BlockRenderer(blockContainer, {
      onStatusChange: (status) => this.setTileStatus(tile, status),
      onFilesTouchedChange: (files) => this.updateFilesStrip(tile, files),
      onToolUse: (toolName, input) => {
        if (this.visualizer) this.visualizer.onToolUse(tileId, toolName, input);
      },
      onTextDelta: (length) => { if (this.visualizer) this.visualizer.onTextDelta(tileId, length); },
      onToolResult: (success, toolName, input) => {
        if (this.visualizer) this.visualizer.onToolResult(tileId, success, toolName, input);
      },
      onPermissionResponse: (requestId, decision) => {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({
            type: 'permission_response',
            requestId,
            decision,
          }));
        }
      },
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
      messageHistory: [],
      historyIndex: -1,
    };

    this.tiles.set(tileId, tile);
    this.tileOrder.push(tileId);

    // Create footer indicator
    this.createIndicator(tile);

    // Wire up events
    this.setupTileEvents(tile);

    // Wire chat input
    const textarea = tile.inputEl;
    const sendBtn = el.querySelector('.send-btn');

    const sendMessage = () => {
      const text = textarea.value.trim();
      if (!text) return;
      tile.messageHistory.push(text);
      tile.historyIndex = tile.messageHistory.length;
      if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'input', id: tile.sessionId, text }));
      }
      tile.renderer.addBlock('user', { text });
      textarea.value = '';
      textarea.style.height = 'auto';
      if (tile.status !== 'running') this.setTileStatus(tile, 'running');
    };

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && tile.status === 'running') {
        e.preventDefault();
        if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'interrupt', id: tile.sessionId }));
        }
        return;
      }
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

    const stopBtn = el.querySelector('.stop-btn');
    stopBtn.addEventListener('click', () => {
      if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'interrupt', id: tile.sessionId }));
      }
    });

    textarea.addEventListener('input', () => {
      textarea.style.height = 'auto';
      textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
    });

    // Set active
    this.setActive(tileId);
    this.updateLayout();
    this.updateSessionCount();

    // Add visualizer region + dismiss welcome
    if (this.visualizer) {
      this.visualizer.dismissWelcome();
      this.visualizer.addRegion(tileId);
    }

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
    if (tile.statusTimer) clearTimeout(tile.statusTimer);
    this.removeIndicator(tile);
    tile.el.remove();

    // Remove visualizer region
    if (this.visualizer) {
      this.visualizer.removeRegion(tileId);
    }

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

  onPermissionRequest(msg) {
    const tile = this.findTileBySession(msg.id);
    if (!tile) return;

    tile.renderer.handleEvent({
      type: 'permission_request',
      requestId: msg.requestId,
      toolName: msg.toolName,
      toolInput: msg.toolInput,
      message: msg.message,
    });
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
      'status-needs-permission',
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
      'needs-permission': 'permission',
      idle: 'idle',
      exited: 'exited',
    };
    badge.textContent = labels[status] || status;

    // Toggle stop button visibility
    const stopBtn = tile.el.querySelector('.stop-btn');
    const sendBtn = tile.el.querySelector('.send-btn');
    if (stopBtn && sendBtn) {
      if (status === 'running') {
        stopBtn.style.display = '';
      } else {
        stopBtn.style.display = 'none';
      }
    }

    // Update footer indicator
    this.updateIndicator(tile);

    // Update visualizer
    if (this.visualizer) {
      this.visualizer.setRegionState(tile.id, status);
    }

    // Page title notification
    this.updatePageTitle();
  }

  updatePageTitle() {
    let needsInput = 0;
    let needsPermission = 0;
    for (const tile of this.tiles.values()) {
      if (tile.status === 'needs-input') needsInput++;
      if (tile.status === 'needs-permission') needsPermission++;
    }
    const total = needsInput + needsPermission;
    if (total > 0) {
      document.title = `(${total}) Claude Dashboard`;
    } else {
      document.title = 'Claude Dashboard';
    }
  }

  /* ── Layout ───────────────────────────── */

  updateLayout() {
    // Tiles auto-flow via CSS grid — just save order
    this.saveLayout();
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
    document.addEventListener('keydown', (e) => {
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
          case 'v':
            e.preventDefault();
            e.stopPropagation();
            if (this.visualizer) {
              const modes = ['eeg', 'wave', 'pulse'];
              const cur = modes.indexOf(this.visualizer.waveMode);
              this.visualizer.setWaveMode(modes[(cur + 1) % modes.length]);
            }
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

  saveLayout() {
    const layout = { tileOrder: [...this.tileOrder] };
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

  /* ── Visualizer resize handle ────────────── */

  setupVisResize() {
    const handle = document.getElementById('vis-resize-handle');
    const visWindow = document.getElementById('vis-window');
    if (!handle || !visWindow) return;

    let startY = 0;
    let startH = 0;

    const onMouseMove = (e) => {
      const newH = Math.max(120, Math.min(400, startH + (e.clientY - startY)));
      visWindow.style.height = newH + 'px';
      if (this.visualizer) this.visualizer._onResize();
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      localStorage.setItem('vis-window-height', visWindow.style.height);
    };

    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      startY = e.clientY;
      startH = visWindow.offsetHeight;
      document.body.style.cursor = 'ns-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  restoreVisHeight() {
    const saved = localStorage.getItem('vis-window-height');
    if (saved) {
      const visWindow = document.getElementById('vis-window');
      if (visWindow) {
        visWindow.style.height = saved;
        if (this.visualizer) this.visualizer._onResize();
      }
    }
  }

  /* ── Chat helpers ──────────────────────── */

  sendToTile(tile, text) {
    if (!tile) return;
    tile.messageHistory.push(text);
    tile.historyIndex = tile.messageHistory.length;
    if (tile.sessionId && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'input', id: tile.sessionId, text }));
    }
    tile.renderer.addBlock('user', { text });
    if (tile.status !== 'running') this.setTileStatus(tile, 'running');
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
