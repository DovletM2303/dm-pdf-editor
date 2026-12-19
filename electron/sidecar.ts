import { ChildProcess, execFileSync, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';

export interface EngineConnectionInfo {
  baseUrl: string;
  token: string;
  port: number;
  pid: number | null;
}

export class SidecarSupervisor {
  private child: ChildProcess | null = null;
  private port = 0;
  private token = '';
  private projectRoot: string;
  private stopping = false;
  private ready = false;
  private startPromise: Promise<EngineConnectionInfo> | null = null;

  constructor(projectRoot: string) {
    this.projectRoot = projectRoot;
  }

  public getConnection(): EngineConnectionInfo {
    return {
      baseUrl: `http://127.0.0.1:${this.port}`,
      token: this.token,
      port: this.port,
      pid: this.child?.pid ?? null,
    };
  }

  private resolveResourcesDir(): string {
    const envDir = (process.env.DM_PDF_RESOURCES_DIR ?? '').trim();
    if (envDir) {
      return envDir;
    }
    return process.resourcesPath ?? '';
  }

  private resolveEngineDir(): string {
    const resourcesDir = this.resolveResourcesDir();
    if (resourcesDir) {
      const prodEngine = path.join(resourcesDir, 'engine');
      if (
        fs.existsSync(path.join(prodEngine, 'main.py')) ||
        fs.existsSync(path.join(prodEngine, 'dm-pdf-engine.exe'))
      ) {
        return prodEngine;
      }
    }
    return path.join(this.projectRoot, 'engine');
  }

  private resolveKatexDir(engineDir: string): string | null {
    const candidates = [
      path.join(this.resolveResourcesDir(), 'katex'),
      path.join(engineDir, 'assets', 'katex'),
      path.join(this.projectRoot, 'node_modules', 'katex', 'dist'),
    ];
    for (const candidate of candidates) {
      if (
        candidate &&
        fs.existsSync(path.join(candidate, 'katex.min.css')) &&
        fs.existsSync(path.join(candidate, 'katex.min.js'))
      ) {
        return candidate;
      }
    }
    return null;
  }

  private resolvePythonBin(engineDir: string): string {
    const portableRuntime = path.join(engineDir, 'runtime', 'python.exe');
    if (fs.existsSync(portableRuntime)) {
      return portableRuntime;
    }
    const winVenv = path.join(engineDir, '.venv', 'Scripts', 'python.exe');
    if (fs.existsSync(winVenv)) {
      return winVenv;
    }
    const posixVenv = path.join(engineDir, '.venv', 'bin', 'python');
    if (fs.existsSync(posixVenv)) {
      return posixVenv;
    }
    return 'python';
  }

  private findEphemeralPort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = net.createServer();
      server.unref();
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          server.close(() => reject(new Error('Failed to bind ephemeral port.')));
          return;
        }
        const boundPort = address.port;
        server.close(() => resolve(boundPort));
      });
    });
  }

  public async start(): Promise<EngineConnectionInfo> {
    if (this.ready && this.child && this.child.exitCode === null) {
      return this.getConnection();
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.spawnAndWaitForHealth().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async spawnAndWaitForHealth(): Promise<EngineConnectionInfo> {
    this.stopping = false;
    this.ready = false;
    this.port = await this.findEphemeralPort();
    this.token = crypto.randomBytes(32).toString('hex');

    const engineDir = this.resolveEngineDir();
    const katexDir = this.resolveKatexDir(engineDir);
    const frozenBin = path.join(engineDir, 'dm-pdf-engine.exe');
    const useFrozen = fs.existsSync(frozenBin);
    const bootstrapScript = path.join(engineDir, 'bootstrap.py');
    const useBootstrap = !useFrozen && fs.existsSync(bootstrapScript);
    const executable = useFrozen ? frozenBin : this.resolvePythonBin(engineDir);

    const args = useFrozen
      ? ['--host', '127.0.0.1', '--port', String(this.port)]
      : useBootstrap
      ? ['-u', 'bootstrap.py', '--host', '127.0.0.1', '--port', String(this.port)]
      : [
          '-m',
          'uvicorn',
          'main:app',
          '--host',
          '127.0.0.1',
          '--port',
          String(this.port),
          '--no-access-log',
        ];

    const stderrChunks: string[] = [];
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONNOUSERSITE: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      DM_PDF_SESSION_TOKEN: this.token,
      DM_PDF_PARENT_PID: String(process.pid),
    };
    delete env.PYTHONHOME;
    delete env.PYTHONPATH;
    if (katexDir) {
      env.DM_PDF_KATEX_DIR = katexDir;
    }

    const spawned = spawn(executable, args, {
      cwd: engineDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    this.child = spawned;

    spawned.once('exit', () => {
      if (this.child === spawned) {
        this.ready = false;
        this.child = null;
      }
    });

    spawned.stderr?.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 25) {
        stderrChunks.push(chunk.toString('utf-8'));
      }
    });

    await this.waitForHealth(60000, stderrChunks, useBootstrap);
    this.ready = true;
    return this.getConnection();
  }

  private waitForStdoutMarker(
    spawned: ChildProcess,
    marker: string,
    timeoutMs: number,
    stderrChunks: string[]
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (spawned.exitCode !== null) {
        reject(
          new Error(
            `Python engine exited early (code ${spawned.exitCode}): ${stderrChunks.join('')}`
          )
        );
        return;
      }

      let buffer = '';
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        spawned.stdout?.off('data', onStdout);
        spawned.off('exit', onExit);
      };

      const onStdout = (chunk: Buffer) => {
        buffer += chunk.toString('utf-8');
        if (buffer.includes(marker)) {
          settled = true;
          cleanup();
          resolve();
        }
      };

      const onExit = (code: number | null) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(
            new Error(
              `Python engine exited early (code ${code}): ${stderrChunks.join('')}`
            )
          );
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(
            new Error(
              `Timed out waiting for Python engine readiness signal. Details: ${stderrChunks.join('')}`
            )
          );
        }
      }, timeoutMs);

      spawned.stdout?.on('data', onStdout);
      spawned.once('exit', onExit);
    });
  }

  private async waitForHealth(
    timeoutMs: number,
    stderrChunks: string[],
    expectMarker = false
  ): Promise<void> {
    const url = `http://127.0.0.1:${this.port}/health`;

    if (expectMarker && this.child) {
      try {
        await this.waitForStdoutMarker(this.child, 'DM_ENGINE_READY', timeoutMs, stderrChunks);
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${this.token}` },
        });
        if (res.ok) {
          return;
        }
        throw new Error(`Health check returned HTTP ${res.status}`);
      } catch (err) {
        await this.stop();
        throw err;
      }
    }

    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (this.child && this.child.exitCode !== null) {
        throw new Error(
          `Python engine exited early (code ${this.child.exitCode}): ${stderrChunks.join('')}`
        );
      }

      try {
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${this.token}` },
        });
        if (res.ok) {
          return;
        }
      } catch {
        // Sidecar still starting up
      }

      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    await this.stop();
    throw new Error(
      `Timed out waiting for Python engine health check. Details: ${stderrChunks.join('')}`
    );
  }

  public async stop(): Promise<void> {
    this.ready = false;
    this.startPromise = null;
    if (this.stopping || !this.child) {
      return;
    }
    this.stopping = true;
    const pid = this.child.pid;

    if (this.port > 0 && this.token) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 500);
        await fetch(`http://127.0.0.1:${this.port}/shutdown`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.token}` },
          signal: controller.signal,
        });
        clearTimeout(timer);
      } catch {
        // Ignore if already shutting down or unreachable
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 150));

    if (pid) {
      this.killProcessTree(pid);
    }
    this.child = null;
  }

  public stopSync(): void {
    this.ready = false;
    this.startPromise = null;
    const pid = this.child?.pid;
    if (pid) {
      this.killProcessTree(pid);
    }
    this.child = null;
  }

  private killProcessTree(pid: number): void {
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {
        // Process already terminated
      }
      return;
    }

    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Process already terminated
    }
  }
}
