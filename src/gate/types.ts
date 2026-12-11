/** Quality gate data (design 2026-12-10 quality gate §1-2). Fractions of the frame have y pointing down. */

export type Box = [x0: number, y0: number, x1: number, y1: number];

/** What one subject looks like in one frame, measured from an ID pass beside the colour frame. */
export interface ObjectStats {
  id: string;
  /** Share of the frame's pixels that show this object. */
  share: number;
  box: Box;
  /** Luma (Rec. 709 on sRGB values, 0-1) of the object's pixels: mean and the 5th/95th percentiles. */
  lumMean: number;
  lumP05: number;
  lumP95: number;
  /** Mean |Laplacian| of luma inside the object (surface detail), 0-1. */
  detail: number;
  triangles: number;
  /** Any material has a colour or normal map (a real surface texture). */
  textured: boolean;
  /** Metres between its lowest point and what it rests on (the ground or an object below); null when exempt. */
  bottomGapM: number | null;
}

export interface FrameStats {
  time: number;
  width: number;
  height: number;
  /** Subjects with at least one pixel on screen. */
  subjects: ObjectStats[];
  /** Share of the frame covered by any subject. */
  subjectShare: number;
  background: { lumMean: number };
  captionBox: Box | null;
  /** Share of the caption box that lies over subject pixels. */
  captionOverlap: number;
}
