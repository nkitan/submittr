import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionRequest, ExecutionResult } from '../../core/src/types';

export interface RuntimeInfo {
  readonly language: string;
  readonly version: string;
  readonly aliases: readonly string[];
  readonly enabled: boolean;
}

export const SUPPORTED_RUNTIMES: readonly RuntimeInfo[] = [
  { language: 'javascript', version: 'bun', aliases: ['js', 'node'], enabled: true },
  { language: 'typescript', version: 'bun', aliases: ['ts'], enabled: true },
  { language: 'python', version: '3', aliases: ['py'], enabled: true },
];

const DEFAULT_TIMEOUT_MS = 3000;
const MAX_TIMEOUT_MS = 10_000;
export const MAX_OUTPUT_BYTES = 64 * 1024;
export const MAX_STDIN_BYTES = 64 * 1024;

export function resolveRuntime(language: string): RuntimeInfo | null {
  const key = language.trim().toLowerCase();
  return (
    SUPPORTED_RUNTIMES.find(
      (r) => r.language === key || r.aliases.includes(key),
    ) ?? null
  );
}

interface CappedStream {
  readonly text: string;
  readonly truncated: boolean;
}

async function collectCapped(
  stream: ReadableStream<Uint8Array>,
  cap: number,
  onExceed: () => void,
): Promise<CappedStream> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.length > cap) {
        const remaining = cap - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        onExceed();
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return { text: truncated ? `${text}\n[truncated]` : text, truncated };
}

export async function executeSnippet(
  req: ExecutionRequest,
  execEnabled: boolean,
): Promise<ExecutionResult> {
  if (!execEnabled) {
    throw new Error('Code execution is disabled. Set SUBMITTR_ENABLE_EXEC=true to enable.');
  }

  const runtime = resolveRuntime(req.language);
  if (!runtime) {
    throw new Error(`Unsupported language: ${req.language}`);
  }

  const requestedTimeout =
    typeof req.timeoutMs === 'number' && Number.isFinite(req.timeoutMs)
      ? req.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.max(100, Math.min(MAX_TIMEOUT_MS, Math.round(requestedTimeout)));

  const stdin = req.stdin ?? '';
  if (Buffer.byteLength(stdin, 'utf8') > MAX_STDIN_BYTES) {
    throw new Error(`stdin exceeds ${MAX_STDIN_BYTES} byte limit`);
  }

  let cmd: string[];
  if (runtime.language === 'javascript' || runtime.language === 'typescript') {
    cmd = ['bun', '-e', req.code];
  } else {
    cmd = ['python3', '-I', '-c', req.code];
  }

  const workDir = mkdtempSync(join(tmpdir(), 'submittr-exec-'));
  const started = performance.now();
  try {
    const proc = Bun.spawn(cmd, {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      cwd: workDir,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: workDir,
        TMPDIR: workDir,
      },
    });

    let timedOut = false;
    let killedForOutput = false;
    const killProcess = (signal: 'SIGKILL' = 'SIGKILL'): void => {
      try {
        proc.kill(signal);
      } catch {
        // Process already exited.
      }
    };
    const killForOutput = (): void => {
      if (killedForOutput) return;
      killedForOutput = true;
      killProcess();
    };

    try {
      if (stdin) proc.stdin.write(stdin);
      await proc.stdin.end();
    } catch {
      // Child may exit before consuming all stdin; exit code and stderr tell the story.
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killProcess();
    }, timeoutMs);

    const [stdoutResult, stderrResult] = await Promise.all([
      collectCapped(proc.stdout, MAX_OUTPUT_BYTES, killForOutput),
      collectCapped(proc.stderr, MAX_OUTPUT_BYTES, killForOutput),
    ]);
    clearTimeout(timer);
    const exitCode = await proc.exited;

    const stderrBase = stderrResult.text;
    const stderr = timedOut ? `${stderrBase}\nExecution timed out.` : stderrBase;
    return {
      language: runtime.language,
      stdout: stdoutResult.text,
      stderr,
      exitCode: timedOut ? 124 : exitCode,
      durationMs: Math.round(performance.now() - started),
      timedOut,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
