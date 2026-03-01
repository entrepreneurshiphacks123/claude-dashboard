const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { writeFileSync, unlinkSync } = fs;
const { randomUUID } = require('crypto');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Pending permission requests: requestId → {res, sessionId, timer}
const pendingPermissions = new Map();
let permissionCounter = 0;

const sessions = new Map();
let sessionCounter = 0;

// Resolve claude binary — may not be in default node PATH
const { execSync } = require('child_process');
let claudePath = 'claude';
try {
  // Use login shell to find claude in user's actual PATH
  claudePath = execSync('zsh -lc "which claude"', { encoding: 'utf8' }).trim();
  console.log(`  Claude binary: ${claudePath}`);
} catch (_) {
  console.warn('  Warning: could not locate claude binary, using "claude"');
}

// Permission endpoint — receives POSTs from hook script, holds response until user decides
app.post('/api/permission', (req, res) => {
  const { session_id, tool_name, tool_input, message } = req.body;
  permissionCounter++;
  const requestId = `perm-${permissionCounter}`;

  // Find the WebSocket client that owns this session
  let targetWs = null;
  let targetSessionId = null;
  for (const [id, session] of sessions) {
    if (session.sessionId === session_id || id === session_id) {
      targetWs = session.ws;
      targetSessionId = id;
      break;
    }
  }

  if (!targetWs || targetWs.readyState !== 1) {
    return res.json({ behavior: 'deny', message: 'No active dashboard session found' });
  }

  // 5-minute timeout auto-deny
  const timer = setTimeout(() => {
    if (pendingPermissions.has(requestId)) {
      pendingPermissions.delete(requestId);
      res.json({ behavior: 'deny', message: 'Permission request timed out' });
    }
  }, 5 * 60 * 1000);

  pendingPermissions.set(requestId, { res, sessionId: targetSessionId, timer });

  // Forward to frontend
  try {
    targetWs.send(JSON.stringify({
      type: 'permission_request',
      id: targetSessionId,
      requestId,
      toolName: tool_name,
      toolInput: tool_input,
      message,
    }));
  } catch {
    clearTimeout(timer);
    pendingPermissions.delete(requestId);
    res.json({ behavior: 'deny', message: 'Failed to reach dashboard frontend' });
  }
});

function destroySession(id, session) {
  // Auto-deny any pending permissions for this session
  for (const [requestId, pending] of pendingPermissions) {
    if (pending.sessionId === id) {
      clearTimeout(pending.timer);
      pendingPermissions.delete(requestId);
      try { pending.res.json({ behavior: 'deny', message: 'Session closed' }); } catch {}
    }
  }

  session.child.kill('SIGTERM');
  const killTimer = setTimeout(() => {
    try { session.child.kill('SIGKILL'); } catch (_) {}
  }, 2000);
  session.child.once('exit', () => clearTimeout(killTimer));
  sessions.delete(id);
  console.log(`Session ${id} closed`);
}

