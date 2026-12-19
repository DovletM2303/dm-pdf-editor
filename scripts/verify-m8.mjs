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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m8-verify-'));
const fixturePdf = path.join(tmpDir, 'm8_fixture.pdf');

execFileSync(
  pythonExe,
  [
    '-c',
    `
import pymupdf as fitz
doc = fitz.open()
p = doc.new_page()
p.insert_text((72, 72), 'Calculus Overview', fontsize=18, fontname='helv')
p.insert_text((72, 120), 'Gaussian Integral: I = int(-inf..inf) exp(-x^2) dx = sqrt(pi)', fontsize=12, fontname='helv')
p.draw_rect(fitz.Rect(72, 160, 320, 210), color=(0.2, 0.2, 0.2), width=1)
doc.save(r'${fixturePdf}')
doc.close()
`,
  ],
  { windowsHide: true }
);

async function runSseJob(conn, endpoint, body) {
  const res = await fetch(`${conn.baseUrl}${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${conn.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200, `${endpoint} failed with ${res.status}`);
  const init = await res.json();

  const sseRes = await fetch(`${conn.baseUrl}/api/jobs/${init.job_id}/events`, {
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
      if (['completed', 'failed', 'cancelled'].includes(evt.status)) {
        terminal = evt;
      }
    }
    if (terminal) break;
  }
  assert.ok(terminal, 'Missing SSE terminal event');
  assert.equal(terminal.status, 'completed', `Job failed: ${JSON.stringify(terminal)}`);
  return terminal.result;
}

const supervisor = new SidecarSupervisor(projectRoot);

try {
  console.log('[M8 Verify] Starting sidecar...');
  const conn = await supervisor.start();
  const headers = {
    Authorization: `Bearer ${conn.token}`,
    'Content-Type': 'application/json',
  };

  // 1. PDF to Markdown (SSE)
  const mdOut = path.join(tmpDir, 'out.md');
  const mdRes = await runSseJob(conn, '/api/intelligence/pdf-to-markdown', {
    file_path: fixturePdf,
    output_path: mdOut,
  });
  assert.ok(mdRes.char_count > 15 && fs.existsSync(mdOut));
  console.log('[M8 Verify] PDF to Markdown verified.');

  // 2. Math OCR Status + Region Snip
  const statusRes = await fetch(`${conn.baseUrl}/api/intelligence/math-ocr/status`, {
    headers,
  });
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.offline_fallback_ready, true);

  const snipRes = await fetch(`${conn.baseUrl}/api/intelligence/math-ocr/snip`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      file_path: fixturePdf,
      page_number: 1,
      rect_norm: [0.05, 0.11, 0.95, 0.22],
      engine: 'auto',
    }),
  });
  assert.equal(snipRes.status, 200);
  const snipJson = await snipRes.json();
  assert.ok(snipJson.latex.length > 5 && snipJson.crop_data_url.startsWith('data:image/png;base64,'));
  console.log(`[M8 Verify] Math OCR snip (${snipJson.engine_used}) verified.`);

  // 3. Full-Page STEM Extraction (SSE)
  const texOut = path.join(tmpDir, 'stem.tex');
  const docRes = await runSseJob(conn, '/api/intelligence/math-ocr/document', {
    file_path: fixturePdf,
    output_path: texOut,
    output_format: 'tex',
  });
  assert.ok(docRes.equations_detected >= 1 && fs.existsSync(texOut));
  console.log('[M8 Verify] Full-Page STEM extraction verified.');

  const pid = conn.pid;
  await supervisor.stop();
  await new Promise((r) => setTimeout(r, 300));
  let alive = true;
  try {
    process.kill(pid, 0);
  } catch {
    alive = false;
  }
  assert.equal(alive, false, `Orphan sidecar PID ${pid} still running`);
  console.log(`[M8 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
