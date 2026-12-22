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
const MAX_OUTPUT_BYTES = 64 * 1024;

function truncate(text: string): string {
  if (text.length <= MAX_OUTPUT_BYTES) return text;
  return `${text.slice(0, MAX_OUTPUT_BYTES)}\n[truncated]`;
}

export function resolveRuntime(language: string): RuntimeInfo | null {
  const key = language.trim().toLowerCase();
  return (
    SUPPORTED_RUNTIMES.find(
      (r) => r.language === key || r.aliases.includes(key),
    ) ?? null
  );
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

  const timeoutMs = Math.max(
    100,
    Math.min(MAX_TIMEOUT_MS, req.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  );

  let cmd: string[];
  if (runtime.language === 'javascript' || runtime.language === 'typescript') {
    cmd = ['bun', '-e', req.code];
  } else {
    cmd = ['python3', '-I', '-c', req.code];
  }

  const started = performance.now();
  const proc = Bun.spawn(cmd, {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: '/tmp',
    },
  });

  if (req.stdin) {
    proc.stdin.write(req.stdin);
  }
  await proc.stdin.end();

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill();
  }, timeoutMs);

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);

  return {
    language: runtime.language,
    stdout: truncate(stdout),
    stderr: timedOut ? `${truncate(stderr)}\nExecution timed out.` : truncate(stderr),
    exitCode: timedOut ? 124 : exitCode,
    durationMs: Math.round(performance.now() - started),
    timedOut,
  };
}
