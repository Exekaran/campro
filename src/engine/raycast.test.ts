import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  castFovRays,
  computeDoriZonePolygons,
  hasLineOfSight,
  intersectRaySegment,
} from './raycast.ts';
import type { WallSegment } from '../types/project.ts';

describe('2D Wall Raycasting Engine', () => {
  const blockingWall: WallSegment = {
    id: 'w1',
    x1: 200,
    y1: -100,
    x2: 200,
    y2: 100,
    heightM: 3.0,
    thicknessM: 0.2,
    material: 'concrete',
    blocksFov: true,
  };

  const glassWall: WallSegment = {
    ...blockingWall,
    id: 'w-glass',
    material: 'glass',
    blocksFov: false,
  };

  it('intersects ray cleanly with a perpendicular wall segment', () => {
    const t = intersectRaySegment(0, 0, 1, 0, 200, -100, 200, 100);
    assert.ok(t !== null && Math.abs(t - 200) < 1e-4);

    // Parallel ray should miss
    assert.equal(intersectRaySegment(0, 0, 0, 1, 200, -100, 200, 100), null);
  });

  it('blocks line-of-sight on opaque walls and passes through glass walls', () => {
    assert.equal(hasLineOfSight(0, 0, 350, 0, [blockingWall]), false);
    assert.equal(hasLineOfSight(0, 0, 350, 0, []), true);
    // Glass wall with blocksFov=false is ignored by castFovRays
    const raysThroughGlass = castFovRays(0, 0, 0, 60, 400, [glassWall]);
    assert.ok(raysThroughGlass.every((r) => r.hitDistPx === 400));
  });

  it('clips DORI polygons against blocking wall intersections', () => {
    const zones = computeDoriZonePolygons(0, 0, 0, 90, 20, 100, 200, 300, 400, [blockingWall]);
    // At angle 0 deg, wall is at x=200, so detection & observation rays straight ahead are clipped to x <= 200
    assert.ok(zones.identificationPoly.length >= 6);
    assert.ok(zones.detectionPoly.length >= 6);
    const centerObsXs: number[] = [];
    for (let i = 0; i < zones.observationPoly.length; i += 2) {
      if (Math.abs(zones.observationPoly[i + 1]) < 15) {
        centerObsXs.push(zones.observationPoly[i]);
      }
    }
    assert.ok(centerObsXs.every((x) => x <= 200.5));
  });
});
