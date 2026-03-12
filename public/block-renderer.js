/* ──────────────────────────────────────────
   Block Renderer — Renders JSON stream events as HTML blocks
   ────────────────────────────────────────── */

class BlockRenderer {
  constructor(container, options = {}) {
    this.container = container;
    this.blocks = [];
    this.currentAssistantBlock = null;
    this.currentToolUse = null;
    this.filesTouched = new Map();
    this.onStatusChange = options.onStatusChange || (() => {});
    this.onFilesTouchedChange = options.onFilesTouchedChange || (() => {});
    this.onToolUse = options.onToolUse || (() => {});
    this.onTextDelta = options.onTextDelta || (() => {});
    this.onToolResult = options.onToolResult || (() => {});
    this.onPermissionResponse = options.onPermissionResponse || (() => {});
    this.autoScroll = true;
    this.pendingToolUses = new Map(); // tool_use_id → {name, id, input, blockEl}
    this.streamBuffer = '';
  }

  /* ── Event dispatcher ─────────────────── */

  handleEvent(event) {
    switch (event.type) {
      case 'system':
        this.handleSystem(event);
        break;
      case 'stream_event':
        this.handleStreamEvent(event);
        break;
      case 'assistant':
        this.handleAssistant(event);
        break;
      case 'user':
        this.handleUser(event);
        break;
      case 'tool_progress':
        this.handleToolProgress(event);
        break;
      case 'tool_use_summary':
        this.handleToolUseSummary(event);
        break;
      case 'permission_request':
        this.handlePermissionRequest(event);
        break;
      case 'result':
        this.handleResult(event);
        break;
    }
  }

  /* ── System events ───────────────────── */

  handleSystem(event) {
    if (event.subtype === 'init') {
      this.sessionId = event.session_id;
      this.model = event.model;
      this.onStatusChange('running');
    }
  }

  /* ── Stream events (partial messages) ── */

  handleStreamEvent(event) {
    const raw = event.event;
    if (!raw) return;

    switch (raw.type) {
      case 'content_block_start': {
        const block = raw.content_block;
        if (block.type === 'text') {
          this.currentAssistantBlock = this.addBlock('assistant', { text: '' });
          this.streamBuffer = '';
          this.onStatusChange('running');
        } else if (block.type === 'tool_use') {
          this.currentToolUse = {
            id: block.id,
            name: block.name,
            inputJson: '',
          };
        }
        break;
      }

      case 'content_block_delta': {
        const delta = raw.delta;
        if (delta.type === 'text_delta' && this.currentAssistantBlock) {
          this.streamBuffer += delta.text;
          this.updateAssistantBlock(this.currentAssistantBlock, this.streamBuffer);
          this.onTextDelta(delta.text.length);
        } else if (delta.type === 'input_json_delta' && this.currentToolUse) {
          this.currentToolUse.inputJson += delta.partial_json;
        }
        break;
      }

      case 'content_block_stop': {
        if (this.currentToolUse) {
          let input = {};
          try { input = JSON.parse(this.currentToolUse.inputJson); } catch (_) {}
          this.renderToolUse(this.currentToolUse.name, this.currentToolUse.id, input);
          this.currentToolUse = null;
        }
        if (this.currentAssistantBlock) {
          this.finalizeAssistantBlock(this.currentAssistantBlock, this.streamBuffer);
          this.currentAssistantBlock = null;
          this.streamBuffer = '';
        }
        break;
      }

      case 'message_delta': {
        if (raw.delta?.stop_reason === 'end_turn') {
          this.onStatusChange('needs-input');
        }
        break;
      }
    }
  }

  /* ── Complete assistant message ────────── */

  handleAssistant(event) {
    // Complete assistant message — content blocks are already rendered
    // via stream events. This is a confirmation/finalization event.
    // Tool results flow through handleUser → renderToolResultFromUser.
  }

  /* ── User message ─────────────────────── */

