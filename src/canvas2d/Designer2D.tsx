import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Arc,
  Circle,
  Group,
  Image as KonvaImage,
  Layer,
  Line,
  Rect,
  Shape,
  Stage,
  Text as KonvaText,
} from 'react-konva';
import type Konva from 'konva';
import {
  Box,
  Copy,
  Grid3x3,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
  Radar,
  RotateCw,
  Tag,
  Trash2,
  UploadCloud,
  Warehouse,
} from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { CABLE_TYPES } from '@/data/cameras';
import { computeSiteCoverageMetrics } from '@/engine/autoPlace';
import {
  isAutoCadFileName,
  isImageFileName,
  renderDxfFloorPlan,
} from '@/engine/dxfLoader';
import {
  calculateCableOrderLengthM,
  calculateCameraDori,
  evaluateCableRunCompliance,
  evaluateTargetPpm,
  formatDistance,
  polylineLengthPx,
} from '@/engine/optics';
import { computeDoriZonePolygons, computeOccludedFovPolygon } from '@/engine/raycast';
import { useProjectStore } from '@/store/useProjectStore';
import { getSafeViewportInsets, useUiStore } from '@/store/useUiStore';
import type { PlacedCamera, WallMaterial, WallSegment } from '@/types/project';

interface Designer2DProps {
  activeWallMaterial: WallMaterial;
}

interface Point2D {
  x: number;
  y: number;
}

const WALL_STYLE: Record<WallMaterial, { stroke: string; dash?: number[] }> = {
  concrete: { stroke: '#e2e8f0' },
  brick: { stroke: '#94a3b8' },
  drywall: { stroke: '#64748b' },
  glass: { stroke: '#38bdf8', dash: [8, 5] },
};

/** Snaps endpoint to 45° / 90° orthogonal CAD increments when Shift is held or within 5° magnetic pull */
function applyAngleSnap(
  start: Point2D,
  end: Point2D,
  forceSnap: boolean,
  magneticSnap: boolean
): { point: Point2D; angleDeg: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return { point: end, angleDeg: 0 };

  const rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const step = 45;
  const nearest = Math.round(rawDeg / step) * step;
  const diff = Math.abs(rawDeg - nearest);

  if (forceSnap || (magneticSnap && diff <= 5)) {
    const rad = (nearest * Math.PI) / 180;
    return {
      point: {
        x: start.x + Math.cos(rad) * dist,
        y: start.y + Math.sin(rad) * dist,
      },
      angleDeg: ((nearest % 360) + 360) % 360,
    };
  }

  return {
    point: end,
    angleDeg: Math.round(((rawDeg % 360) + 360) % 360),
  };
}

/** Picks a human-readable scale bar step (e.g. 1m, 2m, 5m, 10m) fitting ~64-150px on screen */
function computeScaleBar(
  pixelsPerMeter: number,
  zoom: number,
  unit: 'm' | 'ft'
): { widthPx: number; label: string } {
  const screenPxPerUnit =
    unit === 'ft' ? (pixelsPerMeter * zoom) / 3.28084 : pixelsPerMeter * zoom;
  const candidates = [0.5, 1, 2, 5, 10, 20, 50, 100];
  let chosen = 2;
  for (const c of candidates) {
    const px = c * screenPxPerUnit;
    if (px >= 64 && px <= 150) {
      chosen = c;
      break;
    }
    if (px < 64) chosen = c;
  }
  const widthPx = Math.max(40, Math.min(165, Math.round(chosen * screenPxPerUnit)));
  return { widthPx, label: `${chosen} ${unit}` };
}

/** Finds nearest existing wall endpoint X / Y within threshold and emits #5AC8FA alignment guide segments */
function computeMagneticCornerSnap(
  pt: Point2D,
  walls: WallSegment[],
  zoom: number
): { point: Point2D; guides: number[][] } {
  const tol = 8 / Math.max(0.25, zoom);
  let bestDx = tol + 1;
  let bestDy = tol + 1;
  let snapX = pt.x;
  let snapY = pt.y;
  let refXPt: Point2D | null = null;
  let refYPt: Point2D | null = null;

  for (const w of walls) {
    const corners: Point2D[] = [
      { x: w.x1, y: w.y1 },
      { x: w.x2, y: w.y2 },
    ];
    for (const c of corners) {
      const dx = Math.abs(pt.x - c.x);
      if (dx <= tol && dx < bestDx) {
        bestDx = dx;
        snapX = c.x;
        refXPt = c;
      }
      const dy = Math.abs(pt.y - c.y);
      if (dy <= tol && dy < bestDy) {
        bestDy = dy;
        snapY = c.y;
        refYPt = c;
      }
    }
  }

  const out: Point2D = { x: snapX, y: snapY };
  const guides: number[][] = [];
  if (refXPt) guides.push([refXPt.x, refXPt.y, out.x, out.y]);
  if (refYPt) guides.push([refYPt.x, refYPt.y, out.x, out.y]);
  return { point: out, guides };
}

/** Finds an interior anchor along the clipped raycasted polygon so DORI labels never escape outside walls */
function findClippedDoriLabelPoint(
  poly: number[],
  camX: number,
  camY: number,
  zoom: number
): Point2D | null {
  const numPts = Math.floor(poly.length / 2);
  if (numPts < 4) return null;
  let bestDist = 0;
  let bestPt: Point2D | null = null;
  // Bias slightly toward center rays of the fan (40%..75% along vertices) so label stays away from side walls
  const startIdx = Math.max(1, Math.floor(numPts * 0.25));
  const endIdx = Math.min(numPts - 1, Math.ceil(numPts * 0.78));
  for (let i = startIdx; i <= endIdx; i++) {
    const vx = poly[i * 2];
    const vy = poly[i * 2 + 1];
    const d = Math.hypot(vx - camX, vy - camY);
    if (d > bestDist) {
      bestDist = d;
      bestPt = { x: vx, y: vy };
    }
  }
  if (!bestPt || bestDist * zoom < 34) return null;
  return {
    x: camX + (bestPt.x - camX) * 0.84,
    y: camY + (bestPt.y - camY) * 0.84,
  };
}

/** Finds midpoint along the longest segment of a cable polyline (avoids piling labels on NVR/camera endpoints) */
function findCableLabelMidpoint(points: number[]): Point2D {
  if (points.length < 4) return { x: points[0] ?? 0, y: points[1] ?? 0 };
  let bestLen = -1;
  let mid: Point2D = { x: points[0], y: points[1] };
  for (let i = 0; i + 3 < points.length; i += 2) {
    const x1 = points[i];
    const y1 = points[i + 1];
    const x2 = points[i + 2];
    const y2 = points[i + 3];
    const segLen = Math.hypot(x2 - x1, y2 - y1);
    if (segLen > bestLen) {
      bestLen = segLen;
      mid = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    }
  }
  return mid;
}

/** Computes symmetric badge offset anchored near icon while testing horizontal+vertical candidates to clear nearby walls */
function computeClearBadgeOffset(
  cx: number,
  cy: number,
  pillW: number,
  pillH: number,
  preferAbove: boolean,
  walls: WallSegment[]
): Point2D {
  const hitsWall = (bx: number, by: number): boolean => {
    const pad = 4;
    const minX = bx - pad;
    const maxX = bx + pillW + pad;
    const minY = by - pad;
    const maxY = by + pillH + pad;
    for (const w of walls) {
      const wxMin = Math.min(w.x1, w.x2);
      const wxMax = Math.max(w.x1, w.x2);
      const wyMin = Math.min(w.y1, w.y2);
      const wyMax = Math.max(w.y1, w.y2);
      if (wxMax >= minX && wxMin <= maxX && wyMax >= minY && wyMin <= maxY) {
        return true;
      }
    }
    return false;
  };

  const yCandidates = preferAbove ? [-30, 17] : [17, -30];
  const xCandidates = [-pillW / 2, -pillW + 8, -8, -pillW - 14, 14];

  for (const yOff of yCandidates) {
    for (const xOff of xCandidates) {
      if (!hitsWall(cx + xOff, cy + yOff)) {
        return { x: xOff, y: yOff };
      }
    }
  }

  return { x: -pillW / 2, y: yCandidates[0] };
}

