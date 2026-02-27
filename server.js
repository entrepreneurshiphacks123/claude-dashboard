const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

app.use(express.static(path.join(__dirname, 'public')));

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

          child.stderr.on('data', (chunk) => {
            // Log but don't forward stderr to frontend
            console.error(`[session ${id}] stderr:`, chunk.toString().trim());
          });

          child.on('exit', (code) => {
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

      case 'close': {
        const session = sessions.get(msg.id);
        if (session) {
          session.child.kill('SIGTERM');
          setTimeout(() => {
            try { session.child.kill('SIGKILL'); } catch (_) {}
          }, 2000);
          sessions.delete(msg.id);
          console.log(`Session ${msg.id} closed`);
        }
        break;
      }
    }
  });

  ws.on('close', () => {
    console.log('Client disconnected — cleaning up sessions');
    for (const [id, session] of sessions) {
      if (session.ws === ws) {
        session.child.kill('SIGTERM');
        sessions.delete(id);
        console.log(`  Session ${id} cleaned up`);
      }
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
