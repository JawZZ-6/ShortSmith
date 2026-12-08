import { MESHY_QUALITIES, creditsToUsd, quoteTextTo3d, type GenerateResult, type Quality, type TextTo3dProvider } from './text-to-3d.ts';
import { withBakery } from './bakery.ts';

/**
 * Meshy text-to-3D (docs.meshy.ai, checked 2026-12-08). One call: POST /openapi/v2/text-to-3d with
 * should_texture=true (the preview/refine `mode` is deprecated and stops on 2027-03-15), then poll
 * GET /openapi/v2/tasks/{id} honouring Retry-After until SUCCEEDED | FAILED | CANCELED. Bearer auth.
 */
export const MESHY_API = 'https://api.meshy.ai/openapi/v2';

interface Task {
  id?: string;
  result?: string;
  status?: string;
  progress?: number;
  consumed_credits?: number;
  task_error?: { message?: string; code?: string } | null;
  output?: { model_urls?: { glb?: string } } | null;
  model_urls?: { glb?: string };
}

export interface MeshyDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Give up polling after this long (default 20 minutes). */
  timeoutMs?: number;
}

function apiKey(): string {
  const key = process.env.MESHY_API_KEY?.trim();
  if (!key) throw new Error('MESHY_API_KEY is not set. Add it to the shortsmith server env (see docs/codex-setup.md), or use a procedural or Poly Haven asset instead.');
  return key;
}

function retryAfterMs(res: Response, fallback: number): number {
  const s = Number(res.headers.get('retry-after'));
  return Number.isFinite(s) && s > 0 ? Math.min(s, 60) * 1000 : fallback;
}

async function errorText(res: Response): Promise<{ code: string; message: string }> {
  try {
    const b = (await res.json()) as { code?: string; message?: string; type?: string };
    return { code: String(b.code ?? b.type ?? ''), message: String(b.message ?? '').slice(0, 300) };
  } catch {
    return { code: '', message: '' };
  }
}

function explain(status: number, e: { code: string; message: string }): string {
  const why = e.message ? `: ${e.message}` : '';
  if (status === 401) return `Meshy rejected the API key (401)${why}. Check MESHY_API_KEY.`;
  if (status === 402) return `Meshy says the account has no credits left (402)${why}. Buy credits or use a cheaper quality.`;
  if (status === 403) {
    if (e.code.startsWith('moderation')) return `Meshy refused the prompt by content moderation (403)${why}. Rephrase the prompt.`;
    return `Meshy refused the request (403)${why}. The API needs a Meshy Pro plan or higher.`;
  }
  if (status === 429) return `Meshy rate limit or concurrent-task limit hit (429)${why}. Try again in a minute.`;
  if (status >= 500) return `Meshy had a server error (${status})${why}.`;
  return `Meshy refused the request (${status})${why}`;
}

