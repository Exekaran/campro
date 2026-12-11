import { create } from 'zustand';
import {
  createJSONStorage,
  persist,
  type PersistStorage,
  type StateStorage,
  type StorageValue,
} from 'zustand/middleware';
import { CABLE_TYPES, CAMERAS } from '../data/cameras.ts';
import type {
  CableRoute,
  CameraModel,
  FloorPlan,
  NvrNode,
  PlacedCamera,
  ProjectSnapshot,
  ProjectState,
  WallSegment,
} from '../types/project.ts';

const MAX_HISTORY = 50;
const STORAGE_KEY = 'drishti-cctv-cad-project-v3';

/**
 * Controls which authenticated user owns local project persistence.
 * `null` (Guest mode or signed out) completely disables all disk reads/writes
 * so guest work is never persisted or leaked across sessions.
 */
let activePersistenceStorageKey: string | null = null;
const pendingFlushCancels = new Set<() => void>();

export function setProjectPersistenceOwner(userId: string | null): void {
  for (const cancel of pendingFlushCancels) {
    cancel();
  }
  activePersistenceStorageKey = userId ? `${STORAGE_KEY}:user:${userId}` : null;
}

export function getProjectPersistenceOwnerKey(): string | null {
  return activePersistenceStorageKey;
}

const safeLocalStorage: StateStorage = {
  getItem: () => {
    if (typeof window === 'undefined' || !activePersistenceStorageKey) return null;
    try {
      return window.localStorage.getItem(activePersistenceStorageKey);
    } catch {
      return null;
    }
  },
  setItem: (_name, value) => {
    if (typeof window === 'undefined' || !activePersistenceStorageKey) return;
    try {
      window.localStorage.setItem(activePersistenceStorageKey, value);
    } catch {
      // Ignore storage quota errors (e.g., very large embedded floor plan data URLs)
    }
  },
  removeItem: () => {
    if (typeof window === 'undefined' || !activePersistenceStorageKey) return;
    try {
      window.localStorage.removeItem(activePersistenceStorageKey);
    } catch {
      // Ignore removal errors
    }
  },
};

