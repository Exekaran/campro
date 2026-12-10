import type { WallSegment } from '@/types/project';

const DEG_TO_RAD = Math.PI / 180;

export interface RaycastSweepSample {
  angleRad: number;
  dx: number;
  dy: number;
  hitDistPx: number;
}

export interface DoriClippedPolygons {
  detectionPoly: number[];
  observationPoly: number[];
  recognitionPoly: number[];
  identificationPoly: number[];
}

/**
 * Computes ray-segment intersection distance t >= 0 along ray (rx, ry) + t * (dx, dy),
 * or null if parallel or behind origin.
 */
export function intersectRaySegment(
  rx: number,
  ry: number,
  dx: number,
  dy: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number | null {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-8) return null;

  const qpx = x1 - rx;
  const qpy = y1 - ry;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;

  if (t >= 0 && u >= -1e-4 && u <= 1 + 1e-4) {
    return t;
  }
  return null;
}

/**
 * Checks whether a straight line of sight from (cx, cy) to (tx, ty) is unobstructed by blocking walls.
 */
export function hasLineOfSight(
  cx: number,
  cy: number,
  tx: number,
  ty: number,
  blockingWalls: WallSegment[]
): boolean {
  const dx = tx - cx;
  const dy = ty - cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return true;
  const ndx = dx / dist;
  const ndy = dy / dist;

  for (const w of blockingWalls) {
    const t = intersectRaySegment(cx, cy, ndx, ndy, w.x1, w.y1, w.x2, w.y2);
    if (t !== null && t < dist - 1.5) {
      return false;
    }
  }
  return true;
}

function normalizeAngleDiff(angle: number, center: number): number {
  let diff = (angle - center) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Casts rays across horizontalFOV against all blocking walls, adding exact rays toward
 * wall endpoints within the FOV cone so wall corners cast sharp occlusion shadows.
 */
export function castFovRays(
  cx: number,
  cy: number,
  rotationDeg: number,
  hFovDeg: number,
  maxRadiusPx: number,
  walls: WallSegment[]
): RaycastSweepSample[] {
  const blockingWalls = walls.filter((w) => w.blocksFov);
  const centerRad = rotationDeg * DEG_TO_RAD;
  const isFullCircle = hFovDeg >= 359;
  const halfRad = isFullCircle ? Math.PI : (hFovDeg * DEG_TO_RAD) / 2;

  const steps = isFullCircle ? 72 : Math.max(24, Math.round(hFovDeg / 2.2));
  const offsets: number[] = [];

  for (let i = 0; i <= steps; i++) {
    offsets.push(-halfRad + (i / steps) * (halfRad * 2));
  }

  for (const w of blockingWalls) {
    const endpoints: [number, number][] = [
      [w.x1, w.y1],
      [w.x2, w.y2],
    ];
    for (const [wx, wy] of endpoints) {
      const dist = Math.hypot(wx - cx, wy - cy);
      if (dist > maxRadiusPx * 1.15 || dist < 1) continue;
      const angle = Math.atan2(wy - cy, wx - cx);
      const diff = normalizeAngleDiff(angle, centerRad);
      if (diff >= -halfRad + 1e-4 && diff <= halfRad - 1e-4) {
        offsets.push(diff - 0.0008, diff, diff + 0.0008);
      }
    }
  }

  offsets.sort((a, b) => a - b);

  const samples: RaycastSweepSample[] = [];
  for (let i = 0; i < offsets.length; i++) {
    if (i > 0 && Math.abs(offsets[i] - offsets[i - 1]) < 1e-5) continue;
    const angleRad = centerRad + offsets[i];
    const dx = Math.cos(angleRad);
    const dy = Math.sin(angleRad);

    let hitDistPx = maxRadiusPx;
    for (const w of blockingWalls) {
      const t = intersectRaySegment(cx, cy, dx, dy, w.x1, w.y1, w.x2, w.y2);
      if (t !== null && t < hitDistPx) {
        hitDistPx = t;
      }
    }

    samples.push({ angleRad, dx, dy, hitDistPx });
  }

  return samples;
}

/**
 * Slices a pre-cast ray sweep into a closed annular polygon between innerRadiusPx and outerRadiusPx.
 */
export function buildAnnularPolygonFromRays(
  cx: number,
  cy: number,
  samples: RaycastSweepSample[],
  innerRadiusPx: number,
  outerRadiusPx: number,
  isFullCircle: boolean
): number[] {
  if (outerRadiusPx <= innerRadiusPx + 0.5 || samples.length < 2) return [];

  const outerPoints: number[] = [];
  const innerPoints: number[] = [];

  for (const s of samples) {
    const clampedOuter = Math.min(outerRadiusPx, s.hitDistPx);
    const effectiveOuter = Math.max(innerRadiusPx, clampedOuter);
    outerPoints.push(cx + s.dx * effectiveOuter, cy + s.dy * effectiveOuter);

    if (innerRadiusPx > 1) {
      const effectiveInner = Math.min(innerRadiusPx, s.hitDistPx);
      innerPoints.push(cx + s.dx * effectiveInner, cy + s.dy * effectiveInner);
    }
  }

  if (isFullCircle) {
    return outerPoints;
  }

  if (innerRadiusPx <= 1) {
    return [cx, cy, ...outerPoints];
  }

  const reversedInner: number[] = [];
  for (let i = innerPoints.length - 2; i >= 0; i -= 2) {
    reversedInner.push(innerPoints[i], innerPoints[i + 1]);
  }

  return [...outerPoints, ...reversedInner];
}

/**
 * Performs a single wall-occlusion raycast sweep and slices it into the 4 concentric DORI polygons.
 */
export function computeDoriZonePolygons(
  cx: number,
  cy: number,
  rotationDeg: number,
  hFovDeg: number,
  deadPx: number,
  idPx: number,
  recPx: number,
  obsPx: number,
  detPx: number,
  walls: WallSegment[]
): DoriClippedPolygons {
  const isFullCircle = hFovDeg >= 359;
  const samples = castFovRays(cx, cy, rotationDeg, hFovDeg, detPx, walls);

  return {
    identificationPoly: buildAnnularPolygonFromRays(cx, cy, samples, deadPx, idPx, isFullCircle),
    recognitionPoly: buildAnnularPolygonFromRays(cx, cy, samples, idPx, recPx, isFullCircle),
    observationPoly: buildAnnularPolygonFromRays(cx, cy, samples, recPx, obsPx, isFullCircle),
    detectionPoly: buildAnnularPolygonFromRays(cx, cy, samples, obsPx, detPx, isFullCircle),
  };
}

/**
 * Generates an occluded 2D annular sector polygon [x1, y1, x2, y2, ...]
 * clipped against any blocking walls between innerRadiusPx and outerRadiusPx.
 */
export function computeOccludedFovPolygon(
  cx: number,
  cy: number,
  rotationDeg: number,
  hFovDeg: number,
  innerRadiusPx: number,
  outerRadiusPx: number,
  walls: WallSegment[]
): number[] {
  if (outerRadiusPx <= innerRadiusPx + 0.5) return [];
  const isFullCircle = hFovDeg >= 359;
  const samples = castFovRays(cx, cy, rotationDeg, hFovDeg, outerRadiusPx, walls);
  return buildAnnularPolygonFromRays(cx, cy, samples, innerRadiusPx, outerRadiusPx, isFullCircle);
}
