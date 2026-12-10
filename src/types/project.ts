export type WorkspaceMode = '2d' | 'map' | '3d' | 'bom';

export type CadTool =
  | 'select'
  | 'pan'
  | 'upload-plan'
  | 'calibrate'
  | 'draw-wall'
  | 'draw-room'
  | 'add-camera'
  | 'add-nvr'
  | 'draw-cable'
  | 'measure';

export type CameraType = 'Bullet' | 'Dome' | 'PTZ';

export type CameraBrand =
  | 'Prama'
  | 'Hikvision'
  | 'CP Plus'
  | 'Dahua'
  | 'Honeywell'
  | 'TP-Link VIGI'
  | 'Tiandy';

export type WallMaterial = 'concrete' | 'brick' | 'drywall' | 'glass';

export interface CameraModel {
  id: string;
  brand: CameraBrand;
  model: string;
  name: string;
  type: CameraType;
  sensorWidthMm: number;
  sensorHeightMm: number;
  focalMinMm: number;
  focalMaxMm: number;
  resolutionW: number;
  resolutionH: number;
  irRangeM: number;
  powerWatts: number;
  priceINR: number;
  ipRating: string;
  hsnCode: string;
  defaultColor: string;
  tags: string[];
}

export interface PlacedCamera {
  id: string;
  catalogId: string;
  label: string;
  brand: CameraBrand | string;
  model: string;
  type: CameraType;
  /** X coordinate in 2D plan pixel space */
  x: number;
  /** Y coordinate in 2D plan pixel space */
  y: number;
  /** Rotation / azimuth in degrees (0 = East / +X, 90 = South / +Y in canvas) */
  rotationDeg: number;
  /** Downward tilt in degrees (0 = horizontal, 90 = straight down) */
  tiltDeg: number;
  /** Mounting height above floor in meters */
  mountingHeightM: number;
  /** Active focal length in mm */
  focalLengthMm: number;
  focalMinMm: number;
  focalMaxMm: number;
  sensorWidthMm: number;
  sensorHeightMm: number;
  resolutionW: number;
  resolutionH: number;
  irRangeM: number;
  powerWatts: number;
  priceINR: number;
  fovColor: string;
  showDori: boolean;
  /** Optional geographic placement overrides for Satellite Map mode */
  lat?: number;
  lng?: number;
}

export interface WallSegment {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  heightM: number;
  thicknessM: number;
  material: WallMaterial;
  blocksFov: boolean;
}

export interface CableTypeSpec {
  id: string;
  name: string;
  shortName: string;
  pricePerMeterInr: number;
  color: string;
}

export interface CableRoute {
  id: string;
  label: string;
  /** Flat array [x1, y1, x2, y2, ...] in 2D plan pixel space */
  points: number[];
  cableTypeId: string;
  /** Extra vertical riser / drop length at ends in meters (camera heightM) */
  verticalDropM: number;
  cameraId?: string;
}

export interface NvrNode {
  id: string;
  label: string;
  x: number;
  y: number;
  channels: number;
  poePorts: number;
}

export interface MeasureLine {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface FloorPlan {
  imageUrl: string | null;
  fileName: string | null;
  sourceType: 'image' | 'pdf' | null;
  width: number;
  height: number;
  opacity: number;
  offsetX: number;
  offsetY: number;
  pdfPage?: number;
  pdfTotalPages?: number;
}

export interface ScaleState {
  pixelsPerMeter: number;
  isCalibrated: boolean;
  unit: 'm' | 'ft';
}

export interface MapConfig {
  centerLat: number;
  centerLng: number;
  anchorLat: number;
  anchorLng: number;
  zoom: number;
  style: 'satellite' | 'street';
}

export interface BomSettings {
  nvrChannelMargin: boolean;
  retentionDays: number;
  fps: number;
  recordingHoursPerDay?: number;
  installationPerCamInr: number;
  gstPercent: number;
  discountPercent: number;
  cableSlackPercent: number;
  companyName: string;
  companyGstin: string;
  companyLogoDataUrl: string | null;
  priceOverrides: Record<string, number>;
}

export interface DoriDistances {
  identificationM: number;
  recognitionM: number;
  observationM: number;
  detectionM: number;
}

export interface DoriStats {
  hFovDeg: number;
  vFovDeg: number;
  dFovDeg: number;
  blindSpotDistanceM: number;
  centerStrikeM: number | null;
  maxGroundReachM: number | null;
  identificationM: number;
  recognitionM: number;
  observationM: number;
  detectionM: number;
  effectiveIdentificationM: number;
  effectiveRecognitionM: number;
  effectiveObservationM: number;
  effectiveDetectionM: number;
  effectiveIrReachM: number;
  widthAt10mM: number;
  ppmAt10m: number;
  bandwidthMbps: number;
  storage30DaysTb: number;
}

export type SelectionTarget =
  | { type: 'camera'; id: string }
  | { type: 'wall'; id: string }
  | { type: 'cable'; id: string }
  | { type: 'nvr'; id: string }
  | null;

export interface ProjectSnapshot {
  cameras: PlacedCamera[];
  walls: WallSegment[];
  cableRoutes: CableRoute[];
  nvrNodes: NvrNode[];
  measurements: MeasureLine[];
  scale: ScaleState;
  floorPlan: FloorPlan;
}

export interface ProjectState extends ProjectSnapshot {
  projectName: string;
  clientName: string;
  siteAddress: string;
  activeMode: WorkspaceMode;
  activeTool: CadTool;
  activeCatalogId: string;
  activeCableTypeId: string;
  selection: SelectionTarget;
  mapConfig: MapConfig;
  bomSettings: BomSettings;

