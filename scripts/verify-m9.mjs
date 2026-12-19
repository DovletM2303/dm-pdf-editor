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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m9-verify-'));
const fixturePdf = path.join(tmpDir, 'm9_study.pdf');

execFileSync(
  pythonExe,
  [
    '-c',
    `
import pymupdf as fitz
doc = fitz.open()
p1 = doc.new_page()
p1.insert_text((72, 72), 'Executive Summary', fontsize=18, fontname='helv')
p1.insert_text((72, 120), 'Binary Search: Efficient algorithm dividing sorted ranges in half.', fontsize=12, fontname='helv')
p2 = doc.new_page()
p2.insert_text((72, 72), 'Conclusion', fontsize=18, fontname='helv')
p2.insert_text((72, 120), 'Hash Table is a structure enabling amortized O(1) dictionary lookups.', fontsize=12, fontname='helv')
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
  console.log('[M9 Verify] Starting sidecar...');
  const conn = await supervisor.start();
  const headers = {
    Authorization: `Bearer ${conn.token}`,
    'Content-Type': 'application/json',
  };

  // 1. AI Probe (strict offline default)
  const probeRes = await fetch(`${conn.baseUrl}/api/intelligence/ai/probe`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ai_mode: 'offline', prefer_provider: 'offline_builtin' }),
  });
  assert.equal(probeRes.status, 200);
  const probeJson = await probeRes.json();
  assert.equal(probeJson.active_tier, 'offline_builtin');
  console.log('[M9 Verify] AI Probe verified (offline-builtin).');

  // 2. Summarize
  const sumRes = await runSseJob(conn, '/api/intelligence/summarize', {
    file_path: fixturePdf,
    style: 'executive',
    ai_config: { ai_mode: 'offline', prefer_provider: 'offline_builtin' },
  });
  assert.ok(sumRes.cited_pages.length >= 1 && sumRes.summary_markdown.includes('[p.'));
  console.log('[M9 Verify] AI Summarizer verified.');

  // 3. Translate (Layout-preserving PDF)
  const trPdf = path.join(tmpDir, 'translated.pdf');
  const trRes = await runSseJob(conn, '/api/intelligence/translate', {
    file_path: fixturePdf,
    output_path: trPdf,
    target_language: 'Turkish',
    output_mode: 'pdf',
    ai_config: { ai_mode: 'offline', prefer_provider: 'offline_builtin' },
  });
  assert.ok(trRes.blocks_translated >= 2 && fs.existsSync(trPdf));
  console.log('[M9 Verify] Translate PDF verified.');

  // 4. Flashcards + Quiz + Anki .apkg export
  const deckRes = await runSseJob(conn, '/api/intelligence/study-deck/generate', {
    file_path: fixturePdf,
    mode: 'both',
    ai_config: { ai_mode: 'offline', prefer_provider: 'offline_builtin' },
  });
  assert.ok(deckRes.flashcards.length >= 2 && deckRes.quiz.length >= 2);

  const apkgOut = path.join(tmpDir, 'study.apkg');
  const apkgRes = await fetch(`${conn.baseUrl}/api/intelligence/study-deck/export-flashcards`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      flashcards: deckRes.flashcards,
      output_path: apkgOut,
      export_format: 'apkg',
      deck_name: 'Verify M9',
    }),
  });
  assert.equal(apkgRes.status, 200);
  assert.ok(fs.existsSync(apkgOut));
  console.log('[M9 Verify] Study Deck & Anki .apkg export verified.');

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
  console.log(`[M9 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
