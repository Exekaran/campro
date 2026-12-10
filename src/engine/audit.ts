import {
  calculateCableOrderLengthM,
  calculateCameraDori,
  evaluateCableRunCompliance,
} from './optics.ts';
import type {
  CableRoute,
  PlacedCamera,
  SelectionTarget,
} from '../types/project.ts';

export type AuditSeverity = 'critical' | 'warning' | 'info';

export interface SiteAuditFinding {
  id: string;
  severity: AuditSeverity;
  title: string;
  detail: string;
  target?: SelectionTarget;
  fixAction?: 'auto-route' | 'open-bom';
}

export interface SiteHealthReport {
  scorePct: number;
  criticalCount: number;
  warningCount: number;
  findings: SiteAuditFinding[];
}

/**
 * Runs real-time CCTV site engineering diagnostics across cabling PoE compliance,
 * unlinked camera wiring, under-camera blind spots, night IR range deficits, and coverage %.
 */
export function computeSiteHealthAudit(params: {
  cameras: PlacedCamera[];
  cableRoutes: CableRoute[];
  pixelsPerMeter: number;
  cableSlackPercent: number;
  coveredPct: number;
}): SiteHealthReport {
  const { cameras, cableRoutes, pixelsPerMeter, cableSlackPercent, coveredPct } = params;
  const findings: SiteAuditFinding[] = [];

  if (cameras.length === 0) {
    return {
      scorePct: 100,
      criticalCount: 0,
      warningCount: 0,
      findings: [
        {
          id: 'empty-site',
          severity: 'info',
          title: 'Place Cameras to Begin Audit',
          detail: 'Add cameras or load a demo layout to run DORI & PoE diagnostics.',
        },
      ],
    };
  }

  // 1. Check for uncabled cameras
  const wiredCameraIds = new Set(
    cableRoutes.map((cb) => cb.cameraId).filter((cid): cid is string => Boolean(cid))
  );
  const uncabledCams = cameras.filter((c) => !wiredCameraIds.has(c.id));
  if (uncabledCams.length > 0) {
    findings.push({
      id: 'uncabled-cams',
      severity: 'warning',
      title: `${uncabledCams.length} Camera${uncabledCams.length > 1 ? 's' : ''} Unwired`,
      detail: `${uncabledCams[0].label.split(' ')[0]} and siblings lack NVR Cat6 runs.`,
      target: { type: 'camera', id: uncabledCams[0].id },
      fixAction: 'auto-route',
    });
  }

  // 2. Check IEEE 802.3af/at 100m Ethernet span compliance across all cable runs
  for (const cab of cableRoutes) {
    const linkedCam = cab.cameraId ? cameras.find((c) => c.id === cab.cameraId) : undefined;
    const dropM = linkedCam ? linkedCam.mountingHeightM : cab.verticalDropM;
    const calc = calculateCableOrderLengthM(
      cab.points,
      pixelsPerMeter,
      dropM,
      cableSlackPercent
    );
    const audit = evaluateCableRunCompliance(
      calc.totalWithSlackM,
      linkedCam?.powerWatts ?? 7.5
    );
    if (audit.status === 'over-limit') {
      findings.push({
        id: `cab-limit-${cab.id}`,
        severity: 'critical',
        title: `${cab.label}: ${calc.totalWithSlackM.toFixed(0)}m > 100m`,
        detail: `Exceeds IEEE Cat6 span (${audit.deliveredVoltageV}V). Add PoE repeater/fiber.`,
        target: { type: 'cable', id: cab.id },
      });
    } else if (audit.status === 'caution') {
      findings.push({
        id: `cab-caution-${cab.id}`,
        severity: 'warning',
        title: `${cab.label}: ${calc.totalWithSlackM.toFixed(0)}m Near Limit`,
        detail: `Close to 100m Cat6 ceiling (${audit.deliveredVoltageV}V delivered).`,
        target: { type: 'cable', id: cab.id },
      });
    }
  }

  // 3. Check per-camera blind spots & night IR deficits
  for (const cam of cameras) {
    const dori = calculateCameraDori(cam);
    if (dori.blindSpotDistanceM >= 4.5 && cam.tiltDeg < 22) {
      findings.push({
        id: `blind-${cam.id}`,
        severity: 'warning',
        title: `${cam.label.split(' ')[0]}: ${dori.blindSpotDistanceM.toFixed(1)}m Dead Zone`,
        detail: 'Increase downward tilt or add overlapping dome underneath.',
        target: { type: 'camera', id: cam.id },
      });
    } else if (dori.effectiveDetectionM > cam.irRangeM * 1.85) {
      findings.push({
        id: `ir-${cam.id}`,
        severity: 'info',
        title: `${cam.label.split(' ')[0]}: IR ${cam.irRangeM}m < ${Math.round(dori.effectiveDetectionM)}m`,
        detail: 'Night illumination reaches shorter than optical detection cone.',
        target: { type: 'camera', id: cam.id },
      });
    }
  }

  // 4. Overall floor coverage threshold
  if (coveredPct < 75) {
    findings.push({
      id: 'low-coverage',
      severity: 'warning',
      title: `Coverage at ${coveredPct}% (< 75%)`,
      detail: 'Enable Blind-Spot Overlay or run Auto-Cover AI to fill gaps.',
    });
  }

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const infoCount = findings.filter((f) => f.severity === 'info').length;
  const scorePct = Math.max(
    15,
    Math.min(100, 100 - criticalCount * 22 - warningCount * 9 - infoCount * 3)
  );

  return {
    scorePct,
    criticalCount,
    warningCount,
    findings,
  };
}
