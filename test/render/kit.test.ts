// @gpu — renders kit machines in headless Chromium.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openRenderer, type Renderer } from '../../src/render/browser.ts';
import { listAssets } from '../../src/library/write.ts';
import { pistonTravel, valveLift } from '../../src/runtime/mechanism.ts';
import { kitMechanism } from '../../src/kit/registry.ts';
import { makeProject, setupWorkspace } from '../helpers/workspace.ts';
import { engineScene } from '../helpers/kit.ts';
import { pngPixels } from '../helpers/png.ts';

describe('kit machines in the renderer', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let r: Renderer;
  beforeAll(async () => {
    ws = await setupWorkspace('render-kit');
    expect((await listAssets()).some((m) => m.kit)).toBe(false); // nothing built on this "PC" yet
    r = await openRenderer(
      await makeProject(
        engineScene({
          overlays: [{ type: 'label', text: 'Piston', anchor: { object: 'engine', node: 'piston' }, start: 0, end: 2, exit: 'none', enter: 'none', background: '#ff00ff' }],
        }),
        'kit render',
      ),
    );
  });
  afterAll(async () => {
    await r?.close();
    await ws.cleanup();
  });

  it('built the engine on demand', async () => {
    expect((await listAssets()).some((m) => m.kit?.type === 'engine-4t-single')).toBe(true);
  });

  it('moves the piston by the crank-slider: a full stroke lower at 180°', async () => {
    const [top] = await r.inspect(0, [{ object: 'engine', node: 'piston' }]);
    const [bottom] = await r.inspect(0.5, [{ object: 'engine', node: 'piston' }]);
    expect(top[1] - bottom[1]).toBeCloseTo(0.0578, 3);
    const [quarter] = await r.inspect(0.25, [{ object: 'engine', node: 'piston' }]);
    expect(top[1] - quarter[1]).toBeCloseTo(pistonTravel(90, 0.0578, 0.103), 4);
  });

  it('opens the intake valve by its lift and turns the cam at half speed', async () => {
    const def = kitMechanism('engine-4t-single', {});
    const [v0] = await r.inspect(0, [{ object: 'engine', node: 'intake-valve' }]);
    const [v1] = await r.inspect(0.25, [{ object: 'engine', node: 'intake-valve' }]);
    const moved = Math.hypot(v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]);
    const j = def.joints.find((x) => x.kind === 'valve' && x.node === 'intake-valve') as { openDeg: number; closeDeg: number; liftM: number };
    expect(moved).toBeCloseTo(valveLift(90, j.openDeg, j.closeDeg, j.liftM) - valveLift(0, j.openDeg, j.closeDeg, j.liftM), 4);
  });

  it('keeps a label on the piston: it is drawn lower at 180° than at 0°', async () => {
    /** Mean row of the label's magenta box. */
    const boxY = (png: Buffer) => {
      const { width, height, at } = pngPixels(png);
      let sum = 0;
      let n = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x += 2) {
          const [cr, cg, cb] = at(x, y);
          if (cr > 200 && cb > 200 && cg < 60) {
            sum += y;
            n++;
          }
        }
      }
      expect(n).toBeGreaterThan(50);
      return sum / n;
    };
    const top = boxY(await r.frame(0));
    const bottom = boxY(await r.frame(15));
    // A 57.8 mm stroke seen from 0.9 m with a 35° lens on a 960 px frame is about 100 px.
    expect(bottom - top).toBeGreaterThan(60);
  });

  it('renders a frame byte-identically twice', async () => {
    const a = await r.frame(15);
    const b = await r.frame(15);
    expect(Buffer.compare(a, b)).toBe(0);
  });
});
