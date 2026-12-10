import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  blindSpotDistanceM,
  calculateBandwidthMbps,
  calculateCameraDori,
  calculateDoriDistances,
  calculateStorageTB,
  horizontalFOV,
  verticalFOV,
} from './optics.ts';
import type { PlacedCamera } from '../types/project.ts';

describe('CCTV Optics Math Engine (EN 62676-4)', () => {
  it('computes exact horizontal and vertical FOV from sensor dimensions and focal length', () => {
    // 1/2.8" sensor (5.57mm x 3.13mm) at 2.8mm lens
    const hFov = horizontalFOV(5.57, 2.8);
    const vFov = verticalFOV(3.13, 2.8);
    assert.ok(Math.abs(hFov - 89.69) < 0.2, `Expected ~89.7 deg, got ${hFov}`);
    assert.ok(Math.abs(vFov - 58.39) < 0.2, `Expected ~58.4 deg, got ${vFov}`);

    // Narrowing focal length to 12mm narrows FOV proportionally
    const hFovTele = horizontalFOV(5.57, 12.0);
    assert.ok(hFovTele < 30 && hFovTele > 24, `Expected ~26 deg, got ${hFovTele}`);
  });

  it('computes blindSpotDistanceM from height, downward tilt, and vertical FOV', () => {
    // 3.0m height, 20 deg tilt, 60 deg vFov => lower ray angle = 50 deg => 3 / tan(50 deg) = 2.517m
    const blind = blindSpotDistanceM(3.0, 20, 60);
    assert.ok(Math.abs(blind - 2.517) < 0.02, `Expected ~2.52m, got ${blind}`);

    // Steep tilt where lower ray >= 90 deg yields zero blind spot directly under camera
    assert.equal(blindSpotDistanceM(3.0, 65, 60), 0);
  });

  it('computes exact EN 62676-4 DORI distances (250 / 125 / 62.5 / 25 PPM)', () => {
    // 1920px horizontal, 90 deg H-FOV => tan(45 deg) = 1.0 => D = 1920 / (2 * PPM)
    const dori = calculateDoriDistances(1920, 90);
    assert.ok(Math.abs(dori.identificationM - 3.84) < 0.01);
    assert.ok(Math.abs(dori.recognitionM - 7.68) < 0.01);
    assert.ok(Math.abs(dori.observationM - 15.36) < 0.01);
    assert.ok(Math.abs(dori.detectionM - 38.4) < 0.01);
  });

  it('calculates bandwidth (Mbps) and 30-day H.265 storage (TB) per camera', () => {
    const bw4Mp = calculateBandwidthMbps(2560, 1440, 20, 'H.265');
    assert.ok(bw4Mp > 3.0 && bw4Mp < 4.5, `Expected realistic 4MP H.265 bitrate, got ${bw4Mp}`);

    // 2 Mbps * 86400s * 30d / 8 / 1e6 = 0.648 TB
    const tb = calculateStorageTB(2.0, 30, 24);
    assert.ok(Math.abs(tb - 0.648) < 0.001, `Expected 0.648 TB, got ${tb}`);
  });

  it('computes full PlacedCamera DORI telemetry and responds to focal/height/tilt changes', () => {
    const baseCam: PlacedCamera = {
      id: 'test-cam',
      catalogId: 'hik-2cd1347g2-luf',
      label: 'CAM-TEST',
      brand: 'Hikvision',
      model: 'DS-2CD1347G2-LUF',
      type: 'Dome',
      x: 100,
      y: 100,
      rotationDeg: 0,
      tiltDeg: 22,
      mountingHeightM: 3.0,
      focalLengthMm: 2.8,
      focalMinMm: 2.8,
      focalMaxMm: 12.0,
      sensorWidthMm: 7.18,
      sensorHeightMm: 4.04,
      resolutionW: 2560,
      resolutionH: 1440,
      irRangeM: 30,
      powerWatts: 7.5,
      priceINR: 4950,
      fovColor: '#22d3ee',
      showDori: true,
    };

    const wide = calculateCameraDori(baseCam);
    const tele = calculateCameraDori({ ...baseCam, focalLengthMm: 8.0 });
    const highMount = calculateCameraDori({ ...baseCam, mountingHeightM: 6.0 });

    assert.ok(tele.hFovDeg < wide.hFovDeg);
    assert.ok(tele.identificationM > wide.identificationM * 2);
    assert.ok(highMount.blindSpotDistanceM > wide.blindSpotDistanceM);
  });
});