  // Viewport preferences
  snapToGrid: boolean;
  showGrid: boolean;
  showDoriZones: boolean;
  showIrRange: boolean;
  showCableLabels: boolean;
  stageZoom: number;
  lastSavedAt: string | null;
  mapSnapshotDataUrl: string | null;

  // Calibration modal trigger state (pixel distance measured by 2-point tool)
  pendingCalibrationPx: number | null;

  // Undo / Redo stacks
  past: ProjectSnapshot[];
  future: ProjectSnapshot[];

  // Actions
  setProjectName: (name: string) => void;
  setClientMeta: (meta: { clientName?: string; siteAddress?: string }) => void;
  setActiveMode: (mode: WorkspaceMode) => void;
  setActiveTool: (tool: CadTool) => void;
  setActiveCatalogId: (id: string) => void;
  setActiveCableTypeId: (id: string) => void;
  setSelection: (target: SelectionTarget) => void;
  setStageZoom: (zoom: number) => void;

  toggleSnapToGrid: () => void;
  toggleShowGrid: () => void;
  toggleShowDoriZones: () => void;
  toggleShowIrRange: () => void;
  toggleShowCableLabels: () => void;

  // Snapshot history control
  commitHistory: () => void;
  undo: () => void;
  redo: () => void;

  // Camera CRUD
  addCameraFromCatalog: (
    catalogId: string,
    x: number,
    y: number,
    overrides?: Partial<PlacedCamera>
  ) => string;
  addAutoPlacedCameras: (
    placements: Array<{ x: number; y: number; rotationDeg: number; label: string }>
  ) => number;
  updateCamera: (id: string, patch: Partial<PlacedCamera>, recordHistory?: boolean) => void;
  duplicateCamera: (id: string) => void;
  applyOpticsToAll: (sourceCamId: string) => number;
  deleteSelected: () => void;

  // Wall CRUD
  addWall: (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    material?: WallMaterial,
    heightM?: number
  ) => string;
  addRoomBox: (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    material?: WallMaterial,
    heightM?: number
  ) => number;
  importWalls: (
    newWalls: Array<Omit<WallSegment, 'id'>>,
    replaceExisting?: boolean
  ) => number;
  updateWall: (id: string, patch: Partial<WallSegment>, recordHistory?: boolean) => void;

  // Cable Route CRUD
  addCableRoute: (points: number[], cableTypeId?: string, cameraId?: string, verticalDropM?: number) => string;
  autoRouteCablesToNvr: () => { addedCount: number; totalCables: number };
  updateCableRoute: (id: string, patch: Partial<CableRoute>, recordHistory?: boolean) => void;

  // NVR / PoE Rack CRUD
  addNvrNode: (x: number, y: number, label?: string) => string;
  updateNvrNode: (id: string, patch: Partial<NvrNode>, recordHistory?: boolean) => void;

  // Measure & Calibration
  addMeasurement: (x1: number, y1: number, x2: number, y2: number) => void;
  clearMeasurements: () => void;
  setPendingCalibrationPx: (px: number | null) => void;
  applyCalibration: (realWorldMeters: number) => void;
  setScaleUnit: (unit: 'm' | 'ft') => void;
  setPixelsPerMeter: (ppm: number) => void;

  // Floor Plan
  setFloorPlan: (plan: Partial<FloorPlan>, recordHistory?: boolean) => void;
  clearFloorPlan: () => void;

  // Map & BOM
  setMapConfig: (patch: Partial<MapConfig>) => void;
  setMapSnapshot: (dataUrl: string | null) => void;
  setBomSettings: (patch: Partial<BomSettings>) => void;

  // Templates & Backup
  loadSampleProject: () => void;
  loadDemoWarehouse: () => void;
  resetBlankProject: () => void;
  importProjectBackup: (payload: Partial<ProjectSnapshot> & {
    projectName?: string;
    clientName?: string;
    siteAddress?: string;
    mapConfig?: Partial<MapConfig>;
    bomSettings?: Partial<BomSettings>;
  }) => void;
}
