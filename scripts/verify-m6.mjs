import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SidecarSupervisor } = require('../dist-electron/sidecar.js');

const projectRoot = path.resolve(import.meta.dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pdf-m6-verify-'));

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
  console.log('[M6 Verify] Starting sidecar...');
  const conn = await supervisor.start();

  // 1. Vector SVG -> PDF
  const svgFile = path.join(tmpDir, 'logo.svg');
  const svgPdf = path.join(tmpDir, 'svg.pdf');
  fs.writeFileSync(
    svgFile,
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#4f46e5"/><text x="20" y="65" fill="#fff" font-size="22">DM PDF M6</text></svg>',
    'utf-8'
  );
  const imgRes = await runSseJob(conn, '/api/convert-to-pdf/images', {
    file_paths: [svgFile],
    output_path: svgPdf,
    page_size: 'A4',
  });
  assert.equal(imgRes.vector_svg_count, 1);
  console.log('[M6 Verify] Images/SVG to PDF verified.');

  // 2. Markdown + KaTeX -> PDF
  const mdPdf = path.join(tmpDir, 'md.pdf');
  const mdRes = await runSseJob(conn, '/api/convert-to-pdf/markdown', {
    raw_markdown: '# Live Verification\n\nFormula: $a^2 + b^2 = c^2$',
    output_path: mdPdf,
    theme: 'modern',
  });
  assert.ok(mdRes.page_count >= 1 && fs.existsSync(mdPdf));
  console.log(`[M6 Verify] Markdown to PDF (${mdRes.renderer}) verified.`);

  // 3. LaTeX -> PDF
  const texPdf = path.join(tmpDir, 'latex.pdf');
  const texRes = await runSseJob(conn, '/api/convert-to-pdf/latex', {
    raw_latex: '\\title{Verify TeX}\\begin{document}\\maketitle\\section{Test}$E=mc^2$\\end{document}',
    output_path: texPdf,
  });
  assert.ok(texRes.page_count >= 1 && fs.existsSync(texPdf));
  console.log(`[M6 Verify] LaTeX to PDF (${texRes.engine_used}) verified.`);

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
  console.log(`[M6 Verify] Sidecar PID ${pid} terminated cleanly (zero orphans).`);
} finally {
  await supervisor.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
