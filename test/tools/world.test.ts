import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../helpers/mcp.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

let ws: Awaited<ReturnType<typeof setupWorkspace>>;
beforeEach(async () => {
  ws = await setupWorkspace('world-tools');
});
afterEach(async () => {
  await ws.cleanup();
});

describe('world tools', () => {
  it('world_status lists every slot of the pack with what to download', async () => {
    const c = await connect();
    try {
      const r = await c.call('world_status', { inbox: path.join(ws.home, 'empty-inbox') });
      expect(r.isError).toBe(false);
      const j = r.json();
      expect(j.slots.find((s: { slot: string }) => s.slot === 'bike-naked').state).toBe('missing');
      expect(r.text).toContain('https://sketchfab.com/3d-models/three-cylinder-naked-street-bike-0897a975845647919728095d117a6255');
      expect(j.inbox).toBe(path.join(ws.home, 'empty-inbox'));
    } finally {
      await c.close();
    }
  });

  it('world_install with nothing downloaded installs nothing and says where to put files', async () => {
    const c = await connect();
    try {
      const r = await c.call('world_install', { inbox: path.join(ws.home, 'empty-inbox'), only: ['garage'] });
      expect(r.isError).toBe(false);
      const j = r.json();
      expect(j.installed).toEqual([]);
      expect(j.problems).toHaveLength(1);
      expect(j.next).toMatch(/empty-inbox/);
    } finally {
      await c.close();
    }
  });

  it('world_install refuses an unknown slot name', async () => {
    const c = await connect();
    try {
      const r = await c.call('world_install', { only: ['bike-unicorn'] });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/bike-unicorn/);
    } finally {
      await c.close();
    }
  });
});
