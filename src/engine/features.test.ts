import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CAMERAS } from '../data/cameras.ts';
import { computeSiteHealthAudit } from './audit.ts';
import { computeSiteCoverageMetrics, generateAutoPlaceCameras } from './autoPlace.ts';
import { calculateProjectBom } from './bom.ts';
import { evaluateCableRunCompliance, evaluateTargetPpm } from './optics.ts';
import { buildBomCsvString } from '../export/csvExport.ts';
import { buildProjectDxfString } from '../export/dxfExport.ts';
import {
  AUTOCAD_EXTENSIONS,
  detectBinaryAutoCadFormat,
  FLOORPLAN_ACCEPT,
  isAutoCadFileName,
  isBinaryDwgHeader,
  parseAsciiDxfGeometry,
  parseHpglPlotGeometry,
} from './dxfLoader.ts';
import { buildProjectBackupPayload, parseProjectBackupJson } from '../export/projectBackup.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import {
  getProjectPersistenceOwnerKey,
  setProjectPersistenceOwner,
  useProjectStore,
} from '../store/useProjectStore.ts';
import type { FloorPlan, WallSegment } from '../types/project.ts';

describe('Full Feature Verification Suite (Catalog, AutoPlace, DXF, Backup, Store)', () => {
  it('validates 43+ Indian CCTV catalog models (Prama India + OEMs, without Uniview/Axis) and specs', () => {
    assert.ok(CAMERAS.length >= 40, `Expected >= 40 camera models, found ${CAMERAS.length}`);
    const brands = new Set<string>(CAMERAS.map((c) => c.brand));
    for (const expectedBrand of [
      'Prama',
      'Hikvision',
      'CP Plus',
      'Dahua',
      'Honeywell',
      'TP-Link VIGI',
      'Tiandy',
    ] as const) {
      assert.ok(brands.has(expectedBrand), `Missing brand ${expectedBrand}`);
    }
    assert.ok(!brands.has('Uniview'), 'Uniview must be removed from catalog');
    assert.ok(!brands.has('Axis'), 'Axis must be removed from catalog');

    const pramaModels = CAMERAS.filter((c) => c.brand === 'Prama');
    const pramaStqcModels = pramaModels.filter((c) => c.tags.includes('stqc'));
    assert.ok(pramaModels.length >= 34, `Expected >= 34 Prama models, found ${pramaModels.length}`);
    assert.ok(pramaStqcModels.length >= 27, `Expected >= 27 Prama STQC models, found ${pramaStqcModels.length}`);
    assert.ok(pramaStqcModels.some((c) => c.model === 'PT-NC361P1-WNMS(D2)'));
    assert.ok(pramaStqcModels.some((c) => c.model === 'PT-NC367P1-WNRAM(D2)'));
    assert.ok(pramaStqcModels.some((c) => c.model === 'PT-NC120D3-WNM(D2)'));
    const uniqueIds = new Set(CAMERAS.map((c) => c.id));
    assert.equal(uniqueIds.size, CAMERAS.length, 'Every camera catalog id must be unique');

    for (const cam of CAMERAS) {
      assert.ok(cam.sensorWidthMm > 0 && cam.sensorHeightMm > 0, `Invalid sensor on ${cam.id}`);
      assert.ok(
        cam.focalMinMm > 0 && cam.focalMaxMm >= cam.focalMinMm,
        `Invalid focal range on ${cam.id}`
      );
      assert.ok(cam.resolutionW >= 1920 && cam.resolutionH >= 1080, `Invalid resolution on ${cam.id}`);
      assert.ok(cam.irRangeM > 0 && cam.powerWatts > 0 && cam.priceINR > 0, `Invalid specs on ${cam.id}`);
    }
  });

  it('auto-places cameras in a walled room and improves raycasted coverage percentage', () => {
    const ppm = 40;
    const walls: WallSegment[] = [
      { id: 'n', x1: 100, y1: 100, x2: 820, y2: 100, heightM: 3.5, thicknessM: 0.2, material: 'concrete', blocksFov: true },
      { id: 'e', x1: 820, y1: 100, x2: 820, y2: 580, heightM: 3.5, thicknessM: 0.2, material: 'concrete', blocksFov: true },
      { id: 's1', x1: 100, y1: 580, x2: 400, y2: 580, heightM: 3.5, thicknessM: 0.2, material: 'concrete', blocksFov: true },
      { id: 'door', x1: 400, y1: 580, x2: 540, y2: 580, heightM: 3.0, thicknessM: 0.08, material: 'glass', blocksFov: false },
      { id: 's2', x1: 540, y1: 580, x2: 820, y2: 580, heightM: 3.5, thicknessM: 0.2, material: 'concrete', blocksFov: true },
      { id: 'w', x1: 100, y1: 100, x2: 100, y2: 580, heightM: 3.5, thicknessM: 0.2, material: 'concrete', blocksFov: true },
    ];
    const emptyPlan: FloorPlan = {
      imageUrl: null,
      fileName: null,
      sourceType: null,
      width: 0,
      height: 0,
      opacity: 0.65,
      offsetX: 0,
      offsetY: 0,
    };

    const res = generateAutoPlaceCameras(walls, [], emptyPlan, ppm, CAMERAS[2]);
    assert.equal(res.coverageBeforePct, 0);
    assert.ok(res.placements.length >= 2);
    assert.ok(res.coverageAfterPct >= 80, `Expected >= 80% coverage, got ${res.coverageAfterPct}%`);
    assert.ok(res.placements.some((p) => p.label.startsWith('AI-ENTRY-') || p.label.startsWith('AI-CAM-')));
  });

  it('builds valid AutoCAD DXF ASCII with WALLS, CAMERAS, FOV, and CABLES layers', () => {
    const store = useProjectStore.getState();
    store.loadDemoWarehouse();
    const dxf = buildProjectDxfString(useProjectStore.getState());

    assert.ok(dxf.includes('SECTION'));
    assert.ok(dxf.includes('ENTITIES'));
    assert.ok(dxf.includes('WALLS'));
    assert.ok(dxf.includes('CAMERAS'));
    assert.ok(dxf.includes('FOV'));
    assert.ok(dxf.includes('CABLES'));
    assert.ok(dxf.includes('CAM-01 NW Bay'));
    assert.ok(dxf.trim().endsWith('EOF'));
  });

  it('round-trips JSON project backup and rejects invalid payloads', () => {
    const store = useProjectStore.getState();
    store.loadDemoWarehouse();
    const payload = buildProjectBackupPayload(useProjectStore.getState());
    const parsed = parseProjectBackupJson(JSON.stringify(payload));

    assert.equal(parsed.projectName, 'Peenya Logistics Warehouse — Bay A');
    assert.equal(parsed.cameras?.length, 4);
    assert.equal(parsed.walls?.length, 10);

    // NVR-only empty floorplan backup should validate
    const nvrOnly = parseProjectBackupJson(JSON.stringify({ nvrNodes: [{ id: 'nvr-1', x: 10, y: 10 }] }));
    assert.equal(nvrOnly.nvrNodes?.length, 1);

    assert.throws(() => parseProjectBackupJson(JSON.stringify({ hello: 'world' })));
  });

  it('executes full Zustand store CRUD, scale calibration, backup import, and undo/redo', () => {
    const store = useProjectStore.getState();

    store.resetBlankProject();
    assert.equal(useProjectStore.getState().cameras.length, 0);
    assert.equal(useProjectStore.getState().walls.length, 0);

    const camId = store.addCameraFromCatalog(CAMERAS[0].id, 240, 200);
    assert.equal(useProjectStore.getState().cameras.length, 1);
    store.updateCamera(camId, { focalLengthMm: 6.0, rotationDeg: 135, tiltDeg: 30 }, true);
    assert.equal(useProjectStore.getState().cameras[0].focalLengthMm, 6.0);

    store.duplicateCamera(camId);
    assert.equal(useProjectStore.getState().cameras.length, 2);

    store.undo();
    assert.equal(useProjectStore.getState().cameras.length, 1);
    store.redo();
    assert.equal(useProjectStore.getState().cameras.length, 2);

    const wallId = store.addWall(100, 100, 500, 100, 'brick', 3.4);
    assert.ok(useProjectStore.getState().walls.some((w) => w.id === wallId));

    const nvrId = store.addNvrNode(600, 120);
    assert.ok(useProjectStore.getState().nvrNodes.some((n) => n.id === nvrId));

    const cabId = store.addCableRoute([240, 200, 600, 120], 'cat6-indoor', camId, 3.2);
    assert.ok(useProjectStore.getState().cableRoutes.some((c) => c.id === cabId));

    store.addMeasurement(100, 100, 300, 100);
    assert.equal(useProjectStore.getState().measurements.length, 1);
    store.clearMeasurements();
    assert.equal(useProjectStore.getState().measurements.length, 0);

    store.setPendingCalibrationPx(480);
    store.applyCalibration(12);
    assert.equal(useProjectStore.getState().scale.pixelsPerMeter, 40);
    assert.equal(useProjectStore.getState().scale.isCalibrated, true);

    store.loadDemoWarehouse();
    const backup = buildProjectBackupPayload(useProjectStore.getState());
    store.resetBlankProject();
    store.importProjectBackup(backup);
    assert.equal(useProjectStore.getState().projectName, 'Peenya Logistics Warehouse — Bay A');
    assert.equal(useProjectStore.getState().cameras.length, 4);
  });

  it('computes site coverage metrics, draws room boxes, auto-routes cables, applies optics to all, and builds BOQ CSV', () => {
    const store = useProjectStore.getState();
    store.resetBlankProject();

    // Draw a 10m x 6m room box (400px x 240px @ 40px/m)
    const createdWallCount = store.addRoomBox(100, 100, 500, 340, 'concrete', 3.2);
    assert.equal(createdWallCount, 4);
    assert.equal(useProjectStore.getState().walls.length, 4);

    // Place 2 cameras inside the room aimed inward toward the room center
    const cam1 = store.addCameraFromCatalog(CAMERAS[0].id, 130, 130, { rotationDeg: 35 });
    const cam2 = store.addCameraFromCatalog(CAMERAS[1].id, 470, 310, { rotationDeg: 215 });

    // Evaluate live coverage metrics
    const metrics = computeSiteCoverageMetrics(
      useProjectStore.getState().walls,
      useProjectStore.getState().cameras,
      useProjectStore.getState().floorPlan,
      useProjectStore.getState().scale.pixelsPerMeter
    );
    assert.ok(metrics.totalPoints > 0, 'Expected positive coverage samples inside room');
    assert.ok(metrics.coveredPct > 20, `Expected >20% coverage, got ${metrics.coveredPct}%`);
    assert.ok(metrics.coveredAreaM2 > 0 && metrics.totalAreaM2 >= 50, 'Expected ~60m² room area');

    // Apply Optics to All copies tilt/mountingHeight/FOV across sibling cameras
    store.updateCamera(cam1, { tiltDeg: 35, mountingHeightM: 4.2, focalLengthMm: 6.0 });
    const updatedCount = store.applyOpticsToAll(cam1);
    assert.equal(updatedCount, 1);
    const syncedCam2 = useProjectStore.getState().cameras.find((c) => c.id === cam2);
    assert.equal(syncedCam2?.tiltDeg, 35);
    assert.equal(syncedCam2?.mountingHeightM, 4.2);

    // Auto-route cables creates 1 default NVR if missing + orthogonal routes for both cameras
    const routed = store.autoRouteCablesToNvr();
    assert.equal(routed.addedCount, 2);
    assert.equal(routed.totalCables, 2);
    assert.equal(useProjectStore.getState().nvrNodes.length, 1);
    assert.equal(useProjectStore.getState().cableRoutes.length, 2);
    // Re-running skips already-linked cameras
    assert.equal(store.autoRouteCablesToNvr().addedCount, 0);

    // BOQ CSV contains UTF-8 BOM, itemized headers, GST/Grand Total, Camera Schedule & Cable Audit
    const csv = buildBomCsvString(useProjectStore.getState());
    assert.ok(csv.startsWith('\uFEFF'), 'Expected UTF-8 BOM prefix for Excel');
    assert.ok(csv.includes('Item Description'));
    assert.ok(csv.includes('Unit Rate (INR)'));
    assert.ok(csv.includes('Grand Total (INR)'));
    assert.ok(csv.includes('CAMERA ENGINEERING SCHEDULE'));
    assert.ok(csv.includes('CABLE & IEEE POE AUDIT'));
  });

  it('evaluates live EN 62676-4 target PPM density and IEEE 802.3af/at PoE cable drop compliance', () => {
    const store = useProjectStore.getState();
    store.loadDemoWarehouse();
    const state = useProjectStore.getState();
    const cam = state.cameras[0];

    const closePpm = evaluateTargetPpm(cam, 4.0);
    const farPpm = evaluateTargetPpm(cam, 35.0);
    assert.ok(closePpm.ppm > farPpm.ppm, 'Closer target must have higher PPM density');
    assert.ok(['ID', 'REC'].includes(closePpm.grade));

    const shortRun = evaluateCableRunCompliance(35, 7.5);
    assert.equal(shortRun.status, 'pass');
    assert.ok(shortRun.deliveredVoltageV > 44);

    const longRun = evaluateCableRunCompliance(115, 12.0);
    assert.equal(longRun.status, 'over-limit');
    assert.ok(longRun.voltageDropV > 3);

    const bom = calculateProjectBom(
      state.cameras,
      state.cableRoutes,
      state.scale.pixelsPerMeter,
      state.bomSettings
    );
    assert.ok(bom.dailyStorageGb > 0);
    assert.ok(bom.recommendedNvrChannels >= state.cameras.length);
    assert.ok(bom.recommendedPoeWatts >= bom.poeBudgetWithHeadroomWatts);
    assert.ok(bom.maxSingleCableM > 0);

    // Duty cycle 12h/day must cut storage TB strictly in half vs 24h/day
    const halfDayBom = calculateProjectBom(
      state.cameras,
      state.cableRoutes,
      state.scale.pixelsPerMeter,
      { ...state.bomSettings, recordingHoursPerDay: 12 }
    );
    assert.ok(Math.abs(halfDayBom.totalStorageTb - bom.totalStorageTb / 2) < 0.02);

    // Site Design Health Audit flags uncabled cameras & over-100m IEEE PoE spans
    const healthyAudit = computeSiteHealthAudit({
      cameras: state.cameras,
      cableRoutes: state.cableRoutes,
      pixelsPerMeter: state.scale.pixelsPerMeter,
      cableSlackPercent: state.bomSettings.cableSlackPercent,
      coveredPct: 97,
    });
    assert.equal(healthyAudit.criticalCount, 0);

    const uncabledAudit = computeSiteHealthAudit({
      cameras: state.cameras,
      cableRoutes: [],
      pixelsPerMeter: state.scale.pixelsPerMeter,
      cableSlackPercent: state.bomSettings.cableSlackPercent,
      coveredPct: 60,
    });
    assert.ok(uncabledAudit.findings.some((f) => f.id === 'uncabled-cams'));
    assert.ok(uncabledAudit.findings.some((f) => f.id === 'low-coverage'));
    assert.ok(uncabledAudit.scorePct < healthyAudit.scorePct);
  });

  it('parses AutoCAD DXF entities ($INSUNITS, LWPOLYLINE, GLASS layer, DWG magic check) and applies cable price overrides in BOM', () => {
    const store = useProjectStore.getState();
    store.loadDemoWarehouse();
    const exportedDxf = buildProjectDxfString(useProjectStore.getState());
    assert.ok(exportedDxf.includes('NVR_RACK'));

    // Round-trip exported DXF: architectural WALLS parse back while CAMERAS/FOV/CABLES/NVR_RACK are skipped
    const roundTripped = parseAsciiDxfGeometry(exportedDxf);
    assert.equal(roundTripped.walls.length, 10);
    assert.ok(roundTripped.pixelsPerMeter >= 12);

    // Millimeter ($INSUNITS=4) LWPOLYLINE + GLASS layer DXF sample (10m x 6m room = 10000mm x 6000mm)
    const mmDxf = [
      '0', 'SECTION', '2', 'HEADER',
      '9', '$INSUNITS', '70', '4',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LWPOLYLINE', '8', 'A-WALL', '70', '1',
      '10', '0', '20', '0',
      '10', '10000', '20', '0',
      '10', '10000', '20', '6000',
      '10', '0', '20', '6000',
      '0', 'LINE', '8', 'A-GLASS-DOOR', '10', '4000', '20', '0', '11', '6000', '21', '0',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');

    const parsedMm = parseAsciiDxfGeometry(mmDxf);
    assert.equal(parsedMm.unitScaleToMeters, 0.001);
    assert.equal(parsedMm.walls.length, 5);
    assert.ok(parsedMm.walls.some((w) => w.material === 'glass' && w.blocksFov === false));

    // Binary DWG detection ("AC1032") vs ASCII DXF
    assert.equal(isBinaryDwgHeader(new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x33, 0x32])), true);
    assert.equal(isBinaryDwgHeader(new TextEncoder().encode('  0\nSECTION\n')), false);

    // Editable cable price overrides propagate directly into BOQ cable line item & totals
    const s = useProjectStore.getState();
    const baseBom = calculateProjectBom(s.cameras, s.cableRoutes, s.scale.pixelsPerMeter, s.bomSettings);
    const baseCableLine = baseBom.rows.find((r) => r.overrideKey.startsWith('cable:'));
    assert.ok(baseCableLine, 'Expected cable row in Demo Warehouse BOQ');
    const customBom = calculateProjectBom(s.cameras, s.cableRoutes, s.scale.pixelsPerMeter, {
      ...s.bomSettings,
      priceOverrides: {
        ...s.bomSettings.priceOverrides,
        [baseCableLine.overrideKey]: 99,
      },
    });
    const customCableLine = customBom.rows.find((r) => r.overrideKey === baseCableLine.overrideKey);
    assert.ok(customCableLine);
    assert.equal(customCableLine.rate, 99);
    assert.ok(customBom.subtotal > baseBom.subtotal);
  });

  it('recognizes all AutoCAD extensions, parses HPGL plot (.plt) geometry, and identifies binary CAD containers', () => {
    for (const ext of AUTOCAD_EXTENSIONS) {
      assert.ok(FLOORPLAN_ACCEPT.includes(ext), `Expected FLOORPLAN_ACCEPT to include ${ext}`);
      assert.equal(isAutoCadFileName(`site-plan${ext}`), true, `Expected isAutoCadFileName for ${ext}`);
      assert.equal(isAutoCadFileName(`SITE-PLAN${ext.toUpperCase()}`), true);
    }
    assert.equal(isAutoCadFileName('office-plan.pdf'), false);

    // HPGL Plot (.plt) vector commands (PU/PD/PA/PR/SP) parse directly into walls
    const hpgl = 'IN;SP1;PU0,0;PD10000,0,10000,6000,0,6000,0,0;SP3;PU4000,0;PD6000,0;PU;';
    const parsedPlt = parseHpglPlotGeometry(hpgl);
    assert.equal(parsedPlt.walls.length, 5);
    assert.ok(parsedPlt.walls.some((w) => w.material === 'glass' && w.blocksFov === false));

    // Binary AutoCAD signature checks (.dwg, .dwt, .dws, .sv$, .bak, .dxb, .dwf, .dwfx)
    const ac10 = new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x33, 0x32]);
    assert.match(detectBinaryAutoCadFormat('plan.dwt', ac10) ?? '', /\.dwt/);
    assert.match(detectBinaryAutoCadFormat('stds.dws', ac10) ?? '', /\.dws/);
    assert.match(detectBinaryAutoCadFormat('auto.sv$', ac10) ?? '', /\.sv\$/);
    assert.match(detectBinaryAutoCadFormat('backup.bak', ac10) ?? '', /\.bak/);
    assert.match(detectBinaryAutoCadFormat('sheet.dwfx', new Uint8Array([0x50, 0x4b, 0x03, 0x04])) ?? '', /\.dwfx/);
    assert.match(detectBinaryAutoCadFormat('model.dxb', new TextEncoder().encode('AutoCAD DXB 1.0')) ?? '', /\.dxb/);
    assert.equal(detectBinaryAutoCadFormat('plan.dxf', new TextEncoder().encode('  0\nSECTION\n')), null);
  });

  it('supports account registration, Google login, strict guest zero-save gating, and sign-out in useAuthStore', async () => {
    const auth = useAuthStore.getState();
    await auth.signOut();
    assert.equal(useAuthStore.getState().session, null);

    // Guest session works with zero persistence & blocks cloud saving
    const guest = auth.continueAsGuest();
    assert.equal(guest.mode, 'guest');
    assert.equal(useAuthStore.getState().session?.mode, 'guest');
    setProjectPersistenceOwner(null);
    assert.equal(getProjectPersistenceOwnerKey(), null);
    const guestSaveRes = await auth.saveCloudProject(
      buildProjectBackupPayload(useProjectStore.getState())
    );
    assert.equal(guestSaveRes.ok, false);
    await auth.signOut();
    assert.equal(useAuthStore.getState().session, null);

    // Register a fresh integrator account with salted password hash (never stored plaintext)
    const reg = await auth.register({
      name: 'Karan Integrator',
      company: 'Bharat Vision Systems',
      email: 'karan@example.in',
      password: 'SecurePass#2026',
    });
    assert.equal(reg.ok, true);
    assert.equal(useAuthStore.getState().session?.mode, 'account');
    assert.equal(useAuthStore.getState().session?.company, 'Bharat Vision Systems');
    setProjectPersistenceOwner(useAuthStore.getState().session?.id ?? null);
    assert.match(getProjectPersistenceOwnerKey() ?? '', /:user:usr-/);
    const saved = useAuthStore.getState().users.find((u) => u.email === 'karan@example.in');
    assert.ok(saved && saved.passwordHash !== 'SecurePass#2026');

    // Duplicate email rejected
    const dup = await auth.register({
      name: 'Duplicate',
      email: 'karan@example.in',
      password: 'AnotherPassword',
    });
    assert.equal(dup.ok, false);

    // Wrong password rejected after sign-out, correct password succeeds
    await auth.signOut();
    const wrong = await auth.signIn('karan@example.in', 'WrongPassword');
    assert.equal(wrong.ok, false);
    const valid = await auth.signIn('karan@example.in', 'SecurePass#2026');
    assert.equal(valid.ok, true);
    assert.equal(useAuthStore.getState().session?.name, 'Karan Integrator');

    // Google login creates clean Google-provider session cleanly
    await auth.signOut();
    const gRes = await auth.signInWithGoogle({
      email: 'team.cctv@gmail.com',
      name: 'Team CCTV',
    });
    assert.equal(gRes.ok, true);
    assert.equal(useAuthStore.getState().session?.mode, 'google');
    assert.equal(useAuthStore.getState().session?.provider, 'google');
  });
});
