import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { connect } from '../helpers/mcp.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PLUGIN = path.join(ROOT, 'plugin');
const SKILLS = ['assets', 'make-short', 'review', 'scene-author', 'short-script', 'storyboard'];
const readJson = async (rel: string) => JSON.parse(await readFile(path.join(ROOT, rel), 'utf8'));

function frontmatter(md: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) return {};
  return Object.fromEntries(
    m[1].split(/\r?\n/).map((l) => {
      const i = l.indexOf(':');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
}

describe('plugin package', () => {
  it('plugin.json and the local marketplace agree on the plugin', async () => {
    const plugin = await readJson('plugin/plugin.json');
    expect(plugin.name).toBe('shortsmith');
    expect(plugin.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(plugin.description).toBeTruthy();
    const market = await readJson('.agents/plugins/marketplace.json');
    expect(market.name).toBe('shortsmith-local');
    const entry = market.plugins.find((p: { name: string }) => p.name === plugin.name);
    expect(entry.source).toEqual({ source: 'local', path: './plugin' });
    expect(existsSync(path.join(ROOT, entry.source.path, 'plugin.json'))).toBe(true);
  });

  it('mcp.json declares the shortsmith stdio server', async () => {
    const mcp = await readJson('plugin/mcp.json');
    expect(mcp.mcpServers.shortsmith).toMatchObject({ type: 'stdio', command: 'node' });
    expect(mcp.mcpServers.shortsmith.args[0]).toMatch(/shortsmith-mcp\.js$/);
  });

  it('has the six skills, each named after its folder with a "Use when" description', async () => {
    expect((await readdir(path.join(PLUGIN, 'skills'))).sort()).toEqual(SKILLS);
    for (const s of SKILLS) {
      const fm = frontmatter(await readFile(path.join(PLUGIN, 'skills', s, 'SKILL.md'), 'utf8'));
      expect(fm.name, s).toBe(s);
      expect(fm.description, s).toMatch(/^Use when /);
      expect(fm.description.length, s).toBeLessThanOrEqual(1024);
    }
  });

  it('every `tool_name` a skill mentions is a registered server tool', async () => {
    const mcp = await connect();
    const tools = new Set((await mcp.client.listTools()).tools.map((t) => t.name));
    await mcp.close();
    const unknown: string[] = [];
    for (const s of SKILLS) {
      const md = await readFile(path.join(PLUGIN, 'skills', s, 'SKILL.md'), 'utf8');
      for (const [, name] of md.matchAll(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g)) if (!tools.has(name)) unknown.push(`${s}: ${name}`);
    }
    expect(unknown).toEqual([]);
  });

  it('every registered server tool is mentioned in some skill, so Codex uses it unprompted', async () => {
    const mcp = await connect();
    const tools = (await mcp.client.listTools()).tools.map((t) => t.name);
    await mcp.close();
    const all = (await Promise.all(SKILLS.map((s) => readFile(path.join(PLUGIN, 'skills', s, 'SKILL.md'), 'utf8')))).join(String.fromCharCode(10));
    expect(tools.filter((t) => !all.includes('`' + t + '`'))).toEqual([]);
  });

  it('the skills teach the quality gate: scorecard, rounds, the override, frame shots and floats', async () => {
    const all = (await Promise.all(SKILLS.map((s) => readFile(path.join(PLUGIN, 'skills', s, 'SKILL.md'), 'utf8')))).join(String.fromCharCode(10));
    for (const word of ['`review_frames`', '`gate_status`', '`gate_override`', 'three rounds', "the person's words", '"frame"', '"floats"', 'cannot look real yet', 'EV battery', 'real-looking vehicle explainers'])
      expect(all, word).toContain(word);
  });

  it('the scene-author skill teaches every craft feature of the scene format', async () => {
    const md = await readFile(path.join(PLUGIN, 'skills', 'scene-author', 'SKILL.md'), 'utf8');
    for (const word of ['physics', 'restitution', 'kinematic', 'anticipation', 'overshoot', 'followThrough', 'orient', 'wobble', 'squash', 'spring', 'overlays', 'counter', 'shutter', 'handheld', 'focus', 'pull', 'ambience', 'impacts', 'atShot', 'whoosh', 'matchSpeed', 'then', 'T-pose', 'attach', 'childNode', 'Short clips, chained'])
      expect(md, word).toContain(word);
  });

  it('the storyboard and review skills carry the craft rules', async () => {
    const sb = await readFile(path.join(PLUGIN, 'skills', 'storyboard', 'SKILL.md'), 'utf8');
    for (const word of ['shot length', 'reason', 'hold', 'focal subject', 'narration beat']) expect(sb.toLowerCase(), word).toContain(word);
    const rv = await readFile(path.join(PLUGIN, 'skills', 'review', 'SKILL.md'), 'utf8');
    for (const word of ['previews', 'focal subject', 'constant motion']) expect(rv.toLowerCase(), word).toContain(word);
    const mk = await readFile(path.join(PLUGIN, 'skills', 'make-short', 'SKILL.md'), 'utf8');
    expect(mk).toContain('draft: true');
    expect(mk).toContain('style');
  });

  it('the skills carry the model-quality guardrails', async () => {
    const read = (s: string) => readFile(path.join(PLUGIN, 'skills', s, 'SKILL.md'), 'utf8');
    const as = await read('assets');
    for (const word of ['creature', 'decision order', 'With Skin', 'CC0', 'motion test', 'short reusable clips', 'tell the user plainly']) expect(as, word).toContain(word);
    const rv = (await read('review')).toLowerCase();
    for (const word of ['dead stops', 'freezes', 'doll look', 'posture', 'faces', 'attach', 'nothing happening', 'doing something']) expect(rv, word).toContain(word);
    const mk = await read('make-short');
    for (const word of ['Sol', 'Astra', 'helper agents', 'Previews, then a draft, then the final', 'install-codex.ps1', 'Full access']) expect(mk, word).toContain(word);
  });
});

describe('machine explainer skills', () => {
  const read = (s: string) => readFile(path.join(PLUGIN, 'skills', s, 'SKILL.md'), 'utf8');

  it('scene-author teaches machines from the kit: mechanisms, events, reveals, part labels, lights, the four-stroke recipe', async () => {
    const md = await read('scene-author');
    expect(md).toContain('## Machines from the kit');
    for (const word of ['"kit"', 'mechanisms', 'realRpm', 'phaseDeg', '`mechanism_events`', 'atEvent', '"cutaway"', '"ghost"', '"isolate"', '"highlight"', '"node"', '"lights"', '1/100 speed', 'Four-stroke recipe'])
      expect(md, word).toContain(word);
  });

  it('assets, storyboard, review and make-short carry their machine sections', async () => {
    const as = await read('assets');
    for (const word of ['`kit_list`', '`asset_build_kit`', 'unbranded', 'never fit']) expect(as, word).toContain(word);
    const sb = await read('storyboard');
    for (const word of ['## Machines: time the beats on the mechanism', '`mechanism_events`', 'realRpm']) expect(sb, word).toContain(word);
    const rv = await read('review');
    expect(rv).toContain('## Machines');
    for (const word of ['right stroke', 'passes through', 'right part', 'readable speed', 'slow motion']) expect(rv.toLowerCase(), word).toContain(word);
    const mk = await read('make-short');
    expect(mk).toContain('workshop');
  });
});

describe('build outputs', () => {
  it('the installers check exactly the files the renderer and the bakery load', async () => {
    const { BUILD_OUTPUTS } = await import('../../scripts/build-page.ts');
    const ps1 = await readFile(path.join(ROOT, 'scripts', 'shortsmith-machine.psm1'), 'utf8');
    const checked = [...ps1.matchAll(/Join-Path \$Repo '(dist[^']+)'/g)].map((m) => m[1].replace(/\\/g, '/')).sort();
    expect(checked).toEqual(BUILD_OUTPUTS.map((o) => 'dist/' + o).sort());
    const browser = await readFile(path.join(ROOT, 'src', 'render', 'browser.ts'), 'utf8');
    expect(browser).toContain("'dist', 'render-page'");
    const bakery = await readFile(path.join(ROOT, 'src', 'assets', 'bakery.ts'), 'utf8');
    expect(bakery).toContain("'dist', 'bake', 'bake.js'");
  });

  it('verifyBuild names the missing files of an incomplete build', async () => {
    const { verifyBuild } = await import('../../scripts/build-page.ts');
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'shortsmith-dist-'));
    try {
      expect(() => verifyBuild(tmp)).toThrow(/index\.html.*bake\.js/s);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('the real dist/ is complete after the test run built it', async () => {
    const { verifyBuild } = await import('../../scripts/build-page.ts');
    expect(verifyBuild(path.join(ROOT, 'dist'))).toHaveLength(2);
  });
});

describe.runIf(process.platform === 'win32')('install-codex.ps1 (parsed and its config module unit-tested; never run here)', () => {
  let tmp: string;
  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'shortsmith-codex-'));
  });
  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  const ps = (command: string) =>
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8' });

  it('parses without errors', () => {
    for (const f of ['scripts/install-codex.ps1', 'scripts/codex-config.psm1']) {
      const out = ps(
        `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${path.join(ROOT, f)}', [ref]$null, [ref]$e); $e.Count`,
      );
      expect(out.trim(), f).toBe('0');
    }
  });

  /** Runs Update-ShortsmithCodexConfig on `input`; returns the new text and warnings. */
  async function update(input: string, n: number, extra = "-Tts 'fake'"): Promise<{ text: string; warnings: string[]; error?: string }> {
    const inFile = path.join(tmp, `in-${n}.toml`);
    const outFile = path.join(tmp, `out-${n}.json`);
    await writeFile(inFile, input);
    const mod = path.join(ROOT, 'scripts', 'codex-config.psm1');
    ps(
      `Import-Module '${mod}' -Force; $t = [IO.File]::ReadAllText('${inFile}'); ` +
        `try { $r = Update-ShortsmithCodexConfig -Text $t -ServerScript 'C:\\repo\\bin\\shortsmith-mcp.js' -ShortsmithHome 'C:\\Users\\me\\shortsmith' ${extra}; ` +
        `$o = @{ text = $r.Text; warnings = @($r.Warnings) } } catch { $o = @{ error = $_.Exception.Message } }; ` +
        `[IO.File]::WriteAllText('${outFile}', ($o | ConvertTo-Json -Depth 4))`,
    );
    const o = JSON.parse(await readFile(outFile, 'utf8'));
    return { text: o.text ?? '', warnings: o.warnings ?? [], error: o.error };
  }

  it('adds the server, env, approval policy and plugin override to an empty config', async () => {
    const { text, warnings } = await update('', 1);
    expect(warnings).toEqual([]);
    expect(text).toContain('[mcp_servers.shortsmith]');
    expect(text).toContain(`args = ['C:\\repo\\bin\\shortsmith-mcp.js']`);
    expect(text).toMatch(/tool_timeout_sec = 1800/);
    expect(text).toMatch(/env_vars = \["ELEVENLABS_API_KEY", "MESHY_API_KEY", "POLYPIZZA_API_KEY", "SHORTSMITH_BLENDER", "SHORTSMITH_GPU_TIER", "SHORTSMITH_CHECKPOINT_FORMS"\]/);
    expect(text).toContain('default_tools_approval_mode = "auto"');
    expect(text).toContain(`SHORTSMITH_HOME = 'C:\\Users\\me\\shortsmith'`);
    expect(text).toContain(`SHORTSMITH_TTS = 'fake'`);
    expect(text).toMatch(/approval_policy = \{ granular = \{[^\n]*mcp_elicitations = true/);
    expect(text).toContain('[plugins."shortsmith".mcp_servers.shortsmith]');
  });

  it('defaults to free mode: Kokoro voice, $0 budget, text-to-3D off; paid settings are explicit', async () => {
    const free = (await update('', 8, '')).text;
    expect(free).toContain(`SHORTSMITH_TTS = 'kokoro'`);
    expect(free).toContain(`SHORTSMITH_BUDGET_USD = '0'`);
    expect(free).toContain(`SHORTSMITH_TEXT_TO_3D = 'off'`);
    const paid = (await update('', 9, "-Tts 'elevenlabs' -BudgetUsd '5' -TextTo3d 'meshy'")).text;
    expect(paid).toContain(`SHORTSMITH_TTS = 'elevenlabs'`);
    expect(paid).toContain(`SHORTSMITH_BUDGET_USD = '5'`);
    expect(paid).toContain(`SHORTSMITH_TEXT_TO_3D = 'meshy'`);
  });

  it('puts approval_policy before the first table, replacing a plain top-level value', async () => {
    const input = 'model = "gpt-6.2-sol"\napproval_policy = "on-request"\n\n[mcp_servers.other]\ncommand = "x"\n';
    const { text } = await update(input, 2);
    expect(text).toContain('# (replaced by shortsmith) approval_policy = "on-request"');
    const active = [...text.matchAll(/^approval_policy\s*=/gm)];
    expect(active).toHaveLength(1);
    expect(active[0].index).toBeLessThan(text.indexOf('[mcp_servers.other]'));
    expect(text).toContain('[mcp_servers.other]\ncommand = "x"');
  });

  it('is idempotent', async () => {
    const once = (await update('model = "a"\n[mcp_servers.other]\ncommand = "x"\n', 3)).text;
    const twice = (await update(once, 4)).text;
    expect(twice).toBe(once);
  });

  it('keeps a granular policy that already allows elicitations, and warns about table forms it cannot edit', async () => {
    const keep = 'approval_policy = { granular = { sandbox_approval = true, rules = true, mcp_elicitations = true, request_permissions = false, skill_approval = true } }\n';
    const r1 = await update(keep, 5);
    expect(r1.text.startsWith(keep)).toBe(true);
    expect([...r1.text.matchAll(/^approval_policy\s*=/gm)]).toHaveLength(1);
    const r2 = await update('[approval_policy.granular]\nmcp_elicitations = false\n', 6);
    expect(r2.warnings.join('\n')).toMatch(/mcp_elicitations/);
    expect([...r2.text.matchAll(/^approval_policy\s*=/gm)]).toHaveLength(0);
  });

  it('refuses a hand-written [mcp_servers.shortsmith] outside its block', async () => {
    const r = await update('[mcp_servers.shortsmith]\ncommand = "node"\n', 7);
    expect(r.error).toMatch(/already has \[mcp_servers\.shortsmith\]/);
  });
});
