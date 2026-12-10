import DxfWriter from 'dxf-writer';
import { calculateCableOrderLengthM, calculateCameraDori } from '../engine/optics.ts';
import { computeOccludedFovPolygon } from '../engine/raycast.ts';
import { triggerBlobDownload } from './download.ts';
import type { ProjectState } from '../types/project.ts';

/**
 * Generates an AutoCAD DXF ASCII payload containing separate layers
 * (WALLS, CAMERAS, FOV, CABLES, NVR_RACK) scaled in real-world meters.
 */
export function buildProjectDxfString(state: ProjectState): string {
  const d = new DxfWriter();
  d.setUnits('Meters');

  d.addLayer('WALLS', DxfWriter.ACI.WHITE, 'CONTINUOUS');
  d.addLayer('CAMERAS', DxfWriter.ACI.GREEN, 'CONTINUOUS');
  d.addLayer('FOV', DxfWriter.ACI.YELLOW, 'CONTINUOUS');
  d.addLayer('CABLES', DxfWriter.ACI.BLUE, 'DASHED');
  d.addLayer('NVR_RACK', DxfWriter.ACI.MAGENTA, 'CONTINUOUS');

  const ppm = Math.max(1, state.scale.pixelsPerMeter);
  // Flip Y axis so +Y goes North/Up in standard AutoCAD coordinate space
  const toCadX = (px: number) => Number((px / ppm).toFixed(3));
  const toCadY = (py: number) => Number((-py / ppm).toFixed(3));

  d.setActiveLayer('WALLS');
  for (const wall of state.walls) {
    d.drawLine(toCadX(wall.x1), toCadY(wall.y1), toCadX(wall.x2), toCadY(wall.y2));
  }

  d.setActiveLayer('CABLES');
  for (const cab of state.cableRoutes) {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i + 1 < cab.points.length; i += 2) {
      pts.push([toCadX(cab.points[i]), toCadY(cab.points[i + 1])]);
    }
    if (pts.length >= 2) {
      d.drawPolyline(pts, false);
      const linkedCam = cab.cameraId
        ? state.cameras.find((c) => c.id === cab.cameraId)
        : undefined;
      const dropM = linkedCam ? linkedCam.mountingHeightM : cab.verticalDropM;
      const calc = calculateCableOrderLengthM(
        cab.points,
        ppm,
        dropM,
        state.bomSettings.cableSlackPercent
      );
      const midX = (pts[0][0] + pts[pts.length - 1][0]) / 2;
      const midY = (pts[0][1] + pts[pts.length - 1][1]) / 2;
      d.drawText(midX, midY + 0.15, 0.22, 0, `${calc.totalWithSlackM.toFixed(1)}m`);
    }
  }

  d.setActiveLayer('NVR_RACK');
  for (const nvr of state.nvrNodes) {
    const nx = toCadX(nvr.x);
    const ny = toCadY(nvr.y);
    d.drawPolyline(
      [
        [nx - 0.35, ny - 0.35],
        [nx + 0.35, ny - 0.35],
        [nx + 0.35, ny + 0.35],
        [nx - 0.35, ny + 0.35],
      ],
      true
    );
    d.drawText(nx + 0.45, ny, 0.25, 0, nvr.label);
  }

  for (const cam of state.cameras) {
    const cx = toCadX(cam.x);
    const cy = toCadY(cam.y);
    const aimRad = (cam.rotationDeg * Math.PI) / 180;

    const mp = `${Math.max(2, Math.round((cam.resolutionW * cam.resolutionH) / 1_000_000))}MP`;
    d.setActiveLayer('CAMERAS');
    d.drawCircle(cx, cy, 0.25);
    d.drawLine(cx, cy, cx + Math.cos(aimRad) * 0.65, cy - Math.sin(aimRad) * 0.65);
    d.drawText(
      cx + 0.35,
      cy + 0.2,
      0.26,
      0,
      `${cam.label} (${mp}, ${cam.focalLengthMm.toFixed(1)}mm, H:${cam.mountingHeightM.toFixed(1)}m)`
    );

    const dori = calculateCameraDori(
      cam,
      state.bomSettings.retentionDays,
      state.bomSettings.fps,
      state.bomSettings.recordingHoursPerDay ?? 24
    );
    const poly = computeOccludedFovPolygon(
      cam.x,
      cam.y,
      cam.rotationDeg,
      dori.hFovDeg,
      dori.blindSpotDistanceM * ppm,
      dori.effectiveDetectionM * ppm,
      state.walls
    );

    if (poly.length >= 6) {
      d.setActiveLayer('FOV');
      const cadPts: Array<[number, number]> = [];
      for (let i = 0; i + 1 < poly.length; i += 2) {
        cadPts.push([toCadX(poly[i]), toCadY(poly[i + 1])]);
      }
      d.drawPolyline(cadPts, true);
    }
  }

  return d.toDxfString();
}

/**
 * Exports all walls, camera positions, FOV cones, and cable routes into separate
 * AutoCAD DXF layers (WALLS, CAMERAS, FOV, CABLES) scaled in real-world meters.
 */
export function exportProjectDxf(state: ProjectState): void {
  const dxfString = buildProjectDxfString(state);
  const blob = new Blob([dxfString], { type: 'application/dxf' });
  const safeSlug = state.projectName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  triggerBlobDownload(blob, `${safeSlug || 'cctv-layout'}.dxf`);
}
