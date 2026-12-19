import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SidecarSupervisor } = require('../dist-electron/sidecar.js');

const projectRoot = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf-8'));
const releaseDir = path.join(projectRoot, 'dist-release');
const unpackedDir = path.join(releaseDir, 'win-unpacked');
const resourcesDir = path.join(unpackedDir, 'resources');
const engineDir = path.join(resourcesDir, 'engine');
const runtimeDir = path.join(engineDir, 'runtime');
const runtimePython = path.join(runtimeDir, 'python.exe');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m10-verify-'));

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

const requiredFiles = [
  path.join(unpackedDir, 'DM PDF Editor.exe'),
  path.join(resourcesDir, 'app.asar'),
  path.join(resourcesDir, 'icon.png'),
  path.join(resourcesDir, 'icon.ico'),
  path.join(engineDir, 'main.py'),
  runtimePython,
  path.join(runtimeDir, 'python313.dll'),
  path.join(runtimeDir, 'msvcp140.dll'),
  path.join(runtimeDir, 'vcruntime140.dll'),
  path.join(runtimeDir, 'pythoncom313.dll'),
  path.join(runtimeDir, 'pywintypes313.dll'),
  path.join(resourcesDir, 'katex', 'katex.min.css'),
  path.join(resourcesDir, 'katex', 'katex.min.js'),
  path.join(releaseDir, `DM PDF Editor Setup ${pkg.version}.exe`),
];

for (const filePath of requiredFiles) {
  assert.ok(fs.existsSync(filePath), `Missing packaged asset: ${filePath}`);
  assert.ok(fs.statSync(filePath).size > 0, `Empty packaged asset: ${filePath}`);
}

assert.equal(
  fs.existsSync(path.join(engineDir, '.venv')),
  false,
  'Machine-bound .venv must NOT be bundled inside resources/engine'
);
assert.equal(
  fs.existsSync(path.join(runtimeDir, 'pyvenv.cfg')),
  false,
  'pyvenv.cfg must NOT exist inside resources/engine/runtime'
);
console.log('[M10 Verify] Verified standalone executable, installer, and portable runtime structure.');

// Clean-PC isolation test: strip PATH and Python env vars completely
const cleanEnv = {
  SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
  WINDIR: process.env.WINDIR ?? 'C:\\Windows',
  TEMP: os.tmpdir(),
  TMP: os.tmpdir(),
  PATH: 'C:\\Windows\\System32;C:\\Windows',
  PYTHONNOUSERSITE: '1',
  PYTHONUTF8: '1',
};

const isolationScript = `
import importlib, sys
from pathlib import Path

rt = Path(r'${runtimeDir}').resolve()
assert Path(sys.prefix).resolve() == rt, f"sys.prefix mismatch: {sys.prefix} != {rt}"
assert Path(sys.base_prefix).resolve() == rt, f"sys.base_prefix mismatch: {sys.base_prefix} != {rt}"

modules = [
    'fastapi', 'uvicorn', 'pymupdf', 'pikepdf', 'PIL', 'cv2', 'onnxruntime',
    'rapidocr_onnxruntime', 'rapid_latex_ocr', 'pyhanko', 'pythoncom',
    'win32com.client', 'pdf2docx', 'docx', 'pptx', 'openpyxl',
    'ebooklib', 'extract_msg', 'edge_tts', 'pillow_heif', 'genanki', 'tokenizers'
]
for name in modules:
    mod = importlib.import_module(name)
    mod_file = getattr(mod, '__file__', None)
    if mod_file:
        resolved = Path(mod_file).resolve()
        assert resolved.is_relative_to(rt), f"Module {name} leaked outside portable runtime: {resolved}"

print(f"ISOLATED_OK {len(modules)}")
`;

const isolationOut = execFileSync(runtimePython, ['-c', isolationScript], {
  env: cleanEnv,
  encoding: 'utf-8',
  windowsHide: true,
});
assert.ok(isolationOut.includes('ISOLATED_OK'), `Unexpected isolation output: ${isolationOut}`);
console.log(`[M10 Verify] Clean-PC stripped-PATH isolation check passed (${isolationOut.trim()}).`);

const origPath = process.env.PATH;
const origPythonHome = process.env.PYTHONHOME;
const origPythonPath = process.env.PYTHONPATH;
process.env.DM_PDF_RESOURCES_DIR = resourcesDir;
process.env.PATH = cleanEnv.PATH;
delete process.env.PYTHONHOME;
delete process.env.PYTHONPATH;

const supervisor = new SidecarSupervisor(projectRoot);

try {
  console.log('[M10 Verify] Booting packaged sidecar using portable runtime...');
  const conn = await supervisor.start();
  const headers = { Authorization: `Bearer ${conn.token}` };

  const healthRes = await fetch(`${conn.baseUrl}/health`, { headers });
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.status, 'ok');
  console.log(`[M10 Verify] Packaged portable sidecar healthy (Python ${health.python_version}).`);

  const mdPdfOut = path.join(tmpDir, 'packaged_katex.pdf');
  await runSseJob(conn, '/api/convert-to-pdf/markdown', {
    output_path: mdPdfOut,
    raw_markdown:
      '# Packaged KaTeX Test\n\nEnergy equation:\n\n$$E = mc^2$$\n\nInline $\\int_0^1 x^2 dx = \\frac{1}{3}$.',
    theme: 'academic',
  });
  assert.ok(fs.existsSync(mdPdfOut) && fs.statSync(mdPdfOut).size > 1024);
  console.log('[M10 Verify] Rendered Markdown+KaTeX to PDF using portable runtime + bundled KaTeX.');

  const voicesRes = await fetch(`${conn.baseUrl}/api/convert-from-pdf/audio/voices`, { headers });
  assert.equal(voicesRes.status, 200, `Audio voices endpoint failed with ${voicesRes.status}`);
  const voicesData = await voicesRes.json();
  assert.ok(
    Array.isArray(voicesData.sapi) && voicesData.sapi.length >= 1,
    `COM SAPI voices missing in portable runtime: ${JSON.stringify(voicesData)}`
  );
  console.log(
    `[M10 Verify] Verified COM subprocess inside portable runtime (${voicesData.sapi.length} SAPI voices detected).`
  );

  const pid = conn.pid;
  await supervisor.stop();
  await new Promise((r) => setTimeout(r, 300));
  let alive = true;
  try {
    process.kill(pid, 0);
  } catch {
    alive = false;
  }
  assert.equal(alive, false, `Orphan packaged sidecar PID ${pid} still running`);
  console.log(`[M10 Verify] Packaged sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  process.env.PATH = origPath;
  if (origPythonHome !== undefined) process.env.PYTHONHOME = origPythonHome;
  if (origPythonPath !== undefined) process.env.PYTHONPATH = origPythonPath;
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
