import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { validateScene } from '../../src/scene/validate.ts';
import { motionWarnings } from '../../src/scene/motion-lint.ts';
import { SceneSchema } from '../../src/scene/schema.ts';
import { GENERIC_RIG } from '../../src/world/bike-motion.ts';
import { makeProject, setupWorkspace, withWorld } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
async function asset(id: string, patch: Record<string, unknown>, rig = false) {
  const dir = path.join(ws.home, 'library', id);
  await cp(path.join(ws.home, 'library', 'box-01'), dir, { recursive: true });
  const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
  Object.assign(meta, { id }, patch);
  await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));
  if (rig) await writeFile(path.join(dir, 'rig.json'), JSON.stringify(GENERIC_RIG));
}
const credit = { title: 't', author: 'a', source: 'https://x', license: 'CC-BY-4.0' };
const clips = ['idle', 'walk', ...['bike-naked', 'bike-racing'].flatMap((b) => [...['neutral', 'tuck', 'footdown'].map((p) => `ride-${b}-${p}`), `mount-${b}`, `dismount-${b}`])];
beforeEach(async () => {
  ws = await setupWorkspace('ride');
  await asset('bike-naked', { canon: { slot: 'bike-naked', sourceSha: 'x', recipe: 'bike', recipeVersion: '1', credit } }, true);
  await asset('j', { animations: clips, canon: { slot: 'j', sourceSha: 'c', recipe: 'rider', recipeVersion: '1', bikes: ['bike-naked', 'bike-racing'], credit } });
});
afterEach(async () => {
  await ws.cleanup();
});

type Obj = Record<string, unknown>;
function scene(rider: Obj, speed = [{ t: 0, kmh: 30 }], pathPts = [[0, 0, 0], [0, 0, -80]]) {
  return withWorld({
    version: 1,
    format: { width: 1080, height: 1920, fps: 30, duration: 4 },
    objects: [
      { id: 'moto', asset: 'lib:bike-naked', transform: { position: [0, 0, 0] }, bike: { path: pathPts, speed } },
      { id: 'rider', asset: 'lib:j', transform: { position: [0, 0, 0] }, attach: [{ to: 'moto', from: 0 }], animation: { clip: 'ride-bike-naked-neutral' }, ...rider },
    ],
    camera: [{ shot: 's1', from: 0, to: 4, type: 'static', position: [0, 2, 8], lookAt: 'moto' }],
  });
}
const errs = async (s: unknown) => (await validateScene(await makeProject(s as never))).errors.map((e) => e.message).join('\n');
const warns = async (s: unknown) => ((await validateScene(await makeProject(s as never))).warnings ?? []).map((e) => e.message).join('\n');

