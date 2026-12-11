import { describe, expect, it } from 'vitest';
import { StoryboardSchema } from '../../src/storyboard/schema.ts';

describe('storyboard camera', () => {
  it('a shot can plan a frame shot', () => {
    const sb = { version: 1, shots: [{ id: 's1', from: 0, to: 3, narration: 'the engine', onScreen: 'the engine fills the frame', camera: { type: 'frame' }, assets: ['engine'] }] };
    expect(StoryboardSchema.safeParse(sb).success).toBe(true);
  });
});
