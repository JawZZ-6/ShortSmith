/** Where the quality gate keeps its records: previews/quality.json (measured) and previews/scorecard.json (judged). */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDir } from '../config.ts';
import { hashFiles, stepInputs } from '../project/inputs.ts';
import type { FrameReport } from './checks.ts';

export interface QualityReport {
  /** The scene step's inputs (scene.json, style.json) the frames were rendered from. */
  sceneHash: string;
  /** Realism checks ran (design §0). */
  real: boolean;
  frames: FrameReport[];
  pass: boolean;
  createdAt: string;
}

export const previewsDir = (id: string) => path.join(projectDir(id), 'previews');

/** Hash of what the scene step approves (scene.json and style.json). */
export function sceneHash(id: string): Promise<string> {
  return hashFiles(id, stepInputs('scene'));
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

export const readQuality = (id: string) => readJson<QualityReport>(path.join(previewsDir(id), 'quality.json'));
export const writeQuality = (id: string, r: QualityReport) => writeJson(path.join(previewsDir(id), 'quality.json'), r);

export interface Answer {
  yes: boolean;
  /** What is on screen that backs the answer. */
  evidence: string;
  /** For a "no": what will change. */
  fix?: string;
}

export interface Scorecard {
  sceneHash: string;
  frames: { file: string; sha256: string; answers: Record<string, Answer> }[];
  pass: boolean;
  createdAt: string;
}

export const readScorecard = (id: string) => readJson<Scorecard>(path.join(previewsDir(id), 'scorecard.json'));
export const writeScorecard = (id: string, s: Scorecard) => writeJson(path.join(previewsDir(id), 'scorecard.json'), s);
