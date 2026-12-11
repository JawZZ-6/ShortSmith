import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AssetMeta } from '../library/read.ts';
import { importModel } from './importer.ts';

/**
 * Builds models with Blender (free, blender.org) from Python that Codex writes: subdivision surfaces, bevels and smooth
 * shading give props, machines and scenery a crafted look that three.js primitives cannot. Blender runs headless
 * (--background --factory-startup), the script exports a GLB, and the usual importer normalizes it.
 */

export const NO_BLENDER =
  'Blender is not installed (or not found). It is free: run "winget install BlenderFoundation.Blender" in PowerShell, or ' +
  'download it from blender.org. If it is installed somewhere unusual, set SHORTSMITH_BLENDER to the full path of blender.exe. ' +
  'Then run scripts\\install-codex.ps1 again and restart Codex. Until then, use asset_create_procedural.';

/** The blender executable: SHORTSMITH_BLENDER, else the newest Windows install, else "blender" on PATH. Null if none. */
export function findBlender(): string | null {
  const env = process.env.SHORTSMITH_BLENDER?.trim();
  if (env) return existsSync(env) ? env : null;
  if (process.platform === 'win32') {
    // Codex may start the server with a trimmed environment, so also try the usual folder by name.
    const roots = [process.env.ProgramFiles, 'C:\\Program Files', process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
      .filter((r): r is string => !!r)
      .map((r) => path.join(r, 'Blender Foundation'))
      .filter((r, i, all) => all.indexOf(r) === i);
    const found: string[] = [];
    for (const root of roots) {
      if (!existsSync(root)) continue;
      for (const d of readdirSync(root)) {
        const exe = path.join(root, d, 'blender.exe');
        if (existsSync(exe)) found.push(exe);
      }
    }
    const steam = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Blender\\blender.exe';
    if (existsSync(steam)) found.push(steam);
    if (found.length) return found.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const name of process.platform === 'win32' ? ['blender.exe'] : ['blender']) {
      const p = path.join(dir, name);
      if (dir && existsSync(p)) return p;
    }
  }
  return null;
}

const ALLOWED_IMPORTS = new Set(['bpy', 'bmesh', 'math', 'mathutils', 'random', 'colorsys']);
const FORBIDDEN: [RegExp, string][] = [
  [/__\w+__/, 'dunder names'],
  [/\b(exec|eval|compile|open|input|getattr|setattr|delattr|globals|locals|vars|breakpoint)\s*\(/, 'that builtin'],
  [/\bbpy\.ops\.(wm|export_scene|import_scene|export_mesh|import_mesh|preferences|script|file|image\.save|render\.render)\b/, 'file, render or app operators'],
  [/\bbpy\.(app\.handlers|utils|context\.preferences)\b/, 'app hooks'],
  [/\.(filepath|save|save_render|pack|unpack|reload)\b/, 'file access'],
  [/\b(os|sys|subprocess|socket|shutil|pathlib|urllib|requests|http|ctypes|importlib|pickle|marshal|threading|multiprocessing)\b\s*\./, 'system modules'],
];

/**
 * Refuses code that could reach outside Blender's scene: only bpy, bmesh, math, mathutils, random and colorsys may be
 * imported, and file, operator and system access is blocked. Codex-written code, but it runs on the user's computer.
 */
export function checkBlenderCode(code: string): void {
  for (const m of code.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w., ]+))/gm)) {
    const mods = (m[1] ?? m[2]).split(',').map((x) => x.trim().split(/\s+/)[0].split('.')[0]);
    const bad = mods.filter((x) => !ALLOWED_IMPORTS.has(x));
    if (bad.length) throw new Error(`Blender code may import only ${[...ALLOWED_IMPORTS].join(', ')} (not ${bad.join(', ')})`);
  }
  for (const [re, what] of FORBIDDEN) {
    const hit = code.match(re);
    if (hit) throw new Error(`Blender code may not use ${what} ("${hit[0]}"): build the model with bpy.data, bmesh, primitives and modifiers only`);
  }
}

