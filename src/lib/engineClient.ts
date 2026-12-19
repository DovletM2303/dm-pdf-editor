import { EngineConnectionInfo, JobSnapshot, PdfInspectionResult } from '../types';

let cachedConnection: EngineConnectionInfo | null = null;
let pendingConnection: Promise<EngineConnectionInfo> | null = null;

export function invalidateEngineConnection(): void {
  cachedConnection = null;
  pendingConnection = null;
}

export async function getEngineConnection(): Promise<EngineConnectionInfo> {
  if (cachedConnection) {
    return cachedConnection;
  }
  if (pendingConnection) {
    return pendingConnection;
  }
  if (!window.dmPdfApi) {
    throw new Error('Electron preload bridge (dmPdfApi) is unavailable.');
  }
  pendingConnection = window.dmPdfApi
    .getEngineConnection()
    .then((conn) => {
      cachedConnection = conn;
      return conn;
    })
    .finally(() => {
      pendingConnection = null;
    });
  return pendingConnection;
}

async function fetchWithReconnect(
  buildRequest: (conn: EngineConnectionInfo) => { url: string; init?: RequestInit }
): Promise<Response> {
  const conn = await getEngineConnection();
  const req = buildRequest(conn);
  try {
    return await fetch(req.url, req.init);
  } catch (err) {
    if (err instanceof TypeError) {
      invalidateEngineConnection();
      const fresh = await getEngineConnection();
      const retryReq = buildRequest(fresh);
      return await fetch(retryReq.url, retryReq.init);
    }
    throw err;
  }
}

export async function checkEngineHealth(): Promise<{
  status: string;
  engine: string;
  python_version: string;
}> {
  const conn = await getEngineConnection();
  try {
    const res = await fetch(`${conn.baseUrl}/health`, {
      headers: { Authorization: `Bearer ${conn.token}` },
    });
    if (!res.ok) {
      invalidateEngineConnection();
      throw new Error(`Engine health check failed (${res.status})`);
    }
    return res.json();
  } catch (err) {
    invalidateEngineConnection();
    throw err;
  }
}

export async function inspectPdf(
  filePath: string,
  password?: string
): Promise<PdfInspectionResult> {
  const res = await fetchWithReconnect((conn) => ({
    url: `${conn.baseUrl}/api/pdf/inspect`,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${conn.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file_path: filePath, password: password ?? null }),
    },
  }));
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || 'Failed to inspect PDF');
  }
  return res.json();
}

export async function fetchPdfBytes(filePath: string): Promise<Uint8Array> {
  const res = await fetchWithReconnect((conn) => ({
    url: `${conn.baseUrl}/api/pdf/stream?path=${encodeURIComponent(filePath)}`,
    init: {
      headers: { Authorization: `Bearer ${conn.token}` },
    },
  }));
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || 'Failed to load PDF stream');
  }
  const buffer = await res.arrayBuffer();
  return new Uint8Array(buffer);
}

export async function startXrayJob(
  filePath: string,
  password?: string,
  stepDelayMs = 35
): Promise<JobSnapshot> {
  const res = await fetchWithReconnect((conn) => ({
    url: `${conn.baseUrl}/api/jobs/xray`,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${conn.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        file_path: filePath,
        password: password ?? null,
        step_delay_ms: stepDelayMs,
      }),
    },
  }));
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || 'Failed to start X-Ray job');
  }
  return res.json();
}

export async function cancelJob(jobId: string): Promise<JobSnapshot> {
  const res = await fetchWithReconnect((conn) => ({
    url: `${conn.baseUrl}/api/jobs/${encodeURIComponent(jobId)}/cancel`,
    init: {
      method: 'POST',
      headers: { Authorization: `Bearer ${conn.token}` },
    },
  }));
  if (!res.ok) {
    throw new Error(`Failed to cancel job (${res.status})`);
  }
  return res.json();
}

export async function subscribeToJobEvents(
  jobId: string,
  onUpdate: (snapshot: JobSnapshot) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetchWithReconnect((conn) => ({
    url: `${conn.baseUrl}/api/jobs/${encodeURIComponent(jobId)}/events`,
    init: {
      headers: { Authorization: `Bearer ${conn.token}` },
      signal,
    },
  }));
  if (!res.ok || !res.body) {
    throw new Error(`Failed to open SSE stream (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      const line = part
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) {
        continue;
      }
      const snapshot = JSON.parse(line.slice(6)) as JobSnapshot;
      onUpdate(snapshot);
      if (
        snapshot.status === 'completed' ||
        snapshot.status === 'failed' ||
        snapshot.status === 'cancelled'
      ) {
        return;
      }
    }
  }
}