wss.on('connection', (ws) => {
  console.log('Client connected');

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }

    switch (msg.type) {
      case 'create': {
        sessionCounter++;
        const id = `s${sessionCounter}`;
        const cwd = msg.cwd || os.homedir();

        try {
          const child = spawn(claudePath, [
            '-p',
            '--input-format', 'stream-json',
            '--output-format', 'stream-json',
            '--include-partial-messages',
            '--verbose',
          ], {
            cwd,
            env: {
              ...process.env,
              CLAUDECODE: undefined, // Unset nesting protection
              CLAUDE_DASHBOARD_PORT: String(PORT), // Signal to permission hook
              PATH: `${os.homedir()}/.local/bin:${process.env.PATH}`,
            },
            stdio: ['pipe', 'pipe', 'pipe'],
          });

          const session = {
            child,
            ws,
            id,
            buffer: '', // NDJSON line buffer for stdout
            sessionId: null, // Claude's session_id from init event
          };
          sessions.set(id, session);

          child.stdout.on('data', (chunk) => {
            session.buffer += chunk.toString();
            const lines = session.buffer.split('\n');
            session.buffer = lines.pop(); // Keep incomplete last line

            for (const line of lines) {
              if (!line.trim()) continue;
              try {
                const event = JSON.parse(line);

                // Skip noisy hook events
                if (event.type === 'system' && (event.subtype === 'hook_started' || event.subtype === 'hook_response')) {
                  continue;
                }

                // Capture session_id from init
                if (event.type === 'system' && event.subtype === 'init') {
                  session.sessionId = event.session_id;
                }

                // Forward to frontend
                ws.send(JSON.stringify({ type: 'event', id, event }));
              } catch (e) {
                // Non-JSON line — ignore
              }
            }
          });

          child.stdin.on('error', (err) => {
            console.warn(`Session ${id} stdin error: ${err.message}`);
          });

          child.stderr.on('data', (chunk) => {
            try {
              ws.send(JSON.stringify({ type: 'stderr', id, data: chunk.toString() }));
            } catch (e) {}
          });

          child.on('error', (err) => {
            console.error(`Session ${id} spawn error: ${err.message}`);
            try {
              ws.send(JSON.stringify({ type: 'error', id, message: err.message }));
            } catch (_) {}
            sessions.delete(id);
          });

          child.on('exit', (code) => {
            // Auto-deny any pending permissions for this session
            for (const [requestId, pending] of pendingPermissions) {
              if (pending.sessionId === id) {
                clearTimeout(pending.timer);
                pendingPermissions.delete(requestId);
                try { pending.res.json({ behavior: 'deny', message: 'Session exited' }); } catch {}
              }
            }
            try {
              ws.send(JSON.stringify({ type: 'exit', id, exitCode: code }));
            } catch (e) {}
            sessions.delete(id);
            console.log(`Session ${id} exited (code ${code})`);
          });

          ws.send(JSON.stringify({ type: 'created', id, tempId: msg.tempId }));
          console.log(`Session ${id} created in ${cwd}`);
        } catch (err) {
          ws.send(JSON.stringify({
            type: 'error',
            tempId: msg.tempId,
            message: err.message,
          }));
          console.error(`Failed to create session: ${err.message}`);
        }
        break;
      }

      case 'input': {
        const session = sessions.get(msg.id);
        if (session && session.child.stdin.writable) {
          const userMsg = JSON.stringify({
            type: 'user',
            message: { role: 'user', content: msg.text },
            session_id: session.sessionId || 'default',
            parent_tool_use_id: null,
          });
          session.child.stdin.write(userMsg + '\n');
        }
        break;
      }

      case 'interrupt': {
        const session = sessions.get(msg.id);
        if (session) {
          session.child.kill('SIGINT');
          console.log(`Session ${msg.id} interrupted`);
        }
        break;
      }

      case 'transcribe': {
        // msg.audio is base64 WebM audio data
        const audioBuffer = Buffer.from(msg.audio, 'base64');
        const tmpPath = path.join(os.tmpdir(), `whisper-${randomUUID()}.webm`);
        writeFileSync(tmpPath, audioBuffer);

        let apiKey;
        try {
          apiKey = fs.readFileSync(path.join(os.homedir(), '.env.openai'), 'utf8')
            .split('\n').find(l => l.startsWith('OPENAI_API_KEY='))
            ?.split('=')[1]?.trim();
        } catch (_) {}

        if (!apiKey) {
          ws.send(JSON.stringify({ type: 'transcript', text: '', error: 'No OpenAI API key found in ~/.env.openai' }));
          try { unlinkSync(tmpPath); } catch (_) {}
          break;
        }

        const { exec } = require('child_process');
        exec(`curl -s https://api.openai.com/v1/audio/transcriptions \
      -H "Authorization: Bearer ${apiKey}" \
      -F "file=@${tmpPath}" \
      -F "model=whisper-1"`,
          { timeout: 30000 },
          (err, stdout) => {
            try { unlinkSync(tmpPath); } catch (_) {}
            if (err) {
              ws.send(JSON.stringify({ type: 'transcript', text: '', error: err.message }));
              return;
            }
            try {
              const parsed = JSON.parse(stdout);
              ws.send(JSON.stringify({ type: 'transcript', text: parsed.text || '' }));
            } catch (e) {
              ws.send(JSON.stringify({ type: 'transcript', text: '', error: 'Invalid API response' }));
            }
          }
        );
        break;
      }

      case 'permission_response': {
        const pending = pendingPermissions.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingPermissions.delete(msg.requestId);
          pending.res.json({ behavior: msg.decision });
        }
        break;
      }

      case 'close': {
        const session = sessions.get(msg.id);
        if (session) {
          destroySession(msg.id, session);
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected — cleaning up sessions');

    // Auto-deny pending permissions for disconnecting client
    for (const [requestId, pending] of pendingPermissions) {
      const ownsSession = [...sessions.entries()].some(([id, s]) => s.ws === ws && id === pending.sessionId);
      if (ownsSession) {
        clearTimeout(pending.timer);
        pendingPermissions.delete(requestId);
        try { pending.res.json({ behavior: 'deny', message: 'Client disconnected' }); } catch {}
      }
    }

    const toClean = [...sessions.entries()].filter(([, s]) => s.ws === ws);
    for (const [id, session] of toClean) {
      destroySession(id, session);
    }
  });
});

const PORT = process.env.PORT || 3333;
server.listen(PORT, () => {
  console.log('');
  console.log('  ◆ Claude Dashboard');
  console.log('  ──────────────────────');
  console.log(`  http://localhost:${PORT}`);
  console.log('');
});
