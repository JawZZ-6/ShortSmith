import { describe, expect, it } from 'vitest';
import { boneKey, clipNames, matchBones } from '../../render-page/rig-names.ts';

describe('clip names of imported files', () => {
  it('names generic exporter clips after the file, so several Mixamo downloads keep distinct clips', () => {
    expect(clipNames(['mixamo.com'], 'Walking.fbx')).toEqual(['Walking']);
    expect(clipNames(['Take 001'], 'Silly_Dancing.fbx')).toEqual(['Silly Dancing']);
    expect(clipNames(['Armature|mixamo.com|Layer0'], 'Jump.glb')).toEqual(['Jump']);
    expect(clipNames(['mixamo.com', 'mixamo.com'], 'Run.fbx')).toEqual(['Run', 'Run 2']);
    expect(clipNames(['Idle', 'Walk', 'Walk'], 'Robot.glb')).toEqual(['Idle', 'Walk', 'Walk 2']);
  });
});

describe('bone matching between rigs', () => {
  const rig = (prefix: string) => ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftArm', 'RightArm', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg'].map((n) => prefix + n);

  it('treats mixamorig, mixamorig1: and mixamorig2 prefixes as the same joints', () => {
    expect(boneKey('mixamorig1:LeftArm')).toBe(boneKey('mixamorigLeftArm'));
    const m = matchBones(rig('mixamorig2'), rig('mixamorig'));
    expect(m.get('mixamorig2Hips')).toBe('mixamorigHips');
    expect(m.size).toBe(12);
  });

  it('throws, naming both rigs, when the bone names do not match', () => {
    expect(() => matchBones(rig('Bone_'), rig('mixamorig'))).toThrow(/don't share Mixamo bone names.*Bone_Hips.*mixamorigHips/s);
  });
});
