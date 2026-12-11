import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SceneSchema } from '../../src/scene/schema.ts';
import { StyleSchema } from '../../src/style/schema.ts';
import { updateMeta } from '../../src/library/write.ts';
import { gateTimes, isRealVideo, machineWord, subjectIds } from '../../src/gate/scope.ts';
import { engineScene } from '../helpers/kit.ts';
import { setupWorkspace } from '../helpers/workspace.ts';

const style = (name: string, fidelity: 'photoreal' | 'stylized' | 'any') => StyleSchema.parse({ name, art: { fidelity } });

describe('machine words', () => {
  it('finds the machine a name is about', () => {
    expect(machineWord('Motorcycle float-bowl carburetor cutaway')).toBe('carburetor');
    expect(machineWord('control unit', ['ecu'])).toBe('ecu');
    expect(machineWord('EFI control unit', ['ecu'])).toBe('efi');
    expect(machineWord('Twin brake calipers')).toBe('brake');
    expect(machineWord('throttle body and injector')).toBe('throttle body');
  });
  it('lets supporting props through, even when they mention a machine', () => {
    expect(machineWord('Paddock stand for the engine')).toBeNull();
    expect(machineWord('torque wrench')).toBeNull();
    expect(machineWord('rubber duck')).toBeNull();
    expect(machineWord('Motorcycle')).toBeNull();
  });
});

describe('review fixes: machine words', () => {
  it('a prop word wins only as the head of the name', () => {
    expect(machineWord('Carburettor on a display stand')).toBe('carburettor');
    expect(machineWord('Throttle body with pressure gauge')).toBe('throttle body');
    expect(machineWord('Carburetor bench model')).toBe('carburetor');
    expect(machineWord('Paddock stand for the engine')).toBeNull();
    expect(machineWord('torque wrenches')).toBeNull();
  });
  it('knows EFI, throttle, crankcase and spark plug', () => {
    expect(machineWord('EFI unit')).toBe('efi');
    expect(machineWord('Fuel injection throttle')).toBe('throttle');
    expect(machineWord('split crankcase')).toBe('crankcase');
    expect(machineWord('the spark plug')).toBe('spark plug');
  });
  it('everyday words do not make a playful video real', () => {
    const warm = style('warm-film', 'any');
    for (const name of ['Wooden fork', 'Sourdough starter jar', 'Heart valve model', 'Bicycle chain', 'Flying disc', 'toy engine'])
      expect(isRealVideo(warm, { items: [{ name, action: 'procedural', subject: 'prop', estUsd: 0 }] }), name).toBe(false);
    // The failed draft: a machine part planned as a machine, in clean-studio.
    expect(isRealVideo(style('clean-studio', 'any'), { items: [{ name: 'Motorcycle float-bowl carburetor cutaway', action: 'procedural', subject: 'machine', estUsd: 0 }] })).toBe(true);
  });
});

describe('real videos', () => {
  it('photoreal looks, kit items and machine subjects make a video real', () => {
    expect(isRealVideo(style('workshop', 'photoreal'), null)).toBe(true);
    expect(isRealVideo(style('clean-studio', 'any'), { items: [{ name: 'the engine', action: 'kit', kitType: 'engine-4t-single', estUsd: 0 }] })).toBe(true);
    expect(isRealVideo(style('clean-studio', 'any'), { items: [{ name: 'the carburettor', action: 'procedural', subject: 'machine', estUsd: 0 }] })).toBe(true);
    expect(isRealVideo(null, { items: [{ name: 'motorbike clutch', action: 'procedural', subject: 'machine', estUsd: 0 }] })).toBe(true);
    // A robot or gadget is subject "machine" too, but it does not make a playful video a real one.
    expect(isRealVideo(null, { items: [{ name: 'robot', action: 'author', subject: 'machine', estUsd: 0 }] })).toBe(false);
  });
  it('a storybook duck is not', () => {
    expect(isRealVideo(style('storybook', 'stylized'), { items: [{ name: 'the duck', action: 'polypizza', estUsd: 0 }] })).toBe(false);
    expect(isRealVideo(null, null)).toBe(false);
    expect(isRealVideo(style('storybook', 'stylized'), { items: [{ name: 'toy engine', action: 'procedural', subject: 'machine', estUsd: 0 }] })).toBe(false);
    expect(isRealVideo(style('storybook', 'stylized'), { items: [{ name: 'the engine', action: 'kit', kitType: 'engine-4t-single', estUsd: 0 }] })).toBe(true);
  });
});

describe('gated frames', () => {
  it('takes shot middles, reveal ends and label middles, sorted and deduplicated', () => {
    const s = engineScene({ format: { width: 540, height: 960, fps: 30, duration: 10 } });
    s.camera = [
      { ...s.camera[0], shot: 'a', from: 0, to: 4 },
      { ...s.camera[0], shot: 'b', from: 4, to: 10 },
    ];
    s.objects[1].reveal = [{ type: 'cutaway', start: 3, end: 4.2 }];
    s.overlays = [
      { type: 'label', text: 'Piston', anchor: { object: 'engine' }, start: 5, end: 7 },
      { type: 'arrow', from: { object: 'engine' }, to: { object: 'engine' }, start: 1.9, end: 2.2 },
    ];
    expect(gateTimes(SceneSchema.parse(s))).toEqual([2, 4.2, 6, 7]);
  });
  it('never gives more than 16 times, and keeps them inside the video', () => {
    const s = engineScene({ format: { width: 540, height: 960, fps: 30, duration: 40 } });
    s.camera = Array.from({ length: 40 }, (_, i) => ({ ...s.camera[0], shot: `s${i}`, from: i, to: i + 1 }));
    const times = gateTimes(SceneSchema.parse(s));
    expect(times.length).toBe(16);
    expect(times[0]).toBe(0.5);
    expect(times.at(-1)).toBe(39.5);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });
});

describe('subjects', () => {
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  beforeAll(async () => (ws = await setupWorkspace('gate-scope')));
  afterAll(async () => ws.cleanup());

  it('leaves out built-in worlds and ground models', async () => {
    await updateMeta('sphere-01', { tags: ['floor'] });
    const s = engineScene();
    s.objects.push({ id: 'box', asset: 'lib:box-01', transform: { position: [0.5, 0, 0] } });
    s.objects.push({ id: 'floor', asset: 'lib:sphere-01', transform: { position: [0, 0, 0] } });
    expect(await subjectIds(SceneSchema.parse(s))).toEqual(['engine', 'box']);
  });
});

describe('vehicle words', () => {
  it('knows EV parts', () => {
    expect(machineWord('BYD blade battery pack')).toBe('battery pack');
    expect(machineWord('copper busbar')).toBe('busbar');
    expect(machineWord('traction inverter')).toBe('inverter');
  });
});
