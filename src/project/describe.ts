import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { clip } from '../assets/project-assets.ts';
import { projectDir } from '../config.ts';
import { parseWordsFile } from '../scene/schema.ts';
import type { Step } from './state.ts';

const MAX_SCRIPT = 2000;

/**
 * What the user is approving, read from the project files (not from the model's chat message), for the approval form:
 * the script text, the audio path, the shot list, the contact sheet, the preview frames or the video.
 */
export async function describeForApproval(id: string, step: Step): Promise<string> {
  const dir = projectDir(id);
  const read = (rel: string) => readFile(path.join(dir, rel), 'utf8');
  try {
    switch (step) {
      case 'script': {
        const text = (await read('script.md')).trim();
        return text.length > MAX_SCRIPT ? text.slice(0, MAX_SCRIPT) + '…' : text;
      }
      case 'narration': {
        const words = parseWordsFile(JSON.parse(await read('audio/words.json')));
        const end = words.length ? words[words.length - 1].end : 0;
        return `Listen to: ${path.join(dir, 'audio', 'narration.wav')} (${words.length} words, ${end.toFixed(1)} s)`;
      }
      case 'storyboard': {
        const sb = JSON.parse(await read('storyboard.json')) as { shots: { id: string; from: number; to: number; onScreen: string; camera: { type: string } }[] };
        const lines = sb.shots.slice(0, 20).map((s) => `${clip(s.id, 20)} ${s.from}-${s.to} s, ${clip(s.camera.type, 12)}: ${clip(s.onScreen, 100)}`);
        if (sb.shots.length > 20) lines.push(`… and ${sb.shots.length - 20} more shots`);
        return lines.join('\n');
      }
      case 'assets':
        return `Contact sheet: ${path.join(dir, 'assets', 'contact-sheet.png')}`;
      case 'scene': {
        const frames = (await readdir(path.join(dir, 'previews')).catch(() => [] as string[])).filter((f) => f.endsWith('.png'));
        return frames.length ? `Preview frames:\n${frames.map((f) => path.join(dir, 'previews', f)).join('\n')}` : 'No preview frames were rendered.';
      }
      case 'render':
        return `Video: ${path.join(dir, 'out', 'final.mp4')}`;
    }
  } catch {
    return '';
  }
}
