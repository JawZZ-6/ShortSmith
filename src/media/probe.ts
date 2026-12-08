import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffprobe from 'ffprobe-static';

const run = promisify(execFile);

/** Duration in seconds of a media file (ffprobe). */
export async function mediaDuration(file: string): Promise<number> {
  const { stdout } = await run(ffprobe.path, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], {
    windowsHide: true,
  });
  const d = Number(stdout.trim());
  if (!Number.isFinite(d)) throw new Error(`could not read the duration of ${file}`);
  return d;
}
