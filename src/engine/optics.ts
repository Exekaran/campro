import type { DoriDistances, DoriStats, PlacedCamera } from '@/types/project';

/** EN 62676-4 DORI pixel density thresholds (pixels per meter) */
export const DORI_PPM = {
  IDENTIFICATION: 250,
  RECOGNITION: 125,
  OBSERVATION: 62.5,
  DETECTION: 25,
} as const;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Computes Horizontal Field of View in degrees:
 * 2 * atan(sensorWidthMm / (2 * focalLengthMm))
 */
export function horizontalFOV(sensorWidthMm: number, focalLengthMm: number): number {
  const w = Math.max(0.1, sensorWidthMm);
  const f = Math.max(0.5, focalLengthMm);
  return 2 * Math.atan(w / (2 * f)) * RAD_TO_DEG;
}

/**
 * Computes Vertical Field of View in degrees:
 * 2 * atan(sensorHeightMm / (2 * focalLengthMm))
 */
export function verticalFOV(sensorHeightMm: number, focalLengthMm: number): number {
  const h = Math.max(0.1, sensorHeightMm);
  const f = Math.max(0.5, focalLengthMm);
  return 2 * Math.atan(h / (2 * f)) * RAD_TO_DEG;
}

/**
 * Computes ground blind-spot distance (meters) directly underneath the camera
 * from mounting height (m), downward tilt angle (deg from horizontal), and vertical FOV (deg).
 */
export function blindSpotDistanceM(
  heightM: number,
  tiltDeg: number,
  verticalFovDeg = 45
): number {
  const h = Math.max(0, heightM);
  const clampedTilt = Math.max(0, Math.min(90, tiltDeg));
  const lowerRayAngleDeg = clampedTilt + Math.max(0, verticalFovDeg) / 2;

  if (lowerRayAngleDeg >= 90) return 0;
  if (lowerRayAngleDeg <= 0.1) return h / Math.tan(0.1 * DEG_TO_RAD);

  return h / Math.tan(lowerRayAngleDeg * DEG_TO_RAD);
}

/**
 * Computes exact EN 62676-4 DORI distances in meters from horizontal pixel resolution
 * and horizontal FOV (degrees).
 */
export function calculateDoriDistances(resolutionW: number, hFovDeg: number): DoriDistances {
  const halfRad = (Math.max(1, Math.min(175, hFovDeg)) * DEG_TO_RAD) / 2;
  const tanHalf = Math.tan(halfRad);
  const distForPpm = (ppm: number) => Math.max(0, resolutionW / (2 * ppm * tanHalf));

  return {
    identificationM: distForPpm(DORI_PPM.IDENTIFICATION),
    recognitionM: distForPpm(DORI_PPM.RECOGNITION),
    observationM: distForPpm(DORI_PPM.OBSERVATION),
    detectionM: distForPpm(DORI_PPM.DETECTION),
  };
}

/**
 * Estimates H.265 / H.265+ / H.264 stream bandwidth (Mbps) from pixel dimensions and FPS.
 */
export function calculateBandwidthMbps(
  resolutionW: number,
  resolutionH: number,
  fps = 20,
  codec: 'H.265+' | 'H.265' | 'H.264' = 'H.265'
): number {
  const megapixels = Math.max(0.3, (resolutionW * resolutionH) / 1_000_000);
  const fpsFactor = Math.max(1, fps) / 20;
  const codecMultiplier = codec === 'H.265+' ? 0.72 : codec === 'H.265' ? 0.92 : 1.65;
  return Number((megapixels * 1.05 * fpsFactor * codecMultiplier).toFixed(2));
}

/**
 * Computes 30-day (or custom retention) surveillance storage requirement in TB (decimal TB, 1e12 bytes).
 */
export function calculateStorageTB(
  bandwidthMbps: number,
  retentionDays = 30,
  hoursPerDay = 24
): number {
  const mbps = Math.max(0, bandwidthMbps);
  const seconds = Math.max(0, retentionDays) * Math.max(0, hoursPerDay) * 3600;
  // Megabits -> Megabytes (/ 8) -> Terabytes (/ 1_000_000)
  return (mbps / 8) * seconds / 1_000_000;
}

