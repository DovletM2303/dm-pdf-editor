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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m3-verify-'));

const heavyPdf = path.join(tmpDir, 'heavy.pdf');
const compressedPdf = path.join(tmpDir, 'compressed.pdf');
const brokenPdf = path.join(tmpDir, 'broken.pdf');
const repairedPdf = path.join(tmpDir, 'repaired.pdf');
const scanPdf = path.join(tmpDir, 'scan.pdf');
const ocrPdf = path.join(tmpDir, 'ocr.pdf');

// Create test fixtures via Python
execFileSync(
  pythonExe,
  [
    '-c',
    `
import io
import numpy as np
import pymupdf as fitz
from PIL import Image, ImageDraw, ImageFont

# 1. Heavy image PDF
d = fitz.open()
rng = np.random.default_rng(7)
p = d.new_page()
arr = rng.integers(0, 255, (900, 1200, 3), dtype=np.uint8)
buf = io.BytesIO()
Image.fromarray(arr, 'RGB').save(buf, format='PNG')
p.insert_image(fitz.Rect(40, 40, 555, 450), stream=buf.getvalue())
d.save(r'${heavyPdf}')
d.close()

# 2. Broken xref PDF
d2 = fitz.open()
d2.new_page().insert_text((72, 72), 'Repair Target Page')
raw = bytearray(d2.tobytes())
d2.close()
idx = raw.rfind(b'xref')
raw[idx:] = b'xref\\n0 99\\nCORRUPT\\nstartxref\\n9999999\\n%%EOF\\n'
open(r'${brokenPdf}', 'wb').write(raw)

# 3. Raster-only OCR PDF
d3 = fitz.open()
img = Image.new('RGB', (1200, 450), (255, 255, 255))
draw = ImageDraw.Draw(img)
font = ImageFont.truetype(r'C:\\Windows\\Fonts\\arial.ttf', 44)
draw.text((80, 180), 'Hello Offline ONNX OCR', fill=(10, 10, 15), font=font)
buf3 = io.BytesIO()
img.save(buf3, format='PNG')
p3 = d3.new_page(width=595, height=225)
p3.insert_image(p3.rect, stream=buf3.getvalue())
d3.save(r'${scanPdf}')
d3.close()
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
  assert.equal(res.status, 200, `${endpoint} returned ${res.status}`);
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
  console.log('[M3 Verify] Starting sidecar...');
  const conn = await supervisor.start();

  const compressRes = await runSseJob(conn, '/api/optimize/compress', {
    file_path: heavyPdf,
    output_path: compressedPdf,
    preset: 'extreme',
    grayscale_images: false,
    strip_metadata: false,
  });
  assert.ok(compressRes.compressed_bytes < compressRes.original_bytes);
  console.log(`[M3 Verify] Compress PDF verified (${compressRes.savings_pct}% saved).`);

  const repairRes = await runSseJob(conn, '/api/optimize/repair', {
    file_path: brokenPdf,
    output_path: repairedPdf,
    allow_page_salvage: true,
  });
  assert.equal(repairRes.had_damage, true);
  assert.equal(repairRes.recovered_pages, 1);
  console.log('[M3 Verify] Repair PDF verified (1 page recovered).');

  const ocrRes = await runSseJob(conn, '/api/optimize/ocr', {
    file_path: scanPdf,
    output_path: ocrPdf,
    page_range: 'all',
    ocr_mode: 'auto_skip_text',
    render_dpi: 200,
    min_confidence: 0.45,
  });
  assert.equal(ocrRes.pages_ocred, 1);
  assert.ok(ocrRes.total_words_recognized >= 3);
  console.log(`[M3 Verify] OCR PDF verified (${ocrRes.total_words_recognized} words recognized).`);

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
  console.log(`[M3 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