  handleUser(event) {
    if (event.isSynthetic) return;

    const msg = event.message;

    // Detect tool result content blocks (SDK sends these as user-role messages)
    if (Array.isArray(msg.content)) {
      const hasToolResult = msg.content.some(b => b.type === 'tool_result');
      if (hasToolResult) {
        // Route each tool_result to the proper renderer
        for (const block of msg.content) {
          if (block.type === 'tool_result') {
            this.renderToolResultFromUser({
              tool_use_result: block.content,
              tool_use_id: block.tool_use_id,
              is_error: block.is_error,
            });
          }
        }
        return; // Don't render as user message
      }
    }

    // Check for legacy tool_use_result property
    if (event.tool_use_result !== undefined) {
      this.renderToolResultFromUser(event);
      return;
    }

    // Extract actual user text
    let text = '';
    if (typeof msg.content === 'string') {
      text = msg.content;
    } else if (Array.isArray(msg.content)) {
      text = msg.content
        .filter(b => b.type === 'text')
        .map(b => b.text)
        .join('\n');
    }

    if (text) {
      this.addBlock('user', { text });
    }
  }

  /* ── Tool progress ────────────────────── */

  handleToolProgress(event) {
    this.updateProgress(event.tool_name, event.elapsed_time_seconds);
  }

  handleToolUseSummary(event) {
    // Update summary on existing tool block if present
  }

  /* ── Result ───────────────────────────── */

  handleResult(event) {
    if (event.subtype === 'success') {
      this.onStatusChange('idle');
    } else {
      this.onStatusChange('exited');
      this.addBlock('error', { text: event.errors?.join('\n') || 'Session ended with error' });
    }
  }

  /* ── Permission request ──────────────── */

  handlePermissionRequest(event) {
    const block = this.addBlock('permission', {
      requestId: event.requestId,
      toolName: event.toolName,
      toolInput: event.toolInput,
      message: event.message,
      planContent: event.planContent || null,
      planFilePath: event.planFilePath || null,
    });
    this.onStatusChange('needs-permission');
  }

  /* ── Block creation ───────────────────── */

  addBlock(type, data) {
    const blockId = `block-${this.blocks.length}`;
    const el = document.createElement('div');
    el.className = `block block-${type}`;
    el.id = blockId;
    el.dataset.timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (data.toolUseId) el.dataset.toolUseId = data.toolUseId;

    this.blocks.push({ id: blockId, type, data, el });
    this.container.appendChild(el);

    this.renderBlock(el, type, data);
    this.scrollToBottom();

    return { id: blockId, el, data };
  }

  renderBlock(el, type, data) {
    switch (type) {
      case 'user':
        el.innerHTML = `
          <div class="block-header">
            <span class="block-label">You</span>
            <span class="block-timestamp">${el.dataset.timestamp}</span>
          </div>
          <div class="block-content">${this.escapeHtml(data.text)}</div>
        `;
        break;

      case 'assistant':
        el.innerHTML = `
          <div class="block-header">
            <span class="block-label">Claude</span>
            <button class="copy-btn" title="Copy">📋</button>
            <span class="block-timestamp">${el.dataset.timestamp}</span>
          </div>
          <div class="block-content assistant-text"></div>
        `;
        this.setupRichCopyButton(el);
        break;

      case 'code':
        this.renderCodeBlock(el, data);
        break;

      case 'file-read':
        this.renderFileReadBlock(el, data);
        break;

      case 'file-edit':
        this.renderFileEditBlock(el, data);
        break;

      case 'bash':
        this.renderBashBlock(el, data);
        break;

      case 'grep':
        this.renderGrepBlock(el, data);
        break;

      case 'progress':
        el.innerHTML = `
          <span class="progress-spinner">⟳</span>
          <span class="progress-text">${this.escapeHtml(data.text)}</span>
          <span class="progress-time">${data.elapsed ? `(${data.elapsed.toFixed(1)}s)` : ''}</span>
        `;
        break;

      case 'permission':
        this.renderPermissionBlock(el, data);
        break;

      case 'error':
        el.innerHTML = `
          <div class="block-header"><span class="block-label error-label">Error</span></div>
          <div class="block-content error-text">${this.escapeHtml(data.text)}</div>
        `;
        break;
    }
  }

  /* ── Specific block renderers ────────── */

