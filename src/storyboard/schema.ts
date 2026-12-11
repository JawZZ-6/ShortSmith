import { z } from 'zod';
import type { ValidationError } from '../scene/validate.ts';

/** storyboard.json (spec §5 step 3): the shot list, cut on the narration's word timings. */
export const ShotSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/, 'use letters, digits, "-" and "_"'),
  from: z.number().min(0),
  to: z.number().positive(),
  narration: z.string().describe('The words spoken during this shot'),
  onScreen: z.string().min(1).describe('What the viewer sees'),
  camera: z.strictObject({ type: z.enum(['static', 'orbit', 'dolly', 'follow', 'crane', 'frame']), note: z.string().optional() }),
  assets: z.array(z.string().min(1)).describe('Plain names of the elements on screen, e.g. "duck", "pond"'),
});
export const StoryboardSchema = z.strictObject({ version: z.literal(1), shots: z.array(ShotSchema).min(1) });
export type Storyboard = z.infer<typeof StoryboardSchema>;

const TOL = 0.05;
const MIN_SHOT = 2;
const MAX_SHOT = 6;

/** Timing rules: shots tile [0, end] with no gaps or overlaps, and the end lies between the last word and the narration's end + 1 s. */
export function checkStoryboard(sb: Storyboard, narrationSec: number, lastWordEnd: number): { errors: ValidationError[]; warnings: string[] } {
  const errors: ValidationError[] = [];
  const warnings: string[] = [];
  const ids = new Set<string>();
  sb.shots.forEach((s, i) => {
    const p = `shots[${i}]`;
    if (ids.has(s.id)) errors.push({ path: `${p}.id`, message: `duplicate shot id "${s.id}"` });
    ids.add(s.id);
    if (s.to <= s.from) errors.push({ path: p, message: `shot "${s.id}" must end after it starts (${s.from}s → ${s.to}s)` });
    if (i === 0 && Math.abs(s.from) > TOL) errors.push({ path: `${p}.from`, message: `first shot "${s.id}" must start at 0s (starts at ${s.from}s)` });
    if (i > 0) {
      const prev = sb.shots[i - 1];
      if (s.from < prev.to - TOL) errors.push({ path: `${p}.from`, message: `shots "${prev.id}" and "${s.id}" overlap (${prev.to}s vs ${s.from}s)` });
      else if (s.from > prev.to + TOL) errors.push({ path: `${p}.from`, message: `gap between shots "${prev.id}" and "${s.id}" (${prev.to}s → ${s.from}s)` });
    }
    const len = s.to - s.from;
    if (len > 0 && len < MIN_SHOT) warnings.push(`shot "${s.id}" lasts ${len.toFixed(1)}s; shots under ${MIN_SHOT}s feel jumpy`);
    if (len > MAX_SHOT) warnings.push(`shot "${s.id}" lasts ${len.toFixed(1)}s; consider a cut, shots over ${MAX_SHOT}s lose attention`);
  });
  const last = sb.shots[sb.shots.length - 1];
  if (last.to < lastWordEnd - TOL) {
    errors.push({ path: `shots[${sb.shots.length - 1}].to`, message: `last shot "${last.id}" ends at ${last.to}s, before the last word ends (${lastWordEnd}s)` });
  }
  if (last.to > narrationSec + 1 + TOL) {
    errors.push({ path: `shots[${sb.shots.length - 1}].to`, message: `last shot "${last.id}" ends at ${last.to}s and runs past the narration (${narrationSec.toFixed(2)}s) by more than 1s` });
  }
  return { errors, warnings };
}