export const Designer2D: React.FC<Designer2DProps> = ({ activeWallMaterial }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);

  const [stageSize, setStageSize] = useState({ width: 960, height: 640 });
  const [stagePos, setStagePos] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(0.95);
  const viewRef = useRef({ x: 0, y: 0, zoom: 0.95 });
  const targetViewRef = useRef({ x: 0, y: 0, zoom: 0.95 });
  const viewRafRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const dragFlushRef = useRef<(() => void) | null>(null);
  const cursorRafRef = useRef<number | null>(null);
  const pendingCursorWorldRef = useRef<Point2D | null>(null);
  const cursorCoordsRef = useRef<HTMLSpanElement | null>(null);
  const panRafRef = useRef<number | null>(null);
  const hasAutoFittedRef = useRef(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [shiftPressed, setShiftPressed] = useState(false);
  const [middlePanning, setMiddlePanning] = useState(false);
  const middleLastClientRef = useRef<Point2D | null>(null);

  const [cursorWorld, setCursorWorld] = useState<Point2D | null>(null);
  const [planImg, setPlanImg] = useState<HTMLImageElement | null>(null);

  // Interactive drawing drafts
  const [draftWallStart, setDraftWallStart] = useState<Point2D | null>(null);
  const [draftRoomStart, setDraftRoomStart] = useState<Point2D | null>(null);
  const [draftCablePoints, setDraftCablePoints] = useState<number[]>([]);
  const [draftCableCameraId, setDraftCableCameraId] = useState<string | undefined>(undefined);
  const [draftLineStart, setDraftLineStart] = useState<Point2D | null>(null);
  const [dragGuides, setDragGuides] = useState<number[][]>([]);
  const [aimingCamId, setAimingCamId] = useState<string | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);

  // Store selectors
  const activeTool = useProjectStore((s) => s.activeTool);
  const setActiveTool = useProjectStore((s) => s.setActiveTool);
  const setActiveMode = useProjectStore((s) => s.setActiveMode);
  const activeCatalogId = useProjectStore((s) => s.activeCatalogId);
  const cameras = useProjectStore((s) => s.cameras);
  const walls = useProjectStore((s) => s.walls);
  const cableRoutes = useProjectStore((s) => s.cableRoutes);
  const nvrNodes = useProjectStore((s) => s.nvrNodes);
  const measurements = useProjectStore((s) => s.measurements);
  const scale = useProjectStore((s) => s.scale);
  const floorPlan = useProjectStore((s) => s.floorPlan);
  const bomSettings = useProjectStore((s) => s.bomSettings);
  const selection = useProjectStore((s) => s.selection);
  const snapToGrid = useProjectStore((s) => s.snapToGrid);
  const toggleSnapToGrid = useProjectStore((s) => s.toggleSnapToGrid);
  const showGrid = useProjectStore((s) => s.showGrid);
  const showDoriZones = useProjectStore((s) => s.showDoriZones);
  const showIrRange = useProjectStore((s) => s.showIrRange);
  const showCableLabels = useProjectStore((s) => s.showCableLabels);

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const showDoriLabels = useUiStore((s) => s.showDoriLabels);
  const toggleDoriLabels = useUiStore((s) => s.toggleDoriLabels);
  const showCoverageHeatmap = useUiStore((s) => s.showCoverageHeatmap);
  const toggleCoverageHeatmap = useUiStore((s) => s.toggleCoverageHeatmap);
  const zenMode = useUiStore((s) => s.zenMode);
  const catalogOpen = useUiStore((s) => s.catalogOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const pushToast = useUiStore((s) => s.pushToast);
  const safeInsets = getSafeViewportInsets({
    activeMode: '2d',
    zenMode,
    catalogOpen,
    inspectorOpen,
  });

  const setSelection = useProjectStore((s) => s.setSelection);
  const setStageZoom = useProjectStore((s) => s.setStageZoom);
  const commitHistory = useProjectStore((s) => s.commitHistory);
  const addCameraFromCatalog = useProjectStore((s) => s.addCameraFromCatalog);
  const updateCamera = useProjectStore((s) => s.updateCamera);
  const duplicateCamera = useProjectStore((s) => s.duplicateCamera);
  const deleteSelected = useProjectStore((s) => s.deleteSelected);
  const loadDemoWarehouse = useProjectStore((s) => s.loadDemoWarehouse);
  const addWall = useProjectStore((s) => s.addWall);
  const addRoomBox = useProjectStore((s) => s.addRoomBox);
  const addCableRoute = useProjectStore((s) => s.addCableRoute);
  const addNvrNode = useProjectStore((s) => s.addNvrNode);
  const updateNvrNode = useProjectStore((s) => s.updateNvrNode);
  const addMeasurement = useProjectStore((s) => s.addMeasurement);
  const setPendingCalibrationPx = useProjectStore((s) => s.setPendingCalibrationPx);
  const setFloorPlan = useProjectStore((s) => s.setFloorPlan);
  const importWalls = useProjectStore((s) => s.importWalls);
  const setPixelsPerMeter = useProjectStore((s) => s.setPixelsPerMeter);

  const stopViewAnimation = useCallback(() => {
    if (viewRafRef.current !== null) {
      window.cancelAnimationFrame(viewRafRef.current);
      viewRafRef.current = null;
    }
  }, []);

  const syncViewImmediate = useCallback(
    (nextPos: Point2D, nextZoom: number) => {
      stopViewAnimation();
      viewRef.current = { x: nextPos.x, y: nextPos.y, zoom: nextZoom };
      targetViewRef.current = { x: nextPos.x, y: nextPos.y, zoom: nextZoom };
      setZoom(nextZoom);
      setStageZoom(nextZoom);
      setStagePos(nextPos);
    },
    [stopViewAnimation, setStageZoom]
  );

  const animateViewTo = useCallback(
    (nextPos: Point2D, nextZoom: number) => {
      targetViewRef.current = { x: nextPos.x, y: nextPos.y, zoom: nextZoom };
      if (viewRafRef.current !== null) return;

      let lastTs = performance.now();
      const tick = (now: number) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
        lastTs = now;
        const alpha = 1 - Math.exp(-dt * 24);
        const cur = viewRef.current;
        const tgt = targetViewRef.current;

        const dz = tgt.zoom - cur.zoom;
        const dx = tgt.x - cur.x;
        const dy = tgt.y - cur.y;

        if (Math.abs(dz) < 0.0005 && Math.abs(dx) < 0.35 && Math.abs(dy) < 0.35) {
          viewRafRef.current = null;
          viewRef.current = { ...tgt };
          setZoom(tgt.zoom);
          setStageZoom(tgt.zoom);
          setStagePos({ x: tgt.x, y: tgt.y });
          return;
        }

        const nx = cur.x + dx * alpha;
        const ny = cur.y + dy * alpha;
        const nz = cur.zoom + dz * alpha;
        viewRef.current = { x: nx, y: ny, zoom: nz };
        setZoom(nz);
        setStagePos({ x: nx, y: ny });
        viewRafRef.current = window.requestAnimationFrame(tick);
      };

      viewRafRef.current = window.requestAnimationFrame(tick);
    },
    [setStageZoom]
  );

  const scheduleDragFlush = useCallback((fn: () => void) => {
    dragFlushRef.current = fn;
    if (dragRafRef.current !== null) return;
    dragRafRef.current = window.requestAnimationFrame(() => {
      dragRafRef.current = null;
      const flush = dragFlushRef.current;
      dragFlushRef.current = null;
      flush?.();
    });
  }, []);

  const flushPendingDragNow = useCallback(() => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    const flush = dragFlushRef.current;
    dragFlushRef.current = null;
    flush?.();
  }, []);

  useEffect(() => {
    return () => {
      if (viewRafRef.current !== null) window.cancelAnimationFrame(viewRafRef.current);
      if (dragRafRef.current !== null) window.cancelAnimationFrame(dragRafRef.current);
      if (cursorRafRef.current !== null) window.cancelAnimationFrame(cursorRafRef.current);
      if (panRafRef.current !== null) window.cancelAnimationFrame(panRafRef.current);
    };
  }, []);

  const fitToScene = useCallback(
    (explicitW?: number, explicitH?: number, immediate = false) => {
      // Read live DOM container dimensions and latest store snapshots so fit stays exact across resizes
      const targetW = explicitW ?? containerRef.current?.clientWidth ?? stageSize.width;
      const targetH = explicitH ?? containerRef.current?.clientHeight ?? stageSize.height;
      const proj = useProjectStore.getState();
      const ui = useUiStore.getState();
      const activeInsets = getSafeViewportInsets({
        activeMode: '2d',
        zenMode: ui.zenMode,
        catalogOpen: ui.catalogOpen,
        inspectorOpen: ui.inspectorOpen || Boolean(proj.selection),
      });

      const xs: number[] = [];
      const ys: number[] = [];
      for (const w of proj.walls) {
        xs.push(w.x1, w.x2);
        ys.push(w.y1, w.y2);
      }
      for (const c of proj.cameras) {
        xs.push(c.x - 45, c.x + 65);
        ys.push(c.y - 35, c.y + 40);
      }
      for (const n of proj.nvrNodes) {
        xs.push(n.x - 40, n.x + 55);
        ys.push(n.y - 25, n.y + 40);
      }
      if (proj.floorPlan.imageUrl && proj.floorPlan.width > 0) {
        xs.push(proj.floorPlan.offsetX, proj.floorPlan.offsetX + proj.floorPlan.width);
        ys.push(proj.floorPlan.offsetY, proj.floorPlan.offsetY + proj.floorPlan.height);
      }
      if (xs.length === 0) {
        if (immediate) syncViewImmediate({ x: 0, y: 0 }, 0.95);
        else animateViewTo({ x: 0, y: 0 }, 0.95);
        return;
      }
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const boxW = Math.max(120, maxX - minX);
      const boxH = Math.max(120, maxY - minY);
      const availLeft = activeInsets.left + 20;
      const availRight = targetW - activeInsets.right - 20;
      const availTop = activeInsets.top + 44;
      const availBottom = targetH - activeInsets.bottom - 56;
      const availW = Math.max(200, availRight - availLeft);
      const availH = Math.max(200, availBottom - availTop);
      const fitZoom = Math.max(
        0.2,
        Math.min(1.35, Math.min(availW / boxW, availH / boxH))
      );
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const centerScreenX = (availLeft + availRight) / 2;
      const centerScreenY = (availTop + availBottom) / 2;
      const nextPos = {
        x: centerScreenX - cx * fitZoom,
        y: centerScreenY - cy * fitZoom,
      };
      if (immediate) {
        syncViewImmediate(nextPos, fitZoom);
      } else {
        animateViewTo(nextPos, fitZoom);
      }
    },
    [stageSize.width, stageSize.height, syncViewImmediate, animateViewTo]
  );

  const fitToSceneRef = useRef(fitToScene);
  fitToSceneRef.current = fitToScene;

  useEffect(() => {
    const onFit = () => fitToSceneRef.current();
    window.addEventListener('drishti:fit-plan', onFit);
    return () => window.removeEventListener('drishti:fit-plan', onFit);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        const w = Math.floor(rect.width);
        const h = Math.floor(rect.height);
        setStageSize({ width: w, height: h });
        if (!hasAutoFittedRef.current) {
          hasAutoFittedRef.current = true;
          fitToSceneRef.current(w, h, true);
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const prevPlanUrlRef = useRef<string | null>(floorPlan.imageUrl);
  useEffect(() => {
    if (!floorPlan.imageUrl) {
      setPlanImg(null);
      prevPlanUrlRef.current = null;
      return;
    }
    const isNewPlan = prevPlanUrlRef.current !== floorPlan.imageUrl;
    prevPlanUrlRef.current = floorPlan.imageUrl;
    const img = new window.Image();
    img.onload = () => {
      setPlanImg(img);
      if (isNewPlan) {
        fitToSceneRef.current();
      }
    };
    img.src = floorPlan.imageUrl;
  }, [floorPlan.imageUrl]);

  useEffect(() => {
    setDraftWallStart(null);
    setDraftRoomStart(null);
    setDraftCablePoints([]);
    setDraftCableCameraId(undefined);
    setDraftLineStart(null);
  }, [activeTool]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        setSpacePressed(true);
      } else if (e.key === 'Shift') {
        setShiftPressed(true);
      } else if (e.key === 'Escape') {
        const hadDraft =
          draftWallStart !== null ||
          draftRoomStart !== null ||
          draftCablePoints.length > 0 ||
          draftLineStart !== null;
        setDraftWallStart(null);
        setDraftRoomStart(null);
        setDraftCablePoints([]);
        setDraftCableCameraId(undefined);
        setDraftLineStart(null);
        if (!hadDraft) {
          if (activeTool !== 'select') setActiveTool('select');
          else if (selection) setSelection(null);
        }
      } else if (e.key === 'Enter' && activeTool === 'draw-cable' && draftCablePoints.length >= 4) {
        addCableRoute(draftCablePoints, undefined, draftCableCameraId);
        setDraftCablePoints([]);
        setDraftCableCameraId(undefined);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
      if (e.key === 'Shift') setShiftPressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    activeTool,
    draftWallStart,
    draftRoomStart,
    draftCablePoints,
    draftCableCameraId,
    draftLineStart,
    selection,
    addCableRoute,
    setActiveTool,
    setSelection,
  ]);

  const snapCoord = useCallback(
    (val: number) => {
      if (!snapToGrid) return val;
      const step = scale.pixelsPerMeter * 0.25;
      return Math.round(val / step) * step;
    },
    [snapToGrid, scale.pixelsPerMeter]
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number, applySnap = true): Point2D => {
      const wx = (sx - stagePos.x) / zoom;
      const wy = (sy - stagePos.y) / zoom;
      return applySnap ? { x: snapCoord(wx), y: snapCoord(wy) } : { x: wx, y: wy };
    },
    [stagePos, zoom, snapCoord]
  );

  /** Snaps cable endpoints magnetically to nearby cameras or NVR nodes */
  const snapCableEndpoint = useCallback(
    (pt: Point2D): { point: Point2D; cameraId?: string; isNvr?: boolean } => {
      const snapRadius = 20 / zoom;
      for (const cam of cameras) {
        if (Math.hypot(cam.x - pt.x, cam.y - pt.y) <= snapRadius) {
          return { point: { x: cam.x, y: cam.y }, cameraId: cam.id };
        }
      }
      for (const nvr of nvrNodes) {
        if (Math.hypot(nvr.x - pt.x, nvr.y - pt.y) <= snapRadius) {
          return { point: { x: nvr.x, y: nvr.y }, isNvr: true };
        }
      }
      return { point: pt };
    },
    [cameras, nvrNodes, zoom]
  );

  const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;

    // Normalize wheel/trackpad deltas for proportional, silky zoom anchored at pointer
    const rawDelta =
      e.evt.deltaMode === 1
        ? e.evt.deltaY * 32
        : e.evt.deltaMode === 2
        ? e.evt.deltaY * 400
        : e.evt.deltaY;
    const sensitivity = e.evt.ctrlKey ? 0.006 : 0.0019;
    const factor = Math.exp(Math.max(-0.45, Math.min(0.45, -rawDelta * sensitivity)));

    const tgt = targetViewRef.current;
    const clamped = Math.max(0.2, Math.min(4.5, tgt.zoom * factor));
    const mousePointTo = {
      x: (pointer.x - tgt.x) / tgt.zoom,
      y: (pointer.y - tgt.y) / tgt.zoom,
    };

    animateViewTo(
      {
        x: pointer.x - mousePointTo.x * clamped,
        y: pointer.y - mousePointTo.y * clamped,
      },
      clamped
    );
  };

  const resetView = () => {
    fitToScene();
  };

  const zoomBy = (factor: number) => {
    const tgt = targetViewRef.current;
    const next = Math.max(0.2, Math.min(4.5, tgt.zoom * factor));
    const cx = stageSize.width / 2;
    const cy = stageSize.height / 2;
    const centerWorld = { x: (cx - tgt.x) / tgt.zoom, y: (cy - tgt.y) / tgt.zoom };
    animateViewTo({ x: cx - centerWorld.x * next, y: cy - centerWorld.y * next }, next);
  };

  const handleContainerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      stopViewAnimation();
      setMiddlePanning(true);
      middleLastClientRef.current = { x: e.clientX, y: e.clientY };
    }
  };

  const handleContainerMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (middlePanning && middleLastClientRef.current) {
      const dx = e.clientX - middleLastClientRef.current.x;
      const dy = e.clientY - middleLastClientRef.current.y;
      middleLastClientRef.current = { x: e.clientX, y: e.clientY };
      const nextX = viewRef.current.x + dx;
      const nextY = viewRef.current.y + dy;
      viewRef.current.x = nextX;
      viewRef.current.y = nextY;
      targetViewRef.current.x = nextX;
      targetViewRef.current.y = nextY;
      if (panRafRef.current === null) {
        panRafRef.current = window.requestAnimationFrame(() => {
          panRafRef.current = null;
          setStagePos({ x: viewRef.current.x, y: viewRef.current.y });
        });
      }
    }
  };

  const handleContainerMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 1 || middlePanning) {
      setMiddlePanning(false);
      middleLastClientRef.current = null;
    }
  };

  const handleMouseMove = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const pos = stage.getPointerPosition();
    if (!pos) return;
    const wPt = screenToWorld(
      pos.x,
      pos.y,
      activeTool !== 'select' && activeTool !== 'pan'
    );
    pendingCursorWorldRef.current = wPt;

    const needsReactCursorState = Boolean(
      draftWallStart ||
        draftRoomStart ||
        draftLineStart ||
        draftCablePoints.length > 0 ||
        (activeTool === 'select' && selection?.type === 'camera')
    );

    if (cursorRafRef.current === null) {
      cursorRafRef.current = window.requestAnimationFrame(() => {
        cursorRafRef.current = null;
        const pt = pendingCursorWorldRef.current;
        if (!pt) return;
        if (cursorCoordsRef.current) {
          cursorCoordsRef.current.textContent = `X ${(pt.x / scale.pixelsPerMeter).toFixed(
            1
          )}m Y ${(pt.y / scale.pixelsPerMeter).toFixed(1)}m`;
        }
        if (needsReactCursorState) {
          setCursorWorld(pt);
        }
      });
    }
  };

  const draftWallPreview = useMemo(() => {
    if (activeTool !== 'draw-wall' || !draftWallStart || !cursorWorld) return null;
    const angled = applyAngleSnap(draftWallStart, cursorWorld, shiftPressed, snapToGrid);
    const magnetic = computeMagneticCornerSnap(angled.point, walls, zoom);
    return {
      point: magnetic.point,
      angleDeg: angled.angleDeg,
      guides: magnetic.guides,
    };
  }, [activeTool, draftWallStart, cursorWorld, shiftPressed, snapToGrid, walls, zoom]);

  const handleStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (spacePressed || middlePanning || activeTool === 'pan' || e.evt.button === 1) return;

    const stage = stageRef.current;
    if (!stage) return;
    const pointer = stage.getPointerPosition();
    if (!pointer) return;
    const pt = screenToWorld(pointer.x, pointer.y);

    if (activeTool === 'select') {
      if (e.target === stage || e.target.name() === 'bg-hit') {
        setSelection(null);
      }
      return;
    }

    if (activeTool === 'add-camera') {
      addCameraFromCatalog(activeCatalogId, pt.x, pt.y);
      return;
    }

    if (activeTool === 'add-nvr') {
      addNvrNode(pt.x, pt.y);
      setActiveTool('select');
      return;
    }

    if (activeTool === 'draw-wall') {
      if (!draftWallStart) {
        const mag = computeMagneticCornerSnap(pt, walls, zoom);
        setDraftWallStart(mag.point);
      } else {
        const angled = applyAngleSnap(draftWallStart, pt, shiftPressed, snapToGrid).point;
        const mag = computeMagneticCornerSnap(angled, walls, zoom).point;
        if (Math.hypot(mag.x - draftWallStart.x, mag.y - draftWallStart.y) > 4) {
          addWall(draftWallStart.x, draftWallStart.y, mag.x, mag.y, activeWallMaterial, 3.0);
        }
        setDraftWallStart(null);
      }
      return;
    }

    if (activeTool === 'draw-room') {
      const mag = computeMagneticCornerSnap(pt, walls, zoom).point;
      if (!draftRoomStart) {
        setDraftRoomStart(mag);
      } else {
        const count = addRoomBox(
          draftRoomStart.x,
          draftRoomStart.y,
          mag.x,
          mag.y,
          activeWallMaterial,
          3.0
        );
        if (count > 0) {
          const wM = (Math.abs(mag.x - draftRoomStart.x) / scale.pixelsPerMeter).toFixed(1);
          const hM = (Math.abs(mag.y - draftRoomStart.y) / scale.pixelsPerMeter).toFixed(1);
          pushToast(`Added ${wM}m × ${hM}m room perimeter (${count} walls).`, 'success');
        }
        setDraftRoomStart(null);
      }
      return;
    }

    if (activeTool === 'draw-cable') {
      const snapped = snapCableEndpoint(pt);
      if (snapped.cameraId && !draftCableCameraId) {
        setDraftCableCameraId(snapped.cameraId);
      }
      const nextPts = [...draftCablePoints, snapped.point.x, snapped.point.y];
      // If user started from a camera/point and clicked directly onto an NVR, auto-complete cable run!
      if (nextPts.length >= 4 && snapped.isNvr) {
        addCableRoute(nextPts, undefined, draftCableCameraId ?? snapped.cameraId);
        setDraftCablePoints([]);
        setDraftCableCameraId(undefined);
        return;
      }
      setDraftCablePoints(nextPts);
      return;
    }

    if (activeTool === 'measure' || activeTool === 'calibrate') {
      if (!draftLineStart) {
        setDraftLineStart(pt);
      } else {
        const distPx = Math.hypot(pt.x - draftLineStart.x, pt.y - draftLineStart.y);
        if (distPx > 4) {
          if (activeTool === 'measure') {
            addMeasurement(draftLineStart.x, draftLineStart.y, pt.x, pt.y);
          } else {
            setPendingCalibrationPx(distPx);
          }
        }
        setDraftLineStart(null);
      }
    }
  };

  const handleStageDblClick = () => {
    if (activeTool === 'draw-cable' && draftCablePoints.length >= 4) {
      const pts =
        draftCablePoints.length >= 6
          ? draftCablePoints.slice(0, draftCablePoints.length - 2)
          : draftCablePoints;
      if (pts.length >= 4) {
        addCableRoute(pts, undefined, draftCableCameraId);
      }
      setDraftCablePoints([]);
      setDraftCableCameraId(undefined);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsFileDragOver(false);
    const catalogId = e.dataTransfer.getData('application/cctv-catalog-id');
    if (catalogId && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const pt = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      addCameraFromCatalog(catalogId, pt.x, pt.y);
      setActiveTool('select');
      return;
    }

    const droppedFile = e.dataTransfer.files?.[0];
    if (!droppedFile) return;

    const lowerName = droppedFile.name.toLowerCase();
    const isCad = isAutoCadFileName(droppedFile.name);
    const isPdf =
      droppedFile.type === 'application/pdf' ||
      lowerName.endsWith('.pdf');
    if (isCad) {
      try {
        const rendered = await renderDxfFloorPlan(droppedFile);
        setPixelsPerMeter(rendered.pixelsPerMeter);
        setFloorPlan({
          imageUrl: rendered.imageUrl,
          fileName: droppedFile.name,
          sourceType: 'image',
          width: rendered.width,
          height: rendered.height,
          opacity: 0.78,
          offsetX: rendered.offsetX,
          offsetY: rendered.offsetY,
        });
        const importedCount = importWalls(rendered.walls, false);
        pushToast(
          `AutoCAD "${droppedFile.name}" loaded (${importedCount} walls, 1m = ${rendered.pixelsPerMeter}px).`,
          'success'
        );
        window.setTimeout(() => fitToSceneRef.current(), 60);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.startsWith('BINARY_DWG:')) {
          pushToast(msg.replace('BINARY_DWG:', '').trim(), 'warning');
        } else {
          pushToast(
            `Failed to parse CAD file "${droppedFile.name}". Export as ASCII DXF (.dxf) or HPGL (.plt) and retry.`,
            'warning'
          );
        }
      }
    } else if (isPdf) {
      try {
        const { renderPdfFloorPlan } = await import('@/engine/pdfLoader');
        const rendered = await renderPdfFloorPlan(droppedFile, 1);
        setFloorPlan({
          imageUrl: rendered.imageUrl,
          fileName: droppedFile.name,
          sourceType: 'pdf',
          width: rendered.width,
          height: rendered.height,
          opacity: 0.72,
          offsetX: 60,
          offsetY: 60,
          pdfPage: rendered.page,
          pdfTotalPages: rendered.totalPages,
        });
        pushToast(`PDF plan "${droppedFile.name}" loaded.`, 'success');
      } catch {
        pushToast(`Failed to render PDF "${droppedFile.name}". Check file format or encryption.`, 'warning');
      }
    } else if (isImageFileName(droppedFile.name, droppedFile.type)) {
      const reader = new FileReader();
      reader.onerror = () => pushToast(`Failed to read image "${droppedFile.name}".`, 'warning');
      reader.onload = () => {
        const dataUrl = reader.result as string;
        const img = new window.Image();
        img.onerror = () => pushToast(`Unsupported or corrupt image "${droppedFile.name}".`, 'warning');
        img.onload = () => {
          setFloorPlan({
            imageUrl: dataUrl,
            fileName: droppedFile.name,
            sourceType: 'image',
            width: img.naturalWidth,
            height: img.naturalHeight,
            opacity: 0.7,
            offsetX: 60,
            offsetY: 60,
          });
          pushToast(`Floor plan "${droppedFile.name}" uploaded.`, 'success');
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(droppedFile);
    } else {
      pushToast(
        `Unsupported file "${droppedFile.name}". Drop PDF, AutoCAD (.dxf/.plt/.hpgl/.dwg/.dwt/.dws/.dxb/.dwf/.sv$/.bak), PNG, JPG, WebP, or SVG.`,
        'warning'
      );
    }
  };

  // Single-pass raycasting per camera clipping concentric DORI zones against walls
  const cameraRenderData = useMemo(() => {
    const ppm = scale.pixelsPerMeter;
    return cameras.map((cam) => {
      const dori = calculateCameraDori(
        cam,
        bomSettings.retentionDays,
        bomSettings.fps
      );
      const deadPx = dori.blindSpotDistanceM * ppm;
      const idPx = Math.max(deadPx, dori.effectiveIdentificationM * ppm);
      const recPx = Math.max(idPx, dori.effectiveRecognitionM * ppm);
      const obsPx = Math.max(recPx, dori.effectiveObservationM * ppm);
      const detPx = Math.max(obsPx, dori.effectiveDetectionM * ppm);

      const useDori = showDoriZones && cam.showDori;
      const doriZones = useDori
        ? computeDoriZonePolygons(
            cam.x,
            cam.y,
            cam.rotationDeg,
            dori.hFovDeg,
            deadPx,
            idPx,
            recPx,
            obsPx,
            detPx,
            walls
          )
        : null;

      const singlePoly = !useDori
        ? computeOccludedFovPolygon(
            cam.x,
            cam.y,
            cam.rotationDeg,
            dori.hFovDeg,
            deadPx,
            detPx,
            walls
          )
        : [];

      return {
        cam,
        dori,
        detPoly: doriZones?.detectionPoly ?? [],
        obsPoly: doriZones?.observationPoly ?? [],
        recPoly: doriZones?.recognitionPoly ?? [],
        idPoly: doriZones?.identificationPoly ?? [],
        singlePoly,
        deadPx,
        detPx,
        irPx: cam.irRangeM * ppm,
      };
    });
  }, [cameras, walls, scale.pixelsPerMeter, bomSettings.retentionDays, bomSettings.fps, showDoriZones]);

  const selectedCamera = useMemo(
    () =>
      selection?.type === 'camera'
        ? cameras.find((c) => c.id === selection.id) ?? null
        : null,
    [cameras, selection]
  );

  const cursorPpmInfo = useMemo(() => {
    if (!selectedCamera || !cursorWorld || activeTool !== 'select') return null;
    const dx = cursorWorld.x - selectedCamera.x;
    const dy = cursorWorld.y - selectedCamera.y;
    const distPx = Math.hypot(dx, dy);
    if (distPx < 4) return null;

    const ppm = Math.max(1, scale.pixelsPerMeter);
    const distM = distPx / ppm;
    const assessment = evaluateTargetPpm(selectedCamera, distM);
    const hFov = calculateCameraDori(
      selectedCamera,
      bomSettings.retentionDays,
      bomSettings.fps
    ).hFovDeg;
    const cursorAngleDeg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const camAngleDeg = ((selectedCamera.rotationDeg % 360) + 360) % 360;
    const diffDeg = Math.abs(((cursorAngleDeg - camAngleDeg + 540) % 360) - 180);
    const inFov = diffDeg <= Math.min(360, hFov) / 2;

    return { ...assessment, inFov };
  }, [
    selectedCamera,
    cursorWorld,
    activeTool,
    scale.pixelsPerMeter,
    bomSettings.retentionDays,
    bomSettings.fps,
  ]);

  const coverageMetrics = useMemo(
    () => computeSiteCoverageMetrics(walls, cameras, floorPlan, scale.pixelsPerMeter),
    [walls, cameras, floorPlan, scale.pixelsPerMeter]
  );

  const isPanning = activeTool === 'pan' || spacePressed || middlePanning;
  const cursorStyle = middlePanning
    ? 'grabbing'
    : isPanning
    ? 'grab'
    : activeTool === 'select'
    ? 'default'
    : 'crosshair';

  const toolHint: Record<string, string> = {
    select: 'Click element to inspect • Drag camera/aim/focal • Arrow nudge • R rotate 45°',
    pan: 'Drag canvas to pan • Scroll to zoom',
    'add-camera': 'Click anywhere on plan to place selected camera model (Esc to exit)',
    'add-nvr': 'Click anywhere on plan to place an NVR / PoE Switch rack node',
    'draw-wall': draftWallStart
      ? 'Click end point to finish wall (Hold Shift for 45°/90° angle lock • Esc to cancel)'
      : 'Click start point to draw wall (blocks camera FOV)',
    'draw-room': draftRoomStart
      ? 'Click opposite corner to create closed 4-wall room perimeter (Esc to cancel)'
      : 'Click first corner to draw a 4-wall rectangular room box',
    'draw-cable':
      draftCablePoints.length > 0
        ? 'Click waypoints then click NVR (or double-click) to finish • 2D + Height + 15% Slack'
        : 'Click camera or start point to route cable to NVR',
    measure: draftLineStart ? 'Click second point to measure distance' : 'Click first point to measure',
    calibrate: draftLineStart
      ? 'Click Point B at end of known reference length'
      : 'Click Point A at start of a known real-world dimension on floor plan',
  };

  const scaleBar = useMemo(
    () => computeScaleBar(scale.pixelsPerMeter, zoom, scale.unit),
    [scale.pixelsPerMeter, zoom, scale.unit]
  );

  const renderCameraSymbol = (cam: PlacedCamera, isSelected: boolean) => {
    const r = 11;
    return (
      <Group rotation={cam.rotationDeg}>
        {isSelected && (
          <Circle
            radius={r + 6}
            stroke="#22d3ee"
            strokeWidth={1.6 / zoom}
            dash={[4 / zoom, 3 / zoom]}
          />
        )}
        {cam.type === 'Bullet' && (
          <Group>
            <Rect
              x={-9}
              y={-6}
              width={16}
              height={12}
              cornerRadius={3}
              fill="#0f172a"
              stroke={cam.fovColor}
              strokeWidth={2}
            />
            <Rect x={7} y={-4} width={5} height={8} cornerRadius={1} fill={cam.fovColor} />
          </Group>
        )}
        {cam.type === 'Dome' && (
          <Group>
            <Circle radius={10} fill="#0f172a" stroke={cam.fovColor} strokeWidth={2} />
            <Circle x={4} y={0} radius={3.5} fill={cam.fovColor} />
          </Group>
        )}
        {cam.type === 'PTZ' && (
          <Group>
            <Circle radius={11.5} fill="#0f172a" stroke={cam.fovColor} strokeWidth={2.2} />
            <Line points={[0, -5, 11, 0, 0, 5]} closed fill={cam.fovColor} />
          </Group>
        )}
      </Group>
    );
  };

  const totalPoeWatts = useMemo(
    () => cameras.reduce((acc, c) => acc + c.powerWatts, 0),
    [cameras]
  );

  const selectedCameraObj =
    selection?.type === 'camera' ? cameras.find((c) => c.id === selection.id) : undefined;
  const selectedWallObj =
    selection?.type === 'wall' ? walls.find((w) => w.id === selection.id) : undefined;

  const contextualPill = useMemo(() => {
    if (activeTool !== 'select' || dragGuides.length > 0) return null;
    if (!selectedCameraObj && !selectedWallObj) return null;
    const worldX = selectedCameraObj
      ? selectedCameraObj.x
      : ((selectedWallObj!.x1 + selectedWallObj!.x2) / 2);
    const worldY = selectedCameraObj
      ? selectedCameraObj.y
      : ((selectedWallObj!.y1 + selectedWallObj!.y2) / 2);
    const pillW = selectedCameraObj ? 216 : 124;
    const rawX = worldX * zoom + stagePos.x - pillW / 2;
    const rawY = worldY * zoom + stagePos.y - 62;
    const minX = safeInsets.left + 8;
    const maxX = Math.max(minX, stageSize.width - safeInsets.right - pillW - 8);
    const minY = safeInsets.top + 38;
    const maxY = Math.max(minY, stageSize.height - safeInsets.bottom - 94);
    return {
      left: Math.max(minX, Math.min(maxX, rawX)),
      top: Math.max(minY, Math.min(maxY, rawY)),
      camera: selectedCameraObj,
      wall: selectedWallObj,
    };
  }, [
    activeTool,
    dragGuides.length,
    selectedCameraObj,
    selectedWallObj,
    zoom,
    stagePos.x,
    stagePos.y,
    safeInsets,
    stageSize.width,
    stageSize.height,
  ]);

  const isWorkspaceEmpty =
    cameras.length === 0 && walls.length === 0 && !floorPlan.imageUrl && activeTool === 'select';

  return (
    <div
      id="cad-export-viewport"
      ref={containerRef}
      onMouseDown={handleContainerMouseDown}
      onMouseMove={handleContainerMouseMove}
      onMouseUp={handleContainerMouseUp}
      onMouseLeave={handleContainerMouseUp}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) setIsFileDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes('Files')) setIsFileDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsFileDragOver(false);
      }}
      onDrop={handleDrop}
      className="relative w-full h-full bg-[color:var(--canvas-bg)] overflow-hidden"
      style={{ cursor: cursorStyle }}
    >
      <Stage
        ref={stageRef}
        width={stageSize.width}
        height={stageSize.height}
        pixelRatio={typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1}
        x={stagePos.x}
        y={stagePos.y}
        scaleX={zoom}
        scaleY={zoom}
        draggable={activeTool === 'pan' || spacePressed}
        onDragStart={(e) => {
          if (e.target === stageRef.current) {
            stopViewAnimation();
          }
        }}
        onDragMove={(e) => {
          if (e.target === stageRef.current) {
            const nx = e.target.x();
            const ny = e.target.y();
            viewRef.current.x = nx;
            viewRef.current.y = ny;
            targetViewRef.current.x = nx;
            targetViewRef.current.y = ny;
            if (panRafRef.current === null) {
              panRafRef.current = window.requestAnimationFrame(() => {
                panRafRef.current = null;
                setStagePos({ x: viewRef.current.x, y: viewRef.current.y });
              });
            }
          }
        }}
        onDragEnd={(e) => {
          if (e.target === stageRef.current) {
            if (panRafRef.current !== null) {
              window.cancelAnimationFrame(panRafRef.current);
              panRafRef.current = null;
            }
            const nextPos = { x: e.target.x(), y: e.target.y() };
            viewRef.current.x = nextPos.x;
            viewRef.current.y = nextPos.y;
            targetViewRef.current.x = nextPos.x;
            targetViewRef.current.y = nextPos.y;
            setStagePos(nextPos);
          }
        }}
        onWheel={handleWheel}
        onMouseMove={handleMouseMove}
        onClick={handleStageClick}
        onDblClick={handleStageDblClick}
      >
        {/* Background Grid Layer (Single-Shape 2D Context Draw for 60fps Pan/Zoom) */}
        <Layer listening={false}>
          {showGrid && (
            <Shape
              listening={false}
              perfectDrawEnabled={false}
              stroke={resolvedTheme === 'light' ? '#DCE2EC' : '#161B23'}
              sceneFunc={(ctx, shape) => {
                const stage = shape.getStage();
                const sx = Math.max(0.1, stage ? stage.scaleX() : zoom);
                const tx = stage ? stage.x() : stagePos.x;
                const ty = stage ? stage.y() : stagePos.y;
                const step = Math.max(6, scale.pixelsPerMeter);
                const majorEvery = 5;
                const worldLeft = -tx / sx;
                const worldTop = -ty / sx;
                const worldRight = worldLeft + stageSize.width / sx;
                const worldBottom = worldTop + stageSize.height / sx;
                const startX = Math.floor(worldLeft / step) * step;
                const startY = Math.floor(worldTop / step) * step;
                const raw = ctx._context;

                raw.beginPath();
                for (let x = startX; x <= worldRight + step; x += step) {
                  if (Math.round(x / step) % majorEvery === 0) continue;
                  raw.moveTo(x, worldTop - step);
                  raw.lineTo(x, worldBottom + step);
                }
                for (let y = startY; y <= worldBottom + step; y += step) {
                  if (Math.round(y / step) % majorEvery === 0) continue;
                  raw.moveTo(worldLeft - step, y);
                  raw.lineTo(worldRight + step, y);
                }
                raw.lineWidth = 1 / sx;
                raw.strokeStyle = resolvedTheme === 'light' ? '#DCE2EC' : '#161B23';
                raw.stroke();

                raw.beginPath();
                for (let x = startX; x <= worldRight + step; x += step) {
                  if (Math.round(x / step) % majorEvery !== 0) continue;
                  raw.moveTo(x, worldTop - step);
                  raw.lineTo(x, worldBottom + step);
                }
                for (let y = startY; y <= worldBottom + step; y += step) {
                  if (Math.round(y / step) % majorEvery !== 0) continue;
                  raw.moveTo(worldLeft - step, y);
                  raw.lineTo(worldRight + step, y);
                }
                raw.lineWidth = 1.2 / sx;
                raw.strokeStyle = resolvedTheme === 'light' ? '#C5CEDD' : '#1E242E';
                raw.stroke();
              }}
            />
          )}
        </Layer>

        {/* Floor Plan Layer */}
        <Layer>
          <Rect
            name="bg-hit"
            x={-5000}
            y={-5000}
            width={10000}
            height={10000}
            fill="transparent"
            perfectDrawEnabled={false}
          />
          {planImg && (
            <KonvaImage
              name="bg-hit"
              image={planImg}
              x={floorPlan.offsetX}
              y={floorPlan.offsetY}
              width={floorPlan.width}
              height={floorPlan.height}
              opacity={floorPlan.opacity}
              perfectDrawEnabled={false}
            />
          )}
        </Layer>

        {/* Accessible Color-Blind Safe DORI Zones Layer (Distinct Fills + Dash Styles + Micro Labels) */}
        <Layer listening={false}>
          {cameraRenderData.map(
            ({ cam, dori, detPoly, obsPoly, recPoly, idPoly, singlePoly, deadPx, irPx }) => {
              const isSelected = selection?.type === 'camera' && selection.id === cam.id;
              const doriBadges = [
                {
                  tag: `ID ${Math.round(dori.effectiveIdentificationM)}m`,
                  color: '#FF375F',
                  poly: idPoly,
                },
                {
                  tag: `REC ${Math.round(dori.effectiveRecognitionM)}m`,
                  color: '#FF9F0A',
                  poly: recPoly,
                },
                {
                  tag: `OBS ${Math.round(dori.effectiveObservationM)}m`,
                  color: '#30D158',
                  poly: obsPoly,
                },
                {
                  tag: `DET ${Math.round(dori.effectiveDetectionM)}m`,
                  color: '#64D2FF',
                  poly: detPoly,
                },
              ];
              return (
                <Group key={`fov-${cam.id}`}>
                  {showDoriZones && cam.showDori ? (
                    <>
                      {detPoly.length >= 6 && (
                        <Line
                          points={detPoly}
                          closed
                          fill="#64D2FF"
                          opacity={isSelected ? 0.16 : 0.12}
                          stroke="#64D2FF"
                          strokeWidth={1.25 / zoom}
                          dash={[8 / zoom, 4 / zoom, 2 / zoom, 4 / zoom]}
                          perfectDrawEnabled={false}
                        />
                      )}
                      {obsPoly.length >= 6 && (
                        <Line
                          points={obsPoly}
                          closed
                          fill="#30D158"
                          opacity={isSelected ? 0.2 : 0.16}
                          stroke="#30D158"
                          strokeWidth={1.25 / zoom}
                          dash={[3 / zoom, 3 / zoom]}
                          perfectDrawEnabled={false}
                        />
                      )}
                      {recPoly.length >= 6 && (
                        <Line
                          points={recPoly}
                          closed
                          fill="#FF9F0A"
                          opacity={isSelected ? 0.24 : 0.2}
                          stroke="#FF9F0A"
                          strokeWidth={1.25 / zoom}
                          dash={[6 / zoom, 3 / zoom]}
                          perfectDrawEnabled={false}
                        />
                      )}
                      {idPoly.length >= 6 && (
                        <Line
                          points={idPoly}
                          closed
                          fill="#FF375F"
                          opacity={isSelected ? 0.3 : 0.26}
                          stroke="#FF375F"
                          strokeWidth={1.25 / zoom}
                          perfectDrawEnabled={false}
                        />
                      )}

                      {showDoriLabels &&
                        doriBadges.map((b) => {
                          const pt = findClippedDoriLabelPoint(b.poly, cam.x, cam.y, zoom);
                          if (!pt) return null;
                          return (
                            <Group
                              key={b.tag}
                              x={pt.x - 22 / zoom}
                              y={pt.y - 6.5 / zoom}
                            >
                              <Rect
                                width={46 / zoom}
                                height={13 / zoom}
                                cornerRadius={4 / zoom}
                                fill="#0D0F12"
                                opacity={0.88}
                                stroke={b.color}
                                strokeWidth={0.8 / zoom}
                                perfectDrawEnabled={false}
                              />
                              <KonvaText
                                x={3.5 / zoom}
                                y={2.5 / zoom}
                                text={b.tag}
                                fontSize={8.5 / zoom}
                                fontFamily="JetBrains Mono, monospace"
                                fill={b.color}
                                perfectDrawEnabled={false}
                              />
                            </Group>
                          );
                        })}
                    </>
                  ) : (
                    singlePoly.length >= 6 && (
                      <Line
                        points={singlePoly}
                        closed
                        fill={cam.fovColor}
                        opacity={isSelected ? 0.28 : 0.16}
                        stroke={cam.fovColor}
                        strokeWidth={1.2 / zoom}
                        perfectDrawEnabled={false}
                      />
                    )
                  )}

                  {showDoriZones && isSelected && deadPx > 4 && (
                    <Arc
                      x={cam.x}
                      y={cam.y}
                      innerRadius={0}
                      outerRadius={deadPx}
                      angle={Math.min(360, dori.hFovDeg)}
                      rotation={cam.rotationDeg - Math.min(360, dori.hFovDeg) / 2}
                      fill="rgba(255, 55, 95, 0.14)"
                      stroke="#FF375F"
                      strokeWidth={1.1 / zoom}
                      dash={[3 / zoom, 3 / zoom]}
                      perfectDrawEnabled={false}
                    />
                  )}

                  {showIrRange && isSelected && irPx > 4 && (
                    <Arc
                      x={cam.x}
                      y={cam.y}
                      innerRadius={irPx}
                      outerRadius={irPx}
                      angle={Math.min(360, dori.hFovDeg)}
                      rotation={cam.rotationDeg - Math.min(360, dori.hFovDeg) / 2}
                      stroke="#BF5AF2"
                      strokeWidth={1.5 / zoom}
                      dash={[6 / zoom, 4 / zoom]}
                      perfectDrawEnabled={false}
                    />
                  )}
                </Group>
              );
            }
          )}
        </Layer>

        {/* Walls, Cable Routes & NVR Rack Layer */}
        <Layer>
          {walls.map((w) => {
            const style = WALL_STYLE[w.material] ?? WALL_STYLE.brick;
            const isSelected = selection?.type === 'wall' && selection.id === w.id;
            const lenM = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) / scale.pixelsPerMeter;
            const strokePx = Math.max(2.8, w.thicknessM * scale.pixelsPerMeter);
            const coreColor = isSelected
              ? '#5AC8FA'
              : w.material === 'glass'
              ? '#64D2FF'
              : '#E2E8F0';
            return (
              <Group
                key={w.id}
                onClick={(e) => {
                  if (activeTool === 'select') {
                    e.cancelBubble = true;
                    setSelection({ type: 'wall', id: w.id });
                  }
                }}
              >
                {/* Dual-contrast outer dark casing for crisp legibility on both Light and Dark themes */}
                <Line
                  points={[w.x1, w.y1, w.x2, w.y2]}
                  stroke="#0F172A"
                  strokeWidth={strokePx + 2.5 / zoom}
                  lineCap="round"
                  dash={style.dash}
                  hitStrokeWidth={14}
                />
                <Line
                  points={[w.x1, w.y1, w.x2, w.y2]}
                  stroke={coreColor}
                  strokeWidth={strokePx}
                  lineCap="round"
                  dash={style.dash}
                  listening={false}
                />
                {isSelected && (
                  <KonvaText
                    x={(w.x1 + w.x2) / 2 - 22}
                    y={(w.y1 + w.y2) / 2 - 16}
                    text={formatDistance(lenM, scale.unit)}
                    fontSize={11 / zoom}
                    fontFamily="JetBrains Mono, monospace"
                    fill="#5AC8FA"
                  />
                )}
              </Group>
            );
          })}

          {cableRoutes.map((cab) => {
            const spec = CABLE_TYPES.find((t) => t.id === cab.cableTypeId) ?? CABLE_TYPES[0];
            const isSelected = selection?.type === 'cable' && selection.id === cab.id;
            const cableColor = isSelected
              ? '#5AC8FA'
              : cab.cableTypeId === 'cat6-indoor'
              ? '#BF5AF2'
              : spec.color;
            const linkedCam = cab.cameraId
              ? cameras.find((c) => c.id === cab.cameraId)
              : undefined;
            const effectiveDropM = linkedCam ? linkedCam.mountingHeightM : cab.verticalDropM;
            const calc = calculateCableOrderLengthM(
              cab.points,
              scale.pixelsPerMeter,
              effectiveDropM,
              bomSettings.cableSlackPercent
            );
            const runCompliance = evaluateCableRunCompliance(
              calc.totalWithSlackM,
              linkedCam?.powerWatts ?? 7.5
            );
            const badgeBorderColor =
              runCompliance.status === 'over-limit'
                ? '#FF375F'
                : runCompliance.status === 'caution'
                ? '#FF9F0A'
                : cableColor;
            const cableBadgeText =
              runCompliance.status === 'over-limit'
                ? `${calc.totalWithSlackM.toFixed(1)}m !`
                : `${calc.totalWithSlackM.toFixed(1)}m`;
            const badgeW = (runCompliance.status === 'over-limit' ? 60 : 52) / zoom;
            const midPt = findCableLabelMidpoint(cab.points);
            const lx = midPt.x;
            const ly = midPt.y;

            return (
              <Group
                key={cab.id}
                onClick={(e) => {
                  if (activeTool === 'select') {
                    e.cancelBubble = true;
                    setSelection({ type: 'cable', id: cab.id });
                  }
                }}
              >
                {/* Dark casing stroke behind Signal Violet Cat6 cable */}
                <Line
                  points={cab.points}
                  stroke="#0F172A"
                  strokeWidth={(isSelected ? 5 : 3.8) / zoom}
                  lineJoin="round"
                  lineCap="round"
                  hitStrokeWidth={12}
                />
                <Line
                  points={cab.points}
                  stroke={runCompliance.status === 'over-limit' && !isSelected ? '#FF375F' : cableColor}
                  strokeWidth={(isSelected ? 3 : 2) / zoom}
                  dash={[6 / zoom, 4 / zoom]}
                  lineJoin="round"
                  lineCap="round"
                  listening={false}
                />
                {showCableLabels && (
                  <Group x={lx - badgeW / 2} y={ly - 7.5 / zoom} listening={false}>
                    <Rect
                      width={badgeW}
                      height={15 / zoom}
                      cornerRadius={4 / zoom}
                      fill="#0D0F12"
                      opacity={0.9}
                      stroke={badgeBorderColor}
                      strokeWidth={0.8 / zoom}
                    />
                    <KonvaText
                      x={4 / zoom}
                      y={3 / zoom}
                      text={cableBadgeText}
                      fontSize={9 / zoom}
                      fontFamily="JetBrains Mono, monospace"
                      fill={runCompliance.status === 'over-limit' ? '#FF375F' : '#F5F7FA'}
                    />
                  </Group>
                )}
              </Group>
            );
          })}

          {/* NVR / PoE Switch Rack Nodes */}
          {nvrNodes.map((nvr) => {
            const isSelected = selection?.type === 'nvr' && selection.id === nvr.id;
            const nvrPillW = Math.max(54, nvr.label.length * 5.6 + 10);
            const nvrLabelOffset = computeClearBadgeOffset(nvr.x, nvr.y, nvrPillW, 15, false, walls);
            return (
              <Group
                key={nvr.id}
                x={nvr.x}
                y={nvr.y}
                draggable={activeTool === 'select'}
                onDragStart={() => commitHistory()}
                onDragMove={(e) => {
                  const nx = snapCoord(e.target.x());
                  const ny = snapCoord(e.target.y());
                  e.target.position({ x: nx, y: ny });
                  scheduleDragFlush(() => updateNvrNode(nvr.id, { x: nx, y: ny }));
                }}
                onDragEnd={() => flushPendingDragNow()}
                onClick={(e) => {
                  if (activeTool === 'select') {
                    e.cancelBubble = true;
                    setSelection({ type: 'nvr', id: nvr.id });
                  }
                }}
              >
                <Rect
                  x={-14}
                  y={-12}
                  width={28}
                  height={24}
                  cornerRadius={4}
                  fill="#0f172a"
                  stroke={isSelected ? '#22d3ee' : '#a855f7'}
                  strokeWidth={isSelected ? 2.4 : 1.8}
                  perfectDrawEnabled={false}
                />
                <Line points={[-9, -5, 9, -5]} stroke="#38bdf8" strokeWidth={2} listening={false} perfectDrawEnabled={false} />
                <Line points={[-9, 0, 9, 0]} stroke="#38bdf8" strokeWidth={2} listening={false} perfectDrawEnabled={false} />
                <Line points={[-9, 5, 9, 5]} stroke="#22c55e" strokeWidth={2} listening={false} perfectDrawEnabled={false} />
                <Group x={nvrLabelOffset.x} y={nvrLabelOffset.y} listening={false}>
                  <Rect
                    width={nvrPillW}
                    height={15}
                    cornerRadius={3}
                    fill="#090d16"
                    opacity={0.92}
                    stroke={isSelected ? '#22d3ee' : '#7e22ce'}
                    strokeWidth={1}
                    perfectDrawEnabled={false}
                  />
                  <KonvaText
                    x={5}
                    y={3}
                    text={nvr.label}
                    fontSize={9}
                    fontFamily="JetBrains Mono, monospace"
                    fill="#e9d5ff"
                    perfectDrawEnabled={false}
                  />
                </Group>
              </Group>
            );
          })}
        </Layer>

        {/* Cameras & Interactive Rotation/Range Handles Layer */}
        <Layer>
          {cameras.map((cam) => {
            const isSelected = selection?.type === 'camera' && selection.id === cam.id;
            const rotRad = (cam.rotationDeg * Math.PI) / 180;
            const aimDist = 42;
            const hx = cam.x + Math.cos(rotRad) * aimDist;
            const hy = cam.y + Math.sin(rotRad) * aimDist;

            // Interactive focal / range handle along optical axis
            const minFocal = Math.min(1.8, cam.focalMinMm);
            const maxFocal = Math.max(12, cam.focalMaxMm);
            const focalRatio =
              (cam.focalLengthMm - minFocal) / Math.max(0.5, maxFocal - minFocal);
            const rangeHandleDist = 66 + focalRatio * 74;
            const rx = cam.x + Math.cos(rotRad) * rangeHandleDist;
            const ry = cam.y + Math.sin(rotRad) * rangeHandleDist;

            const camPillW = Math.max(56, cam.label.length * 6.0 + 12);
            const camLabelOffset = computeClearBadgeOffset(
              cam.x,
              cam.y,
              camPillW,
              16,
              Math.sin(rotRad) >= 0,
              walls
            );

            return (
              <Group key={cam.id}>
                <Group
                  x={cam.x}
                  y={cam.y}
                  draggable={activeTool === 'select'}
                  onDragStart={() => commitHistory()}
                  onDragMove={(e) => {
                    const gridPt = { x: snapCoord(e.target.x()), y: snapCoord(e.target.y()) };
                    const mag = computeMagneticCornerSnap(gridPt, walls, zoom);
                    e.target.position({ x: mag.point.x, y: mag.point.y });
                    scheduleDragFlush(() => {
                      setDragGuides(mag.guides);
                      updateCamera(cam.id, { x: mag.point.x, y: mag.point.y });
                    });
                  }}
                  onDragEnd={() => {
                    flushPendingDragNow();
                    setDragGuides([]);
                  }}
                  onClick={(e) => {
                    if (activeTool === 'select') {
                      e.cancelBubble = true;
                      setSelection({ type: 'camera', id: cam.id });
                    }
                  }}
                >
                  {renderCameraSymbol(cam, isSelected)}
                  <Group x={camLabelOffset.x} y={camLabelOffset.y} listening={false}>
                    <Rect
                      width={camPillW}
                      height={16}
                      cornerRadius={4}
                      fill="#090d16"
                      opacity={0.9}
                      stroke={isSelected ? '#22d3ee' : '#334155'}
                      strokeWidth={1}
                      perfectDrawEnabled={false}
                    />
                    <KonvaText
                      x={6}
                      y={3.5}
                      text={cam.label}
                      fontSize={9.5}
                      fontFamily="JetBrains Mono, monospace"
                      fill={isSelected ? '#67e8f9' : '#cbd5e1'}
                      perfectDrawEnabled={false}
                    />
                  </Group>
                </Group>

                {isSelected && activeTool === 'select' && (
                  <>
                    <Line
                      points={[cam.x, cam.y, rx, ry]}
                      stroke="#22d3ee"
                      strokeWidth={1.3}
                      dash={[3, 3]}
                      listening={false}
                      perfectDrawEnabled={false}
                    />
                    {/* Draggable Aim / Rotation Handle */}
                    <Circle
                      x={hx}
                      y={hy}
                      radius={6}
                      fill="#22d3ee"
                      stroke="#090d16"
                      strokeWidth={2}
                      perfectDrawEnabled={false}
                      draggable
                      onDragStart={() => {
                        commitHistory();
                        setAimingCamId(cam.id);
                      }}
                      onDragMove={(e) => {
                        const dx = e.target.x() - cam.x;
                        const dy = e.target.y() - cam.y;
                        const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
                        const normalized = ((deg % 360) + 360) % 360;
                        const r = (normalized * Math.PI) / 180;
                        e.target.position({
                          x: cam.x + Math.cos(r) * aimDist,
                          y: cam.y + Math.sin(r) * aimDist,
                        });
                        scheduleDragFlush(() =>
                          updateCamera(cam.id, { rotationDeg: Math.round(normalized) })
                        );
                      }}
                      onDragEnd={() => {
                        flushPendingDragNow();
                        setAimingCamId(null);
                      }}
                    />
                    {aimingCamId === cam.id && (
                      <Group x={hx + 10 / zoom} y={hy - 18 / zoom} listening={false}>
                        <Rect
                          width={42 / zoom}
                          height={16 / zoom}
                          cornerRadius={4 / zoom}
                          fill="#0D0F12"
                          opacity={0.92}
                          stroke="#22d3ee"
                          strokeWidth={1 / zoom}
                          perfectDrawEnabled={false}
                        />
                        <KonvaText
                          x={6 / zoom}
                          y={3.5 / zoom}
                          text={`${Math.round(((cam.rotationDeg % 360) + 360) % 360)}°`}
                          fontSize={9.5 / zoom}
                          fontFamily="JetBrains Mono, monospace"
                          fill="#67e8f9"
                          perfectDrawEnabled={false}
                        />
                      </Group>
                    )}
                    {/* Draggable Focal / Range Handle */}
                    <Rect
                      x={rx}
                      y={ry}
                      width={10}
                      height={10}
                      offsetX={5}
                      offsetY={5}
                      rotation={cam.rotationDeg + 45}
                      fill="#f59e0b"
                      stroke="#090d16"
                      strokeWidth={1.8}
                      perfectDrawEnabled={false}
                      draggable
                      onDragStart={() => commitHistory()}
                      onDragMove={(e) => {
                        const dx = e.target.x() - cam.x;
                        const dy = e.target.y() - cam.y;
                        const distPx = Math.max(66, Math.min(140, Math.hypot(dx, dy)));
                        const ratio = (distPx - 66) / 74;
                        const nextFocal = Number(
                          (minFocal + ratio * (maxFocal - minFocal)).toFixed(1)
                        );
                        e.target.position({
                          x: cam.x + Math.cos(rotRad) * distPx,
                          y: cam.y + Math.sin(rotRad) * distPx,
                        });
                        scheduleDragFlush(() =>
                          updateCamera(cam.id, { focalLengthMm: nextFocal })
                        );
                      }}
                      onDragEnd={() => flushPendingDragNow()}
                    />
                  </>
                )}
              </Group>
            );
          })}
        </Layer>

        {/* Measurements & Active Drawing Preview Layer */}
        <Layer listening={false}>
          {measurements.map((m) => {
            const distM = Math.hypot(m.x2 - m.x1, m.y2 - m.y1) / scale.pixelsPerMeter;
            return (
              <Group key={m.id}>
                <Line
                  points={[m.x1, m.y1, m.x2, m.y2]}
                  stroke="#f43f5e"
                  strokeWidth={2}
                  dash={[5, 3]}
                />
                <Circle x={m.x1} y={m.y1} radius={3.5} fill="#f43f5e" />
                <Circle x={m.x2} y={m.y2} radius={3.5} fill="#f43f5e" />
                <KonvaText
                  x={(m.x1 + m.x2) / 2 + 6}
                  y={(m.y1 + m.y2) / 2 - 14}
                  text={formatDistance(distM, scale.unit)}
                  fontSize={11}
                  fontFamily="JetBrains Mono, monospace"
                  fill="#fda4af"
                />
              </Group>
            );
          })}

          {/* Magnetic Alignment Guide Lines (#5AC8FA) */}
          {dragGuides.map((pts, i) => (
            <Line
              key={`drag-guide-${i}`}
              points={pts}
              stroke="#5AC8FA"
              strokeWidth={1.2 / zoom}
              dash={[4 / zoom, 4 / zoom]}
            />
          ))}

          {activeTool === 'draw-wall' && draftWallStart && draftWallPreview && (
            <>
              {draftWallPreview.guides.map((pts, i) => (
                <Line
                  key={`wall-guide-${i}`}
                  points={pts}
                  stroke="#5AC8FA"
                  strokeWidth={1.2 / zoom}
                  dash={[4 / zoom, 4 / zoom]}
                />
              ))}
              <Line
                points={[
                  draftWallStart.x,
                  draftWallStart.y,
                  draftWallPreview.point.x,
                  draftWallPreview.point.y,
                ]}
                stroke="#5AC8FA"
                strokeWidth={Math.max(4, 0.2 * scale.pixelsPerMeter)}
                dash={[8, 4]}
              />
              <Circle x={draftWallStart.x} y={draftWallStart.y} radius={4} fill="#5AC8FA" />
              {(() => {
                const lenText = `${formatDistance(
                  Math.hypot(
                    draftWallPreview.point.x - draftWallStart.x,
                    draftWallPreview.point.y - draftWallStart.y
                  ) / scale.pixelsPerMeter,
                  scale.unit
                )} • ${draftWallPreview.angleDeg}°`;
                const midX = (draftWallStart.x + draftWallPreview.point.x) / 2;
                const midY = (draftWallStart.y + draftWallPreview.point.y) / 2;
                const badgeW = Math.max(76, lenText.length * 7.2 + 14) / zoom;
                const badgeH = 20 / zoom;
                return (
                  <Group x={midX + 10 / zoom} y={midY - 24 / zoom}>
                    <Rect
                      width={badgeW}
                      height={badgeH}
                      cornerRadius={6 / zoom}
                      fill="#0D0F12"
                      opacity={0.92}
                      stroke="#5AC8FA"
                      strokeWidth={1 / zoom}
                    />
                    <KonvaText
                      x={7 / zoom}
                      y={4.5 / zoom}
                      text={lenText}
                      fontSize={11 / zoom}
                      fontFamily="JetBrains Mono, monospace"
                      fill="#F5F7FA"
                    />
                  </Group>
                );
              })()}
            </>
          )}

          {activeTool === 'draw-cable' && draftCablePoints.length >= 2 && cursorWorld && (
            <>
              <Line
                points={[...draftCablePoints, cursorWorld.x, cursorWorld.y]}
                stroke="#38bdf8"
                strokeWidth={2.5}
                dash={[6, 4]}
              />
              <KonvaText
                x={cursorWorld.x + 10}
                y={cursorWorld.y - 16}
                text={`${(
                  polylineLengthPx([...draftCablePoints, cursorWorld.x, cursorWorld.y]) /
                  scale.pixelsPerMeter
                ).toFixed(1)} m`}
                fontSize={11.5 / zoom}
                fontFamily="JetBrains Mono, monospace"
                fill="#7dd3fc"
              />
            </>
          )}

          {(activeTool === 'measure' || activeTool === 'calibrate') &&
            draftLineStart &&
            cursorWorld && (
              <>
                <Line
                  points={[draftLineStart.x, draftLineStart.y, cursorWorld.x, cursorWorld.y]}
                  stroke={activeTool === 'calibrate' ? '#fbbf24' : '#f43f5e'}
                  strokeWidth={2.2}
                  dash={[6, 3]}
                />
                <Circle
                  x={draftLineStart.x}
                  y={draftLineStart.y}
                  radius={4}
                  fill={activeTool === 'calibrate' ? '#fbbf24' : '#f43f5e'}
                />
                <KonvaText
                  x={cursorWorld.x + 10}
                  y={cursorWorld.y - 16}
                  text={
                    activeTool === 'calibrate'
                      ? `${Math.round(
                          Math.hypot(
                            cursorWorld.x - draftLineStart.x,
                            cursorWorld.y - draftLineStart.y
                          )
                        )} px`
                      : formatDistance(
                          Math.hypot(
                            cursorWorld.x - draftLineStart.x,
                            cursorWorld.y - draftLineStart.y
                          ) / scale.pixelsPerMeter,
                          scale.unit
                        )
                  }
                  fontSize={12 / zoom}
                  fontFamily="JetBrains Mono, monospace"
                  fill="#fde68a"
                />
              </>
            )}

          {showCoverageHeatmap &&
            coverageMetrics.uncoveredPoints.map((pt, idx) => (
              <Group key={`blind-${idx}`} x={pt.x} y={pt.y}>
                <Circle
                  radius={7 / zoom}
                  fill="rgba(255, 55, 95, 0.16)"
                  stroke="#FF375F"
                  strokeWidth={1 / zoom}
                  perfectDrawEnabled={false}
                />
                <Line
                  points={[-3 / zoom, -3 / zoom, 3 / zoom, 3 / zoom]}
                  stroke="#FF375F"
                  strokeWidth={1.1 / zoom}
                  perfectDrawEnabled={false}
                />
                <Line
                  points={[-3 / zoom, 3 / zoom, 3 / zoom, -3 / zoom]}
                  stroke="#FF375F"
                  strokeWidth={1.1 / zoom}
                  perfectDrawEnabled={false}
                />
              </Group>
            ))}

          {/* Optical Target Rangefinder Ray when hovering inside selected camera's FOV */}
          {selectedCamera &&
            cursorWorld &&
            cursorPpmInfo &&
            cursorPpmInfo.inFov &&
            cursorPpmInfo.distM <= 120 && (
              <Line
                points={[selectedCamera.x, selectedCamera.y, cursorWorld.x, cursorWorld.y]}
                stroke={cursorPpmInfo.colorHex}
                strokeWidth={1.1 / zoom}
                opacity={0.5}
                dash={[4 / zoom, 4 / zoom]}
                perfectDrawEnabled={false}
              />
            )}

          {activeTool === 'draw-room' && draftRoomStart && cursorWorld && (() => {
            const mag = computeMagneticCornerSnap(cursorWorld, walls, zoom).point;
            const rx = Math.min(draftRoomStart.x, mag.x);
            const ry = Math.min(draftRoomStart.y, mag.y);
            const rw = Math.abs(mag.x - draftRoomStart.x);
            const rh = Math.abs(mag.y - draftRoomStart.y);
            const dimText = `${formatDistance(rw / scale.pixelsPerMeter, scale.unit)} × ${formatDistance(rh / scale.pixelsPerMeter, scale.unit)}`;
            const badgeW = Math.max(88, dimText.length * 7.2 + 14) / zoom;
            return (
              <Group>
                <Rect
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill="rgba(90, 200, 250, 0.08)"
                  stroke="#5AC8FA"
                  strokeWidth={Math.max(3, 0.2 * scale.pixelsPerMeter)}
                  dash={[8 / zoom, 4 / zoom]}
                  perfectDrawEnabled={false}
                />
                <Group x={rx + rw / 2 - badgeW / 2} y={ry + rh / 2 - 10 / zoom}>
                  <Rect
                    width={badgeW}
                    height={20 / zoom}
                    cornerRadius={6 / zoom}
                    fill="#0D0F12"
                    opacity={0.92}
                    stroke="#5AC8FA"
                    strokeWidth={1 / zoom}
                    perfectDrawEnabled={false}
                  />
                  <KonvaText
                    x={7 / zoom}
                    y={4.5 / zoom}
                    text={dimText}
                    fontSize={11 / zoom}
                    fontFamily="JetBrains Mono, monospace"
                    fill="#F5F7FA"
                    perfectDrawEnabled={false}
                  />
                </Group>
              </Group>
            );
          })()}
        </Layer>
      </Stage>

      {/* Contextual Floating Action Pill (clamped strictly inside canvas safe area) */}
      {contextualPill && (
        <div
          className="glass-panel animate-pop-in fixed z-[18] px-1.5 py-1 flex items-center gap-1 select-none"
          style={{ left: `${contextualPill.left}px`, top: `${contextualPill.top}px` }}
        >
          {contextualPill.camera && (
            <>
              <Tooltip label="Duplicate Camera" description="Place an offset copy" placement="top">
                <button
                  type="button"
                  onClick={() => duplicateCamera(contextualPill.camera!.id)}
                  aria-label="Duplicate Camera"
                  className="h-7 px-2 rounded-[7px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer active:scale-[0.97]"
                >
                  <Copy className="w-3.5 h-3.5 text-[color:var(--accent-primary)]" />
                  <span>Dup</span>
                </button>
              </Tooltip>
              <Tooltip label="Rotate +90°" shortcut="R" description="Press R to rotate 45° (Shift+R 15°)" placement="top">
                <button
                  type="button"
                  onClick={() =>
                    updateCamera(
                      contextualPill.camera!.id,
                      { rotationDeg: (contextualPill.camera!.rotationDeg + 90) % 360 },
                      true
                    )
                  }
                  aria-label="Rotate Camera 90°"
                  className="h-7 px-2 rounded-[7px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer active:scale-[0.97]"
                >
                  <RotateCw className="w-3.5 h-3.5 text-[#FF9F0A]" />
                  <span>90°</span>
                </button>
              </Tooltip>
              <Tooltip label="Inspect Camera in 3D POV" shortcut="3" placement="top">
                <button
                  type="button"
                  onClick={() => setActiveMode('3d')}
                  aria-label="Inspect Camera 3D POV"
                  className="h-7 px-2 rounded-[7px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer active:scale-[0.97]"
                >
                  <Box className="w-3.5 h-3.5 text-[color:var(--accent-ai)]" />
                  <span>3D POV</span>
                </button>
              </Tooltip>
            </>
          )}
          {contextualPill.wall && (
            <Tooltip label="Inspect Wall in 3D" shortcut="3" placement="top">
              <button
                type="button"
                onClick={() => setActiveMode('3d')}
                aria-label="Inspect Wall in 3D"
                className="h-7 px-2 rounded-[7px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer active:scale-[0.97]"
              >
                <Box className="w-3.5 h-3.5 text-[color:var(--accent-ai)]" />
                <span>3D</span>
              </button>
            </Tooltip>
          )}
          <Tooltip label="Delete Selected" shortcut="Del" placement="top">
            <button
              type="button"
              onClick={deleteSelected}
              aria-label="Delete Selected (Del)"
              className="h-7 px-2 rounded-[7px] hover:bg-[#FF375F]/15 text-[#FF375F] inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer active:scale-[0.97]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Zero-Friction Empty State Welcome Card */}
      {isWorkspaceEmpty && (
        <div
          className="pointer-events-none fixed inset-y-0 z-[16] flex items-center justify-center p-4"
          style={{ left: `${safeInsets.left}px`, right: `${safeInsets.right}px` }}
        >
          <div className="pointer-events-auto glass-panel max-w-md w-full p-6 text-center space-y-4">
            <div className="w-11 h-11 rounded-[12px] bg-[color:var(--accent-tint)] border border-[color:var(--accent-primary)]/35 flex items-center justify-center mx-auto text-[color:var(--accent-primary)]">
              <Warehouse className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[color:var(--text-primary)]">
                Start Your CCTV Site Design
              </h2>
              <p className="text-xs text-[color:var(--text-secondary)]">
                Drop a PDF, AutoCAD (.dxf / .plt / .hpgl / .dwg / .dwt / .dws / .dxb / .dwf / .sv$ / .bak), PNG, JPG, or SVG floor plan anywhere on the canvas.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  loadDemoWarehouse();
                  pushToast('Demo Warehouse loaded.', 'success');
                  window.setTimeout(() => fitToSceneRef.current(), 60);
                }}
                className="h-9 px-4 rounded-[8px] bg-[color:var(--accent-primary)] hover:bg-[color:var(--accent-hover)] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.97] glass-spring"
              >
                <Warehouse className="w-4 h-4" />
                <span>Load Demo Warehouse</span>
              </button>
              <button
                type="button"
                onClick={() => document.getElementById('drishti-floorplan-input')?.click()}
                className="h-8 px-4 rounded-[8px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.97] glass-spring"
              >
                <UploadCloud className="w-4 h-4 text-[color:var(--accent-ai)]" />
                <span>Upload Floor Plan (PDF / AutoCAD / PNG / JPG)</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveMode('map')}
                className="h-8 px-4 rounded-[8px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.97] glass-spring"
              >
                <MapIcon className="w-4 h-4 text-[#30D158]" />
                <span>Start on Satellite Map</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Canvas Drag-and-Drop Floor Plan Overlay */}
      {isFileDragOver && (
        <div className="pointer-events-none fixed inset-0 z-[40] bg-[color:var(--accent-tint)] backdrop-blur-sm border-2 border-dashed border-[color:var(--accent-primary)] flex items-center justify-center">
          <div className="glass-panel px-6 py-4 flex items-center gap-3 text-sm font-semibold text-[color:var(--text-primary)]">
            <UploadCloud className="w-5 h-5 text-[color:var(--accent-primary)]" />
            <span>Drop PDF, AutoCAD (.dxf, .plt, .dwg, .dwt, .dws, .dxb, .dwf), PNG, or JPG Here</span>
          </div>
        </div>
      )}

      {/* Top-Left Tool Hint Pill (respects floating panels) */}
      <div
        className="pointer-events-none absolute z-[15] flex glass-spring"
        style={{ top: `${safeInsets.top}px`, left: `${safeInsets.left}px`, right: `${safeInsets.right}px` }}
      >
        <div className="flex items-center gap-2 glass-panel px-3 py-1.5 text-[11px] text-[color:var(--text-secondary)] max-w-full">
          <span className="w-2 h-2 rounded-full bg-[color:var(--accent-primary)] animate-pulse shrink-0" />
          <span className="truncate">{toolHint[activeTool] ?? toolHint.select}</span>
        </div>
      </div>

      {/* Architectural North Compass Rose Badge (Top-Right clear of Inspector & Top Bar) */}
      <Tooltip label="Plan Orientation: North Up" description="Blueprint coordinates oriented top = North (0°/360°)" placement="left">
        <div
          className="fixed z-[15] glass-panel w-8 h-8 rounded-full flex flex-col items-center justify-center text-[9px] font-mono-cad font-bold text-[color:var(--text-secondary)] select-none glass-spring"
          style={{ top: `${safeInsets.top}px`, right: `${safeInsets.right}px` }}
        >
          <span className="text-[color:var(--accent-primary)] leading-none">▲</span>
          <span className="leading-none">N</span>
        </div>
      </Tooltip>

      {/* Bottom-Center Floating Telemetry Status Bar */}
      <div
        className="pointer-events-none fixed bottom-[10px] z-[20] flex justify-center glass-spring"
        style={{ left: `${safeInsets.left}px`, right: `${safeInsets.right}px` }}
      >
        <div className="pointer-events-auto glass-panel px-2 py-1 flex flex-wrap items-center justify-center gap-1.5 text-[10px] font-mono-cad text-[color:var(--text-secondary)] max-w-full">
          <span ref={cursorCoordsRef} className="whitespace-nowrap">
            X — Y —
          </span>
          {cursorPpmInfo && (
            <>
              <span className="text-[color:var(--border-strong)]">|</span>
              <span
                className="whitespace-nowrap font-semibold"
                style={{ color: cursorPpmInfo.inFov ? cursorPpmInfo.colorHex : 'var(--text-muted)' }}
              >
                {cursorPpmInfo.distM.toFixed(1)}m · {cursorPpmInfo.ppm} PPM ({cursorPpmInfo.grade})
              </span>
            </>
          )}
          <span className="text-[color:var(--border-strong)]">|</span>

          {/* Compact Scale Bar */}
          <div aria-label="Live CAD Scale Bar" className="hidden sm:flex items-center gap-1 whitespace-nowrap">
            <span className="text-[color:var(--accent-primary)] font-semibold">
              1m={scale.pixelsPerMeter.toFixed(0)}px
            </span>
            <div
              className="h-1.5 border-x border-b border-[color:var(--accent-primary)]"
              style={{ width: `${Math.min(48, scaleBar.widthPx)}px` }}
              title={`${scaleBar.label} scale`}
            />
          </div>
          <span className="hidden sm:inline text-[color:var(--border-strong)]">|</span>

          <span className="whitespace-nowrap">Cams {cameras.length}</span>
          <span className="whitespace-nowrap text-[#FF9F0A]">{totalPoeWatts.toFixed(0)}W PoE</span>

          <Tooltip
            label={showCoverageHeatmap ? 'Hide Blind-Spot Overlay' : 'Show Blind-Spot Heatmap'}
            description={`${coverageMetrics.coveredAreaM2}m² / ${coverageMetrics.totalAreaM2}m² covered`}
            placement="top"
          >
            <button
              type="button"
              onClick={toggleCoverageHeatmap}
              aria-label="Toggle Blind-Spot Coverage Heatmap"
              className={`h-6 px-1.5 rounded-[6px] border inline-flex items-center gap-1 cursor-pointer glass-spring whitespace-nowrap ${
                showCoverageHeatmap
                  ? 'bg-[#FF375F]/15 text-[#FF375F] border-[#FF375F]/45'
                  : 'bg-[color:var(--surface-control)] text-[color:var(--text-primary)] border-[color:var(--border-hairline)]'
              }`}
            >
              <Radar
                className={`w-3 h-3 ${
                  coverageMetrics.coveredPct >= 85
                    ? 'text-[#30D158]'
                    : coverageMetrics.coveredPct >= 60
                    ? 'text-[#FF9F0A]'
                    : 'text-[#FF375F]'
                }`}
              />
              <span>Cov {coverageMetrics.coveredPct}%</span>
            </button>
          </Tooltip>

          <Tooltip label="Toggle Grid & Corner Snap" description="Snap to 0.25m CAD grid & wall corners" placement="top">
            <button
              type="button"
              onClick={toggleSnapToGrid}
              aria-label="Toggle Grid & Corner Snap"
              className={`h-6 px-1.5 rounded-[6px] border inline-flex items-center gap-1 cursor-pointer glass-spring whitespace-nowrap ${
                snapToGrid
                  ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/40'
                  : 'bg-[color:var(--surface-control)] text-[color:var(--text-muted)] border-[color:var(--border-hairline)]'
              }`}
            >
              <Grid3x3 className="w-3 h-3" />
              <span>Snap</span>
            </button>
          </Tooltip>

          <Tooltip label="Toggle DORI Distance Labels" description="Show ID / Recog / Obs / Det arc meters" placement="top">
            <button
              type="button"
              onClick={toggleDoriLabels}
              aria-label="Toggle DORI Arc Distance Micro-Labels"
              className={`h-6 px-1.5 rounded-[6px] border inline-flex items-center gap-1 cursor-pointer glass-spring whitespace-nowrap ${
                showDoriLabels
                  ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/40'
                  : 'bg-[color:var(--surface-control)] text-[color:var(--text-muted)] border-[color:var(--border-hairline)]'
              }`}
            >
              <Tag className="w-3 h-3" />
              <span className="hidden xl:inline">DORI Labels</span>
            </button>
          </Tooltip>

          <div className="flex items-center gap-0.5 pl-1 border-l border-[color:var(--border-hairline)]">
            <Tooltip label="Zoom Out" description="Decrease canvas magnification" placement="top">
              <button
                type="button"
                onClick={() => zoomBy(0.85)}
                aria-label="Zoom Out"
                className="w-6 h-6 flex items-center justify-center rounded-[6px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
            </Tooltip>
            <span className="px-1 text-[11px] text-[color:var(--text-primary)] min-w-[40px] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <Tooltip label="Zoom In" description="Increase canvas magnification" placement="top">
              <button
                type="button"
                onClick={() => zoomBy(1.18)}
                aria-label="Zoom In"
                className="w-6 h-6 flex items-center justify-center rounded-[6px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </Tooltip>
            <Tooltip label="Fit Plan to Screen" shortcut="0" description="Center entire layout inside viewport" placement="top">
              <button
                type="button"
                onClick={resetView}
                aria-label="Fit Plan to Screen (0)"
                className="w-6 h-6 flex items-center justify-center rounded-[6px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-secondary)] hover:text-[color:var(--accent-primary)] cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
};