export function createMeshyProvider(deps: MeshyDeps = {}): TextTo3dProvider {
  const doFetch = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? 20 * 60_000;

  async function request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, init);
    } catch (err) {
      throw new Error(`Could not reach Meshy (${(err as Error).message})`);
    }
  }

  return {
    name: 'meshy',
    quote(_prompt, quality) {
      return quoteTextTo3d(quality);
    },
    async generate(prompt, quality, onProgress, onCharged): Promise<GenerateResult> {
      const key = apiKey();
      const q = MESHY_QUALITIES[quality];
      if (!q) throw new Error(`Unknown quality "${quality}"`);
      if (prompt.length > 800) throw new Error('The prompt is longer than Meshy allows (800 characters)');
      const auth = { authorization: `Bearer ${key}` };
      const body = {
        prompt,
        ai_model: q.ai_model,
        should_texture: true,
        texture_model: q.texture_model,
        enable_pbr: q.enable_pbr,
        target_formats: ['glb'],
        origin_at: 'bottom',
        ...(q.geometry_resolution ? { geometry_resolution: q.geometry_resolution } : {}),
      };

      // Create. A 429 means nothing was created: retry once. A 5xx may have created a task: never retry (no double charge).
      let created: Response | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        created = await request(`${MESHY_API}/text-to-3d`, {
          method: 'POST',
          headers: { ...auth, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (created.status === 429 && attempt === 0) {
          await sleep(retryAfterMs(created, 2000));
          continue;
        }
        break;
      }
      if (!created!.ok) {
        const e = await errorText(created!);
        const msg = explain(created!.status, e);
        throw new Error(created!.status >= 500 ? `${msg} A task may have been created anyway: check the Meshy dashboard before trying again.` : msg);
      }
      const task0 = (await created!.json()) as Task;
      const taskId = task0.id ?? task0.result;
      if (!taskId) throw new Error('Meshy did not return a task id');

      // Poll.
      const deadline = now() + timeoutMs;
      let wait = retryAfterMs(created!, 5000);
      let transient = 0;
      for (;;) {
        if (now() > deadline) throw new Error(`Meshy task ${taskId} did not finish within ${Math.round(timeoutMs / 60000)} minutes. It may still finish: check the Meshy dashboard.`);
        await sleep(wait);
        const res = await request(`${MESHY_API}/tasks/${encodeURIComponent(taskId)}`, { headers: auth });
        wait = retryAfterMs(res, 5000);
        if (res.status === 429 || res.status >= 500) {
          if (++transient > 10) throw new Error(explain(res.status, await errorText(res)));
          continue;
        }
        if (!res.ok) throw new Error(explain(res.status, await errorText(res)));
        const task = (await res.json()) as Task;
        if (task.status === 'SUCCEEDED') {
          const credits = task.consumed_credits ?? q.credits;
          await onCharged?.({ taskId, credits });
          const lost = `Meshy task ${taskId} succeeded (and was charged), but`;
          const url = task.output?.model_urls?.glb ?? task.model_urls?.glb;
          if (!url) throw new Error(`${lost} it has no GLB. Download it from the Meshy dashboard.`);
          const dl = await request(url, {});
          if (!dl.ok) throw new Error(`${lost} downloading the model failed (${dl.status}). Download it from the Meshy dashboard.`);
          const glb = Buffer.from(await dl.arrayBuffer());
          if (glb.toString('latin1', 0, 4) !== 'glTF') throw new Error(`${lost} the download is not a GLB file.`);
          onProgress?.(100);
          return { glb, credits, taskId };
        }
        if (task.status === 'FAILED' || task.status === 'CANCELED') {
          throw new Error(`Meshy could not generate the model: ${task.task_error?.message || task.status}. Failed tasks are refunded.`);
        }
        onProgress?.(Math.max(0, Math.min(99, task.progress ?? 0)));
      }
    },
  };
}

/** Free offline stand-in (SHORTSMITH_TEXT_TO_3D=fake): a grey capsule baked in the bakery. Costs nothing. */
export const fakeTextTo3d: TextTo3dProvider = {
  name: 'fake',
  quote() {
    return { credits: 0, usd: 0 };
  },
  async generate(_prompt, _quality: Quality, onProgress) {
    const code =
      'return new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.6, 8, 24), new THREE.MeshStandardMaterial({ color: 0x9aa4b2, roughness: 0.5 }));';
    const { glb } = await withBakery((b) => b.procedural(code, {}, 1));
    onProgress?.(100);
    return { glb, credits: 0, taskId: 'fake' };
  },
};

/** Free mode: SHORTSMITH_TEXT_TO_3D=off turns paid text-to-3D off entirely (no quotes, no plan items, no calls). */
export function assertTextTo3dEnabled(): void {
  if (process.env.SHORTSMITH_TEXT_TO_3D?.trim() === 'off') {
    throw new Error(
      'Text-to-3D is off (free mode: SHORTSMITH_TEXT_TO_3D=off). Use a library asset, a free Poly Haven model or a procedural asset instead.',
    );
  }
}

export function getTextTo3dProvider(): TextTo3dProvider {
  return process.env.SHORTSMITH_TEXT_TO_3D?.trim() === 'fake' ? fakeTextTo3d : createMeshyProvider();
}

export { creditsToUsd };