/**
 * Computes full camera FOV, blind spot, EN 62676-4 DORI distances (both raw optical and
 * height/tilt ground-projected coverage), night IR reach, bandwidth, and 30-day H.265 storage.
 */
export function calculateCameraDori(
  cam: PlacedCamera,
  retentionDays = 30,
  fps = 20,
  hoursPerDay = 24
): DoriStats {
  const f = Math.max(0.8, cam.focalLengthMm);
  const hFovDeg = horizontalFOV(cam.sensorWidthMm, f);
  const vFovDeg = verticalFOV(cam.sensorHeightMm, f);
  const diagMm = Math.hypot(cam.sensorWidthMm, cam.sensorHeightMm);
  const dFovDeg = horizontalFOV(diagMm, f);

  const hFovRad = hFovDeg * DEG_TO_RAD;
  const vFovRad = vFovDeg * DEG_TO_RAD;

  const heightM = Math.max(0.5, cam.mountingHeightM);
  const targetHeightM = 1.5; // Average human chest/face inspection height
  const deltaH = Math.max(0, heightM - targetHeightM);
  const tiltRad = Math.max(0, Math.min(89, cam.tiltDeg)) * DEG_TO_RAD;

  const blindSpotM = blindSpotDistanceM(heightM, cam.tiltDeg, vFovDeg);

  let centerStrikeM: number | null = null;
  if (tiltRad > 0.01) {
    centerStrikeM = heightM / Math.tan(tiltRad);
  }

  const upperAngleRad = tiltRad - vFovRad / 2;
  let maxGroundReachM: number | null = null;
  if (upperAngleRad > 0.015) {
    maxGroundReachM = heightM / Math.tan(upperAngleRad);
  }

  const rawDori = calculateDoriDistances(cam.resolutionW, hFovDeg);
  const slantToGround = (slantDist: number) =>
    slantDist <= deltaH ? 0 : Math.sqrt(slantDist * slantDist - deltaH * deltaH);

  const groundId = slantToGround(rawDori.identificationM);
  const groundRec = slantToGround(rawDori.recognitionM);
  const groundObs = slantToGround(rawDori.observationM);
  const groundDet = slantToGround(rawDori.detectionM);

  const clampGround = (dist: number): number => {
    const cappedByTilt = maxGroundReachM !== null ? Math.min(dist, maxGroundReachM) : dist;
    return Math.max(0, cappedByTilt);
  };

  const effectiveIdentificationM = clampGround(groundId);
  const effectiveRecognitionM = clampGround(groundRec);
  const effectiveObservationM = clampGround(groundObs);
  const effectiveDetectionM = clampGround(groundDet);
  const effectiveIrReachM = clampGround(cam.irRangeM);

  const tanHalfH = Math.tan(hFovRad / 2);
  const widthAt10mM = 2 * 10 * tanHalfH;
  const ppmAt10m = cam.resolutionW / Math.max(0.1, widthAt10mM);

  const bandwidthMbps = calculateBandwidthMbps(cam.resolutionW, cam.resolutionH, fps, 'H.265');
  const storage30DaysTb = calculateStorageTB(bandwidthMbps, retentionDays, hoursPerDay);

  return {
    hFovDeg,
    vFovDeg,
    dFovDeg,
    blindSpotDistanceM: blindSpotM,
    centerStrikeM,
    maxGroundReachM,
    identificationM: rawDori.identificationM,
    recognitionM: rawDori.recognitionM,
    observationM: rawDori.observationM,
    detectionM: rawDori.detectionM,
    effectiveIdentificationM,
    effectiveRecognitionM,
    effectiveObservationM,
    effectiveDetectionM,
    effectiveIrReachM,
    widthAt10mM,
    ppmAt10m,
    bandwidthMbps,
    storage30DaysTb,
  };
}

/** Computes polyline length in pixels */
export function polylineLengthPx(points: number[]): number {
  let total = 0;
  for (let i = 0; i + 3 < points.length; i += 2) {
    total += Math.hypot(points[i + 2] - points[i], points[i + 3] - points[i + 1]);
  }
  return total;
}

/**
 * Calculates total cable length in meters:
 * 2D path length (m) + vertical drop (camera heightM) + slack % (default 15%).
 */