describe('riding J on a bike', () => {
  it('a valid ride passes', async () => {
    expect(await errs(scene({}))).not.toMatch(/rides|J's bikes/);
  });

  it("refuses another bike's clip and names the right ones", async () => {
    expect(await errs(scene({ animation: { clip: 'ride-bike-racing-neutral' } }))).toMatch(
      /J rides moto with ride-bike-naked-neutral, ride-bike-naked-tuck, ride-bike-naked-footdown, mount-bike-naked or dismount-bike-naked/,
    );
  });

  it('refuses a walk clip during the ride, also in a later segment', async () => {
    expect(await errs(scene({ animation: { clip: 'ride-bike-naked-neutral', then: [{ clip: 'walk', at: 2 }] } }))).toMatch(/J rides moto with ride-bike-naked-neutral/);
    expect(await errs(scene({ attach: [{ to: 'moto', from: 0, until: 2 }], animation: { clip: 'ride-bike-naked-neutral', then: [{ clip: 'walk', at: 2 }] } }))).not.toMatch(/J rides/);
  });

  it('refuses a node or an offset on the hold', async () => {
    expect(await errs(scene({ attach: [{ to: 'moto', from: 0, offset: [0, 0.1, 0] }] }))).toMatch(/J sits on moto by his riding clip: remove node, childNode, offset and rotation from the hold/);
  });

  it('refuses a riding clip that plays after the bike lets J go, or with no bike holding him', async () => {
    expect(await errs(scene({ attach: [{ to: 'moto', from: 0, until: 3 }] }))).toMatch(/J plays ride-bike-naked-neutral from 3s to 4s while no bike-naked holds him/);
    expect(await errs(scene({ attach: undefined }))).toMatch(/J plays ride-bike-naked-neutral from 0s to 4s while no bike-naked holds him/);
    expect(await errs(scene({ attach: [{ to: 'moto', from: 0, until: 3 }], animation: { clip: 'ride-bike-naked-neutral', then: [{ clip: 'idle', at: 3 }] } }))).not.toMatch(/J plays/);
  });

  it('refuses J riding a parked bike', async () => {
    const s = scene({}) as { objects: { bike?: unknown }[] };
    s.objects[0]!.bike = { parked: true };
    expect(await errs(s)).toMatch(/J cannot ride moto while it is parked on its kickstand/);
  });

  it('J gets on and off only while the bike stands still', async () => {
    const still = [{ t: 0, kmh: 0 }];
    expect(await errs(scene({ animation: { clip: 'mount-bike-naked' } }, still))).not.toMatch(/gets on or off|J rides|J plays/);
    expect(await errs(scene({ animation: { clip: 'mount-bike-naked', then: [{ clip: 'ride-bike-naked-neutral', at: 2.4 }] } }, [{ t: 0, kmh: 0 }, { t: 2.4, kmh: 0 }, { t: 4, kmh: 20 }]))).not.toMatch(/gets on or off/);
    expect(await errs(scene({ animation: { clip: 'mount-bike-naked' } }, [{ t: 0, kmh: 0 }, { t: 1, kmh: 10 }]))).toMatch(
      /J gets on or off moto only while it stands still, but it moves at .* km\/h at .*s during mount-bike-naked: give its speed 0 km\/h from 0s to 2.4s/,
    );
    // Getting off: same rule.
    expect(await errs(scene({ attach: [{ to: 'moto', from: 0, until: 4 }], animation: { clip: 'ride-bike-naked-footdown', then: [{ clip: 'dismount-bike-naked', at: 1.5 }] } }))).toMatch(/only while it stands still.*dismount-bike-naked/);
  });

  it('warns when J starts getting on far from where the clip stands him', async () => {
    const still = [{ t: 0, kmh: 0 }];
    const far = scene({ transform: { position: [5, 0, 0] }, attach: [{ to: 'moto', from: 1 }], animation: { clip: 'idle', then: [{ clip: 'mount-bike-naked', at: 1 }] } }, still);
    expect(await errs(far)).toBe('');
    expect(await warns(far)).toMatch(/J is 5\.\d+ m from where mount-bike-naked starts him \(on moto's left, beside the left peg\) at 1s/);
    const near = scene({ transform: { position: [GENERIC_RIG.points.pegLeft[0] - 0.3, 0, GENERIC_RIG.points.pegLeft[2]] }, attach: [{ to: 'moto', from: 1 }], animation: { clip: 'idle', then: [{ clip: 'mount-bike-naked', at: 1 }] } }, still);
    expect(await warns(near)).not.toMatch(/from where mount/);
  });

  it("refuses anyone else on a J's-world bike", async () => {
    expect(await errs(scene({ asset: 'lib:box-01', animation: undefined }))).toMatch(/only J rides J's bikes: use lib:j/);
  });
});

describe('ride lint', () => {
  const lint = (s: unknown) => motionWarnings(SceneSchema.parse(s)).map((w) => w.message).join('\n');
  it("warns when J's hands would leave the grips in a tight slow turn", () => {
    const tight = scene({}, [{ t: 0, kmh: 8 }], [[0, 0, 0], [0, 0, -2], [2, 0, -3], [3, 0, -10]]);
    expect(lint(tight)).toMatch(/J's hands leave the grips when moto turns its bars past 8° at [\d.]+s/);
  });
  it('warns about a foot down while the bike moves', () => {
    expect(lint(scene({ animation: { clip: 'ride-bike-naked-footdown' } }))).toMatch(/J has a foot down on moto at 0s while it moves: use neutral until it stops/);
    expect(lint(scene({ animation: { clip: 'ride-bike-naked-footdown' } }, [{ t: 0, kmh: 0 }]))).not.toMatch(/foot down/);
  });
});
