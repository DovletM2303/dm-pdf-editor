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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m7-verify-'));
const fixturePdf = path.join(tmpDir, 'fixture.pdf');

execFileSync(
  pythonExe,
  [
    '-c',
    `
import pymupdf as fitz
doc = fitz.open()
p = doc.new_page()
p.insert_text((72, 72), 'DM PDF Editor Milestone 7 Verification', fontsize=14, fontname='helv')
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
  console.log('[M7 Verify] Starting sidecar...');
  const conn = await supervisor.start();

  // 1. PDF -> PNG
  const pngDir = path.join(tmpDir, 'pngs');
  const imgRes = await runSseJob(conn, '/api/convert-from-pdf/images', {
    file_path: fixturePdf,
    output_dir: pngDir,
    image_format: 'png',
    mode: 'pages',
    dpi: 100,
  });
  assert.equal(imgRes.image_count, 1);
  console.log('[M7 Verify] PDF to PNG verified.');

  // 2. PDF -> PDF/A-2b
  const pdfaOut = path.join(tmpDir, 'archival.pdf');
  const pdfaRes = await runSseJob(conn, '/api/convert-from-pdf/pdfa', {
    file_path: fixturePdf,
    output_path: pdfaOut,
    embed_missing_fonts: true,
  });
  assert.equal(pdfaRes.fully_compliant, true);
  console.log('[M7 Verify] PDF to PDF/A-2b verified.');

  // 3. PDF -> TXT
  const txtOut = path.join(tmpDir, 'out.txt');
  const txtRes = await runSseJob(conn, '/api/convert-from-pdf/txt', {
    file_path: fixturePdf,
    output_path: txtOut,
  });
  assert.ok(txtRes.char_count > 10 && fs.existsSync(txtOut));
  console.log('[M7 Verify] PDF to TXT verified.');

  // 4. PDF -> Audio (SAPI WAV) & stream via /media
  const wavOut = path.join(tmpDir, 'speech.wav');
  const audioRes = await runSseJob(conn, '/api/convert-from-pdf/audio', {
    output_path: wavOut,
    script_text: 'Milestone seven sidecar test.',
    engine: 'sapi',
  });
  assert.ok(audioRes.duration_seconds > 0.2 && fs.existsSync(wavOut));

  const mediaRes = await fetch(
    `${conn.baseUrl}/api/convert-from-pdf/media?path=${encodeURIComponent(wavOut)}`,
    { headers: { Authorization: `Bearer ${conn.token}` } }
  );
  assert.equal(mediaRes.status, 200);
  console.log('[M7 Verify] PDF to Audio (SAPI WAV) & /media endpoint verified.');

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
  console.log(`[M7 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
