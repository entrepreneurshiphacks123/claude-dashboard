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

function destroySession(id, session) {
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
            '--allowedTools', 'Read,Edit,Write,Bash,Grep,Glob,WebFetch,WebSearch,NotebookEdit,Task',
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
