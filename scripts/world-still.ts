/**
 * Stills of J's world for checking the real models without a video render:
 *
 *   SHORTSMITH_HOME=<workspace> SHORTSMITH_BLENDER=<blender> node scripts/world-still.ts \
 *     --inbox <downloads dir> [--only bike-naked,j] --scene <scene.json> --times 1,2.5 --out <dir> [--inspect obj:node,...]
 *
 * Installs the asked slots from the inbox (skipping ones already current), makes a throwaway project with the scene and
 * writes one PNG per time into --out (t<seconds>.png). --inspect prints world positions of objects or their nodes (bones)
 * at each time, for measuring contact. Nothing is approved or rendered as video.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createProject } from '../src/project/state.ts';
import { projectDir } from '../src/config.ts';
import { installWorld } from '../src/world/install.ts';
import { openRenderer } from '../src/render/browser.ts';

const { values } = parseArgs({
  options: {
    inbox: { type: 'string' },
    only: { type: 'string' },
    scene: { type: 'string' },
    times: { type: 'string', default: '0' },
    out: { type: 'string', default: '.' },
    inspect: { type: 'string' },
  },
});

if (values.inbox) {
  const rep = await installWorld(values.inbox, values.only ? { only: values.only.split(',') } : {});
  console.log('install:', JSON.stringify(rep));
  if (rep.problems.length) process.exit(1);
}
if (!values.scene) process.exit(0);

const state = await createProject('world-still');
await writeFile(path.join(projectDir(state.id), 'scene.json'), await readFile(values.scene, 'utf8'), 'utf8');
await mkdir(values.out!, { recursive: true });
const r = await openRenderer(state.id);
try {
  const fps = r.scene.format.fps;
  const queries = (values.inspect ?? '')
    .split(',')
    .filter(Boolean)
    .map((q) => {
      const [object, node] = q.split(':');
      return node ? { object: object!, node } : { object: object! };
    });
  for (const t of values.times!.split(',').map(Number)) {
    const file = path.join(values.out!, `t${t}.png`);
    await writeFile(file, await r.frame(Math.round(t * fps)));
    console.log('wrote', file);
    if (queries.length) {
      const pos = await r.inspect(t, queries);
      queries.forEach((q, i) => console.log(`  ${q.object}${q.node ? ':' + q.node : ''} @${t}s`, pos[i]!.map((v) => v.toFixed(3)).join(' ')));
    }
  }
} finally {
  await r.close();
}
