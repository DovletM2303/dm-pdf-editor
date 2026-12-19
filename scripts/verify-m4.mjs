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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m4-verify-'));

const srcPdf = path.join(tmpDir, 'source.pdf');
const wmPdf = path.join(tmpDir, 'watermarked.pdf');
const cleanPdf = path.join(tmpDir, 'cleaned.pdf');
const editedPdf = path.join(tmpDir, 'edited.pdf');
const formPdf = path.join(tmpDir, 'forms_flat.pdf');

execFileSync(
  pythonExe,
  [
    '-c',
    `
import pymupdf as fitz
d = fitz.open()
p = d.new_page()
p.insert_text((72, 72), 'Original Contract Heading', fontsize=14)
w = fitz.Widget()
w.field_name = 'signer'
w.field_type = fitz.PDF_WIDGET_TYPE_TEXT
w.rect = fitz.Rect(72, 120, 260, 145)
w.field_value = 'Alice'
p.add_widget(w)
d.save(r'${srcPdf}')
d.close()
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
  console.log('[M4 Verify] Starting sidecar...');
  const conn = await supervisor.start();
  const headers = {
    Authorization: `Bearer ${conn.token}`,
    'Content-Type': 'application/json',
  };

  // 1. Add watermark -> Inspect candidates -> Remove watermark
  await runSseJob(conn, '/api/edit/add-watermark', {
    file_path: srcPdf,
    output_path: wmPdf,
    watermark_type: 'text',
    text: 'DRAFT_ONLY',
    rotation: 45,
    opacity: 0.3,
    add_as_ocg: true,
  });

  const candRes = await fetch(`${conn.baseUrl}/api/edit/watermark-candidates`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ file_path: wmPdf }),
  });
  assert.equal(candRes.status, 200);
  const cands = await candRes.json();
  const ocgXrefs = cands.ocg_layers.map((o) => o.xref);
  assert.ok(ocgXrefs.length >= 1, 'Expected OCG watermark layer');

  const remRes = await runSseJob(conn, '/api/edit/remove-watermark', {
    file_path: wmPdf,
    output_path: cleanPdf,
    strip_annotations: true,
    remove_ocg_xrefs: ocgXrefs,
  });
  assert.ok(remRes.ocg_blocks_removed >= 1);
  console.log('[M4 Verify] Add & Remove Watermark verified.');

  // 2. WYSIWYG edits
  const blocksRes = await fetch(`${conn.baseUrl}/api/edit/page-text-blocks`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ file_path: cleanPdf, page_number: 1 }),
  });
  const blocksJson = await blocksRes.json();
  assert.ok(blocksJson.blocks.length >= 1);

  const editRes = await runSseJob(conn, '/api/edit/apply-edits', {
    file_path: cleanPdf,
    output_path: editedPdf,
    text_replacements: [
      {
        page_number: 1,
        bbox_norm: blocksJson.blocks[0].bbox_norm,
        new_text: 'Final Contract Heading',
        font_size: blocksJson.blocks[0].font_size,
        color_hex: '#0F172A',
        is_bold: true,
      },
    ],
    elements: [
      {
        page_number: 1,
        kind: 'highlight',
        rect_norm: [0.1, 0.2, 0.5, 0.24],
        fill_color: '#FDE047',
        opacity: 0.35,
      },
    ],
  });
  assert.equal(editRes.replacements_applied, 1);
  console.log('[M4 Verify] WYSIWYG text replacement & highlight verified.');

  // 3. Forms fill + flatten
  const formRes = await runSseJob(conn, '/api/edit/apply-forms', {
    file_path: editedPdf,
    output_path: formPdf,
    field_updates: { signer: 'Bob' },
    new_fields: [],
    flatten: true,
  });
  assert.equal(formRes.updated_fields, 1);
  assert.equal(formRes.flattened, true);
  console.log('[M4 Verify] PDF Forms fill & flatten verified.');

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
  console.log(`[M4 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
