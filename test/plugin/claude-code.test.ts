import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ALLOW_RULE, ASK_RULES, IDLE_TIMEOUT_MS, TOOL_PREFIX, mergeClaudeSettings } from '../../scripts/claude-settings.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const readJson = async (rel: string) => JSON.parse(await readFile(path.join(ROOT, rel), 'utf8'));
const HOME = 'C:\\Users\\x\\shortsmith';

describe('Claude Code plugin package', () => {
  it('the Claude Code manifest matches the Codex one and declares the skills and the server', async () => {
    const cc = await readJson('plugin/.claude-plugin/plugin.json');
    const codex = await readJson('plugin/plugin.json');
    expect(cc.name).toBe(codex.name);
    expect(cc.version).toBe(codex.version);
    expect(cc.skills).toBe('./skills/');
    const srv = cc.mcpServers.shortsmith;
    expect(srv).toMatchObject({ type: 'stdio', command: 'node' });
    // A local marketplace is read in place, so the plugin root is this repo's plugin/ folder.
    const script = srv.args[0].replace('${CLAUDE_PLUGIN_ROOT}', path.join(ROOT, 'plugin'));
    expect(existsSync(script)).toBe(true);
    expect(path.resolve(script)).toBe(path.join(ROOT, 'bin', 'shortsmith-mcp.js'));
  });

  it('the server defaults to free mode when the settings set nothing', async () => {
    const env = (await readJson('plugin/.claude-plugin/plugin.json')).mcpServers.shortsmith.env;
    expect(env).toEqual({
      SHORTSMITH_TTS: '${SHORTSMITH_TTS:-kokoro}',
      SHORTSMITH_BUDGET_USD: '${SHORTSMITH_BUDGET_USD:-0}',
      SHORTSMITH_TEXT_TO_3D: '${SHORTSMITH_TEXT_TO_3D:-off}',
    });
  });

  it('the local marketplace lists the plugin folder', async () => {
    const m = await readJson('.claude-plugin/marketplace.json');
    expect(m.name).toBe('shortsmith-local');
    const entry = m.plugins.find((p: { name: string }) => p.name === 'shortsmith');
    expect(entry.source).toBe('./plugin');
    expect(existsSync(path.join(ROOT, entry.source, '.claude-plugin', 'plugin.json'))).toBe(true);
  });

  it('the permission rules name the plugin server as Claude Code does (mcp__plugin_<plugin>_<server>__)', async () => {
    const cc = await readJson('plugin/.claude-plugin/plugin.json');
    expect(TOOL_PREFIX).toBe(`mcp__plugin_${cc.name}_${Object.keys(cc.mcpServers)[0]}__`);
  });

  it('the skills read the same in Codex and Claude Code', async () => {
    const mk = await readFile(path.join(ROOT, 'plugin', 'skills', 'make-short', 'SKILL.md'), 'utf8');
    for (const word of ['Claude Code', 'claude -p', '/reload-plugins', 'Opus', 'Sonnet']) expect(mk, word).toContain(word);
  });

  it('install-claude.ps1 passes only flags the settings script reads', async () => {
    const ps1 = await readFile(path.join(ROOT, 'scripts', 'install-claude.ps1'), 'utf8');
    const ts = await readFile(path.join(ROOT, 'scripts', 'claude-settings.ts'), 'utf8');
    expect(ps1).toContain("scripts\\claude-settings.ts");
    expect(ps1).toContain('shortsmith-machine.psm1');
    expect(ps1).toContain("'shortsmith@shortsmith-local'");
    for (const [, flag] of ps1.matchAll(/'--([a-z-]+)'/g)) expect(ts, flag).toMatch(new RegExp(`'${flag}'|'--${flag}'`));
  });
});

describe('mergeClaudeSettings', () => {
  it('adds the allow and ask rules, free mode and the idle limit to empty settings', () => {
    const s = JSON.parse(mergeClaudeSettings('', { shortsmithHome: HOME }).text);
    expect(s.permissions).toEqual({ allow: [ALLOW_RULE], ask: ASK_RULES });
    expect(s.env).toEqual({
      SHORTSMITH_HOME: HOME,
      SHORTSMITH_TTS: 'kokoro',
      SHORTSMITH_BUDGET_USD: '0',
      SHORTSMITH_TEXT_TO_3D: 'off',
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: IDLE_TIMEOUT_MS,
    });
  });

  it('keeps the person\'s own settings and rules, and running it twice changes nothing', () => {
    const mine = JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'], defaultMode: 'acceptEdits' }, env: { FOO: '1' } });
    const once = mergeClaudeSettings(mine, { shortsmithHome: HOME }).text;
    const s = JSON.parse(once);
    expect(s.model).toBe('opus');
    expect(s.permissions.allow).toEqual(['Bash(npm test)', ALLOW_RULE]);
    expect(s.permissions.deny).toEqual(['Read(.env)']);
    expect(s.permissions.defaultMode).toBe('acceptEdits');
    expect(s.env.FOO).toBe('1');
    expect(mergeClaudeSettings(once, { shortsmithHome: HOME }).text).toBe(once);
  });

  it('keeps a longer or unlimited idle limit, raises a shorter one', () => {
    const env = (v: string) => JSON.parse(mergeClaudeSettings(JSON.stringify({ env: { CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: v } }), { shortsmithHome: HOME }).text).env.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT;
    expect(env('0')).toBe('0');
    expect(env('99999999')).toBe('99999999');
    expect(env('60000')).toBe(IDLE_TIMEOUT_MS);
  });

  it('paid mode switches the voice, the budget and text-to-3D; a bad budget is refused', () => {
    const s = JSON.parse(mergeClaudeSettings('', { shortsmithHome: HOME, mode: 'paid', budgetUsd: '2' }).text);
    expect(s.env).toMatchObject({ SHORTSMITH_TTS: 'elevenlabs', SHORTSMITH_BUDGET_USD: '2', SHORTSMITH_TEXT_TO_3D: 'meshy' });
    expect(() => mergeClaudeSettings('', { shortsmithHome: HOME, budgetUsd: 'lots' })).toThrow(/must be a number/);
  });

  it('leaves broken settings alone and warns about a deny rule on shortsmith', () => {
    expect(() => mergeClaudeSettings('{ nope', { shortsmithHome: HOME })).toThrow(/not valid JSON/);
    expect(() => mergeClaudeSettings('[]', { shortsmithHome: HOME })).toThrow(/not a JSON object/);
    const r = mergeClaudeSettings(JSON.stringify({ permissions: { deny: ['mcp__plugin_shortsmith_shortsmith__render_video'] } }), { shortsmithHome: HOME });
    expect(r.warnings.join(' ')).toMatch(/deny rule/);
  });
});