export function calculateCableOrderLengthM(
  points: number[],
  pixelsPerMeter: number,
  verticalDropM: number,
  slackPercent = 15
): { horizontalM: number; verticalDropM: number; subtotalM: number; totalWithSlackM: number } {
  const horizontalM = polylineLengthPx(points) / Math.max(1, pixelsPerMeter);
  const subtotalM = horizontalM + Math.max(0, verticalDropM);
  const totalWithSlackM = subtotalM * (1 + Math.max(0, slackPercent) / 100);
  return { horizontalM, verticalDropM, subtotalM, totalWithSlackM };
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

export function formatDistance(meters: number, unit: 'm' | 'ft' = 'm'): string {
  if (unit === 'ft') {
    return `${(meters * 3.28084).toFixed(1)} ft`;
  }
  return `${meters.toFixed(1)} m`;
}

export interface TargetPpmAssessment {
  distM: number;
  ppm: number;
  grade: 'ID' | 'REC' | 'OBS' | 'DET' | 'LOW';
  label: string;
  colorHex: string;
}

/**
 * Evaluates exact EN 62676-4 pixel-per-meter density and recognition tier at any ground distance.
 */
export function evaluateTargetPpm(
  cam: PlacedCamera,
  horizontalDistM: number
): TargetPpmAssessment {
  const safeDist = Math.max(0.1, horizontalDistM);
  const deltaH = Math.max(0, cam.mountingHeightM - 1.5);
  const slantDist = Math.hypot(safeDist, deltaH);
  const hFovDeg = horizontalFOV(cam.sensorWidthMm, Math.max(0.8, cam.focalLengthMm));
  const fovWidthM = 2 * slantDist * Math.tan((Math.max(1, hFovDeg) * DEG_TO_RAD) / 2);
  const ppm = Math.round(cam.resolutionW / Math.max(0.05, fovWidthM));

  if (ppm >= DORI_PPM.IDENTIFICATION) {
    return { distM: safeDist, ppm, grade: 'ID', label: 'Identify', colorHex: '#FF375F' };
  }
  if (ppm >= DORI_PPM.RECOGNITION) {
    return { distM: safeDist, ppm, grade: 'REC', label: 'Recognize', colorHex: '#FF9F0A' };
  }
  if (ppm >= DORI_PPM.OBSERVATION) {
    return { distM: safeDist, ppm, grade: 'OBS', label: 'Observe', colorHex: '#30D158' };
  }
  if (ppm >= DORI_PPM.DETECTION) {
    return { distM: safeDist, ppm, grade: 'DET', label: 'Detect', colorHex: '#64D2FF' };
  }
  return { distM: safeDist, ppm, grade: 'LOW', label: 'Below DORI', colorHex: '#9BA3B0' };
}

export interface CableRunCompliance {
  totalMeters: number;
  deliveredVoltageV: number;
  voltageDropV: number;
  status: 'pass' | 'caution' | 'over-limit';
  label: string;
}

/**
 * Audits a Cat6 / PoE cable run against IEEE 802.3af/at 100m Ethernet reach & loop voltage drop.
 */
export function evaluateCableRunCompliance(
  totalMeters: number,
  powerWatts = 7.5
): CableRunCompliance {
  const len = Math.max(0, totalMeters);
  const loopResistanceOhm = len * 0.188;
  const loadCurrentA = Math.max(0.05, powerWatts) / 44;
  const voltageDropV = Number(Math.min(24, loopResistanceOhm * loadCurrentA).toFixed(1));
  const deliveredVoltageV = Number(Math.max(24, 48 - voltageDropV).toFixed(1));

  if (len > 100) {
    return {
      totalMeters: len,
      deliveredVoltageV,
      voltageDropV,
      status: 'over-limit',
      label: '>100m PoE Repeat Needed',
    };
  }
  if (len > 90) {
    return {
      totalMeters: len,
      deliveredVoltageV,
      voltageDropV,
      status: 'caution',
      label: '90-100m MarginTight',
    };
  }
  return {
    totalMeters: len,
    deliveredVoltageV,
    voltageDropV,
    status: 'pass',
    label: 'IEEE Cat6 Pass',
  };
}