  renderCodeBlock(el, data) {
    const lang = data.language || '';
    const lines = data.code.split('\n');

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">${lang || 'code'}</span>
        <span class="block-meta">(${lines.length} lines)</span>
        <button class="copy-btn" title="Copy code">📋</button>
        <button class="collapse-btn" title="Expand">▶</button>
      </div>
      <div class="block-body-collapsible"></div>
    `;

    el.classList.add('compact');
    this.setupCopyButton(el, () => data.code);

    let loaded = false;
    this.setupCompactToggle(el, () => {
      if (!loaded) {
        const highlighted = lang
          ? hljs.highlight(data.code, { language: lang, ignoreIllegals: true }).value
          : hljs.highlightAuto(data.code).value;
        const lineNums = lines.map((_, i) => `<span class="line-num">${i + 1}</span>`).join('\n');
        el.querySelector('.block-body-collapsible').innerHTML = `
          <div class="code-wrapper">
            <pre class="line-numbers">${lineNums}</pre>
            <pre class="code-content"><code class="hljs">${highlighted}</code></pre>
          </div>
        `;
        loaded = true;
      }
    });
  }

  renderFileReadBlock(el, data) {
    const lineCount = data.content.split('\n').length;
    const shortPath = data.path.split('/').pop();

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label" title="${this.escapeHtml(data.path)}">Read: ${this.escapeHtml(shortPath)}</span>
        <span class="block-meta">(${lineCount} lines)</span>
        <button class="copy-btn" title="Copy file content">📋</button>
        <button class="collapse-btn" title="Expand">▶</button>
      </div>
      <div class="block-body-collapsible"></div>
    `;

    el.classList.add('compact');
    this.setupCopyButton(el, () => data.content);
    this.trackFile(data.path, 'read', el.id);

    let loaded = false;
    this.setupCompactToggle(el, () => {
      if (!loaded) {
        const lang = this.detectLanguage(data.path);
        const highlighted = lang
          ? hljs.highlight(data.content, { language: lang, ignoreIllegals: true }).value
          : this.escapeHtml(data.content);
        el.querySelector('.block-body-collapsible').innerHTML = `
          <div class="code-wrapper">
            <pre class="code-content"><code class="hljs">${highlighted}</code></pre>
          </div>
        `;
        el.querySelector('.block-label').textContent = `Read: ${data.path}`;
        loaded = true;
      }
    }, () => {
      el.querySelector('.block-label').textContent = `Read: ${shortPath}`;
    });
  }

  renderFileEditBlock(el, data) {
    const diffHtml = this.renderDiff(data.old_string || '', data.new_string || '');

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">Edit: ${this.escapeHtml(data.path)}</span>
        <button class="copy-btn" title="Copy new content">📋</button>
      </div>
      <div class="diff-content">${diffHtml}</div>
    `;

    this.setupCopyButton(el, () => data.new_string || '');
    this.trackFile(data.path, 'edit', el.id);
  }

  renderBashBlock(el, data) {
    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">Bash</span>
        <button class="copy-btn" title="Copy command">📋</button>
      </div>
      <div class="bash-command">$ ${this.escapeHtml(data.command)}</div>
      <div class="bash-output-container">
        <div class="bash-output"></div>
      </div>
    `;
    this.setupCopyButton(el, () => data.command);
  }

  renderGrepBlock(el, data) {
    el.innerHTML = `
      <div class="block-header">
        <span class="block-label">Grep: "${this.escapeHtml(data.pattern)}"</span>
        <button class="copy-btn" title="Copy results">📋</button>
        <button class="collapse-btn" title="Expand">▶</button>
      </div>
      <div class="block-body-collapsible">
        <div class="code-wrapper">
          <pre class="code-content"><code>${this.escapeHtml(data.content || '')}</code></pre>
        </div>
      </div>
    `;
    el.classList.add('compact');
    this.setupCopyButton(el, () => data.content || '');
    this.setupCompactToggle(el);
  }

