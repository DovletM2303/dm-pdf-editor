import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SidecarSupervisor } = require('../dist-electron/sidecar.js');

const projectRoot = path.resolve(import.meta.dirname, '..');
const pythonExe = path.join(projectRoot, 'engine', '.venv', 'Scripts', 'python.exe');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m1-verify-'));
const samplePdf = path.join(tmpDir, 'verify_sample.pdf');

// Create a real 5-page PDF using PyMuPDF inside the venv
execFileSync(
  pythonExe,
  [
    '-c',
    `import pymupdf as fitz; d = fitz.open(); [d.new_page().insert_text((72, 72), f'Verify Page {i}') for i in range(1, 6)]; d.save(r'${samplePdf}')`,
  ],
  { windowsHide: true }
);

const supervisor = new SidecarSupervisor(projectRoot);

try {
  console.log('[M1 Verify] Starting Python FastAPI sidecar...');
  const conn = await supervisor.start();
  assert.ok(conn.port > 0, 'Sidecar port must be > 0');
  assert.ok(conn.pid && conn.pid > 0, 'Sidecar PID must be recorded');
  console.log(`[M1 Verify] Sidecar started on ${conn.baseUrl} (PID ${conn.pid})`);

  // 1. Verify unauthorized access is rejected
  const unauthRes = await fetch(`${conn.baseUrl}/health`);
  assert.equal(unauthRes.status, 401, 'Missing token must return 401');
  console.log('[M1 Verify] Confirmed 401 Unauthorized without bearer token.');

  // 2. Verify authenticated health check
  const authHeaders = {
    Authorization: `Bearer ${conn.token}`,
    'Content-Type': 'application/json',
  };
  const healthRes = await fetch(`${conn.baseUrl}/health`, { headers: authHeaders });
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.status, 'ok');
  console.log(`[M1 Verify] Health OK (Python ${healthJson.python_version}).`);

  // 3. Verify PDF inspect
  const inspectRes = await fetch(`${conn.baseUrl}/api/pdf/inspect`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ file_path: samplePdf }),
  });
  assert.equal(inspectRes.status, 200);
  const inspectJson = await inspectRes.json();
  assert.equal(inspectJson.page_count, 5, 'Inspect must report 5 pages');
  console.log('[M1 Verify] PDF inspection verified (5 pages).');

  // 4. Verify X-Ray SSE streaming
  const jobRes = await fetch(`${conn.baseUrl}/api/jobs/xray`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ file_path: samplePdf, step_delay_ms: 10 }),
  });
  assert.equal(jobRes.status, 200);
  const jobInit = await jobRes.json();

  const sseRes = await fetch(`${conn.baseUrl}/api/jobs/${jobInit.job_id}/events`, {
    headers: { Authorization: `Bearer ${conn.token}` },
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let terminal = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      const line = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      const evt = JSON.parse(line.slice(6));
      if (evt.status === 'completed' || evt.status === 'failed' || evt.status === 'cancelled') {
        terminal = evt;
      }
    }
    if (terminal) break;
  }

  assert.ok(terminal, 'SSE stream must deliver terminal event');
  assert.equal(terminal.status, 'completed');
  assert.equal(terminal.progress, 100);
  assert.equal(terminal.result.page_count, 5);
  console.log('[M1 Verify] SSE X-Ray stream completed cleanly.');

  // 5. Stop sidecar and assert zero orphan process remains
  const pidToVerify = conn.pid;
  await supervisor.stop();
  await new Promise((r) => setTimeout(r, 300));

  let alive = true;
  try {
    process.kill(pidToVerify, 0);
  } catch {
    alive = false;
  }
  assert.equal(alive, false, `Orphan sidecar PID ${pidToVerify} is still running!`);
  console.log(`[M1 Verify] Sidecar PID ${pidToVerify} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
