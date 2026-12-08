import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { projectDir } from '../../src/config.ts';
import { readLedger } from '../../src/cost/ledger.ts';
import { runNarrate } from '../../src/narration/narrate.ts';
import type { TtsProvider } from '../../src/narration/provider.ts';
import { draftFromFiles } from '../../src/project/inputs.ts';
import { approveStep, loadProject, markDraft } from '../../src/project/state.ts';
import { setupWorkspace } from '../helpers/workspace.ts';
import { connect } from '../helpers/mcp.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
let mcp: Awaited<ReturnType<typeof connect>> | undefined;
const prevTts = process.env.SHORTSMITH_TTS;
beforeEach(async () => {
  ws = await setupWorkspace('narrate');
  process.env.SHORTSMITH_TTS = 'fake';
});
afterEach(async () => {
  await mcp?.close();
  mcp = undefined;
  if (prevTts === undefined) delete process.env.SHORTSMITH_TTS;
  else process.env.SHORTSMITH_TTS = prevTts;
  await ws.cleanup();
});

const SCRIPT = 'Ducks are smarter than you think. They remember faces 🦆 and costs of $5 matter (50%) too.';

async function scriptApproved(text = SCRIPT): Promise<string> {
  mcp ??= await connect({ approval: 'client' });
  const { id } = (await mcp.call('project_create', { name: 'narrate me' })).json();
  await mcp.call('save_script', { id, text });
  await mcp.call('approve_step', { id, step: 'script' });
  return id;
}

async function withElicitation(reply: ElicitResult) {
  mcp = await connect({}, { elicitation: { form: {} } });
  const prompts: string[] = [];
  mcp.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push(req.params.message);
    return reply;
  });
  return prompts;
}

/** A provider that charges, returns `seconds` of silence and per-char timings spread over it. */
function paidProvider(seconds = 2, opts: { noChars?: boolean; fail?: boolean } = {}): TtsProvider & { calls: number } {
  const p = {
    name: 'mockpaid',
    calls: 0,
    quote: (text: string) => ({ chars: text.length, usd: 0.25 }),
    async synthesize(text: string) {
      p.calls++;
      if (opts.fail) throw new Error('ElevenLabs is having an outage (503)');
      const rate = 24000;
      const pcm = Buffer.alloc(Math.round(seconds * rate) * 2);
      const glyphs = [...text];
      const each = seconds / glyphs.length;
      const chars = glyphs.map((char, i) => ({ char, start: i * each, end: (i + 1) * each }));
      return { pcm, sampleRate: rate, ...(opts.noChars ? {} : { chars }) };
    },
  };
  return p;
}

async function audioFiles(id: string): Promise<string[]> {
  return readdir(path.join(projectDir(id), 'audio')).catch(() => []);
}