  renderPermissionBlock(el, data) {
    // Route ExitPlanMode to dedicated plan approval block
    if (data.toolName === 'ExitPlanMode') {
      return this.renderPlanApprovalBlock(el, data);
    }

    let detail = '';
    if (data.toolName === 'Bash' && data.toolInput?.command) {
      detail = `<div class="permission-command">$ ${this.escapeHtml(data.toolInput.command)}</div>`;
    } else if (data.toolInput?.file_path) {
      detail = `<div class="permission-path">${this.escapeHtml(data.toolInput.file_path)}</div>`;
    }

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label permission-label">\u{1F6E1} Permission Required</span>
        <span class="block-timestamp">${el.dataset.timestamp}</span>
      </div>
      <div class="permission-body">
        <div class="permission-tool">${this.escapeHtml(data.toolName)}</div>
        ${detail}
        ${data.message ? `<div class="permission-message">${this.escapeHtml(data.message)}</div>` : ''}
        <div class="permission-actions">
          <button class="permission-btn permission-allow">Allow</button>
          <button class="permission-btn permission-deny">Deny</button>
        </div>
      </div>
    `;

    el.dataset.requestId = data.requestId;

    el.querySelector('.permission-allow').addEventListener('click', () => {
      this.resolvePermission(el, data.requestId, 'allow');
    });

    el.querySelector('.permission-deny').addEventListener('click', () => {
      this.resolvePermission(el, data.requestId, 'deny');
    });
  }

  renderPlanApprovalBlock(el, data) {
    el.classList.add('block-plan-approval');

    // Render plan markdown content
    let planHtml = '';
    if (data.planContent) {
      const rawHtml = marked.parse(data.planContent);
      planHtml = DOMPurify.sanitize(rawHtml);
    } else {
      planHtml = '<p style="color: var(--text-dim);">No plan content available.</p>';
    }

    const shortPath = data.planFilePath ? data.planFilePath.split('/').pop() : '';

    el.innerHTML = `
      <div class="block-header">
        <span class="block-label plan-label">Plan Approval</span>
        ${shortPath ? `<span class="block-meta">${this.escapeHtml(shortPath)}</span>` : ''}
        <span class="block-timestamp">${el.dataset.timestamp}</span>
      </div>
      <div class="plan-body">
        <div class="plan-content">${planHtml}</div>
        <div class="plan-feedback-section">
          <textarea class="plan-feedback" placeholder="Optional feedback..." rows="2"></textarea>
        </div>
        <div class="plan-actions">
          <button class="plan-btn plan-approve">Approve Plan</button>
          <button class="plan-btn plan-reject">Reject Plan</button>
        </div>
      </div>
    `;

    el.dataset.requestId = data.requestId;

    // Highlight code blocks in rendered plan
    el.querySelectorAll('.plan-content pre code').forEach(block => hljs.highlightElement(block));

    el.querySelector('.plan-approve').addEventListener('click', () => {
      this.resolvePlanPermission(el, data.requestId, 'allow');
    });

    el.querySelector('.plan-reject').addEventListener('click', () => {
      this.resolvePlanPermission(el, data.requestId, 'deny');
    });
  }

  resolvePlanPermission(el, requestId, decision) {
    if (el.classList.contains('permission-resolved-block')) return;

    const actions = el.querySelector('.plan-actions');
    const feedback = el.querySelector('.plan-feedback')?.value?.trim() || '';
    const allowed = decision === 'allow';

    actions.innerHTML = `<span class="permission-resolved ${decision}">${allowed ? 'Approved' : 'Rejected'}${feedback ? ' (with feedback)' : ''}</span>`;
    el.classList.add('permission-resolved-block');
    el.classList.add(allowed ? 'plan-approved' : 'plan-rejected');

    // Hide feedback textarea after resolution
    const feedbackSection = el.querySelector('.plan-feedback-section');
    if (feedbackSection) feedbackSection.style.display = 'none';

    this.onPermissionResponse(requestId, decision);
    this.onStatusChange('running');
  }

  resolvePermission(el, requestId, decision) {
    // Double-click guard
    if (el.classList.contains('permission-resolved-block')) return;
    const actions = el.querySelector('.permission-actions');
    const allowed = decision === 'allow';
    actions.innerHTML = `<span class="permission-resolved ${decision}">${allowed ? 'Allowed' : 'Denied'}</span>`;
    el.classList.add('permission-resolved-block');
    el.classList.add(allowed ? 'permission-allowed' : 'permission-denied');
    this.onPermissionResponse(requestId, decision);
    this.onStatusChange('running');
  }

  /* ── Tool use → block routing ─────────── */

  renderToolUse(name, id, input) {
    this.onToolUse(name, input);
    let block;
    switch (name) {
      case 'Read':
        block = this.addBlock('progress', { text: `Reading ${input.file_path || 'file'}...`, toolUseId: id });
        break;
      case 'Edit':
        block = this.addBlock('progress', { text: `Editing ${input.file_path || 'file'}...`, toolUseId: id });
        break;
      case 'Write':
        block = this.addBlock('progress', { text: `Writing ${input.file_path || 'file'}...`, toolUseId: id });
        break;
      case 'Bash':
        block = this.addBlock('bash', { command: input.command || '', toolUseId: id });
        break;
      case 'Grep':
        block = this.addBlock('progress', { text: `Searching for "${input.pattern || ''}"...`, toolUseId: id });
        break;
      case 'Glob':
        block = this.addBlock('progress', { text: `Finding files matching ${input.pattern || ''}...`, toolUseId: id });
        break;
      default: {
        // MCP tools: show readable plugin + tool name
        let label = name;
        if (name.startsWith('mcp__')) {
          const parts = name.split('__');
          const plugin = parts.length > 2 ? parts[2] : parts[1];
          const tool = parts[parts.length - 1];
          label = `[${plugin}] ${tool.replace(/_/g, ' ')}`;
        }
        block = this.addBlock('progress', { text: `Running ${label}...`, toolUseId: id });
        break;
      }
    }
    this.pendingToolUses.set(id, { name, id, input, blockEl: block?.el });
  }

  renderToolResultFromUser(event) {
    const result = event.tool_use_result;
    const toolUseId = event.tool_use_id;

    // Try to find pending by tool_use_id, or fall back to most recent
    let pending;
    if (toolUseId && this.pendingToolUses.has(toolUseId)) {
      pending = this.pendingToolUses.get(toolUseId);
      this.pendingToolUses.delete(toolUseId);
    } else {
      // Fallback: grab the last entry (for compatibility)
      const entries = [...this.pendingToolUses.entries()];
      if (entries.length === 0) return;
      const [key, val] = entries[entries.length - 1];
      pending = val;
      this.pendingToolUses.delete(key);
    }
    if (!pending) return;

    // Remove corresponding progress block
    this.removeProgressForTool(pending.id);

    const content = typeof result === 'string' ? result :
                    (result?.content || JSON.stringify(result));

    this.onToolResult(!event.is_error, pending.name, pending.input);

    switch (pending.name) {
      case 'Read':
        this.addBlock('file-read', {
          path: pending.input.file_path || 'unknown',
          content: content,
        });
        break;
      case 'Edit':
        this.addBlock('file-edit', {
          path: pending.input.file_path || 'unknown',
          old_string: pending.input.old_string || '',
          new_string: pending.input.new_string || '',
        });
        break;
      case 'Write':
        this.addBlock('file-edit', {
          path: pending.input.file_path || 'unknown',
          old_string: '',
          new_string: pending.input.content || content,
        });
        this.trackFile(pending.input.file_path, 'create', null);
        break;
      case 'Bash':
        this.updateBashOutput(pending.blockEl, content);
        break;
      case 'Grep':
        this.addBlock('grep', {
          pattern: pending.input.pattern || '',
          content: content,
        });
        break;
      default:
        this.addBlock('code', { code: content, language: '' });
        break;
    }
  }

  /* ── Assistant text streaming ──────────── */

  updateAssistantBlock(block, text) {
    const contentEl = block.el.querySelector('.assistant-text');
    if (contentEl) {
      contentEl.textContent = text;
    }
    this.scrollToBottom();
  }

  finalizeAssistantBlock(block, text) {
    const contentEl = block.el.querySelector('.assistant-text');
    if (contentEl) {
      contentEl.innerHTML = DOMPurify.sanitize(marked.parse(text));
      contentEl.querySelectorAll('pre code').forEach(el => hljs.highlightElement(el));
      this.addInlineCopyButtons(contentEl);
    }
    block.data.text = text;
  }

  addInlineCopyButtons(container) {
    // Add copy buttons to code blocks (plain text for iMessage/GHL)
    container.querySelectorAll('pre').forEach(pre => {
      const wrapper = document.createElement('div');
      wrapper.className = 'copyable-block';
      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.appendChild(pre);
      this.addInlineCopyBtn(wrapper, pre, 'plain');
    });

    // Add copy buttons to blockquotes (rich text for Gmail, clean for SMS)
    container.querySelectorAll('blockquote').forEach(bq => {
      const wrapper = document.createElement('div');
      wrapper.className = 'copyable-block';
      bq.parentNode.insertBefore(wrapper, bq);
      wrapper.appendChild(bq);
      this.addInlineCopyBtn(wrapper, bq, 'rich');
    });
  }

  addInlineCopyBtn(wrapper, sourceEl, mode) {
    const btn = document.createElement('button');
    btn.className = 'inline-copy-btn';
    btn.textContent = 'Copy';
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        if (mode === 'rich') {
          await this.copyRich(sourceEl);
        } else {
          await navigator.clipboard.writeText(this.cleanPlainText(sourceEl.textContent));
        }
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
      } catch (err) {
        console.warn('[copy] failed:', err);
      }
    });
    wrapper.appendChild(btn);
  }

  // Copy both HTML (for Gmail) and clean plain text (for iMessage/GHL)
  async copyRich(el) {
    const html = el.innerHTML;
    const plain = this.cleanPlainText(el.textContent);
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        })
      ]);
    } catch {
      // Fallback for browsers that don't support ClipboardItem
      await navigator.clipboard.writeText(plain);
    }
  }

  // Strip markdown artifacts and weird symbols for clean SMS/text paste
  cleanPlainText(text) {
    return text
      .replace(/\*\*(.+?)\*\*/g, '$1')   // **bold** → bold
      .replace(/\*(.+?)\*/g, '$1')        // *italic* → italic
      .replace(/_(.+?)_/g, '$1')          // _italic_ → italic
      .replace(/~~(.+?)~~/g, '$1')        // ~~strike~~ → strike
      .replace(/`(.+?)`/g, '$1')          // `code` → code
      .replace(/^#{1,6}\s+/gm, '')        // ### heading → heading
      .replace(/^\s*[-*+]\s+/gm, '- ')    // normalize bullet styles
      .replace(/^\s*>\s?/gm, '')           // > quote → quote
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // [link](url) → link
      .replace(/\n{3,}/g, '\n\n')         // collapse excess newlines
      .trim();
  }

  /* ── Helper methods ───────────────────── */

  renderDiff(oldStr, newStr) {
    const oldLines = oldStr.split('\n');
    const newLines = newStr.split('\n');
    let html = '';

    for (const line of oldLines) {
      html += `<div class="diff-line diff-removed"><span class="diff-marker">-</span>${this.escapeHtml(line)}</div>`;
    }
    for (const line of newLines) {
      html += `<div class="diff-line diff-added"><span class="diff-marker">+</span>${this.escapeHtml(line)}</div>`;
    }
    return html;
  }

  setupCopyButton(el, getContent) {
    const btn = el.querySelector('.copy-btn');
    if (!btn) return;
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(getContent());
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = '📋'; }, 1500);
      } catch (err) {
        console.warn('[copy] failed:', err);
      }
    });
  }

  // Rich copy for assistant blocks — HTML for Gmail, clean text for iMessage/GHL
  setupRichCopyButton(el) {
    const btn = el.querySelector('.copy-btn');
    if (!btn) return;
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        const contentEl = el.querySelector('.assistant-text');
        if (contentEl) {
          await this.copyRich(contentEl);
        }
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = '📋'; }, 1500);
      } catch (err) {
        console.warn('[copy] failed:', err);
      }
    });
  }

  setupCollapse(el, previewHtml, fullHtml) {
    const btn = el.querySelector('.collapse-btn');
    const codeEl = el.querySelector('.code-content code');
    const hint = el.querySelector('.collapse-hint');
    let expanded = false;

    const toggle = () => {
      expanded = !expanded;
      el.classList.toggle('collapsed', !expanded);
      codeEl.innerHTML = expanded ? fullHtml : previewHtml;
      if (btn) btn.textContent = expanded ? '▲' : '▼';
      if (hint) hint.style.display = expanded ? 'none' : '';
    };

    if (btn) btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    if (hint) hint.addEventListener('click', toggle);
  }

  setupCompactToggle(el, onExpand, onCollapse) {
    const btn = el.querySelector('.collapse-btn');
    const header = el.querySelector('.block-header');

    const toggle = () => {
      const wasCompact = el.classList.contains('compact');
      el.classList.toggle('compact');
      if (btn) btn.textContent = wasCompact ? '▶' : '▼';
      if (wasCompact && onExpand) onExpand();
      if (!wasCompact && onCollapse) onCollapse();
    };

    if (btn) btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    if (header) header.addEventListener('click', toggle);
  }

  updateProgress(toolName, elapsed) {
    const progressBlocks = this.container.querySelectorAll('.block-progress');
    const last = progressBlocks[progressBlocks.length - 1];
    if (last) {
      const timeEl = last.querySelector('.progress-time');
      if (timeEl) timeEl.textContent = `(${elapsed.toFixed(1)}s)`;
    }
  }

  removeProgressForTool(toolUseId) {
    // Find progress block with matching tool use ID, or fall back to last
    const progressBlocks = this.container.querySelectorAll('.block-progress');
    for (const block of progressBlocks) {
      if (block.dataset.toolUseId === toolUseId) {
        block.remove();
        return;
      }
    }
    // Fallback: remove last progress block
    const last = progressBlocks[progressBlocks.length - 1];
    if (last) last.remove();
  }

  updateBashOutput(blockEl, output) {
    // Use the specific bash block element if available, fall back to last
    const el = blockEl || this.container.querySelectorAll('.block-bash')[this.container.querySelectorAll('.block-bash').length - 1];
    if (!el) return;
    const outputEl = el.querySelector('.bash-output');
    if (outputEl) {
      outputEl.textContent = output;
      const lines = output.split('\n').length;
      if (lines > 10) {
        el.classList.add('collapsed');
        const container = el.querySelector('.bash-output-container');
        if (container && !container.querySelector('.collapse-hint')) {
          const hint = document.createElement('div');
          hint.className = 'collapse-hint';
          hint.textContent = `▼ ${lines - 5} more lines`;
          hint.addEventListener('click', () => {
            el.classList.toggle('collapsed');
            hint.textContent = el.classList.contains('collapsed')
              ? `▼ ${lines - 5} more lines` : '▲ Collapse';
          });
          container.appendChild(hint);
        }
      }
    }
  }

  trackFile(path, action, blockId) {
    if (!path) return;
    const existing = this.filesTouched.get(path);
    const priority = { read: 0, edit: 1, create: 2 };
    if (!existing || priority[action] > priority[existing.action]) {
      this.filesTouched.set(path, { action, blockId });
    }
    this.onFilesTouchedChange(this.filesTouched);
  }

  scrollToBottom() {
    if (!this.autoScroll) return;
    const scrollable = this.container.parentElement;
    if (!scrollable) return;
    requestAnimationFrame(() => {
      scrollable.scrollTop = scrollable.scrollHeight;
    });
  }

  detectLanguage(filePath) {
    if (!filePath) return '';
    const ext = filePath.split('.').pop().toLowerCase();
    const map = {
      js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
      py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java',
      css: 'css', html: 'html', json: 'json', md: 'markdown',
      sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml',
      sql: 'sql', xml: 'xml', toml: 'toml', swift: 'swift',
    };
    return map[ext] || '';
  }

  escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ── Session export ───────────────────── */

  exportMarkdown() {
    let md = '';
    for (const block of this.blocks) {
      switch (block.type) {
        case 'user':
          md += `**You:** ${block.data.text}\n\n`;
          break;
        case 'assistant':
          md += `**Claude:** ${block.data.text}\n\n`;
          break;
        case 'code':
          md += `\`\`\`${block.data.language || ''}\n${block.data.code}\n\`\`\`\n\n`;
          break;
        case 'file-read':
          md += `**Read: ${block.data.path}**\n\`\`\`\n${block.data.content}\n\`\`\`\n\n`;
          break;
        case 'file-edit':
          md += `**Edit: ${block.data.path}**\n\`\`\`diff\n- ${(block.data.old_string || '').replace(/\n/g, '\n- ')}\n+ ${(block.data.new_string || '').replace(/\n/g, '\n+ ')}\n\`\`\`\n\n`;
          break;
        case 'bash':
          md += `**Bash:** \`${block.data.command}\`\n\n`;
          break;
      }
    }
    return md;
  }
}
