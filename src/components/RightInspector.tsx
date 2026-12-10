import React from 'react';
import {
  AlertTriangle,
  BrickWall,
  Cable,
  Camera,
  CheckCircle2,
  Copy,
  CopyCheck,
  Eye,
  EyeOff,
  HardDrive,
  Info,
  Moon,
  Radar,
  RotateCcw,
  Route,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { ScrubbableInput } from '@/components/ui/ScrubbableInput';
import { Tooltip } from '@/components/ui/Tooltip';
import { CABLE_TYPES, CAMERAS, NVR_TIERS } from '@/data/cameras';
import { computeSiteHealthAudit } from '@/engine/audit';
import { computeSiteCoverageMetrics } from '@/engine/autoPlace';
import {
  calculateCableOrderLengthM,
  calculateCameraDori,
  evaluateCableRunCompliance,
  formatDistance,
  formatInr,
} from '@/engine/optics';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import type { DoriStats, PlacedCamera, WallMaterial } from '@/types/project';

/** Live side-elevation SVG sightline diagram showing mounting height, blind spot, human 1.75m target & vertical FOV cone */
const VerticalElevationDiagram: React.FC<{
  camera: PlacedCamera;
  dori: DoriStats;
}> = ({ camera, dori }) => {
  const W = 242;
  const H = 96;
  const wallX = 20;
  const floorY = 80;

  const maxSpanM = Math.max(10, Math.min(28, dori.effectiveDetectionM * 0.85));
  const pxPerX = (W - wallX - 10) / maxSpanM;
  const maxHeightM = Math.max(5.5, camera.mountingHeightM + 1.2);
  const pxPerY = (floorY - 12) / maxHeightM;

  const camX = wallX;
  const camY = floorY - camera.mountingHeightM * pxPerY;

  const rayFloorOrFar = (degDown: number): [number, number] => {
    const rad = (degDown * Math.PI) / 180;
    const dxPerM = Math.cos(rad);
    const dyPerM = Math.sin(rad); // positive = downward
    if (dyPerM > 0.01) {
      const hitFloorX = camera.mountingHeightM / Math.tan(rad);
      if (hitFloorX <= maxSpanM) {
        return [camX + hitFloorX * pxPerX, floorY];
      }
    }
    const clampedX = Math.max(0, dxPerM > 0 ? maxSpanM : maxSpanM);
    const yAtFar = camY + clampedX * Math.tan(rad) * pxPerY;
    return [camX + clampedX * pxPerX, Math.max(6, Math.min(floorY, yAtFar))];
  };

  const upperPt = rayFloorOrFar(camera.tiltDeg - dori.vFovDeg / 2);
  const lowerPt = rayFloorOrFar(camera.tiltDeg + dori.vFovDeg / 2);
  const blindX = camX + Math.min(maxSpanM, dori.blindSpotDistanceM) * pxPerX;
  const idX = camX + Math.min(maxSpanM, dori.effectiveIdentificationM) * pxPerX;
  const recX = camX + Math.min(maxSpanM, dori.effectiveRecognitionM) * pxPerX;
  const personM = Math.min(maxSpanM - 1.2, Math.max(dori.blindSpotDistanceM + 1.5, dori.effectiveRecognitionM * 0.75));
  const personX = camX + personM * pxPerX;
  const personH = 1.75 * pxPerY;

  return (
    <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2 space-y-1">
      <div className="flex items-center justify-between text-[10px]">
        <span className="font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
          Side Elevation (V-FOV {dori.vFovDeg.toFixed(0)}°)
        </span>
        <span className="font-mono-cad text-[#FF9F0A]">
          Dead: {dori.blindSpotDistanceM.toFixed(1)}m
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[84px] overflow-visible">
        {/* Wall & floor lines */}
        <line x1={wallX} y1={8} x2={wallX} y2={floorY} stroke="#64748b" strokeWidth="2" />
        <line x1={wallX - 4} y1={floorY} x2={W - 6} y2={floorY} stroke="#475569" strokeWidth="1.5" />

        {/* Blind spot triangle under camera */}
        <polygon
          points={`${camX},${camY} ${camX},${floorY} ${blindX},${floorY}`}
          fill="rgba(255, 55, 95, 0.14)"
        />

        {/* Vertical FOV sight cone */}
        <polygon
          points={`${camX},${camY} ${upperPt[0]},${upperPt[1]} ${W - 8},${upperPt[1]} ${W - 8},${lowerPt[1]} ${lowerPt[0]},${lowerPt[1]}`}
          fill={camera.fovColor}
          fillOpacity="0.18"
          stroke={camera.fovColor}
          strokeOpacity="0.55"
          strokeWidth="1"
        />

        {/* Ground DORI coverage segments */}
        <line x1={blindX} y1={floorY} x2={Math.max(blindX, idX)} y2={floorY} stroke="#FF375F" strokeWidth="3" />
        <line x1={Math.max(blindX, idX)} y1={floorY} x2={Math.max(blindX, recX)} y2={floorY} stroke="#FF9F0A" strokeWidth="3" />

        {/* 1.75m Standing Human target */}
        <line
          x1={personX}
          y1={floorY}
          x2={personX}
          y2={floorY - personH}
          stroke="#64D2FF"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <circle cx={personX} cy={floorY - personH - 2.5} r="2.3" fill="#64D2FF" />

        {/* Camera dot & height label */}
        <circle cx={camX} cy={camY} r="3.5" fill={camera.fovColor} stroke="#0f172a" strokeWidth="1.2" />
        <text x={wallX - 4} y={camY + 3} textAnchor="end" fontSize="7.5" fill="#94a3b8" fontFamily="monospace">
          {camera.mountingHeightM.toFixed(1)}m
        </text>
        <text x={personX} y={floorY + 11} textAnchor="middle" fontSize="7.5" fill="#64D2FF" fontFamily="monospace">
          1.75m
        </text>
        <text x={W - 8} y={floorY + 11} textAnchor="end" fontSize="7.5" fill="#64748b" fontFamily="monospace">
          {Math.round(maxSpanM)}m
        </text>
      </svg>
    </div>
  );
};

const RESOLUTION_PRESETS = [
  { label: '2MP (1920×1080)', w: 1920, h: 1080 },
  { label: '4MP (2560×1440)', w: 2560, h: 1440 },
  { label: '4MP+ (2688×1520)', w: 2688, h: 1520 },
  { label: '5MP (2592×1944)', w: 2592, h: 1944 },
  { label: '8MP 4K (3840×2160)', w: 3840, h: 2160 },
] as const;

const FOV_COLORS = ['#64D2FF', '#0A84FF', '#30D158', '#FF9F0A', '#FF375F', '#BF5AF2'];

export const RightInspector: React.FC = () => {
  const selection = useProjectStore((s) => s.selection);
  const cameras = useProjectStore((s) => s.cameras);
  const walls = useProjectStore((s) => s.walls);
  const floorPlan = useProjectStore((s) => s.floorPlan);
  const cableRoutes = useProjectStore((s) => s.cableRoutes);
  const nvrNodes = useProjectStore((s) => s.nvrNodes);
  const scale = useProjectStore((s) => s.scale);
  const bomSettings = useProjectStore((s) => s.bomSettings);
  const setBomSettings = useProjectStore((s) => s.setBomSettings);
  const setSelection = useProjectStore((s) => s.setSelection);
  const commitHistory = useProjectStore((s) => s.commitHistory);
  const updateCamera = useProjectStore((s) => s.updateCamera);
  const duplicateCamera = useProjectStore((s) => s.duplicateCamera);
  const applyOpticsToAll = useProjectStore((s) => s.applyOpticsToAll);
  const autoRouteCablesToNvr = useProjectStore((s) => s.autoRouteCablesToNvr);
  const updateWall = useProjectStore((s) => s.updateWall);
  const updateCableRoute = useProjectStore((s) => s.updateCableRoute);
  const updateNvrNode = useProjectStore((s) => s.updateNvrNode);
  const deleteSelected = useProjectStore((s) => s.deleteSelected);

  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);
  const showCoverageHeatmap = useUiStore((s) => s.showCoverageHeatmap);
  const toggleCoverageHeatmap = useUiStore((s) => s.toggleCoverageHeatmap);
  const pushToast = useUiStore((s) => s.pushToast);

  const selectedCamera =
    selection?.type === 'camera' ? cameras.find((c) => c.id === selection.id) : undefined;
  const selectedWall =
    selection?.type === 'wall' ? walls.find((w) => w.id === selection.id) : undefined;
  const selectedCable =
    selection?.type === 'cable' ? cableRoutes.find((cb) => cb.id === selection.id) : undefined;
  const selectedNvr =
    selection?.type === 'nvr' ? nvrNodes.find((n) => n.id === selection.id) : undefined;

  const panelClass =
    'fixed top-[64px] right-[10px] bottom-[10px] w-[272px] z-[20] glass-panel animate-panel-right overscroll-contain flex flex-col overflow-y-auto select-none';

  // Selected Camera Inspector
  if (selectedCamera) {
    const dori = calculateCameraDori(
      selectedCamera,
      bomSettings.retentionDays,
      bomSettings.fps,
      bomSettings.recordingHoursPerDay ?? 24
    );
    const minFocal = Math.min(1.8, selectedCamera.focalMinMm);
    const maxFocal = Math.max(12, selectedCamera.focalMaxMm);
    const doriMaxBar = Math.max(10, dori.effectiveDetectionM);
    const activeResValue = `${selectedCamera.resolutionW}x${selectedCamera.resolutionH}`;
    const hasExactPreset = RESOLUTION_PRESETS.some(
      (p) => `${p.w}x${p.h}` === activeResValue
    );

    const doriRows = [
      {
        label: 'Identification',
        ppm: '250 PPM',
        dash: 'Solid',
        dist: dori.effectiveIdentificationM,
        opticalDist: dori.identificationM,
        colorHex: '#FF375F',
      },
      {
        label: 'Recognition',
        ppm: '125 PPM',
        dash: 'Dash',
        dist: dori.effectiveRecognitionM,
        opticalDist: dori.recognitionM,
        colorHex: '#FF9F0A',
      },
      {
        label: 'Observation',
        ppm: '62.5 PPM',
        dash: 'Dot',
        dist: dori.effectiveObservationM,
        opticalDist: dori.observationM,
        colorHex: '#30D158',
      },
      {
        label: 'Detection',
        ppm: '25 PPM',
        dash: 'Dash-Dot',
        dist: dori.effectiveDetectionM,
        opticalDist: dori.detectionM,
        colorHex: '#64D2FF',
      },
    ];

    return (
      <aside aria-label="Camera Inspector" className={panelClass}>
        <div className="p-3 border-b border-[color:var(--border-hairline)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className="w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 border border-[color:var(--border-hairline)]"
              style={{
                backgroundColor: `${selectedCamera.fovColor}24`,
                color: selectedCamera.fovColor,
              }}
            >
              <Camera className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[color:var(--text-primary)] truncate">
                {selectedCamera.label}
              </div>
              <div className="text-[10px] font-mono-cad text-[color:var(--text-muted)] uppercase">
                {selectedCamera.brand} • {selectedCamera.type}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Tooltip label="Duplicate Camera" description="Create an offset copy on the canvas" placement="bottom">
              <button
                type="button"
                onClick={() => duplicateCamera(selectedCamera.id)}
                aria-label="Duplicate Camera"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-secondary)] hover:text-[color:var(--accent-primary)] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip label="Delete Camera" shortcut="Del" placement="bottom">
              <button
                type="button"
                onClick={deleteSelected}
                aria-label="Delete Camera (Del)"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[#FF375F]/15 text-[color:var(--text-secondary)] hover:text-[#FF375F] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip label="Hide Inspector" shortcut="Tab" placement="left">
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label="Collapse Inspector"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-muted)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="p-3 space-y-3.5">
          {/* Identity & Model */}
          <section className="space-y-2">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)] mb-1">
                Camera Label
              </label>
              <input
                type="text"
                value={selectedCamera.label}
                onFocus={() => commitHistory()}
                onChange={(e) => updateCamera(selectedCamera.id, { label: e.target.value })}
                className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 text-xs text-[color:var(--text-primary)] focus:border-[color:var(--accent-primary)]"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)] mb-1">
                Catalog Model
              </label>
              <select
                value={selectedCamera.catalogId}
                onChange={(e) => {
                  const item = CAMERAS.find((c) => c.id === e.target.value);
                  if (!item) return;
                  updateCamera(
                    selectedCamera.id,
                    {
                      catalogId: item.id,
                      brand: item.brand,
                      model: item.model,
                      type: item.type,
                      sensorWidthMm: item.sensorWidthMm,
                      sensorHeightMm: item.sensorHeightMm,
                      focalLengthMm: item.focalMinMm,
                      focalMinMm: item.focalMinMm,
                      focalMaxMm: item.focalMaxMm,
                      resolutionW: item.resolutionW,
                      resolutionH: item.resolutionH,
                      irRangeM: item.irRangeM,
                      powerWatts: item.powerWatts,
                      priceINR: item.priceINR,
                      fovColor: item.defaultColor,
                    },
                    true
                  );
                }}
                className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2 text-xs text-[color:var(--text-primary)] focus:border-[color:var(--accent-primary)]"
              >
                {(['Prama', 'Hikvision', 'CP Plus', 'Dahua', 'Honeywell', 'TP-Link VIGI', 'Tiandy'] as const).map(
                  (brandGroup) => {
                    const groupItems = CAMERAS.filter((c) => c.brand === brandGroup);
                    if (groupItems.length === 0) return null;
                    return (
                      <optgroup key={brandGroup} label={brandGroup === 'Prama' ? 'Prama India' : brandGroup}>
                        {groupItems.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.model} — {c.type} ({formatInr(c.priceINR)})
                          </option>
                        ))}
                      </optgroup>
                    );
                  }
                )}
              </select>
              {(() => {
                const catalogSpec = CAMERAS.find((c) => c.id === selectedCamera.catalogId);
                return (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[9px] font-mono-cad text-[color:var(--text-muted)]">
                    <span className="px-1.5 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]">
                      PoE {selectedCamera.powerWatts}W
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]">
                      {catalogSpec?.ipRating ?? 'IP67'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]">
                      H.265+
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)]">
                      HSN {catalogSpec?.hsnCode ?? '85258900'}
                    </span>
                  </div>
                );
              })()}
            </div>
          </section>

          {/* Mounting & Aiming */}
          <section className="space-y-2.5 pt-2.5 border-t border-[color:var(--border-hairline)]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
              Mounting & Aiming (Drag Label to Scrub)
            </div>

            <div className="grid grid-cols-2 gap-1">
              {[
                {
                  id: 'anpr',
                  label: 'Gate ANPR',
                  tip: '3.6m mount, 14° tilt, tele zoom for number plates',
                  height: 3.6,
                  tilt: 14,
                  focalMode: 'max' as const,
                },
                {
                  id: 'counter',
                  label: 'Counter ID',
                  tip: '2.6m mount, 34° tilt for sharp face ID (250 PPM)',
                  height: 2.6,
                  tilt: 34,
                  focalMode: 'mid' as const,
                },
                {
                  id: 'wide',
                  label: 'Wide Bay',
                  tip: '4.4m high mount, 18° tilt, widest FOV',
                  height: 4.4,
                  tilt: 18,
                  focalMode: 'min' as const,
                },
                {
                  id: 'exit',
                  label: 'Flip 180°',
                  tip: 'Reverse camera azimuth direction by 180°',
                  flip: true as const,
                },
              ].map((preset) => (
                <Tooltip key={preset.id} label={preset.label} description={preset.tip} placement="top" className="w-full">
                  <button
                    type="button"
                    onClick={() => {
                      if ('flip' in preset && preset.flip) {
                        updateCamera(
                          selectedCamera.id,
                          { rotationDeg: (selectedCamera.rotationDeg + 180) % 360 },
                          true
                        );
                        pushToast('Rotated camera 180°.', 'info');
                        return;
                      }
                      const targetFocal =
                        preset.focalMode === 'max'
                          ? selectedCamera.focalMaxMm
                          : preset.focalMode === 'min'
                          ? selectedCamera.focalMinMm
                          : Number(
                              ((selectedCamera.focalMinMm + selectedCamera.focalMaxMm) / 2).toFixed(1)
                            );
                      updateCamera(
                        selectedCamera.id,
                        {
                          mountingHeightM: preset.height,
                          tiltDeg: preset.tilt,
                          focalLengthMm: targetFocal,
                        },
                        true
                      );
                      pushToast(`Applied ${preset.label} optics preset.`, 'success');
                    }}
                    className="w-full h-6 px-1.5 rounded-[6px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-[10px] font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--accent-primary)] cursor-pointer glass-spring"
                  >
                    {preset.label}
                  </button>
                </Tooltip>
              ))}
            </div>

            <ScrubbableInput
              label="Mounting Height"
              value={selectedCamera.mountingHeightM}
              min={1.5}
              max={15}
              step={0.1}
              unit=" m"
              precision={1}
              onScrubStart={commitHistory}
              onChange={(val) => updateCamera(selectedCamera.id, { mountingHeightM: val })}
            />

            <ScrubbableInput
              label="Downward Tilt"
              value={selectedCamera.tiltDeg}
              min={0}
              max={85}
              step={1}
              unit="°"
              precision={0}
              onScrubStart={commitHistory}
              onChange={(val) => updateCamera(selectedCamera.id, { tiltDeg: val })}
            />

            <div>
              <ScrubbableInput
                label="Rotation (Azimuth)"
                value={((selectedCamera.rotationDeg % 360) + 360) % 360}
                min={0}
                max={359}
                step={1}
                unit="°"
                precision={0}
                onScrubStart={commitHistory}
                onChange={(val) => updateCamera(selectedCamera.id, { rotationDeg: val })}
              />
              <div className="grid grid-cols-4 gap-1 mt-1.5">
                {[
                  { label: 'N', name: 'Point North (270°)', deg: 270 },
                  { label: 'E', name: 'Point East (0°)', deg: 0 },
                  { label: 'S', name: 'Point South (90°)', deg: 90 },
                  { label: 'W', name: 'Point West (180°)', deg: 180 },
                ].map((dir) => (
                  <Tooltip key={dir.label} label={dir.name} placement="top" className="w-full">
                    <button
                      type="button"
                      onClick={() => updateCamera(selectedCamera.id, { rotationDeg: dir.deg }, true)}
                      aria-label={dir.name}
                      className="w-full h-6 rounded-[6px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-[10px] font-mono-cad text-[color:var(--text-secondary)] cursor-pointer"
                    >
                      {dir.label}
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>
          </section>

          {/* Optics & IR */}
          <section className="space-y-2.5 pt-2.5 border-t border-[color:var(--border-hairline)]">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
              Optics, Sensor & IR
            </div>

            <div>
              <ScrubbableInput
                label="Focal Length"
                value={selectedCamera.focalLengthMm}
                min={minFocal}
                max={maxFocal}
                step={0.1}
                unit=" mm"
                precision={1}
                onScrubStart={commitHistory}
                onChange={(val) => updateCamera(selectedCamera.id, { focalLengthMm: val })}
              />
              <div className="grid grid-cols-4 gap-1 mt-1.5">
                {(selectedCamera.focalMaxMm > 20
                  ? [
                      Number(selectedCamera.focalMinMm.toFixed(1)),
                      12.0,
                      Math.round(selectedCamera.focalMaxMm * 0.4),
                      Math.round(selectedCamera.focalMaxMm * 0.8),
                    ]
                  : [2.8, 3.6, 6.0, 12.0]
                ).map((fl) => (
                  <Tooltip key={fl} label={`Set Focal Length ${fl}mm`} placement="top" className="w-full">
                    <button
                      type="button"
                      onClick={() => updateCamera(selectedCamera.id, { focalLengthMm: fl }, true)}
                      className={`w-full h-6 rounded-[6px] border text-[10px] font-mono-cad cursor-pointer ${
                        Math.abs(selectedCamera.focalLengthMm - fl) < 0.15
                          ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/45'
                          : 'bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] border-[color:var(--border-hairline)] hover:text-[color:var(--text-primary)]'
                      }`}
                    >
                      {fl}mm
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[color:var(--text-muted)] mb-1">
                  Resolution
                </label>
                <select
                  aria-label="Camera Sensor Resolution"
                  value={activeResValue}
                  onChange={(e) => {
                    const [wStr, hStr] = e.target.value.split('x');
                    const w = Number(wStr);
                    const h = Number(hStr);
                    if (w > 0 && h > 0) {
                      updateCamera(selectedCamera.id, { resolutionW: w, resolutionH: h }, true);
                    }
                  }}
                  className="w-full h-7 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[6px] px-1.5 text-[10px] font-mono-cad text-[color:var(--text-primary)]"
                >
                  {!hasExactPreset && (
                    <option value={activeResValue}>
                      {selectedCamera.resolutionW}×{selectedCamera.resolutionH}
                    </option>
                  )}
                  {RESOLUTION_PRESETS.map((p) => (
                    <option key={p.label} value={`${p.w}x${p.h}`}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-[color:var(--text-muted)] mb-1">
                  Sensor (mm)
                </label>
                <div className="h-7 flex items-center bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[6px] px-2 text-[10px] font-mono-cad text-[color:var(--text-secondary)]">
                  {selectedCamera.sensorWidthMm.toFixed(2)}×{selectedCamera.sensorHeightMm.toFixed(2)}
                </div>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="flex items-center gap-1 text-[color:var(--text-secondary)]">
                  <Moon className="w-3 h-3 text-[color:var(--accent-ai)]" />
                  Night Vision IR
                </span>
                <span className="font-mono-cad text-[color:var(--accent-ai)]">
                  {formatDistance(selectedCamera.irRangeM, scale.unit)}
                </span>
              </div>
              <input
                type="range"
                aria-label="Night Vision IR Range"
                min={5}
                max={250}
                step={5}
                value={selectedCamera.irRangeM}
                onPointerDown={() => commitHistory()}
                onChange={(e) =>
                  updateCamera(selectedCamera.id, { irRangeM: Number(e.target.value) })
                }
                className="cad-slider w-full"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-1.5">
                {FOV_COLORS.map((hex) => (
                  <Tooltip key={hex} label={`FOV Cone Color (${hex})`} placement="top">
                    <button
                      type="button"
                      aria-label={`Set FOV tint ${hex}`}
                      onClick={() => updateCamera(selectedCamera.id, { fovColor: hex }, true)}
                      className={`w-4 h-4 rounded-full cursor-pointer ${
                        selectedCamera.fovColor === hex
                          ? 'ring-2 ring-[color:var(--text-primary)] scale-110'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  </Tooltip>
                ))}
              </div>
              <Tooltip
                label={selectedCamera.showDori ? 'Switch to Monochrome Cone' : 'Enable EN 62676-4 DORI Zones'}
                placement="top"
              >
                <button
                  type="button"
                  onClick={() =>
                    updateCamera(selectedCamera.id, { showDori: !selectedCamera.showDori }, true)
                  }
                  className="h-7 flex items-center gap-1 px-2 rounded-[6px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[10px] font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer"
                >
                  {selectedCamera.showDori ? (
                    <>
                      <Eye className="w-3 h-3 text-[#30D158]" /> DORI On
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3 h-3" /> Mono FOV
                    </>
                  )}
                </button>
              </Tooltip>
            </div>

            {cameras.length > 1 && (
              <Tooltip
                label="Apply Optics to All Cameras"
                description="Copy mounting height, tilt, focal length & DORI setting across all cameras"
                placement="top"
                className="w-full"
              >
                <button
                  type="button"
                  onClick={() => {
                    const count = applyOpticsToAll(selectedCamera.id);
                    if (count > 0) {
                      pushToast(
                        `Applied optics (height, tilt, focal & DORI) to ${count} other camera${count > 1 ? 's' : ''}.`,
                        'success'
                      );
                    }
                  }}
                  className="w-full h-7 flex items-center justify-center gap-1.5 rounded-[7px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-[11px] font-medium text-[color:var(--accent-primary)] cursor-pointer glass-spring"
                >
                  <CopyCheck className="w-3.5 h-3.5" />
                  <span>Apply Optics to All ({cameras.length})</span>
                </button>
              </Tooltip>
            )}
          </section>

          {/* Live EN 62676-4 DORI & Storage Telemetry */}
          <section className="space-y-2.5 pt-2.5 border-t border-[color:var(--border-hairline)]">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
                Live DORI (EN 62676-4)
              </span>
              <span className="text-[10px] font-mono-cad text-[color:var(--accent-primary)]">
                {dori.hFovDeg.toFixed(1)}° × {dori.vFovDeg.toFixed(1)}°
              </span>
            </div>

            <VerticalElevationDiagram camera={selectedCamera} dori={dori} />

            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2">
                <div className="text-[10px] text-[color:var(--text-muted)]">Blind Spot</div>
                <div className="font-mono-cad font-semibold text-[#FF9F0A]">
                  {formatDistance(dori.blindSpotDistanceM, scale.unit)}
                </div>
              </div>
              <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2">
                <div className="text-[10px] text-[color:var(--text-muted)]">PPM @ 10m</div>
                <div className="font-mono-cad font-semibold text-[color:var(--text-primary)]">
                  {Math.round(dori.ppmAt10m)} px/m
                </div>
              </div>
              <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2">
                <div className="text-[10px] text-[color:var(--text-muted)]">Optical Center</div>
                <div className="font-mono-cad font-semibold text-[color:var(--accent-ai)]">
                  {dori.centerStrikeM !== null
                    ? formatDistance(dori.centerStrikeM, scale.unit)
                    : 'Horizon'}
                </div>
              </div>
              <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2">
                <div className="text-[10px] text-[color:var(--text-muted)]">Daily Storage</div>
                <div className="font-mono-cad font-semibold text-[#30D158]">
                  {((dori.storage30DaysTb * 1000) / Math.max(1, bomSettings.retentionDays)).toFixed(1)} GB/d
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {doriRows.map((row) => {
                const pct = Math.max(6, Math.min(100, (row.dist / doriMaxBar) * 100));
                return (
                  <div key={row.label} className="space-y-0.5">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[color:var(--text-secondary)]">
                        {row.label}{' '}
                        <span className="text-[9px] text-[color:var(--text-muted)]">
                          ({row.dash})
                        </span>
                      </span>
                      <span className="font-mono-cad font-semibold" style={{ color: row.colorHex }}>
                        {formatDistance(row.dist, scale.unit)}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[color:var(--surface-control)] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, backgroundColor: row.colorHex }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {dori.detectionM > selectedCamera.irRangeM && (
              <div className="flex items-start gap-1.5 text-[10px] bg-[#FF9F0A]/12 border border-[#FF9F0A]/30 rounded-[8px] p-2 text-[#FF9F0A]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Night IR limit <strong className="font-mono-cad">{selectedCamera.irRangeM}m</strong>.
                </span>
              </div>
            )}

            <div className="pt-2 border-t border-[color:var(--border-hairline)] flex items-center justify-between text-[10px] font-mono-cad text-[color:var(--text-muted)]">
              <span>H.265: {dori.bandwidthMbps.toFixed(2)} Mbps</span>
              <span>
                {bomSettings.retentionDays}d: {dori.storage30DaysTb.toFixed(2)} TB
              </span>
            </div>
          </section>
        </div>
      </aside>
    );
  }

  // Selected Wall Inspector
  if (selectedWall) {
    const lengthM =
      Math.hypot(selectedWall.x2 - selectedWall.x1, selectedWall.y2 - selectedWall.y1) /
      scale.pixelsPerMeter;

    return (
      <aside aria-label="Wall Inspector" className={`${panelClass} p-3 space-y-3.5`}>
        <div className="flex items-center justify-between pb-2 border-b border-[color:var(--border-hairline)]">
          <div className="flex items-center gap-2">
            <BrickWall className="w-4 h-4 text-[#FF9F0A]" />
            <span className="text-xs font-semibold text-[color:var(--text-primary)]">
              Wall Segment
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip label="Delete Wall" shortcut="Del" placement="bottom">
              <button
                type="button"
                onClick={deleteSelected}
                aria-label="Delete Wall"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[#FF375F]/15 text-[color:var(--text-secondary)] hover:text-[#FF375F] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip label="Hide Inspector" shortcut="Tab" placement="left">
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label="Close Inspector"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-muted)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-[color:var(--surface-control)] p-2.5 rounded-[8px] border border-[color:var(--border-hairline)]">
              <div className="text-[10px] text-[color:var(--text-muted)]">Wall Length</div>
              <div className="font-mono-cad font-semibold text-[color:var(--accent-primary)]">
                {formatDistance(lengthM, scale.unit)}
              </div>
            </div>
            <div className="bg-[color:var(--surface-control)] p-2.5 rounded-[8px] border border-[color:var(--border-hairline)]">
              <div className="text-[10px] text-[color:var(--text-muted)]">Elevation Area</div>
              <div className="font-mono-cad font-semibold text-[color:var(--text-primary)]">
                {(lengthM * selectedWall.heightM).toFixed(1)} m²
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-[color:var(--text-muted)] mb-1">
              Material
            </label>
            <select
              value={selectedWall.material}
              onChange={(e) => {
                const mat = e.target.value as WallMaterial;
                updateWall(selectedWall.id, { material: mat, blocksFov: mat !== 'glass' }, true);
              }}
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2 text-xs text-[color:var(--text-primary)] capitalize"
            >
              <option value="brick">Brick Masonry</option>
              <option value="concrete">RCC Concrete</option>
              <option value="drywall">Gypsum / Drywall</option>
              <option value="glass">Clear Glass Partition</option>
            </select>
          </div>

          <ScrubbableInput
            label="Wall Height (3D)"
            value={selectedWall.heightM}
            min={1.0}
            max={8.0}
            step={0.2}
            unit=" m"
            precision={1}
            onScrubStart={commitHistory}
            onChange={(val) => updateWall(selectedWall.id, { heightM: val })}
          />

          <div>
            <div className="flex justify-between mb-1">
              <span className="text-[color:var(--text-secondary)]">Wall Thickness</span>
              <span className="font-mono-cad text-[color:var(--accent-primary)]">
                {selectedWall.thicknessM.toFixed(2)} m
              </span>
            </div>
            <input
              type="range"
              min={0.05}
              max={0.8}
              step={0.02}
              value={selectedWall.thicknessM}
              onPointerDown={() => commitHistory()}
              onChange={(e) =>
                updateWall(selectedWall.id, { thicknessM: Number(e.target.value) })
              }
              className="cad-slider w-full"
            />
          </div>

          <label className="flex items-center justify-between p-2.5 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] cursor-pointer">
            <span className="text-[color:var(--text-secondary)]">Blocks Camera FOV</span>
            <input
              type="checkbox"
              checked={selectedWall.blocksFov}
              onChange={(e) =>
                updateWall(selectedWall.id, { blocksFov: e.target.checked }, true)
              }
              className="accent-[color:var(--accent-primary)] w-4 h-4"
            />
          </label>
        </div>
      </aside>
    );
  }

  // Selected NVR Inspector
  if (selectedNvr) {
    return (
      <aside aria-label="NVR Inspector" className={`${panelClass} p-3 space-y-3.5`}>
        <div className="flex items-center justify-between pb-2 border-b border-[color:var(--border-hairline)]">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#BF5AF2]" />
            <span className="text-xs font-semibold text-[color:var(--text-primary)]">
              NVR / PoE Rack
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip label="Delete NVR Rack" shortcut="Del" placement="bottom">
              <button
                type="button"
                onClick={deleteSelected}
                aria-label="Delete NVR Rack"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[#FF375F]/15 text-[color:var(--text-secondary)] hover:text-[#FF375F] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip label="Hide Inspector" shortcut="Tab" placement="left">
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label="Close Inspector"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-muted)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-[10px] font-semibold uppercase text-[color:var(--text-muted)] mb-1">
              Rack Label
            </label>
            <input
              value={selectedNvr.label}
              onFocus={() => commitHistory()}
              onChange={(e) => updateNvrNode(selectedNvr.id, { label: e.target.value })}
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 text-xs text-[color:var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold uppercase text-[color:var(--text-muted)] mb-1">
              Channels
            </label>
            <select
              value={selectedNvr.channels}
              onChange={(e) =>
                updateNvrNode(
                  selectedNvr.id,
                  { channels: Number(e.target.value), poePorts: Number(e.target.value) },
                  true
                )
              }
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2 text-xs text-[color:var(--text-primary)]"
            >
              {NVR_TIERS.map((t) => (
                <option key={t.channels} value={t.channels}>
                  {t.channels} Channels ({formatInr(t.priceInr)})
                </option>
              ))}
            </select>
          </div>
        </div>
      </aside>
    );
  }

  // Selected Cable Route Inspector
  if (selectedCable) {
    const spec = CABLE_TYPES.find((t) => t.id === selectedCable.cableTypeId) ?? CABLE_TYPES[0];
    const cableOverrideKey = `cable:${spec.id}`;
    const cableOverrides = bomSettings.priceOverrides ?? {};
    const isCableRateOverridden = cableOverrides[cableOverrideKey] !== undefined;
    const effectiveRateInr = cableOverrides[cableOverrideKey] ?? spec.pricePerMeterInr;
    const linkedCam = selectedCable.cameraId
      ? cameras.find((c) => c.id === selectedCable.cameraId)
      : undefined;
    const dropM = linkedCam ? linkedCam.mountingHeightM : selectedCable.verticalDropM;
    const calc = calculateCableOrderLengthM(
      selectedCable.points,
      scale.pixelsPerMeter,
      dropM,
      bomSettings.cableSlackPercent
    );

    return (
      <aside aria-label="Cable Inspector" className={`${panelClass} p-3 space-y-3.5`}>
        <div className="flex items-center justify-between pb-2 border-b border-[color:var(--border-hairline)]">
          <div className="flex items-center gap-2">
            <Cable className="w-4 h-4 text-[#BF5AF2]" />
            <span className="text-xs font-semibold text-[color:var(--text-primary)]">
              Cable Run
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip label="Delete Cable Run" shortcut="Del" placement="bottom">
              <button
                type="button"
                onClick={deleteSelected}
                aria-label="Delete Cable Run"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[#FF375F]/15 text-[color:var(--text-secondary)] hover:text-[#FF375F] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
            <Tooltip label="Hide Inspector" shortcut="Tab" placement="left">
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                aria-label="Close Inspector"
                className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-muted)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="block text-[10px] font-semibold uppercase text-[color:var(--text-muted)] mb-1">
              Label
            </label>
            <input
              value={selectedCable.label}
              onFocus={() => commitHistory()}
              onChange={(e) => updateCableRoute(selectedCable.id, { label: e.target.value })}
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 text-xs text-[color:var(--text-primary)]"
            />
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-[color:var(--text-muted)] mb-1">
              Cable Type
            </label>
            <select
              aria-label="Cable Type Specification"
              value={selectedCable.cableTypeId}
              onChange={(e) =>
                updateCableRoute(selectedCable.id, { cableTypeId: e.target.value }, true)
              }
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2 text-xs text-[color:var(--text-primary)]"
            >
              {CABLE_TYPES.map((ct) => (
                <option key={ct.id} value={ct.id}>
                  {ct.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 bg-[color:var(--surface-control)] px-2.5 py-2 rounded-[8px] border border-[color:var(--border-hairline)]">
            <span className="text-[11px] text-[color:var(--text-secondary)]">
              Cable Rate (₹ / m)
            </span>
            <div className="flex items-center gap-1">
              {isCableRateOverridden && (
                <Tooltip label={`Reset Default (₹${spec.pricePerMeterInr}/m)`} placement="top">
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...cableOverrides };
                      delete next[cableOverrideKey];
                      setBomSettings({ priceOverrides: next });
                    }}
                    aria-label="Reset cable rate override"
                    className="p-1 text-[#FF9F0A] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </Tooltip>
              )}
              <input
                type="number"
                aria-label="Cable Rate per Meter (INR)"
                min={0}
                max={10000}
                value={effectiveRateInr}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isFinite(n)) return;
                  setBomSettings({
                    priceOverrides: {
                      ...cableOverrides,
                      [cableOverrideKey]: Math.max(0, Math.min(10000, n)),
                    },
                  });
                }}
                className="w-20 h-7 bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[6px] px-2 text-right font-mono-cad text-xs text-[color:var(--text-primary)]"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between mb-1">
              <span className="text-[color:var(--text-secondary)]">Vertical Drop</span>
              <span className="font-mono-cad text-[color:var(--accent-primary)]">
                {dropM.toFixed(1)} m
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={25}
              step={0.5}
              value={dropM}
              onPointerDown={() => commitHistory()}
              onChange={(e) =>
                updateCableRoute(selectedCable.id, {
                  verticalDropM: Number(e.target.value),
                  cameraId: undefined,
                })
              }
              className="cad-slider w-full"
            />
          </div>

          <div className="bg-[color:var(--surface-control)] p-3 rounded-[8px] border border-[color:var(--border-hairline)] space-y-1.5 font-mono-cad text-[11px]">
            <div className="flex justify-between text-[color:var(--text-secondary)]">
              <span>2D Plan Path</span>
              <span>{calc.horizontalM.toFixed(1)} m</span>
            </div>
            <div className="flex justify-between text-[color:var(--text-secondary)]">
              <span>Vertical Drop</span>
              <span>+{calc.verticalDropM.toFixed(1)} m</span>
            </div>
            <div className="flex justify-between text-[color:var(--text-secondary)]">
              <span>Slack ({bomSettings.cableSlackPercent}%)</span>
              <span>+{(calc.totalWithSlackM - calc.subtotalM).toFixed(1)} m</span>
            </div>
            <div className="flex justify-between text-[color:var(--accent-primary)] font-semibold pt-1 border-t border-[color:var(--border-hairline)]">
              <span>Total Length</span>
              <span>{calc.totalWithSlackM.toFixed(1)} m</span>
            </div>
            <div className="flex justify-between text-[#30D158] font-semibold">
              <span>Est. Cost</span>
              <span>{formatInr(calc.totalWithSlackM * effectiveRateInr)}</span>
            </div>
          </div>

          {(() => {
            const poeAudit = evaluateCableRunCompliance(
              calc.totalWithSlackM,
              linkedCam?.powerWatts ?? 7.5
            );
            const badgeStyle =
              poeAudit.status === 'over-limit'
                ? 'bg-[#FF375F]/15 border-[#FF375F]/40 text-[#FF375F]'
                : poeAudit.status === 'caution'
                ? 'bg-[#FF9F0A]/15 border-[#FF9F0A]/40 text-[#FF9F0A]'
                : 'bg-[#30D158]/12 border-[#30D158]/35 text-[#30D158]';
            return (
              <div className={`p-2.5 rounded-[8px] border space-y-1 text-[11px] font-mono-cad ${badgeStyle}`}>
                <div className="flex items-center justify-between font-semibold">
                  <span>IEEE PoE Channel</span>
                  <span>{poeAudit.label}</span>
                </div>
                <div className="flex items-center justify-between text-[10px] opacity-90">
                  <span>48V PD Delivery: {poeAudit.deliveredVoltageV}V</span>
                  <span>Drop: -{poeAudit.voltageDropV}V</span>
                </div>
              </div>
            );
          })()}
        </div>
      </aside>
    );
  }

  // Default Overview when Inspector is toggled open without active selection
  const totalPoeWatts = cameras.reduce((acc, c) => acc + c.powerWatts, 0);
  const totalCableM = cableRoutes.reduce((acc, cb) => {
    const linkedCam = cb.cameraId ? cameras.find((c) => c.id === cb.cameraId) : undefined;
    const dropM = linkedCam ? linkedCam.mountingHeightM : cb.verticalDropM;
    return (
      acc +
      calculateCableOrderLengthM(
        cb.points,
        scale.pixelsPerMeter,
        dropM,
        bomSettings.cableSlackPercent
      ).totalWithSlackM
    );
  }, 0);
  const totalStorageTb = cameras.reduce(
    (acc, c) =>
      acc +
      calculateCameraDori(
        c,
        bomSettings.retentionDays,
        bomSettings.fps,
        bomSettings.recordingHoursPerDay ?? 24
      ).storage30DaysTb,
    0
  );
  const recommendedNvr =
    NVR_TIERS.find((n) => n.channels >= Math.max(4, cameras.length)) ??
    NVR_TIERS[NVR_TIERS.length - 1];
  const coverage = computeSiteCoverageMetrics(walls, cameras, floorPlan, scale.pixelsPerMeter);
  const healthAudit = computeSiteHealthAudit({
    cameras,
    cableRoutes,
    pixelsPerMeter: scale.pixelsPerMeter,
    cableSlackPercent: bomSettings.cableSlackPercent,
    coveredPct: coverage.coveredPct,
  });
  const coverageColor =
    coverage.coveredPct >= 85
      ? '#30D158'
      : coverage.coveredPct >= 60
      ? '#FF9F0A'
      : '#FF375F';

  return (
    <aside aria-label="Site Overview Inspector" className={`${panelClass} p-3 space-y-3.5`}>
      <div className="flex items-center justify-between pb-2 border-b border-[color:var(--border-hairline)]">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-[color:var(--accent-primary)]" />
          <span className="text-xs font-semibold text-[color:var(--text-primary)]">
            Site Overview
          </span>
        </div>
        <Tooltip label="Hide Inspector" shortcut="Tab" placement="left">
          <button
            type="button"
            onClick={() => setInspectorOpen(false)}
            aria-label="Close Inspector"
            className="w-7 h-7 flex items-center justify-center rounded-[8px] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-muted)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      </div>

      {/* Live Raycasted Site Coverage Meter */}
      <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-3 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 text-[color:var(--text-secondary)]">
            <Radar className="w-3.5 h-3.5" style={{ color: coverageColor }} />
            Room Coverage
          </span>
          <span className="font-mono-cad font-bold" style={{ color: coverageColor }}>
            {coverage.coveredPct}%
          </span>
        </div>
        <div className="h-1.5 w-full rounded-full bg-[color:var(--surface-solid)] overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{ width: `${coverage.coveredPct}%`, backgroundColor: coverageColor }}
          />
        </div>
        <div className="flex justify-between text-[10px] font-mono-cad text-[color:var(--text-muted)]">
          <span>Covered: {coverage.coveredAreaM2} m²</span>
          <span>Zone: {coverage.totalAreaM2} m²</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2.5">
          <div className="text-[10px] text-[color:var(--text-muted)]">Cameras</div>
          <div className="text-lg font-mono-cad font-bold text-[color:var(--text-primary)]">
            {cameras.length}
          </div>
        </div>
        <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2.5">
          <div className="text-[10px] text-[color:var(--text-muted)]">Walls</div>
          <div className="text-lg font-mono-cad font-bold text-[color:var(--text-primary)]">
            {walls.length}
          </div>
        </div>
        <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2.5">
          <div className="flex items-center gap-1 text-[10px] text-[color:var(--text-muted)]">
            <Zap className="w-3 h-3 text-[#FF9F0A]" /> PoE (+20%)
          </div>
          <div className="text-sm font-mono-cad font-semibold text-[#FF9F0A] mt-0.5">
            {(totalPoeWatts * 1.2).toFixed(1)} W
          </div>
        </div>
        <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2.5">
          <div className="flex items-center gap-1 text-[10px] text-[color:var(--text-muted)]">
            <HardDrive className="w-3 h-3 text-[color:var(--accent-ai)]" /> {bomSettings.retentionDays}d
          </div>
          <div className="text-sm font-mono-cad font-semibold text-[color:var(--accent-ai)] mt-0.5">
            {totalStorageTb.toFixed(2)} TB
          </div>
        </div>
      </div>

      <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-3 space-y-2 text-xs">
        <div className="flex justify-between">
          <span className="text-[color:var(--text-secondary)]">Total Cabling</span>
          <span className="font-mono-cad text-[color:var(--text-primary)]">
            {totalCableM.toFixed(1)} m
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-[color:var(--text-secondary)]">Suggested NVR</span>
          <span className="font-mono-cad text-[#30D158]">{recommendedNvr.channels}-Ch 4K</span>
        </div>
      </div>

      <div className="space-y-1.5">
        <Tooltip
          label="Show Blind-Spot Heatmap"
          description="Highlight uncovered dead spots on 2D floor plan"
          placement="left"
          className="w-full"
        >
          <button
            type="button"
            onClick={toggleCoverageHeatmap}
            className={`w-full h-8 flex items-center justify-center gap-1.5 rounded-[8px] border text-xs font-medium cursor-pointer glass-spring ${
              showCoverageHeatmap
                ? 'bg-[#FF375F]/15 text-[#FF375F] border-[#FF375F]/45'
                : 'bg-[color:var(--surface-control)] text-[color:var(--text-primary)] border-[color:var(--border-hairline)] hover:bg-[color:var(--surface-control-hover)]'
            }`}
          >
            <Radar className="w-3.5 h-3.5" />
            <span>{showCoverageHeatmap ? 'Hide Blind-Spot Overlay' : 'Show Blind-Spot Overlay'}</span>
          </button>
        </Tooltip>

        <Tooltip
          label="Auto-Route Cables to NVR"
          description="Connect all unlinked cameras with orthogonal Cat6 runs"
          placement="left"
          className="w-full"
        >
          <button
            type="button"
            onClick={() => {
              const res = autoRouteCablesToNvr();
              pushToast(
                res.addedCount > 0
                  ? `Auto-routed ${res.addedCount} camera cable${res.addedCount > 1 ? 's' : ''} to NVR rack.`
                  : 'All cameras already have cable runs.',
                res.addedCount > 0 ? 'success' : 'info'
              );
            }}
            className="w-full h-8 flex items-center justify-center gap-1.5 rounded-[8px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-xs font-medium text-[#BF5AF2] cursor-pointer glass-spring"
          >
            <Route className="w-3.5 h-3.5" />
            <span>Auto-Route Unlinked Cables</span>
          </button>
        </Tooltip>
      </div>

      {/* Live Engineering Design Audit */}
      <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] p-2.5 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-[color:var(--text-primary)]">
            {healthAudit.criticalCount > 0 || healthAudit.warningCount > 0 ? (
              <ShieldAlert className="w-3.5 h-3.5 text-[#FF9F0A]" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-[#30D158]" />
            )}
            Design Health Audit
          </span>
          <span
            className={`font-mono-cad text-[11px] font-bold ${
              healthAudit.scorePct >= 90
                ? 'text-[#30D158]'
                : healthAudit.scorePct >= 70
                ? 'text-[#FF9F0A]'
                : 'text-[#FF375F]'
            }`}
          >
            {healthAudit.scorePct}/100
          </span>
        </div>

        {healthAudit.findings.length === 0 ? (
          <div className="flex items-center gap-1.5 text-[11px] text-[#30D158]">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>All optics, coverage &amp; IEEE PoE checks pass.</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {healthAudit.findings.slice(0, 4).map((f) => {
              const sevColor =
                f.severity === 'critical'
                  ? 'border-[#FF375F]/40 bg-[#FF375F]/10 text-[#FF375F]'
                  : f.severity === 'warning'
                  ? 'border-[#FF9F0A]/35 bg-[#FF9F0A]/10 text-[#FF9F0A]'
                  : 'border-[color:var(--accent-ai)]/30 bg-[color:var(--accent-ai)]/10 text-[color:var(--accent-ai)]';
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    if (f.fixAction === 'auto-route') {
                      const res = autoRouteCablesToNvr();
                      pushToast(
                        res.addedCount > 0
                          ? `Auto-routed ${res.addedCount} missing cable run(s).`
                          : 'All cameras wired.',
                        'success'
                      );
                    } else if (f.target) {
                      setSelection(f.target);
                    }
                  }}
                  className={`w-full text-left rounded-[6px] border p-2 transition-opacity hover:opacity-90 cursor-pointer ${sevColor}`}
                >
                  <div className="text-[11px] font-semibold leading-tight">{f.title}</div>
                  <div className="text-[10px] opacity-85 mt-0.5 leading-snug text-[color:var(--text-secondary)]">
                    {f.detail}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