describe('narrate tool', () => {
  it('happy path (fake): 44.1 kHz mono 16-bit WAV, one caption word per spoken word, step draft', async () => {
    const id = await scriptApproved();
    const res = await mcp!.call('narrate', { id });
    expect(res.isError).toBe(false);
    const out = res.json();
    const wav = await readFile(path.join(projectDir(id), 'audio', 'narration.wav'));
    expect(wav.toString('latin1', 0, 4)).toBe('RIFF');
    expect(wav.toString('latin1', 8, 16)).toBe('WAVEfmt ');
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(44100);
    expect(wav.readUInt16LE(34)).toBe(16);
    const words = JSON.parse(await readFile(path.join(projectDir(id), 'audio', 'words.json'), 'utf8'));
    expect(words).toMatchObject({ language: 'en', provider: 'fake' });
    // 17 whitespace tokens, one of them the emoji.
    expect(words.words).toHaveLength(16);
    expect(words.words.map((w: { text: string }) => w.text)).toContain('$5');
    expect(out).toMatchObject({ words: 16, usd: 0 });
    expect(out.file).toBe(path.join(projectDir(id), 'audio', 'narration.wav'));
    expect(out.durationSec).toBeCloseTo(6.8, 1);
    expect((await loadProject(id)).steps.narration.status).toBe('draft');
    expect(await audioFiles(id)).toEqual(['narration.wav', 'words.json']);
  });

  it('script not approved → refused', async () => {
    mcp = await connect({ approval: 'client' });
    const { id } = (await mcp.call('project_create', { name: 'no script' })).json();
    const res = await mcp.call('narrate', { id });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('script');
    expect(res.text).toContain('approved');
  });

  it('the user declines the quote → no files, no ledger entry, status unchanged', async () => {
    const prompts = await withElicitation({ action: 'decline' });
    const id = await scriptApprovedWith();
    const provider = paidProvider();
    const res = await runNarrate(mcp!.server, id, { provider, voice: 'v' }).catch((e: Error) => e);
    expect(res).toBeInstanceOf(Error);
    expect((res as Error).message).toMatch(/did not approve/);
    expect(prompts[0]).toMatch(/\$0\.25/);
    expect(provider.calls).toBe(0);
    expect(await audioFiles(id)).toEqual([]);
    expect((await readLedger(id)).entries).toEqual([]);
    expect((await loadProject(id)).steps.narration.status).toBe('pending');
  });

  it('accepted paid quote → cost recorded after success', async () => {
    await withElicitation({ action: 'accept', content: { approve: true } });
    const id = await scriptApprovedWith();
    const out = await runNarrate(mcp!.server, id, { provider: paidProvider(), voice: 'v' });
    expect(out.usd).toBe(0.25);
    const ledger = await readLedger(id);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ step: 'narration', usd: 0.25 });
  });

  it('the provider throws mid-call → no narration files, no partials, no ledger entry', async () => {
    await withElicitation({ action: 'accept', content: { approve: true } });
    const id = await scriptApprovedWith();
    await expect(runNarrate(mcp!.server, id, { provider: paidProvider(2, { fail: true }), voice: 'v' })).rejects.toThrow(/outage/);
    expect(await audioFiles(id)).toEqual([]);
    expect((await readLedger(id)).entries).toEqual([]);
    expect((await loadProject(id)).steps.narration.status).toBe('pending');
  });

  it('paid audio, then a later failure → the cost is recorded and the audio kept', async () => {
    await withElicitation({ action: 'accept', content: { approve: true } });
    const id = await scriptApprovedWith();
    const align = async () => {
      throw new Error('could not download the alignment model');
    };
    await expect(runNarrate(mcp!.server, id, { provider: paidProvider(2, { noChars: true }), voice: 'v', align })).rejects.toThrow(
      /alignment model[\s\S]*paid for is kept at .*narration\.raw-.*\.wav/,
    );
    expect((await readLedger(id)).entries).toHaveLength(1);
    const files = await audioFiles(id);
    expect(files.filter((f) => /^narration\.raw-.*\.wav$/.test(f))).toHaveLength(1);
    expect(files).not.toContain('narration.wav');
    expect((await loadProject(id)).steps.narration.status).toBe('pending');
  });

  it('no character timings → the aligner is used; without one → "no word timings"', async () => {
    await withElicitation({ action: 'accept', content: { approve: true } });
    const id = await scriptApprovedWith('one two three');
    const seen: string[] = [];
    const align = async (wav: string, text: string) => {
      seen.push(text);
      await stat(wav);
      return [
        { text: 'one', start: 0, end: 0.5 },
        { text: 'two', start: 0.5, end: 1 },
        { text: 'three', start: 1, end: 1.5 },
      ];
    };
    const out = await runNarrate(mcp!.server, id, { provider: paidProvider(2, { noChars: true }), voice: 'v', align });
    expect(seen).toEqual(['one two three']);
    expect(out.words).toBe(3);
    await expect(runNarrate(mcp!.server, id, { provider: paidProvider(2, { noChars: true }), voice: 'v', align: null })).rejects.toThrow(
      /no word timings/,
    );
    // The failed second run left the first narration in place and no partials; its paid audio is kept aside.
    const files = await audioFiles(id);
    expect(files.filter((f) => !/^narration\.raw-\d+\.wav$/.test(f))).toEqual(['narration.wav', 'words.json']);
    expect(files.filter((f) => /^narration\.raw-\d+\.wav$/.test(f))).toHaveLength(1);
  });

  it('warns when the narration is longer than 60 s or shorter than 30 s', async () => {
    await withElicitation({ action: 'accept', content: { approve: true } });
    const id = await scriptApprovedWith();
    const long = await runNarrate(mcp!.server, id, { provider: paidProvider(72), voice: 'v' });
    expect(long.warning).toContain('72');
    expect(long.warning).toContain('60');
    const short = await runNarrate(mcp!.server, id, { provider: paidProvider(20), voice: 'v' });
    expect(short.warning).toContain('30');
    const ok = await runNarrate(mcp!.server, id, { provider: paidProvider(45), voice: 'v' });
    expect(ok.warning).toBeUndefined();
  });

  it('re-narrating after approval replaces the narration and makes later steps stale', async () => {
    const id = await scriptApproved();
    await mcp!.call('narrate', { id });
    await mcp!.call('approve_step', { id, step: 'narration' });
    await markDraft(id, 'storyboard', 'sb');
    await approveStep(id, 'storyboard');
    const before = await readFile(path.join(projectDir(id), 'audio', 'words.json'), 'utf8');
    // Change the script and re-approve it, then narrate again.
    await mcp!.call('save_script', { id, text: 'A different and shorter script.' });
    await mcp!.call('approve_step', { id, step: 'script' });
    const res = await mcp!.call('narrate', { id });
    expect(res.isError).toBe(false);
    expect(await readFile(path.join(projectDir(id), 'audio', 'words.json'), 'utf8')).not.toBe(before);
    const st = await loadProject(id);
    expect(st.steps.narration.status).toBe('draft');
    expect(st.steps.storyboard.status).toBe('stale');
  });
});

/** Script approved directly (for tests whose client has elicitation but no client-approval flag). */
async function scriptApprovedWith(text = SCRIPT): Promise<string> {
  const { id } = (await mcp!.call('project_create', { name: 'narrate paid' })).json();
  await writeFile(path.join(projectDir(id), 'script.md'), text + '\n');
  await draftFromFiles(id, 'script');
  await approveStep(id, 'script');
  return id;
}