/** Helpers every script gets, so Codex writes the shape and the craft (smoothing, bevels, materials) is one call each. */
const PRELUDE = String.raw`
import bpy, bmesh, math, random, colorsys
from mathutils import Vector, Euler, Matrix, Quaternion

def material(name, color, roughness=0.55, metallic=0.0, emission=None, emission_strength=2.0, alpha=1.0):
    """A Principled BSDF material. color is '#rrggbb' or an (r, g, b) tuple in 0..1."""
    if isinstance(color, str):
        h = color.lstrip('#')
        color = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = roughness
    b.inputs['Metallic'].default_value = metallic
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
    if emission is not None:
        if isinstance(emission, str):
            h = emission.lstrip('#')
            emission = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
        b.inputs['Emission Color'].default_value = (*emission, 1)
        b.inputs['Emission Strength'].default_value = emission_strength
    return m

def assign(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    return obj

def shade_smooth(obj):
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj

def smooth(obj, levels=2, crease=None):
    """Subdivision surface: rounded, organic forms from a low-poly cage. Shades smooth."""
    mod = obj.modifiers.new('Subdivision', 'SUBSURF')
    mod.levels = levels
    mod.render_levels = levels
    return shade_smooth(obj)

def bevel(obj, width=0.01, segments=3, angle=30):
    """Rounds hard edges (sharper than angle degrees) so they catch light like a manufactured object."""
    mod = obj.modifiers.new('Bevel', 'BEVEL')
    mod.width = width
    mod.segments = segments
    mod.limit_method = 'ANGLE'
    mod.angle_limit = math.radians(angle)
    mod.harden_normals = True
    shade_smooth(obj)
    wn = obj.modifiers.new('WeightedNormal', 'WEIGHTED_NORMAL')
    wn.keep_sharp = True
    return obj

def mesh_object(name, bm):
    """Turns a bmesh into an object in the scene."""
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob

def active():
    return bpy.context.active_object
`;

function indent(code: string): string {
  return code
    .split(/\r?\n/)
    .map((l) => '    ' + l)
    .join('\n');
}

/** The full script: clean scene, helpers, the user's code as create(), then a GLB export of the whole scene. */
export function blenderScript(code: string, out: string, seed: number): string {
  return [
    PRELUDE,
    `random.seed(${Math.trunc(seed)})`,
    "bpy.ops.wm.read_factory_settings(use_empty=True)",
    'def create():',
    indent(code.trim() || 'pass'),
    'create()',
    "for ob in bpy.context.scene.objects:",
    "    ob.select_set(ob.type in {'MESH', 'CURVE', 'SURFACE', 'META', 'FONT', 'EMPTY'})",
    `bpy.ops.export_scene.gltf(filepath=${JSON.stringify(out)}, export_format='GLB', export_apply=True, use_selection=True, export_yup=True, export_cameras=False, export_lights=False)`,
    "print('SHORTSMITH_EXPORTED')",
  ].join('\n');
}

/** Runs a script in Blender headless with a time limit (args go after "--"); resolves with the last lines of its output. */
export function runBlender(exe: string, script: string, cwd: string, timeoutMs: number, args: string[] = []): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(exe, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', script, ...(args.length ? ['--', ...args] : [])], { cwd, windowsHide: true });
    let log = '';
    const keep = (d: Buffer) => {
      log = (log + d.toString()).slice(-6000);
    };
    proc.stdout.on('data', keep);
    proc.stderr.on('data', keep);
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`Blender did not finish within ${Math.round(timeoutMs / 1000)} s and was stopped (an endless loop, or too many subdivisions?)`));
    }, timeoutMs);
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Could not start Blender (${exe}): ${err.message}`));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && log.includes('SHORTSMITH_EXPORTED')) resolve(log);
      else {
        const err = log.split('\n').filter((l) => /Error|RECIPE_ERROR|Traceback|line \d+|^\s+\w/.test(l)).slice(-12).join('\n') || log.slice(-1500);
        reject(new Error(`The Blender code failed (exit ${code}):\n${err.trim()}`));
      }
    });
  });
}

export interface BlenderInput {
  name: string;
  tags: string[];
  code: string;
  heightM?: number;
  seed?: number;
}

/** Builds a model in Blender from Python, normalizes it into the library and keeps the code as source.py. */
export async function importBlender(input: BlenderInput, deps: { exe?: string; timeoutMs?: number } = {}): Promise<AssetMeta> {
  checkBlenderCode(input.code);
  const exe = deps.exe ?? findBlender();
  if (!exe) throw new Error(NO_BLENDER);
  const dir = await mkdtemp(path.join(tmpdir(), 'shortsmith-blender-'));
  try {
    const out = path.join(dir, 'model.glb');
    const script = path.join(dir, 'build.py');
    await writeFile(script, blenderScript(input.code, out, input.seed ?? 1), 'utf8');
    await runBlender(exe, script, dir, deps.timeoutMs ?? (Number(process.env.SHORTSMITH_BLENDER_TIMEOUT_SEC) || 120) * 1000);
    let glb: Buffer;
    try {
      glb = await readFile(out);
    } catch {
      throw new Error('Blender ran but wrote no model: did the code create any mesh objects?');
    }
    return await importModel({
      name: input.name,
      tags: [...input.tags, 'blender'],
      source: 'procedural',
      license: 'CC0-1.0',
      main: 'model.glb',
      files: { 'model.glb': glb },
      targetHeight: input.heightM,
      // Modelled facing Blender's front view (-Y), which exports as +Z: turn it to face -Z.
      rotateY: 180,
      extraFiles: { 'source.py': Buffer.from(input.code, 'utf8') },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
