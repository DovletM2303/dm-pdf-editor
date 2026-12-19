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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m2-verify-'));

const pdfA = path.join(tmpDir, 'a.pdf');
const pdfB = path.join(tmpDir, 'b.pdf');
const mergedPdf = path.join(tmpDir, 'merged.pdf');
const scanPng = path.join(tmpDir, 'scan.png');
const scannedPdf = path.join(tmpDir, 'scanned.pdf');

// Generate 2 sample PDFs and 1 synthetic scan PNG
execFileSync(
  pythonExe,
  [
    '-c',
    `
import pymupdf as fitz
from PIL import Image, ImageDraw
for out, label in [(r'${pdfA}', 'A'), (r'${pdfB}', 'B')]:
    d = fitz.open()
    for i in range(1, 3):
        d.new_page().insert_text((72, 72), f'{label}-{i}')
    d.save(out)
    d.close()
img = Image.new('RGB', (800, 1000), (235, 235, 238))
draw = ImageDraw.Draw(img)
for y in range(120, 880, 40):
    draw.rectangle([80, y, 720, y + 6], fill=(30, 30, 35))
img.rotate(-5.0, expand=False, fillcolor=(220, 220, 225)).save(r'${scanPng}')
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
  console.log('[M2 Verify] Starting sidecar...');
  const conn = await supervisor.start();

  const mergeResult = await runSseJob(conn, '/api/organize/merge', {
    items: [{ file_path: pdfA }, { file_path: pdfB }],
    output_path: mergedPdf,
    preserve_bookmarks: true,
    add_file_bookmarks: true,
    insert_blank_separator: false,
  });
  assert.equal(mergeResult.total_pages, 4);
  assert.ok(fs.existsSync(mergedPdf));
  console.log('[M2 Verify] Merge PDF SSE job verified (4 pages).');

  const scanResult = await runSseJob(conn, '/api/organize/scan-to-pdf', {
    items: [{ image_path: scanPng, rotation: 0 }],
    output_path: scannedPdf,
    page_size: 'A4',
    margin_pt: 18,
    default_auto_deskew: true,
    default_enhancement_mode: 'magic_clean',
    default_auto_trim: false,
    jpeg_quality: 88,
  });
  assert.equal(scanResult.page_count, 1);
  assert.ok(fs.existsSync(scannedPdf));
  console.log(`[M2 Verify] Scan to PDF SSE job verified (deskew angle: ${scanResult.detected_angles[0]}°).`);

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
  console.log(`[M2 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
