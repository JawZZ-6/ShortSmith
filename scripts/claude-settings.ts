/**
 * Merges shortsmith's entries into Claude Code's user settings (~/.claude/settings.json), used by install-claude.ps1.
 * `mergeClaudeSettings` is a pure text transform (unit-tested in test/plugin/claude-code.test.ts); running the file
 * as a script backs the settings up and writes them.
 *
 * What it sets, and nothing else:
 * - permissions.allow: every shortsmith tool runs without a Claude Code prompt (the plugin's own approval forms
 *   still stop at the script, the storyboard and the final render, and paid calls show their cost first).
 * - permissions.ask: asset_remove (deletes from the asset library) still asks.
 * - env: the workspace, the voice, the spending limit, text-to-3D, and a 2-hour idle limit for a tool call, because
 *   a final render on onboard graphics can run longer than Claude Code's default 30 minutes without output.
 * Running it again on its own output changes nothing.
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Claude Code names a plugin's MCP tools mcp__plugin_<plugin>_<server>__<tool>. */
export const TOOL_PREFIX = 'mcp__plugin_shortsmith_shortsmith__';
export const ALLOW_RULE = `${TOOL_PREFIX}*`;
export const ASK_RULES = [`${TOOL_PREFIX}asset_remove`];
/** Two hours, in milliseconds. */
export const IDLE_TIMEOUT_MS = '7200000';

export interface ClaudeSettingsOptions {
  shortsmithHome: string;
  mode?: 'free' | 'paid';
  tts?: string;
  budgetUsd?: string;
}

export function modeEnv(o: ClaudeSettingsOptions): Record<string, string> {
  const paid = o.mode === 'paid';
  const budget = o.budgetUsd || (paid ? '5' : '0');
  if (!/^\d+(\.\d+)?$/.test(budget)) throw new Error(`The budget must be a number, not "${budget}".`);
  return {
    SHORTSMITH_HOME: o.shortsmithHome,
    SHORTSMITH_TTS: o.tts || (paid ? 'elevenlabs' : 'kokoro'),
    SHORTSMITH_BUDGET_USD: budget,
    SHORTSMITH_TEXT_TO_3D: paid ? 'meshy' : 'off',
  };
}

/** Returns the settings text with shortsmith's entries added or refreshed, and warnings for the person. */
export function mergeClaudeSettings(text: string, o: ClaudeSettingsOptions): { text: string; warnings: string[] } {
  const warnings: string[] = [];
  let s: Record<string, unknown> = {};
  if (text.trim()) {
    try {
      s = JSON.parse(text);
    } catch (e) {
      throw new Error(`Claude Code's settings file is not valid JSON, so it was left alone: ${(e as Error).message}`);
    }
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error("Claude Code's settings file is not a JSON object, so it was left alone.");
  }
  const perms = (s.permissions && typeof s.permissions === 'object' ? s.permissions : {}) as Record<string, unknown>;
  const list = (k: string) => (Array.isArray(perms[k]) ? (perms[k] as unknown[]).filter((r): r is string => typeof r === 'string') : []);
  const allow = list('allow');
  const ask = list('ask');
  const deny = list('deny');
  if (!allow.includes(ALLOW_RULE)) allow.push(ALLOW_RULE);
  for (const r of ASK_RULES) if (!ask.includes(r)) ask.push(r);
  if (deny.some((r) => r.startsWith('mcp__plugin_shortsmith') || r === 'mcp__*'))
    warnings.push('A deny rule in your Claude Code settings blocks shortsmith tools; it was left as it is.');
  s.permissions = { ...perms, allow, ask };

  const env = (s.env && typeof s.env === 'object' ? s.env : {}) as Record<string, string>;
  const idle = Number(env.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT);
  const next: Record<string, string> = { ...env, ...modeEnv(o) };
  // Keep a longer (or unlimited, 0) idle limit the person set themselves.
  if (!(env.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT && (idle === 0 || idle >= Number(IDLE_TIMEOUT_MS)))) next.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT = IDLE_TIMEOUT_MS;
  s.env = next;
  return { text: JSON.stringify(s, null, 2) + '\n', warnings };
}

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<void> {
  const file = arg(argv, 'file') ?? path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
  const mode = (arg(argv, 'mode') ?? 'free') as 'free' | 'paid';
  if (mode !== 'free' && mode !== 'paid') throw new Error(`--mode must be free or paid, not "${mode}".`);
  const opts: ClaudeSettingsOptions = {
    shortsmithHome: arg(argv, 'home') ?? path.join(os.homedir(), 'shortsmith'),
    mode,
    tts: arg(argv, 'tts') || undefined,
    budgetUsd: arg(argv, 'budget') || undefined,
  };
  const old = existsSync(file) ? await readFile(file, 'utf8') : '';
  const r = mergeClaudeSettings(old, opts);
  if (argv.includes('--dry-run')) {
    console.log(`--- ${file} would become: ---\n${r.text}`);
  } else {
    await mkdir(path.dirname(file), { recursive: true });
    if (old) {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      await copyFile(file, `${file}.bak-${stamp}`);
      console.log(`Backed up ${file} to ${file}.bak-${stamp}`);
    }
    if (r.text !== old) await writeFile(file, r.text, 'utf8');
    console.log(`Updated ${file}`);
  }
  for (const w of r.warnings) console.warn(`WARNING: ${w}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
