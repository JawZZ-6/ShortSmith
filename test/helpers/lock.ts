import { spawn } from 'node:child_process';

/**
 * Windows only: holds `file` open from another process with read-only sharing (like a video player can),
 * so it cannot be replaced or deleted until the holder exits or `seconds` pass.
 */
export function holdOpenExclusive(file: string, seconds: number): { ready: Promise<void>; kill: () => void } {
  const script =
    `$f = [System.IO.File]::Open($env:LOCK_FILE, 'Open', 'Read', 'Read'); ` +
    `[Console]::Out.WriteLine('locked'); [Console]::Out.Flush(); Start-Sleep -Seconds ${seconds}; $f.Close()`;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, LOCK_FILE: file },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (d: Buffer) => {
      if (d.toString().includes('locked')) resolve();
    });
    child.on('exit', (code) => reject(new Error(`lock holder exited early (${code})`)));
  });
  return { ready, kill: () => child.kill() };
}
