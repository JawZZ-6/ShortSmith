/** A two-second scene with the default four-stroke on a studio sweep, turning at 60 rpm. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function engineScene(extra: Record<string, unknown> = {}): any {
  return {
    version: 1,
    format: { width: 540, height: 960, fps: 30, duration: 2 },
    environment: { exposure: 1, background: '#202428' },
    objects: [
      { id: 'world', custom: 'sweep', transform: { position: [0, 0, 0] } },
      { id: 'engine', kit: { type: 'engine-4t-single' }, transform: { position: [0, 0.12, 0] } },
    ],
    mechanisms: [{ id: 'engine', object: 'engine', crank: { rpm: [{ at: 0, rpm: 60 }] } }],
    camera: [{ shot: 's1', from: 0, to: 2, type: 'static', position: [0.35, 0.3, 0.9], lookAt: [0, 0.22, 0], fov: 35 }],
    ...extra,
  };
}

