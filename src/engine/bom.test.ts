import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateProjectBom } from './bom.ts';
import type { BomSettings, CableRoute, PlacedCamera } from '../types/project.ts';

function makeCam(id: string, catalogId: string, watts: number, priceINR: number): PlacedCamera {
  return {
    id,
    catalogId,
    label: `CAM-${id}`,
    brand: 'Hikvision',
    model: 'DS-2CD1043G2-I',
    type: 'Bullet',
    x: 100,
    y: 100,
    rotationDeg: 0,
    tiltDeg: 20,
    mountingHeightM: 3.0,
    focalLengthMm: 2.8,
    focalMinMm: 2.8,
    focalMaxMm: 2.8,
    sensorWidthMm: 4.97,
    sensorHeightMm: 2.8,
    resolutionW: 2560,
    resolutionH: 1440,
    irRangeM: 30,
    powerWatts: watts,
    priceINR,
    fovColor: '#22d3ee',
    showDori: true,
  };
}

const baseSettings: BomSettings = {
  nvrChannelMargin: false,
  retentionDays: 30,
  fps: 20,
  installationPerCamInr: 1000,
  gstPercent: 18,
  discountPercent: 0,
  cableSlackPercent: 15,
  companyName: 'Drishti Security',
  companyGstin: '29AABCD1234E1Z5',
  companyLogoDataUrl: null,
  priceOverrides: {},
};

describe('BOM & Commercial BOQ Engine', () => {
  it('applies +20% PoE wattage headroom when sizing PoE switch', () => {
    // 4 cameras x 14W = 56W; +20% headroom = 67.2W -> exceeds 4-Port 60W switch, must upgrade to 8-Port 120W
    const cams = [
      makeCam('1', 'hik-4mp', 14, 4000),
      makeCam('2', 'hik-4mp', 14, 4000),
      makeCam('3', 'hik-4mp', 14, 4000),
      makeCam('4', 'hik-4mp', 14, 4000),
    ];
    const bom = calculateProjectBom(cams, [], 40, baseSettings);
    assert.equal(bom.totalPoeWatts, 56);
    assert.ok(Math.abs(bom.poeBudgetWithHeadroomWatts - 67.2) < 0.01);
    assert.match(bom.recommendedPoeName, /8-Port/i);
    assert.match(bom.recommendedNvrName, /4-Ch/i);
  });

  it('aggregates Cat6 cable meters, unit price overrides, and 18% GST cleanly', () => {
    const cams = [makeCam('1', 'hik-4mp', 6, 4000)];
    const cables: CableRoute[] = [
      {
        id: 'cab-1',
        label: 'Run 1',
        cableTypeId: 'cat6-indoor',
        cameraId: '1',
        verticalDropM: 3,
        points: [0, 0, 400, 0], // 10m horizontal + 3m drop = 13m + 15% = 14.95m
      },
    ];
    const customSettings: BomSettings = {
      ...baseSettings,
      priceOverrides: {
        'cam:hik-4mp': 5000,
      },
    };
    const bom = calculateProjectBom(cams, cables, 40, customSettings);
    assert.equal(bom.totalCat6Meters, 15);
    const camRow = bom.rows.find((r) => r.overrideKey === 'cam:hik-4mp');
    assert.equal(camRow?.rate, 5000);
    assert.equal(camRow?.amount, 5000);
    assert.equal(Math.round(bom.gst), Math.round(bom.taxable * 0.18));
    assert.equal(Math.round(bom.grandTotal), Math.round(bom.taxable * 1.18));
  });
});
