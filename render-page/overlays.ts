import type * as THREE from 'three';
import type { FrameState } from '../src/runtime/evaluate.ts';
import type { Scene } from '../src/scene/schema.ts';

/** On-screen graphics (craft addendum §9). Filled in by the overlays task. */
export function drawOverlays(_ctx: CanvasRenderingContext2D, _scene: Scene, _state: FrameState, _camera: THREE.PerspectiveCamera, _t: number): void {}
