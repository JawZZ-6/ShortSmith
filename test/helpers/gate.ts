import path from 'node:path';
import { previewsDir, sceneHash, writeJson, writeQuality } from '../../src/gate/store.ts';

/** Writes a passing quality report and scorecard for the project's current scene (for tests that are not about the gate). */
export async function passGate(id: string): Promise<void> {
  const hash = await sceneHash(id);
  const file = path.join(previewsDir(id), 't0.png');
  await writeQuality(id, { sceneHash: hash, real: false, frames: [{ time: 0, file, sha256: 'test', checks: [], pass: true }], pass: true, createdAt: new Date().toISOString() });
  await writeJson(path.join(previewsDir(id), 'scorecard.json'), { sceneHash: hash, frames: [{ file, sha256: 'test', answers: {} }], pass: true, createdAt: new Date().toISOString() });
}
