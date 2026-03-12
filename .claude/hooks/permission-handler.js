#!/usr/bin/env node
// Permission handler hook — bridges Claude Code PermissionRequest events
// to the dashboard server via HTTP for interactive user approval.

const http = require('http');
const fs = require('fs');
const path = require('path');

const DASHBOARD_PORT = process.env.CLAUDE_DASHBOARD_PORT || 3333;
const TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
  });
}

function postPermission(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port: DASHBOARD_PORT,
      path: '/api/permission',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch {
          reject(new Error('Invalid JSON response from dashboard'));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Dashboard request timed out'));
    });
    req.write(body);
    req.end();
  });
}

async function main() {
  let input;
  try {
    const raw = await readStdin();
    input = JSON.parse(raw);
  } catch {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: 'Hook failed to parse input' },
      },
    }));
    return;
  }

  // Enrich ExitPlanMode with plan file content
  let plan_content = null;
  let plan_file_path = null;
  if (input.tool_name === 'ExitPlanMode') {
    try {
      const plansDir = path.join(process.cwd(), '.claude', 'plans');
      const files = fs.readdirSync(plansDir)
        .filter(f => f.endsWith('.md'))
        .map(f => ({ name: f, mtime: fs.statSync(path.join(plansDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      if (files.length > 0) {
        plan_file_path = path.join(plansDir, files[0].name);
        plan_content = fs.readFileSync(plan_file_path, 'utf8');
      }
    } catch (_) {
      // Plans dir doesn't exist or unreadable — continue without content
    }
  }

  try {
    const result = await postPermission({
      session_id: input.session_id,
      tool_name: input.tool_name,
      tool_input: input.tool_input,
      message: input.message,
      plan_content,
      plan_file_path,
    });

    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: {
          behavior: result.behavior || 'deny',
          updatedInput: result.updatedInput || {},
        },
      },
    }));
  } catch (err) {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: `Dashboard unreachable: ${err.message}` },
      },
    }));
  }
}

main();
