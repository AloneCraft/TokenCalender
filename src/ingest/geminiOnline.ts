import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Check permission immediately before dispatch and discard late responses after opt-out.
export async function readGeminiOnline(
  enabled: () => boolean,
  query: (path: string, args: string[], options: { cwd: string; windowsHide: boolean; timeout: number; maxBuffer: number }) => Promise<{stdout: string}> = run,
) {
  if (!enabled()) return null;
  const bin = join(homedir(), '.gemini', 'bin');
  const { stdout } = await query(join(bin, process.platform === 'win32' ? 'agy.exe' : 'agy'),
    ['usage', '--json'], { cwd: bin, windowsHide: true, timeout: 20000, maxBuffer: 1024 * 1024 });
  return enabled() ? stdout : null;
}
