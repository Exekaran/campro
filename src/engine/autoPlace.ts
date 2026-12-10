import { horizontalFOV } from './optics.ts';
import { hasLineOfSight } from './raycast.ts';
import type { CameraModel, FloorPlan, PlacedCamera, WallSegment } from '../types/project.ts';

export interface AutoPlacementCandidate {
  x: number;
  y: number;
  rotationDeg: number;
  label: string;
}

export interface AutoPlaceResult {
  placements: AutoPlacementCandidate[];
  coverageBeforePct: number;
  coverageAfterPct: number;
}

export interface SiteCoverageMetrics {
  coveredPct: number;
  coveredAreaM2: number;
  totalAreaM2: number;
  uncoveredPoints: GridPoint[];
  coveredCount: number;
  totalPoints: number;
}

interface GridPoint {
  x: number;
  y: number;
}

function isCameraCoveringPoint(
  cx: number,
  cy: number,
  rotDeg: number,
  hFovDeg: number,
  rangePx: number,
  pt: GridPoint,
  blockingWalls: WallSegment[]
): boolean {
  const dx = pt.x - cx;
  const dy = pt.y - cy;
  const dist = Math.hypot(dx, dy);
  if (dist > rangePx || dist < 4) return false;

  const angleDiff = Math.abs(
    ((((Math.atan2(dy, dx) * 180) / Math.PI - rotDeg + 540) % 360) - 180)
  );
  if (angleDiff > hFovDeg / 2) return false;

  return hasLineOfSight(cx, cy, pt.x, pt.y, blockingWalls);
}

function buildCoverageSampleGrid(
  walls: WallSegment[],
  floorPlan: FloorPlan,
  pixelsPerMeter: number
): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  gridPoints: GridPoint[];
  blockingWalls: WallSegment[];
} {
  const blockingWalls = walls.filter((w) => w.blocksFov);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const w of walls) {
    minX = Math.min(minX, w.x1, w.x2);
    minY = Math.min(minY, w.y1, w.y2);
    maxX = Math.max(maxX, w.x1, w.x2);
    maxY = Math.max(maxY, w.y1, w.y2);
  }

  if (!Number.isFinite(minX)) {
    minX = floorPlan.imageUrl ? floorPlan.offsetX + 24 : 160;
    minY = floorPlan.imageUrl ? floorPlan.offsetY + 24 : 120;
    maxX = floorPlan.imageUrl
      ? floorPlan.offsetX + Math.max(320, floorPlan.width - 24)
      : 880;
    maxY = floorPlan.imageUrl
      ? floorPlan.offsetY + Math.max(240, floorPlan.height - 24)
      : 600;
  }

  const gridStep = Math.max(pixelsPerMeter * 1.2, (maxX - minX) / 14);
  const gridPoints: GridPoint[] = [];
  for (let gx = minX + gridStep * 0.5; gx <= maxX - gridStep * 0.3; gx += gridStep) {
    for (let gy = minY + gridStep * 0.5; gy <= maxY - gridStep * 0.3; gy += gridStep) {
      gridPoints.push({ x: gx, y: gy });
    }
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    gridPoints,
    blockingWalls,
  };
}

function evaluateCoveredMask(
  cameras: PlacedCamera[],
  gridPoints: GridPoint[],
  blockingWalls: WallSegment[],
  pixelsPerMeter: number
): Uint8Array {
  const covered = new Uint8Array(gridPoints.length);
  for (const cam of cameras) {
    const camFov = horizontalFOV(cam.sensorWidthMm, cam.focalLengthMm);
    const camRange = Math.max(pixelsPerMeter * 14, cam.irRangeM * pixelsPerMeter);
    for (let i = 0; i < gridPoints.length; i++) {
      if (covered[i]) continue;
      if (
        isCameraCoveringPoint(
          cam.x,
          cam.y,
          cam.rotationDeg,
          camFov,
          camRange,
          gridPoints[i],
          blockingWalls
        )
      ) {
        covered[i] = 1;
      }
    }
  }
  return covered;
}

/**
 * Computes real-time room coverage %, covered area (m^2), and uncovered blind-spot points.
 */
export function computeSiteCoverageMetrics(
  walls: WallSegment[],
  cameras: PlacedCamera[],
  floorPlan: FloorPlan,
  pixelsPerMeter: number
): SiteCoverageMetrics {
  const ppm = Math.max(1, pixelsPerMeter);
  const { minX, minY, maxX, maxY, gridPoints, blockingWalls } = buildCoverageSampleGrid(
    walls,
    floorPlan,
    ppm
  );
  const covered = evaluateCoveredMask(cameras, gridPoints, blockingWalls, ppm);

  let coveredCount = 0;
  const uncoveredPoints: GridPoint[] = [];
  for (let i = 0; i < gridPoints.length; i++) {
    if (covered[i]) coveredCount++;
    else uncoveredPoints.push(gridPoints[i]);
  }

  const totalPoints = Math.max(1, gridPoints.length);
  const coveredPct = Math.round((coveredCount / totalPoints) * 100);
  const totalAreaM2 = Math.max(0, ((maxX - minX) / ppm) * ((maxY - minY) / ppm));
  const coveredAreaM2 = totalAreaM2 * (coveredCount / totalPoints);

  return {
    coveredPct,
    coveredAreaM2: Number(coveredAreaM2.toFixed(1)),
    totalAreaM2: Number(totalAreaM2.toFixed(1)),
    uncoveredPoints,
    coveredCount,
    totalPoints: gridPoints.length,
  };
}

