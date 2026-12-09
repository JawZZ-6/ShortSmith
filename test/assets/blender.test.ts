// @gpu — the export is normalized in the bakery page. The real run needs Blender: set SHORTSMITH_TEST_BLENDER to a
// blender executable (or a stand-in that runs the script with the bpy module); without it that test is skipped.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { blenderScript, checkBlenderCode, importBlender, NO_BLENDER } from '../../src/assets/blender.ts';
import { readAsset } from '../../src/library/read.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('blender');
});
afterEach(async () => {
  await ws.cleanup();
});

describe('Blender code guard', () => {
  it('allows modelling code and refuses file, system and app access', () => {
    expect(() => checkBlenderCode("import math\nfrom mathutils import Vector\nbpy.ops.mesh.primitive_cube_add(size=1)\nm = material('a', '#ff0000')\nb = m.node_tree.nodes['Principled BSDF'].inputs['Roughness']")).not.toThrow();
    expect(() => checkBlenderCode('import os')).toThrow(/may import only/);
    expect(() => checkBlenderCode('from subprocess import run')).toThrow(/may import only/);
    expect(() => checkBlenderCode("open('/etc/passwd')")).toThrow(/builtin/);
    expect(() => checkBlenderCode("__import__('os')")).toThrow(/dunder/);
    expect(() => checkBlenderCode("bpy.ops.wm.save_as_mainfile(filepath='x')")).toThrow(/operators/);
    expect(() => checkBlenderCode('bpy.app.handlers.frame_change_pre.append(f)')).toThrow(/app hooks/);
    expect(() => checkBlenderCode("img.filepath = 'C:/x.png'")).toThrow(/file access/);
    expect(() => checkBlenderCode('pos.x = 1')).not.toThrow();
  });

  it('wraps the code in create(), seeds random and exports the scene as GLB', () => {
    const s = blenderScript('bpy.ops.mesh.primitive_cube_add()', '/tmp/out.glb', 7);
    expect(s).toContain('def create():\n    bpy.ops.mesh.primitive_cube_add()');
    expect(s).toContain('random.seed(7)');
    expect(s).toContain("export_format='GLB'");
    expect(s).toContain('"/tmp/out.glb"');
  });

  it('says how to install Blender when it is missing', async () => {
    const prev = process.env.SHORTSMITH_BLENDER;
    process.env.SHORTSMITH_BLENDER = path.join(ws.home, 'no-blender.exe');
    try {
      await expect(importBlender({ name: 'x', tags: [], code: 'pass' })).rejects.toThrow(NO_BLENDER);
    } finally {
      if (prev === undefined) delete process.env.SHORTSMITH_BLENDER;
      else process.env.SHORTSMITH_BLENDER = prev;
    }
    expect(NO_BLENDER).toMatch(/winget install BlenderFoundation\.Blender/);
  });
});

describe.skipIf(!process.env.SHORTSMITH_TEST_BLENDER)('Blender build (needs Blender)', () => {
  const exe = process.env.SHORTSMITH_TEST_BLENDER!;
  it('builds a bevelled, subdivided model, normalizes it to its height and keeps the code', async () => {
    const code = [
      "m = material('steel', '#b0b8c0', roughness=0.3, metallic=0.8)",
      'bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.5))',
      'assign(active(), m)',
      'bevel(active(), 0.05, 3)',
      'bpy.ops.mesh.primitive_uv_sphere_add(radius=0.3, location=(0, 0, 1.3))',
      'smooth(active(), 2)',
    ].join('\n');
    const meta = await importBlender({ name: 'Bot head', tags: ['robot'], code, heightM: 0.8 }, { exe });
    expect(meta.stats!.height_m).toBeCloseTo(0.8, 2);
    expect(meta.stats!.triangles).toBeGreaterThan(500); // the bevel and subdivision really applied
    expect(meta.tags).toContain('blender');
    const dir = path.dirname((await readAsset(meta.id)).modelPath);
    expect(await readFile(path.join(dir, 'source.py'), 'utf8')).toBe(code);
  }, 120_000);

  it('reports the Python error from the code', async () => {
    await expect(importBlender({ name: 'Bad', tags: [], code: 'this_name_does_not_exist()' }, { exe })).rejects.toThrow(/Blender code failed[\s\S]*this_name_does_not_exist/);
  }, 120_000);
});