function createDebouncedJsonStorage<T>(
  baseStorage: StateStorage,
  delayMs = 280
): PersistStorage<T> {
  const inner = createJSONStorage<T>(() => baseStorage);
  if (!inner) {
    return {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
  }

  let timer: number | null = null;
  let pending: { name: string; value: StorageValue<T> } | null = null;

  const cancelPending = () => {
    pending = null;
    if (timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(timer);
      timer = null;
    }
  };
  pendingFlushCancels.add(cancelPending);

  const flush = () => {
    if (timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(timer);
      timer = null;
    }
    if (!activePersistenceStorageKey) {
      pending = null;
      return;
    }
    if (pending) {
      const { name, value } = pending;
      pending = null;
      inner.setItem(name, value);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
  }

  return {
    getItem: (name) => inner.getItem(name),
    setItem: (name, value) => {
      if (!activePersistenceStorageKey) {
        cancelPending();
        return;
      }
      pending = { name, value };
      if (typeof window === 'undefined') {
        flush();
        return;
      }
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(flush, delayMs);
    },
    removeItem: (name) => {
      cancelPending();
      inner.removeItem(name);
    },
  };
}

function cloneSnapshot(s: ProjectSnapshot): ProjectSnapshot {
  return {
    cameras: s.cameras.map((c) => ({ ...c })),
    walls: s.walls.map((w) => ({ ...w })),
    cableRoutes: s.cableRoutes.map((c) => ({ ...c, points: [...c.points] })),
    nvrNodes: s.nvrNodes.map((n) => ({ ...n })),
    measurements: s.measurements.map((m) => ({ ...m })),
    scale: { ...s.scale },
    floorPlan: { ...s.floorPlan },
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildCameraFromCatalog(
  item: CameraModel,
  index: number,
  x: number,
  y: number,
  overrides?: Partial<PlacedCamera>
): PlacedCamera {
  return {
    id: makeId('cam'),
    catalogId: item.id,
    label: `CAM-${String(index).padStart(2, '0')}`,
    brand: item.brand,
    model: item.model,
    type: item.type,
    x,
    y,
    rotationDeg: 35,
    tiltDeg: 22,
    mountingHeightM: item.type === 'PTZ' ? 5.5 : 3.2,
    focalLengthMm: item.focalMinMm,
    focalMinMm: item.focalMinMm,
    focalMaxMm: item.focalMaxMm,
    sensorWidthMm: item.sensorWidthMm,
    sensorHeightMm: item.sensorHeightMm,
    resolutionW: item.resolutionW,
    resolutionH: item.resolutionH,
    irRangeM: item.irRangeM,
    powerWatts: item.powerWatts,
    priceINR: item.priceINR,
    fovColor: item.defaultColor,
    showDori: true,
    ...overrides,
  };
}

function emptyFloorPlan(): FloorPlan {
  return {
    imageUrl: null,
    fileName: null,
    sourceType: null,
    width: 0,
    height: 0,
    opacity: 0.65,
    offsetX: 0,
    offsetY: 0,
  };
}

function createSampleSnapshot(): ProjectSnapshot {
  const ppm = 40;
  const ox = 160;
  const oy = 120;
  const m = (meters: number) => meters * ppm;

  const walls: WallSegment[] = [
    { id: 'w-north', x1: ox, y1: oy, x2: ox + m(18), y2: oy, heightM: 3.6, thicknessM: 0.23, material: 'brick', blocksFov: true },
    { id: 'w-east', x1: ox + m(18), y1: oy, x2: ox + m(18), y2: oy + m(12), heightM: 3.6, thicknessM: 0.23, material: 'brick', blocksFov: true },
    { id: 'w-south-l', x1: ox, y1: oy + m(12), x2: ox + m(6.5), y2: oy + m(12), heightM: 3.6, thicknessM: 0.23, material: 'brick', blocksFov: true },
    { id: 'w-glass-entry', x1: ox + m(6.5), y1: oy + m(12), x2: ox + m(11.5), y2: oy + m(12), heightM: 3.2, thicknessM: 0.08, material: 'glass', blocksFov: false },
    { id: 'w-south-r', x1: ox + m(11.5), y1: oy + m(12), x2: ox + m(18), y2: oy + m(12), heightM: 3.6, thicknessM: 0.23, material: 'brick', blocksFov: true },
    { id: 'w-west', x1: ox, y1: oy, x2: ox, y2: oy + m(12), heightM: 3.6, thicknessM: 0.23, material: 'brick', blocksFov: true },
    { id: 'w-vault-1', x1: ox + m(12.5), y1: oy, x2: ox + m(12.5), y2: oy + m(5.2), heightM: 3.4, thicknessM: 0.2, material: 'concrete', blocksFov: true },
    { id: 'w-vault-2', x1: ox + m(14.3), y1: oy + m(5.2), x2: ox + m(18), y2: oy + m(5.2), heightM: 3.4, thicknessM: 0.2, material: 'concrete', blocksFov: true },
    { id: 'w-cabin-glass', x1: ox + m(5.2), y1: oy + m(4.2), x2: ox + m(9.5), y2: oy + m(4.2), heightM: 2.6, thicknessM: 0.06, material: 'glass', blocksFov: false },
  ];

  const gateCam = CAMERAS.find((c) => c.id === 'hik-2cd2683g2-izs') ?? CAMERAS[0];
  const colorVuCam = CAMERAS.find((c) => c.id === 'hik-2cd1347g2-luf') ?? CAMERAS[1];
  const domeCam = CAMERAS.find((c) => c.id === 'hik-2cd2143g2-i') ?? CAMERAS[2];
  const cpBullet = CAMERAS.find((c) => c.id === 'cp-unc-ta21pl3c') ?? CAMERAS[3];

  const cameras: PlacedCamera[] = [
    buildCameraFromCatalog(gateCam, 1, ox + m(6.3), oy + m(12.15), {
      id: 'cam-sample-1',
      label: 'CAM-01 Main Gate',
      rotationDeg: 95,
      tiltDeg: 18,
      mountingHeightM: 4.2,
      focalLengthMm: 4.0,
    }),
    buildCameraFromCatalog(colorVuCam, 2, ox + m(0.4), oy + m(0.4), {
      id: 'cam-sample-2',
      label: 'CAM-02 Counter',
      rotationDeg: 38,
      tiltDeg: 24,
      mountingHeightM: 3.0,
    }),
    buildCameraFromCatalog(domeCam, 3, ox + m(11.9), oy + m(11.6), {
      id: 'cam-sample-3',
      label: 'CAM-03 Lobby',
      rotationDeg: 220,
      tiltDeg: 25,
      mountingHeightM: 3.2,
    }),
    buildCameraFromCatalog(cpBullet, 4, ox + m(12.8), oy + m(0.4), {
      id: 'cam-sample-4',
      label: 'CAM-04 Strong Room',
      rotationDeg: 65,
      tiltDeg: 28,
      mountingHeightM: 3.0,
    }),
  ];

  const rackX = ox + m(17.4);
  const rackY = oy + m(0.6);

  const nvrNodes: NvrNode[] = [
    {
      id: 'nvr-1',
      label: 'NVR-01 / PoE Rack',
      x: rackX,
      y: rackY,
      channels: 8,
      poePorts: 8,
    },
  ];

  const cableRoutes: CableRoute[] = [
    {
      id: 'cab-1',
      label: 'Run CAM-01 -> NVR',
      cableTypeId: 'cat6-outdoor-armoured',
      cameraId: 'cam-sample-1',
      verticalDropM: 4.2,
      points: [ox + m(6.3), oy + m(12.15), ox + m(17.4), oy + m(12.15), rackX, rackY],
    },
    {
      id: 'cab-2',
      label: 'Run CAM-02 -> NVR',
      cableTypeId: 'cat6-indoor',
      cameraId: 'cam-sample-2',
      verticalDropM: 3.0,
      points: [
        ox + m(0.4),
        oy + m(0.4),
        ox + m(12.2),
        oy + m(0.4),
        ox + m(12.2),
        oy + m(5.5),
        rackX,
        oy + m(5.5),
        rackX,
        rackY,
      ],
    },
    {
      id: 'cab-3',
      label: 'Run CAM-03 -> NVR',
      cableTypeId: 'cat6-indoor',
      cameraId: 'cam-sample-3',
      verticalDropM: 3.2,
      points: [ox + m(11.9), oy + m(11.6), ox + m(17.4), oy + m(11.6), rackX, rackY],
    },
    {
      id: 'cab-4',
      label: 'Run CAM-04 -> NVR',
      cableTypeId: 'cat6-indoor',
      cameraId: 'cam-sample-4',
      verticalDropM: 3.0,
      points: [ox + m(12.8), oy + m(0.4), rackX, rackY],
    },
  ];

  return {
    cameras,
    walls,
    cableRoutes,
    nvrNodes,
    measurements: [],
    scale: {
      pixelsPerMeter: ppm,
      isCalibrated: true,
      unit: 'm',
    },
    floorPlan: emptyFloorPlan(),
  };
}

function createDemoWarehouseSnapshot(): ProjectSnapshot {
  const ppm = 40;
  const ox = 140;
  const oy = 110;
  const m = (meters: number) => meters * ppm;

  const walls: WallSegment[] = [
    // 24m x 15m concrete perimeter warehouse walls + dock shutter glass gap
    { id: 'wh-north', x1: ox, y1: oy, x2: ox + m(24), y2: oy, heightM: 5.5, thicknessM: 0.25, material: 'concrete', blocksFov: true },
    { id: 'wh-east', x1: ox + m(24), y1: oy, x2: ox + m(24), y2: oy + m(15), heightM: 5.5, thicknessM: 0.25, material: 'concrete', blocksFov: true },
    { id: 'wh-south-l', x1: ox, y1: oy + m(15), x2: ox + m(8), y2: oy + m(15), heightM: 5.5, thicknessM: 0.25, material: 'concrete', blocksFov: true },
    { id: 'wh-dock-gate', x1: ox + m(8), y1: oy + m(15), x2: ox + m(15), y2: oy + m(15), heightM: 4.2, thicknessM: 0.1, material: 'glass', blocksFov: false },
    { id: 'wh-south-r', x1: ox + m(15), y1: oy + m(15), x2: ox + m(24), y2: oy + m(15), heightM: 5.5, thicknessM: 0.25, material: 'concrete', blocksFov: true },
    { id: 'wh-west', x1: ox, y1: oy, x2: ox, y2: oy + m(15), heightM: 5.5, thicknessM: 0.25, material: 'concrete', blocksFov: true },
    // Interior structural pillars (0.7m x 0.7m concrete columns blocking 2D FOV & extruded in 3D)
    { id: 'wh-pillar-1', x1: ox + m(7.8), y1: oy + m(6.8), x2: ox + m(8.5), y2: oy + m(6.8), heightM: 5.5, thicknessM: 0.7, material: 'concrete', blocksFov: true },
    { id: 'wh-pillar-2', x1: ox + m(15.2), y1: oy + m(6.8), x2: ox + m(15.9), y2: oy + m(6.8), heightM: 5.5, thicknessM: 0.7, material: 'concrete', blocksFov: true },
    // Security control room corner
    { id: 'wh-office-1', x1: ox + m(18.5), y1: oy, x2: ox + m(18.5), y2: oy + m(4.2), heightM: 3.4, thicknessM: 0.2, material: 'brick', blocksFov: true },
    { id: 'wh-office-glass', x1: ox + m(18.5), y1: oy + m(4.2), x2: ox + m(24), y2: oy + m(4.2), heightM: 3.4, thicknessM: 0.08, material: 'glass', blocksFov: false },
  ];

  const varifocalBullet = CAMERAS.find((c) => c.id === 'hik-2cd2683g2-izs') ?? CAMERAS[0];
  const aisleBullet = CAMERAS.find((c) => c.id === 'hik-2cd1043g2-i') ?? CAMERAS[1];
  const rackDome = CAMERAS.find((c) => c.id === 'hik-2cd2143g2-i') ?? CAMERAS[2];
  const wideCam = CAMERAS.find((c) => c.id === 'hik-2cd1347g2-luf') ?? CAMERAS[3];

  const cameras: PlacedCamera[] = [
    buildCameraFromCatalog(aisleBullet, 1, ox + m(0.5), oy + m(0.5), {
      id: 'cam-wh-1',
      label: 'CAM-01 NW Bay',
      rotationDeg: 35,
      tiltDeg: 18,
      mountingHeightM: 4.5,
      focalLengthMm: 2.8,
    }),
    buildCameraFromCatalog(varifocalBullet, 2, ox + m(7.6), oy + m(14.5), {
      id: 'cam-wh-2',
      label: 'CAM-02 Loading Dock',
      rotationDeg: 35,
      tiltDeg: 16,
      mountingHeightM: 4.8,
      focalLengthMm: 4.0,
    }),
    buildCameraFromCatalog(rackDome, 3, ox + m(18.1), oy + m(0.5), {
      id: 'cam-wh-3',
      label: 'CAM-03 NE Aisle',
      rotationDeg: 145,
      tiltDeg: 20,
      mountingHeightM: 4.2,
    }),
    buildCameraFromCatalog(wideCam, 4, ox + m(23.5), oy + m(14.5), {
      id: 'cam-wh-4',
      label: 'CAM-04 SE Dispatch',
      rotationDeg: 215,
      tiltDeg: 18,
      mountingHeightM: 4.5,
    }),
  ];

  const rackX = ox + m(23.2);
  const rackY = oy + m(0.8);
  const nvrNodes: NvrNode[] = [
    {
      id: 'nvr-wh-1',
      label: 'NVR-01 / Rack',
      x: rackX,
      y: rackY,
      channels: 8,
      poePorts: 8,
    },
  ];

  const cableRoutes: CableRoute[] = [
    {
      id: 'cab-wh-1',
      label: 'CAM-01 -> NVR',
      cableTypeId: 'cat6-indoor',
      cameraId: 'cam-wh-1',
      verticalDropM: 4.5,
      points: [ox + m(0.5), oy + m(0.5), rackX, rackY],
    },
    {
      id: 'cab-wh-2',
      label: 'CAM-02 -> NVR',
      cableTypeId: 'cat6-outdoor-armoured',
      cameraId: 'cam-wh-2',
      verticalDropM: 4.8,
      points: [ox + m(7.6), oy + m(14.5), ox + m(23.2), oy + m(14.5), rackX, rackY],
    },
    {
      id: 'cab-wh-3',
      label: 'CAM-03 -> NVR',
      cableTypeId: 'cat6-indoor',
      cameraId: 'cam-wh-3',
      verticalDropM: 4.2,
      points: [ox + m(18.1), oy + m(0.5), rackX, rackY],
    },
    {
      id: 'cab-wh-4',
      label: 'CAM-04 -> NVR',
      cableTypeId: 'cat6-indoor',
      cameraId: 'cam-wh-4',
      verticalDropM: 4.5,
      points: [ox + m(23.5), oy + m(14.5), ox + m(23.2), oy + m(14.5), rackX, rackY],
    },
  ];

  return {
    cameras,
    walls,
    cableRoutes,
    nvrNodes,
    measurements: [],
    scale: {
      pixelsPerMeter: ppm,
      isCalibrated: true,
      unit: 'm',
    },
    floorPlan: emptyFloorPlan(),
  };
}

const initialSample = createSampleSnapshot();

export const useProjectStore = create<ProjectState>()(
  persist(
    (set, get) => {
      const pushSnapshot = (state: ProjectState): ProjectSnapshot[] => {
        const snap = cloneSnapshot({
          cameras: state.cameras,
          walls: state.walls,
          cableRoutes: state.cableRoutes,
          nvrNodes: state.nvrNodes,
          measurements: state.measurements,
          scale: state.scale,
          floorPlan: state.floorPlan,
        });
        const nextPast = [...state.past, snap];
        if (nextPast.length > MAX_HISTORY) nextPast.shift();
        return nextPast;
      };

      const nowIso = () => new Date().toISOString();

      return {
        ...initialSample,
        projectName: 'Shree Ganesh Showroom — Phase 1',
        clientName: 'Shree Ganesh Jewellers Pvt. Ltd.',
        siteAddress: 'Commercial Street, Shivajinagar, Bengaluru 560001',
        activeMode: '2d',
        activeTool: 'select',
        activeCatalogId: CAMERAS[3].id,
        activeCableTypeId: CABLE_TYPES[0].id,
        selection: { type: 'camera', id: 'cam-sample-2' },
        mapConfig: {
          centerLat: 12.9756,
          centerLng: 77.6066,
          anchorLat: 12.9756,
          anchorLng: 77.6066,
          zoom: 19,
          style: 'satellite',
        },
        bomSettings: {
          nvrChannelMargin: true,
          retentionDays: 30,
          fps: 20,
          recordingHoursPerDay: 24,
          installationPerCamInr: 1250,
          gstPercent: 18,
          discountPercent: 0,
          cableSlackPercent: 15,
          companyName: 'Drishti Security Systems Pvt. Ltd.',
          companyGstin: '29AABCD1234E1Z5',
          companyLogoDataUrl: null,
          priceOverrides: {},
        },

        snapToGrid: true,
        showGrid: true,
        showDoriZones: true,
        showIrRange: true,
        showCableLabels: true,
        stageZoom: 1,
        lastSavedAt: null,
        mapSnapshotDataUrl: null,
        pendingCalibrationPx: null,

        past: [],
        future: [],

        setProjectName: (projectName) => set({ projectName, lastSavedAt: nowIso() }),
        setClientMeta: (meta) => set((s) => ({ ...s, ...meta, lastSavedAt: nowIso() })),
        setActiveMode: (activeMode) => set({ activeMode }),
        setActiveTool: (activeTool) => set({ activeTool }),
        setActiveCatalogId: (activeCatalogId) => set({ activeCatalogId }),
        setActiveCableTypeId: (activeCableTypeId) => set({ activeCableTypeId }),
        setSelection: (selection) => set({ selection }),
        setStageZoom: (stageZoom) => set({ stageZoom }),

        toggleSnapToGrid: () => set((s) => ({ snapToGrid: !s.snapToGrid })),
        toggleShowGrid: () => set((s) => ({ showGrid: !s.showGrid })),
        toggleShowDoriZones: () => set((s) => ({ showDoriZones: !s.showDoriZones })),
        toggleShowIrRange: () => set((s) => ({ showIrRange: !s.showIrRange })),
        toggleShowCableLabels: () => set((s) => ({ showCableLabels: !s.showCableLabels })),

        commitHistory: () =>
          set((s) => ({
            past: pushSnapshot(s),
            future: [],
            lastSavedAt: nowIso(),
          })),

        undo: () =>
          set((s) => {
            if (s.past.length === 0) return s;
            const previous = s.past[s.past.length - 1];
            const currentSnap = cloneSnapshot({
              cameras: s.cameras,
              walls: s.walls,
              cableRoutes: s.cableRoutes,
              nvrNodes: s.nvrNodes,
              measurements: s.measurements,
              scale: s.scale,
              floorPlan: s.floorPlan,
            });
            return {
              ...cloneSnapshot(previous),
              past: s.past.slice(0, -1),
              future: [currentSnap, ...s.future].slice(0, MAX_HISTORY),
              selection: null,
              lastSavedAt: nowIso(),
            };
          }),

        redo: () =>
          set((s) => {
            if (s.future.length === 0) return s;
            const next = s.future[0];
            const currentSnap = cloneSnapshot({
              cameras: s.cameras,
              walls: s.walls,
              cableRoutes: s.cableRoutes,
              nvrNodes: s.nvrNodes,
              measurements: s.measurements,
              scale: s.scale,
              floorPlan: s.floorPlan,
            });
            return {
              ...cloneSnapshot(next),
              past: [...s.past, currentSnap].slice(-MAX_HISTORY),
              future: s.future.slice(1),
              selection: null,
              lastSavedAt: nowIso(),
            };
          }),

        addCameraFromCatalog: (catalogId, x, y, overrides) => {
          const item = CAMERAS.find((c) => c.id === catalogId) ?? CAMERAS[0];
          const s = get();
          const nextIndex = s.cameras.length + 1;
          const cam = buildCameraFromCatalog(item, nextIndex, x, y, overrides);
          set({
            past: pushSnapshot(s),
            future: [],
            cameras: [...s.cameras, cam],
            selection: { type: 'camera', id: cam.id },
            lastSavedAt: nowIso(),
          });
          return cam.id;
        },

        addAutoPlacedCameras: (placements) => {
          const s = get();
          if (placements.length === 0) return 0;
          const item = CAMERAS.find((c) => c.id === s.activeCatalogId) ?? CAMERAS[0];
          const newCameras = placements.map((p, idx) =>
            buildCameraFromCatalog(item, s.cameras.length + idx + 1, p.x, p.y, {
              rotationDeg: p.rotationDeg,
              label: p.label,
            })
          );
          set({
            past: pushSnapshot(s),
            future: [],
            cameras: [...s.cameras, ...newCameras],
            selection: { type: 'camera', id: newCameras[0].id },
            lastSavedAt: nowIso(),
          });
          return newCameras.length;
        },

        updateCamera: (id, patch, recordHistory = false) =>
          set((s) => ({
            ...(recordHistory ? { past: pushSnapshot(s), future: [] } : {}),
            cameras: s.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)),
            lastSavedAt: nowIso(),
          })),

        duplicateCamera: (id) => {
          const s = get();
          const orig = s.cameras.find((c) => c.id === id);
          if (!orig) return;
          const offset = Math.round(s.scale.pixelsPerMeter * 1.2);
          const copy: PlacedCamera = {
            ...orig,
            id: makeId('cam'),
            label: `${orig.label} (Copy)`,
            x: orig.x + offset,
            y: orig.y + offset,
          };
          set({
            past: pushSnapshot(s),
            future: [],
            cameras: [...s.cameras, copy],
            selection: { type: 'camera', id: copy.id },
            lastSavedAt: nowIso(),
          });
        },

        applyOpticsToAll: (sourceCamId) => {
          const s = get();
          const src = s.cameras.find((c) => c.id === sourceCamId);
          if (!src || s.cameras.length <= 1) return 0;
          const updated = s.cameras.map((cam) => {
            if (cam.id === sourceCamId) return cam;
            const clampedFocal = Number(
              Math.max(cam.focalMinMm, Math.min(cam.focalMaxMm, src.focalLengthMm)).toFixed(1)
            );
            return {
              ...cam,
              mountingHeightM: src.mountingHeightM,
              tiltDeg: src.tiltDeg,
              showDori: src.showDori,
              focalLengthMm: clampedFocal,
            };
          });
          set({
            past: pushSnapshot(s),
            future: [],
            cameras: updated,
            lastSavedAt: nowIso(),
          });
          return s.cameras.length - 1;
        },

        deleteSelected: () => {
          const s = get();
          if (!s.selection) return;
          const { type, id } = s.selection;
          set({
            past: pushSnapshot(s),
            future: [],
            cameras: type === 'camera' ? s.cameras.filter((c) => c.id !== id) : s.cameras,
            walls: type === 'wall' ? s.walls.filter((w) => w.id !== id) : s.walls,
            cableRoutes:
              type === 'cable' ? s.cableRoutes.filter((cb) => cb.id !== id) : s.cableRoutes,
            nvrNodes: type === 'nvr' ? s.nvrNodes.filter((n) => n.id !== id) : s.nvrNodes,
            selection: null,
            lastSavedAt: nowIso(),
          });
        },

        addWall: (x1, y1, x2, y2, material = 'brick', heightM = 3.0) => {
          const s = get();
          const wall: WallSegment = {
            id: makeId('wall'),
            x1,
            y1,
            x2,
            y2,
            heightM,
            thicknessM: material === 'glass' ? 0.08 : 0.2,
            material,
            blocksFov: material !== 'glass',
          };
          set({
            past: pushSnapshot(s),
            future: [],
            walls: [...s.walls, wall],
            selection: { type: 'wall', id: wall.id },
            lastSavedAt: nowIso(),
          });
          return wall.id;
        },

        addRoomBox: (x1, y1, x2, y2, material = 'brick', heightM = 3.0) => {
          const left = Math.min(x1, x2);
          const right = Math.max(x1, x2);
          const top = Math.min(y1, y2);
          const bottom = Math.max(y1, y2);
          if (right - left < 8 || bottom - top < 8) return 0;

          const s = get();
          const thicknessM = material === 'glass' ? 0.08 : 0.2;
          const blocksFov = material !== 'glass';
          const boxWalls: WallSegment[] = [
            { id: makeId('wall'), x1: left, y1: top, x2: right, y2: top, heightM, thicknessM, material, blocksFov },
            { id: makeId('wall'), x1: right, y1: top, x2: right, y2: bottom, heightM, thicknessM, material, blocksFov },
            { id: makeId('wall'), x1: right, y1: bottom, x2: left, y2: bottom, heightM, thicknessM, material, blocksFov },
            { id: makeId('wall'), x1: left, y1: bottom, x2: left, y2: top, heightM, thicknessM, material, blocksFov },
          ];
          set({
            past: pushSnapshot(s),
            future: [],
            walls: [...s.walls, ...boxWalls],
            selection: { type: 'wall', id: boxWalls[0].id },
            lastSavedAt: nowIso(),
          });
          return boxWalls.length;
        },

        importWalls: (newWalls, replaceExisting = false) => {
          const s = get();
          if (newWalls.length === 0) return 0;
          const created: WallSegment[] = newWalls.map((w) => ({
            ...w,
            id: makeId('osm-wall'),
          }));
          set({
            past: pushSnapshot(s),
            future: [],
            walls: replaceExisting ? created : [...s.walls, ...created],
            lastSavedAt: nowIso(),
          });
          return created.length;
        },

        updateWall: (id, patch, recordHistory = false) =>
          set((s) => ({
            ...(recordHistory ? { past: pushSnapshot(s), future: [] } : {}),
            walls: s.walls.map((w) => (w.id === id ? { ...w, ...patch } : w)),
            lastSavedAt: nowIso(),
          })),

        addCableRoute: (points, cableTypeId, cameraId, verticalDropM) => {
          const s = get();
          const linkedCam = cameraId ? s.cameras.find((c) => c.id === cameraId) : undefined;
          const dropM = verticalDropM ?? linkedCam?.mountingHeightM ?? 3.0;
          const cable: CableRoute = {
            id: makeId('cab'),
            label: linkedCam
              ? `Run ${linkedCam.label.split(' ')[0]} -> NVR`
              : `Cable-${String(s.cableRoutes.length + 1).padStart(2, '0')}`,
            points,
            cableTypeId: cableTypeId ?? s.activeCableTypeId,
            verticalDropM: dropM,
            cameraId,
          };
          set({
            past: pushSnapshot(s),
            future: [],
            cableRoutes: [...s.cableRoutes, cable],
            selection: { type: 'cable', id: cable.id },
            lastSavedAt: nowIso(),
          });
          return cable.id;
        },

        autoRouteCablesToNvr: () => {
          const s = get();
          if (s.cameras.length === 0) return { addedCount: 0, totalCables: s.cableRoutes.length };

          const nextNvrs = [...s.nvrNodes];
          if (nextNvrs.length === 0) {
            const maxX = s.walls.length > 0 ? Math.max(...s.walls.flatMap((w) => [w.x1, w.x2])) : 780;
            const minY = s.walls.length > 0 ? Math.min(...s.walls.flatMap((w) => [w.y1, w.y2])) : 150;
            const ppm = Math.max(10, s.scale.pixelsPerMeter);
            nextNvrs.push({
              id: makeId('nvr'),
              label: 'NVR-01 / PoE Rack',
              x: Math.round(maxX - ppm * 0.8),
              y: Math.round(minY + ppm * 0.8),
              channels: Math.max(8, s.cameras.length + 2),
              poePorts: Math.max(8, s.cameras.length + 2),
            });
          }

          const linkedCamIds = new Set(
            s.cableRoutes.map((cb) => cb.cameraId).filter((cid): cid is string => Boolean(cid))
          );
          const unlinked = s.cameras.filter((c) => !linkedCamIds.has(c.id));
          if (unlinked.length === 0) {
            if (nextNvrs.length !== s.nvrNodes.length) {
              set({
                past: pushSnapshot(s),
                future: [],
                nvrNodes: nextNvrs,
                lastSavedAt: nowIso(),
              });
            }
            return { addedCount: 0, totalCables: s.cableRoutes.length };
          }

          const newRoutes: CableRoute[] = unlinked.map((cam) => {
            // Connect to nearest NVR rack with clean orthogonal L-routing
            let bestNvr = nextNvrs[0];
            let bestDist = Infinity;
            for (const nvr of nextNvrs) {
              const d = Math.hypot(nvr.x - cam.x, nvr.y - cam.y);
              if (d < bestDist) {
                bestDist = d;
                bestNvr = nvr;
              }
            }
            const aligned = Math.abs(bestNvr.x - cam.x) < 10 || Math.abs(bestNvr.y - cam.y) < 10;
            const points = aligned
              ? [cam.x, cam.y, bestNvr.x, bestNvr.y]
              : [cam.x, cam.y, bestNvr.x, cam.y, bestNvr.x, bestNvr.y];
            return {
              id: makeId('cab'),
              label: `Run ${cam.label.split(' ')[0]} -> NVR`,
              points,
              cableTypeId: s.activeCableTypeId,
              verticalDropM: cam.mountingHeightM,
              cameraId: cam.id,
            };
          });

          const totalRoutes = [...s.cableRoutes, ...newRoutes];
          set({
            past: pushSnapshot(s),
            future: [],
            nvrNodes: nextNvrs,
            cableRoutes: totalRoutes,
            lastSavedAt: nowIso(),
          });
          return { addedCount: newRoutes.length, totalCables: totalRoutes.length };
        },

        updateCableRoute: (id, patch, recordHistory = false) =>
          set((s) => ({
            ...(recordHistory ? { past: pushSnapshot(s), future: [] } : {}),
            cableRoutes: s.cableRoutes.map((cb) => (cb.id === id ? { ...cb, ...patch } : cb)),
            lastSavedAt: nowIso(),
          })),

        addNvrNode: (x, y, label) => {
          const s = get();
          const nvr: NvrNode = {
            id: makeId('nvr'),
            label: label ?? `NVR-${String(s.nvrNodes.length + 1).padStart(2, '0')} / PoE Rack`,
            x,
            y,
            channels: Math.max(8, s.cameras.length + 2),
            poePorts: Math.max(8, s.cameras.length + 2),
          };
          set({
            past: pushSnapshot(s),
            future: [],
            nvrNodes: [...s.nvrNodes, nvr],
            selection: { type: 'nvr', id: nvr.id },
            lastSavedAt: nowIso(),
          });
          return nvr.id;
        },

        updateNvrNode: (id, patch, recordHistory = false) =>
          set((s) => ({
            ...(recordHistory ? { past: pushSnapshot(s), future: [] } : {}),
            nvrNodes: s.nvrNodes.map((n) => (n.id === id ? { ...n, ...patch } : n)),
            lastSavedAt: nowIso(),
          })),

        addMeasurement: (x1, y1, x2, y2) =>
          set((s) => ({
            past: pushSnapshot(s),
            future: [],
            measurements: [...s.measurements, { id: makeId('meas'), x1, y1, x2, y2 }],
            lastSavedAt: nowIso(),
          })),

        clearMeasurements: () =>
          set((s) => ({
            past: pushSnapshot(s),
            future: [],
            measurements: [],
            lastSavedAt: nowIso(),
          })),

        setPendingCalibrationPx: (pendingCalibrationPx) => set({ pendingCalibrationPx }),

        applyCalibration: (realWorldMeters) => {
          const s = get();
          if (!s.pendingCalibrationPx || realWorldMeters <= 0) return;
          const newPpm = Math.max(5, Math.min(500, s.pendingCalibrationPx / realWorldMeters));
          set({
            past: pushSnapshot(s),
            future: [],
            scale: {
              ...s.scale,
              pixelsPerMeter: Number(newPpm.toFixed(2)),
              isCalibrated: true,
            },
            pendingCalibrationPx: null,
            activeTool: 'select',
            lastSavedAt: nowIso(),
          });
        },

        setScaleUnit: (unit) =>
          set((s) => ({
            scale: { ...s.scale, unit },
            lastSavedAt: nowIso(),
          })),

        setPixelsPerMeter: (ppm) =>
          set((s) => ({
            past: pushSnapshot(s),
            future: [],
            scale: {
              ...s.scale,
              pixelsPerMeter: Math.max(5, Math.min(500, ppm)),
              isCalibrated: true,
            },
            lastSavedAt: nowIso(),
          })),

        setFloorPlan: (plan, recordHistory = true) =>
          set((s) => ({
            ...(recordHistory ? { past: pushSnapshot(s), future: [] } : {}),
            floorPlan: { ...s.floorPlan, ...plan },
            lastSavedAt: nowIso(),
          })),

        clearFloorPlan: () =>
          set((s) => ({
            past: pushSnapshot(s),
            future: [],
            floorPlan: emptyFloorPlan(),
            lastSavedAt: nowIso(),
          })),

        setMapConfig: (patch) =>
          set((s) => ({
            mapConfig: { ...s.mapConfig, ...patch },
            lastSavedAt: nowIso(),
          })),

        setMapSnapshot: (mapSnapshotDataUrl) => set({ mapSnapshotDataUrl }),

        setBomSettings: (patch) =>
          set((s) => ({
            bomSettings: { ...s.bomSettings, ...patch },
            lastSavedAt: nowIso(),
          })),

        loadSampleProject: () => {
          const s = get();
          const sample = createSampleSnapshot();
          set({
            past: pushSnapshot(s),
            future: [],
            ...sample,
            projectName: 'Shree Ganesh Showroom — Phase 1',
            clientName: 'Shree Ganesh Jewellers Pvt. Ltd.',
            siteAddress: 'Commercial Street, Shivajinagar, Bengaluru 560001',
            mapConfig: {
              centerLat: 12.9756,
              centerLng: 77.6066,
              anchorLat: 12.9756,
              anchorLng: 77.6066,
              zoom: 19,
              style: s.mapConfig?.style ?? 'satellite',
            },
            mapSnapshotDataUrl: null,
            selection: { type: 'camera', id: 'cam-sample-2' },
            activeTool: 'select',
            lastSavedAt: nowIso(),
          });
        },

        loadDemoWarehouse: () => {
          const s = get();
          const wh = createDemoWarehouseSnapshot();
          set({
            past: pushSnapshot(s),
            future: [],
            ...wh,
            projectName: 'Peenya Logistics Warehouse — Bay A',
            clientName: 'Deccan Supply Chain Pvt. Ltd.',
            siteAddress: 'Peenya Industrial Area Phase II, Bengaluru 560058',
            mapConfig: {
              centerLat: 13.0285,
              centerLng: 77.5197,
              anchorLat: 13.0285,
              anchorLng: 77.5197,
              zoom: 19,
              style: s.mapConfig?.style ?? 'satellite',
            },
            mapSnapshotDataUrl: null,
            selection: { type: 'camera', id: 'cam-wh-1' },
            activeTool: 'select',
            lastSavedAt: nowIso(),
          });
        },

        resetBlankProject: () => {
          const s = get();
          set({
            past: pushSnapshot(s),
            future: [],
            cameras: [],
            walls: [],
            cableRoutes: [],
            nvrNodes: [],
            measurements: [],
            scale: { pixelsPerMeter: 40, isCalibrated: false, unit: 'm' },
            floorPlan: emptyFloorPlan(),
            mapConfig: {
              centerLat: Number.isFinite(s.mapConfig?.centerLat) ? s.mapConfig.centerLat : 12.9756,
              centerLng: Number.isFinite(s.mapConfig?.centerLng) ? s.mapConfig.centerLng : 77.6066,
              anchorLat: Number.isFinite(s.mapConfig?.anchorLat)
                ? s.mapConfig.anchorLat
                : Number.isFinite(s.mapConfig?.centerLat)
                ? s.mapConfig.centerLat
                : 12.9756,
              anchorLng: Number.isFinite(s.mapConfig?.anchorLng)
                ? s.mapConfig.anchorLng
                : Number.isFinite(s.mapConfig?.centerLng)
                ? s.mapConfig.centerLng
                : 77.6066,
              zoom: Number.isFinite(s.mapConfig?.zoom) ? s.mapConfig.zoom : 19,
              style: s.mapConfig?.style ?? 'satellite',
            },
            mapSnapshotDataUrl: null,
            projectName: 'Untitled Site Survey',
            selection: null,
            activeTool: 'select',
            lastSavedAt: nowIso(),
          });
        },

        importProjectBackup: (payload) => {
          const s = get();
          set({
            past: pushSnapshot(s),
            future: [],
            projectName:
              typeof payload.projectName === 'string' && payload.projectName.trim()
                ? payload.projectName.trim()
                : s.projectName,
            clientName:
              typeof payload.clientName === 'string' ? payload.clientName : s.clientName,
            siteAddress:
              typeof payload.siteAddress === 'string' ? payload.siteAddress : s.siteAddress,
            cameras: Array.isArray(payload.cameras) ? payload.cameras : s.cameras,
            walls: Array.isArray(payload.walls) ? payload.walls : s.walls,
            cableRoutes: Array.isArray(payload.cableRoutes)
              ? payload.cableRoutes
              : s.cableRoutes,
            nvrNodes: Array.isArray(payload.nvrNodes) ? payload.nvrNodes : s.nvrNodes,
            measurements: Array.isArray(payload.measurements) ? payload.measurements : [],
            scale: payload.scale ? { ...s.scale, ...payload.scale } : s.scale,
            floorPlan: payload.floorPlan ? { ...emptyFloorPlan(), ...payload.floorPlan } : s.floorPlan,
            mapConfig: payload.mapConfig
              ? {
                  ...s.mapConfig,
                  ...payload.mapConfig,
                  centerLat: Number.isFinite(payload.mapConfig.centerLat)
                    ? Number(payload.mapConfig.centerLat)
                    : s.mapConfig.centerLat,
                  centerLng: Number.isFinite(payload.mapConfig.centerLng)
                    ? Number(payload.mapConfig.centerLng)
                    : s.mapConfig.centerLng,
                  anchorLat: Number.isFinite(payload.mapConfig.anchorLat)
                    ? Number(payload.mapConfig.anchorLat)
                    : s.mapConfig.anchorLat,
                  anchorLng: Number.isFinite(payload.mapConfig.anchorLng)
                    ? Number(payload.mapConfig.anchorLng)
                    : s.mapConfig.anchorLng,
                }
              : s.mapConfig,
            bomSettings: payload.bomSettings
              ? {
                  ...s.bomSettings,
                  ...payload.bomSettings,
                  priceOverrides: {
                    ...(payload.bomSettings.priceOverrides ?? {}),
                  },
                }
              : s.bomSettings,
            selection: null,
            activeTool: 'select',
            lastSavedAt: nowIso(),
          });
        },
      };
    },
    {
      name: STORAGE_KEY,
      storage: createDebouncedJsonStorage(safeLocalStorage),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<ProjectState>;
        const mergedMap = {
          ...currentState.mapConfig,
          ...(persisted.mapConfig ?? {}),
        };
        const centerLat = Number.isFinite(mergedMap.centerLat)
          ? mergedMap.centerLat
          : currentState.mapConfig.centerLat;
        const centerLng = Number.isFinite(mergedMap.centerLng)
          ? mergedMap.centerLng
          : currentState.mapConfig.centerLng;
        const anchorLat = Number.isFinite(mergedMap.anchorLat) ? mergedMap.anchorLat : centerLat;
        const anchorLng = Number.isFinite(mergedMap.anchorLng) ? mergedMap.anchorLng : centerLng;

        return {
          ...currentState,
          ...persisted,
          scale: { ...currentState.scale, ...(persisted.scale ?? {}) },
          floorPlan: { ...currentState.floorPlan, ...(persisted.floorPlan ?? {}) },
          bomSettings: {
            ...currentState.bomSettings,
            ...(persisted.bomSettings ?? {}),
            priceOverrides: {
              ...currentState.bomSettings.priceOverrides,
              ...(persisted.bomSettings?.priceOverrides ?? {}),
            },
          },
          mapConfig: {
            ...mergedMap,
            centerLat,
            centerLng,
            anchorLat,
            anchorLng,
            zoom: Number.isFinite(mergedMap.zoom) ? mergedMap.zoom : 19,
            style: mergedMap.style === 'street' ? 'street' : 'satellite',
          },
        };
      },
      partialize: (state) => ({
        projectName: state.projectName,
        clientName: state.clientName,
        siteAddress: state.siteAddress,
        cameras: state.cameras,
        walls: state.walls,
        cableRoutes: state.cableRoutes,
        nvrNodes: state.nvrNodes,
        measurements: state.measurements,
        scale: state.scale,
        floorPlan: state.floorPlan,
        mapConfig: state.mapConfig,
        bomSettings: state.bomSettings,
        snapToGrid: state.snapToGrid,
        showGrid: state.showGrid,
        showDoriZones: state.showDoriZones,
        showIrRange: state.showIrRange,
        showCableLabels: state.showCableLabels,
        lastSavedAt: state.lastSavedAt,
      }),
    }
  )
);
