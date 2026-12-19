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
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m5-verify-'));

const docA = path.join(tmpDir, 'docA.pdf');
const docB = path.join(tmpDir, 'docB.pdf');
const protPdf = path.join(tmpDir, 'protected.pdf');
const unlPdf = path.join(tmpDir, 'unlocked.pdf');
const p12Path = path.join(tmpDir, 'cert.p12');
const signedPdf = path.join(tmpDir, 'signed.pdf');
const redactedPdf = path.join(tmpDir, 'redacted.pdf');

execFileSync(
  pythonExe,
  [
    '-c',
    `
import pymupdf as fitz
d1 = fitz.open()
d1.new_page().insert_text((72, 72), 'Contact: security@dm-pdf.local | Rev 1', fontsize=12)
d1.save(r'${docA}')
d1.close()

d2 = fitz.open()
d2.new_page().insert_text((72, 72), 'Contact: security@dm-pdf.local | Rev 2', fontsize=12)
d2.save(r'${docB}')
d2.close()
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
  console.log('[M5 Verify] Starting sidecar...');
  const conn = await supervisor.start();
  const headers = {
    Authorization: `Bearer ${conn.token}`,
    'Content-Type': 'application/json',
  };

  // 1. Protect AES-256 -> Unlock
  const pRes = await runSseJob(conn, '/api/security/protect', {
    file_path: docA,
    output_path: protPdf,
    user_password: 'secret',
    owner_password: 'owner',
    allow_print: true,
    allow_copy: false,
    allow_modify: false,
    allow_annotate: false,
    encrypt_metadata: true,
  });
  assert.equal(pRes.algorithm, 'AES-256 (R=6)');

  const uRes = await runSseJob(conn, '/api/security/unlock', {
    file_path: protPdf,
    output_path: unlPdf,
    password: 'secret',
  });
  assert.equal(uRes.was_encrypted, true);
  console.log('[M5 Verify] Protect AES-256 & Unlock verified.');

  // 2. Generate .p12 -> Sign -> Verify Signatures
  const certRes = await fetch(`${conn.baseUrl}/api/security/generate-p12`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      output_p12_path: p12Path,
      common_name: 'DM Verify Signer',
      passphrase: 'pass',
    }),
  });
  assert.equal(certRes.status, 200);

  await runSseJob(conn, '/api/security/sign', {
    file_path: unlPdf,
    output_path: signedPdf,
    page_number: 1,
    rect_norm: [0.55, 0.75, 0.9, 0.9],
    visual_mode: 'type',
    typed_text: 'DM Verify',
    signer_name: 'DM Verify Signer',
    reason: 'Verification',
    pfx_path: p12Path,
    pfx_passphrase: 'pass',
  });

  const verRes = await fetch(`${conn.baseUrl}/api/security/verify-signatures`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ file_path: signedPdf }),
  });
  const verJson = await verRes.json();
  assert.equal(verJson.signature_count, 1);
  assert.equal(verJson.signatures[0].intact, true);
  assert.equal(verJson.signatures[0].valid, true);
  console.log('[M5 Verify] Sign & PKCS#12 verification passed.');

  // 3. Redact email
  const redRes = await runSseJob(conn, '/api/security/redact', {
    file_path: docA,
    output_path: redactedPdf,
    boxes: [],
    presets: ['emails'],
    fill_color_hex: '#000000',
    strip_metadata: true,
  });
  assert.ok(redRes.redactions_applied >= 1);
  console.log('[M5 Verify] Permanent redaction verified.');

  // 4. Compare A vs B
  const cmpRes = await runSseJob(conn, '/api/security/compare', {
    file_path_a: docA,
    file_path_b: docB,
  });
  assert.equal(cmpRes.identical, false);
  assert.deepEqual(cmpRes.changed_pages, [1]);
  console.log('[M5 Verify] Compare PDF verified.');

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
  console.log(`[M5 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
