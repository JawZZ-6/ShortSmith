import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerOptions } from '../server.ts';
import { listStyles, readStyle, saveStyle, setProjectStyle } from '../style/store.ts';
import type { StyleInput } from '../style/schema.ts';
import { toolResult } from './util.ts';

export function registerStyleTools(server: McpServer, _opts: ServerOptions): void {
  server.registerTool(
    'style_list',
    {
      title: 'List style presets',
      description:
        'Lists the look presets in ~/shortsmith/styles (built-in: realism, natural, warm-film, neon-night, clean-studio, storybook, ' +
        "plus the user's own). Returns { styles: [{ name, description, fidelity, palette }] }. fidelity is the model look the " +
        'style enforces (photoreal, stylized or any). Show them to the user when choosing a look.',
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    () => toolResult(async () => ({ styles: await listStyles() })),
  );

  server.registerTool(
    'style_get',
    {
      title: 'Read a style preset',
      description:
        'Returns the full style preset (palette, exposure, tone mapping, lens range, post, captions, graphics, motion, sfx, and ' +
        'the rules every step follows: art (which models fit), scenery (lighting, sky, ground, set, atmosphere, framing) and rules).',
      inputSchema: { name: z.string() },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    ({ name }) => toolResult(async () => ({ style: await readStyle(name) })),
  );

  server.registerTool(
    'style_save',
    {
      title: 'Create or edit a style preset',
      description:
        'Saves a style preset as ~/shortsmith/styles/<name>.json (name: lowercase letters, digits, dashes). Every field is optional ' +
        'and defaults to the natural look: description, palette {name: "#rrggbb"}, environment {exposure, hdriMood}, toneMapping ' +
        '(ACES|AgX|Neutral|None), fov {min,max,default}, post {bloom, grain 0-1, vignette 0-1, shutter 0-360 degrees, ' +
        'motionBlurSamples}, captions {color, highlight, stroke, placement lower|center|upper, size}, graphics {color, accent, ' +
        'background}, motion {defaultEase, handheld 0-1}, sfx {impact, whoosh, ambience}, art {fidelity photoreal|stylized|any, ' +
        'models, materials, characters, promptMust[], promptAvoid[], heroMinTriangles, heroNeedsTextures}, scenery {lighting, sky, ' +
        'ground, set, atmosphere, framing, requireHdri, avoid[]}, rules[]. Start from the closest preset (style_get) so the art and ' +
        'scenery rules carry over. Returns { style }.',
      inputSchema: { name: z.string(), style: z.record(z.string(), z.unknown()) },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ name, style }) => toolResult(async () => ({ style: await saveStyle(name, style as StyleInput) })),
  );

  server.registerTool(
    'project_set_style',
    {
      title: "Set the video's style",
      description:
        "Snapshots a style preset into the project's style.json. The scene inherits it: every field scene.json leaves out " +
        '(exposure, tone mapping, lens, grain, vignette, motion blur, caption colours, overlay colours, handheld, default ease, ' +
        'sound roles) comes from the style; validation warns about off-style choices. Its art rules decide which models the asset ' +
        'tools accept, and its scenery rules guide the storyboard and scene. Set it before the storyboard. Changing it later makes ' +
        'an approved scene stale. Returns { style }.',
      inputSchema: { id: z.string(), style: z.string().describe('A name from style_list') },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ id, style }) => toolResult(async () => ({ style: await setProjectStyle(id, style) })),
  );
}
