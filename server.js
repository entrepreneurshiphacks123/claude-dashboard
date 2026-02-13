const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const pty = require('node-pty');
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
        const cols = msg.cols || 80;
        const rows = msg.rows || 24;
        const cwd = msg.cwd || os.homedir();

        try {
          const shell = pty.spawn(claudePath, [], {
            name: 'xterm-256color',
            cols,
            rows,
            cwd,
            env: {
              ...process.env,
              TERM: 'xterm-256color',
              PATH: `${os.homedir()}/.local/bin:${process.env.PATH}`,
            },
          });

          const session = { shell, ws, id };
          sessions.set(id, session);

          shell.onData((data) => {
            try {
              ws.send(JSON.stringify({ type: 'output', id, data }));
            } catch (e) {}
          });

          shell.onExit(({ exitCode }) => {
            try {
              ws.send(JSON.stringify({ type: 'exit', id, exitCode }));
            } catch (e) {}
            sessions.delete(id);
          });

          ws.send(JSON.stringify({ type: 'created', id, tempId: msg.tempId }));
          console.log(`Session ${id} created (${cols}x${rows}) in ${cwd}`);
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
        if (session) session.shell.write(msg.data);
        break;
      }

      case 'resize': {
        const session = sessions.get(msg.id);
        if (session) {
          try {
            session.shell.resize(msg.cols, msg.rows);
          } catch (e) {}
        }
        break;
      }

      case 'close': {
        const session = sessions.get(msg.id);
        if (session) {
          session.shell.kill();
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
        session.shell.kill();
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