/**
 * Greedy raycast-driven coverage optimizer ("Auto-Cover Room"):
 * Evaluates wall vertices, midpoints, and glass entrances against an interior test grid,
 * picking camera positions and azimuth angles that maximize wall-occluded room coverage.
 */
export function generateAutoPlaceCameras(
  walls: WallSegment[],
  existingCameras: PlacedCamera[],
  floorPlan: FloorPlan,
  pixelsPerMeter: number,
  activeModel?: CameraModel
): AutoPlaceResult {
  const hFovDeg = activeModel
    ? horizontalFOV(activeModel.sensorWidthMm, activeModel.focalMinMm)
    : 95;
  const effectiveRangePx = pixelsPerMeter * 18;
  const minSpacingPx = pixelsPerMeter * 2.4;

  const { minX, minY, maxX, maxY, cx, cy, gridPoints, blockingWalls } =
    buildCoverageSampleGrid(walls, floorPlan, pixelsPerMeter);
  const covered = evaluateCoveredMask(
    existingCameras,
    gridPoints,
    blockingWalls,
    pixelsPerMeter
  );

  const countCovered = () => covered.reduce((acc, v) => acc + v, 0);
  const totalPts = Math.max(1, gridPoints.length);
  const coverageBeforePct = Math.round((countCovered() / totalPts) * 100);

  // Build candidate anchor poses from walls, glass entrances, and corner vertices
  const rawAnchors: Array<{ x: number; y: number; isEntry: boolean }> = [];
  if (walls.length >= 2) {
    for (const w of walls) {
      const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      if (w.material === 'glass') {
        rawAnchors.push({ x: (w.x1 + w.x2) / 2, y: (w.y1 + w.y2) / 2, isEntry: true });
      }
      if (len >= pixelsPerMeter * 7) {
        rawAnchors.push({ x: (w.x1 + w.x2) / 2, y: (w.y1 + w.y2) / 2, isEntry: false });
      }
      rawAnchors.push({ x: w.x1, y: w.y1, isEntry: false });
      rawAnchors.push({ x: w.x2, y: w.y2, isEntry: false });
    }
  } else {
    rawAnchors.push(
      { x: minX, y: minY, isEntry: false },
      { x: maxX, y: minY, isEntry: false },
      { x: maxX, y: maxY, isEntry: false },
      { x: minX, y: maxY, isEntry: false }
    );
  }

  // Deduplicate anchors and generate inward-aimed candidate angles
  const candidatePoses: Array<{
    x: number;
    y: number;
    rotationDeg: number;
    isEntry: boolean;
  }> = [];

  for (const anchor of rawAnchors) {
    const dx = cx - anchor.x;
    const dy = cy - anchor.y;
    const dist = Math.hypot(dx, dy);
    const inset = dist > 12 ? Math.min(dist * 0.18, pixelsPerMeter * 0.42) : 0;
    const px = Math.round(anchor.x + (dist > 0 ? (dx / dist) * inset : 0));
    const py = Math.round(anchor.y + (dist > 0 ? (dy / dist) * inset : 0));

    const alreadyAnchor = candidatePoses.some((c) => Math.hypot(c.x - px, c.y - py) < 18);
    if (alreadyAnchor) continue;

    const baseDeg = (Math.atan2(cy - py, cx - px) * 180) / Math.PI;
    for (const offset of [0, -30, 30]) {
      candidatePoses.push({
        x: px,
        y: py,
        rotationDeg: Math.round(((baseDeg + offset) % 360 + 360) % 360),
        isEntry: anchor.isEntry,
      });
    }
  }

  const placements: AutoPlacementCandidate[] = [];
  const maxNewCameras = 6;

  for (let step = 0; step < maxNewCameras; step++) {
    if (countCovered() / totalPts >= 0.94) break;

    let bestPose: (typeof candidatePoses)[number] | null = null;
    let bestGain = 0;
    let bestHits: number[] = [];

    for (const pose of candidatePoses) {
      const tooClose =
        existingCameras.some((c) => Math.hypot(c.x - pose.x, c.y - pose.y) < minSpacingPx) ||
        placements.some((p) => Math.hypot(p.x - pose.x, p.y - pose.y) < minSpacingPx);
      if (tooClose) continue;

      const hits: number[] = [];
      for (let i = 0; i < gridPoints.length; i++) {
        if (covered[i]) continue;
        if (
          isCameraCoveringPoint(
            pose.x,
            pose.y,
            pose.rotationDeg,
            hFovDeg,
            effectiveRangePx,
            gridPoints[i],
            blockingWalls
          )
        ) {
          hits.push(i);
        }
      }

      const weightedScore = hits.length + (pose.isEntry && hits.length > 0 ? 4 : 0);
      if (weightedScore > bestGain) {
        bestGain = weightedScore;
        bestPose = pose;
        bestHits = hits;
      }
    }

    if (!bestPose || bestHits.length === 0) break;

    for (const idx of bestHits) {
      covered[idx] = 1;
    }

    const num = existingCameras.length + placements.length + 1;
    placements.push({
      x: bestPose.x,
      y: bestPose.y,
      rotationDeg: bestPose.rotationDeg,
      label: bestPose.isEntry
        ? `AI-ENTRY-${String(num).padStart(2, '0')}`
        : `AI-CAM-${String(num).padStart(2, '0')}`,
    });
  }

  const coverageAfterPct = Math.round((countCovered() / totalPts) * 100);

  return {
    placements,
    coverageBeforePct,
    coverageAfterPct,
  };
}
