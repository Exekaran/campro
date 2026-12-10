import React, { useMemo, useRef, useState } from 'react';
import {
  BrickWall,
  Cable,
  Camera,
  ChevronRight,
  Disc,
  ImagePlus,
  MousePointer2,
  Radar,
  RotateCcw,
  Route,
  Ruler,
  Scaling,
  Search,
  Server,
  Sparkles,
  Square,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { IconButtonWithTooltip } from '@/components/ui/IconButtonWithTooltip';
import { Tooltip } from '@/components/ui/Tooltip';
import { CABLE_TYPES, CAMERAS } from '@/data/cameras';
import { generateAutoPlaceCameras } from '@/engine/autoPlace';
import {
  FLOORPLAN_ACCEPT,
  isAutoCadFileName,
  isImageFileName,
  renderDxfFloorPlan,
} from '@/engine/dxfLoader';
import { formatInr } from '@/engine/optics';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';
import type { CadTool, CameraType, WallMaterial } from '@/types/project';

const BRAND_FILTERS = [
  'All',
  'Prama',
  'Hikvision',
  'CP Plus',
  'Dahua',
  'Honeywell',
  'TP-Link VIGI',
  'Tiandy',
] as const;
const TYPE_FILTERS: Array<'All' | CameraType> = ['All', 'Bullet', 'Dome', 'PTZ'];
type MpFilter = 'All' | '2MP' | '4MP+' | '8MP';
type CatalogSort = 'default' | 'price-asc' | 'price-desc';

const TYPE_ICON: Record<CameraType, React.ComponentType<{ className?: string }>> = {
  Bullet: Video,
  Dome: Disc,
  PTZ: Radar,
};

function formatMpTag(w: number, h: number): string {
  const mp = Math.round((w * h) / 1_000_000);
  if (mp >= 8) return '8MP 4K';
  return `${Math.max(2, mp)}MP`;
}

export const LeftSidebar: React.FC = () => {
  const activeTool = useProjectStore((s) => s.activeTool);
  const setActiveTool = useProjectStore((s) => s.setActiveTool);
  const setActiveMode = useProjectStore((s) => s.setActiveMode);
  const activeCatalogId = useProjectStore((s) => s.activeCatalogId);
  const setActiveCatalogId = useProjectStore((s) => s.setActiveCatalogId);
  const activeCableTypeId = useProjectStore((s) => s.activeCableTypeId);
  const setActiveCableTypeId = useProjectStore((s) => s.setActiveCableTypeId);
  const floorPlan = useProjectStore((s) => s.floorPlan);
  const setFloorPlan = useProjectStore((s) => s.setFloorPlan);
  const clearFloorPlan = useProjectStore((s) => s.clearFloorPlan);
  const measurements = useProjectStore((s) => s.measurements);
  const clearMeasurements = useProjectStore((s) => s.clearMeasurements);
  const walls = useProjectStore((s) => s.walls);
  const cameras = useProjectStore((s) => s.cameras);
  const scale = useProjectStore((s) => s.scale);
  const bomSettings = useProjectStore((s) => s.bomSettings);
  const setBomSettings = useProjectStore((s) => s.setBomSettings);
  const importWalls = useProjectStore((s) => s.importWalls);
  const setPixelsPerMeter = useProjectStore((s) => s.setPixelsPerMeter);
  const addAutoPlacedCameras = useProjectStore((s) => s.addAutoPlacedCameras);
  const autoRouteCablesToNvr = useProjectStore((s) => s.autoRouteCablesToNvr);

  const catalogOpen = useUiStore((s) => s.catalogOpen);
  const toggleCatalogOpen = useUiStore((s) => s.toggleCatalogOpen);
  const activeWallMaterial = useUiStore((s) => s.activeWallMaterial);
  const setActiveWallMaterial = useUiStore((s) => s.setActiveWallMaterial);
  const pushToast = useUiStore((s) => s.pushToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBrand, setSelectedBrand] = useState<(typeof BRAND_FILTERS)[number]>('All');
  const [selectedType, setSelectedType] = useState<'All' | CameraType>('All');
  const [selectedMp, setSelectedMp] = useState<MpFilter>('All');
  const [stqcOnly, setStqcOnly] = useState(false);
  const [sortBy, setSortBy] = useState<CatalogSort>('default');
  const [loadingPdf, setLoadingPdf] = useState(false);

  const handleFloorPlanFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
    const isCad = isAutoCadFileName(file.name);

    if (isCad) {
      setLoadingPdf(true);
      try {
        const rendered = await renderDxfFloorPlan(file);
        setPixelsPerMeter(rendered.pixelsPerMeter);
        setFloorPlan({
          imageUrl: rendered.imageUrl,
          fileName: file.name,
          sourceType: 'image',
          width: rendered.width,
          height: rendered.height,
          opacity: 0.78,
          offsetX: rendered.offsetX,
          offsetY: rendered.offsetY,
        });
        const importedCount = importWalls(rendered.walls, false);
        setActiveMode('2d');
        setActiveTool('select');
        pushToast(
          `AutoCAD "${file.name}" loaded (${importedCount} walls, 1m = ${rendered.pixelsPerMeter}px).`,
          'success'
        );
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('drishti:fit-plan')), 60);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.startsWith('BINARY_DWG:')) {
          pushToast(msg.replace('BINARY_DWG:', '').trim(), 'warning');
        } else {
          pushToast(
            `Failed to parse CAD file "${file.name}". Export as ASCII DXF (.dxf) or HPGL (.plt) and retry.`,
            'warning'
          );
        }
      } finally {
        setLoadingPdf(false);
      }
      return;
    }

    if (isPdf) {
      setLoadingPdf(true);
      try {
        const { renderPdfFloorPlan } = await import('@/engine/pdfLoader');
        const rendered = await renderPdfFloorPlan(file, 1);
        setFloorPlan({
          imageUrl: rendered.imageUrl,
          fileName: file.name,
          sourceType: 'pdf',
          width: rendered.width,
          height: rendered.height,
          opacity: 0.72,
          offsetX: 60,
          offsetY: 60,
          pdfPage: rendered.page,
          pdfTotalPages: rendered.totalPages,
        });
        setActiveMode('2d');
        setActiveTool('select');
        pushToast(`PDF floor plan "${file.name}" loaded.`, 'success');
      } catch {
        pushToast(`Failed to render PDF "${file.name}". Check file format or encryption.`, 'warning');
      } finally {
        setLoadingPdf(false);
      }
      return;
    }

    if (!isImageFileName(file.name, file.type)) {
      pushToast(
        `Unsupported file "${file.name}". Use PDF, AutoCAD (.dxf/.plt/.dwg/.dwt/.dws/.dxb/.dwf/.dwfx/.sv$/.bak), PNG, JPG, WebP, or SVG.`,
        'warning'
      );
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => pushToast(`Failed to read image "${file.name}".`, 'warning');
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onerror = () => pushToast(`Unsupported or corrupt image "${file.name}".`, 'warning');
      img.onload = () => {
        setFloorPlan({
          imageUrl: dataUrl,
          fileName: file.name,
          sourceType: 'image',
          width: img.naturalWidth,
          height: img.naturalHeight,
          opacity: 0.7,
          offsetX: 60,
          offsetY: 60,
        });
        setActiveMode('2d');
        setActiveTool('select');
        pushToast(`Floor plan "${file.name}" uploaded.`, 'success');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleAutoPlaceAi = () => {
    const activeModel = CAMERAS.find((c) => c.id === activeCatalogId) ?? CAMERAS[0];
    const result = generateAutoPlaceCameras(
      walls,
      cameras,
      floorPlan,
      scale.pixelsPerMeter,
      activeModel
    );
    const placedCount = addAutoPlacedCameras(result.placements);
    setActiveMode('2d');
    setActiveTool('select');
    pushToast(
      placedCount > 0
        ? `${placedCount} cameras auto-placed (${result.coverageBeforePct}% → ${result.coverageAfterPct}%).`
        : `Coverage already ${result.coverageBeforePct}% optimal.`,
      placedCount > 0 ? 'success' : 'info'
    );
  };

  const handleAutoRouteCables = () => {
    const res = autoRouteCablesToNvr();
    setActiveMode('2d');
    if (res.addedCount > 0) {
      pushToast(`Auto-routed ${res.addedCount} camera cable${res.addedCount > 1 ? 's' : ''} to NVR rack.`, 'success');
    } else if (cameras.length === 0) {
      pushToast('Place cameras first before auto-routing cables.', 'info');
    } else {
      pushToast('All cameras already have cable runs to an NVR.', 'info');
    }
  };

  const tools: {
    id: CadTool;
    label: string;
    shortcut?: string;
    description?: string;
    icon: React.ComponentType<{ className?: string }>;
    action?: () => void;
  }[] = [
    { id: 'select', label: 'Select / Move', shortcut: 'V', description: 'Select, drag, rotate & inspect', icon: MousePointer2 },
    { id: 'add-camera', label: 'Place Camera', shortcut: 'C', description: 'Click plan to place active model', icon: Camera },
    { id: 'draw-wall', label: 'Draw Wall', shortcut: 'W', description: 'Click start & end points', icon: BrickWall },
    { id: 'draw-room', label: 'Draw Room Box', shortcut: 'B', description: 'Draw 4-wall room in 2 clicks', icon: Square },
    { id: 'draw-cable', label: 'Draw Cable', shortcut: 'L', description: 'Route Cat6 cable to NVR rack', icon: Cable },
    { id: 'calibrate', label: 'Calibrate Scale', shortcut: 'M', description: 'Set px/m from known length', icon: Scaling },
    { id: 'add-nvr', label: 'Add NVR Rack', shortcut: 'N', description: 'Place NVR / PoE switch node', icon: Server },
    { id: 'measure', label: 'Measure Distance', description: 'Measure span on plan', icon: Ruler },
    {
      id: 'upload-plan',
      label: loadingPdf ? 'Loading Plan...' : 'Upload Floor Plan',
      shortcut: 'U',
      description: 'Import PDF, AutoCAD (.dxf, .plt, .hpgl, .dwg, .dwt, .dws, .dxb, .dwf, .sv$, .bak), PNG, JPG, WebP, or SVG',
      icon: ImagePlus,
      action: () => fileInputRef.current?.click(),
    },
  ];

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = CAMERAS.filter((cam) => {
      if (selectedBrand !== 'All' && cam.brand !== selectedBrand) return false;
      if (selectedType !== 'All' && cam.type !== selectedType) return false;
      const mp = Math.round((cam.resolutionW * cam.resolutionH) / 1_000_000);
      if (selectedMp === '2MP' && mp > 3) return false;
      if (selectedMp === '4MP+' && (mp < 4 || mp >= 8)) return false;
      if (selectedMp === '8MP' && mp < 8) return false;
      if (stqcOnly && !cam.tags.includes('stqc')) return false;
      if (!q) return true;
      const mpStr = formatMpTag(cam.resolutionW, cam.resolutionH).toLowerCase();
      return (
        cam.name.toLowerCase().includes(q) ||
        cam.model.toLowerCase().includes(q) ||
        cam.brand.toLowerCase().includes(q) ||
        cam.type.toLowerCase().includes(q) ||
        mpStr.includes(q) ||
        cam.tags.some((t) => t.includes(q))
      );
    });
    if (sortBy === 'price-asc') return [...list].sort((a, b) => a.priceINR - b.priceINR);
    if (sortBy === 'price-desc') return [...list].sort((a, b) => b.priceINR - a.priceINR);
    return list;
  }, [searchQuery, selectedBrand, selectedType, selectedMp, stqcOnly, sortBy]);

  return (
    <div className="pointer-events-none fixed top-[64px] left-[10px] bottom-[10px] z-[20] flex items-start gap-2 select-none">
      <input
        id="drishti-floorplan-input"
        ref={fileInputRef}
        type="file"
        accept={FLOORPLAN_ACCEPT}
        onChange={handleFloorPlanFile}
        className="hidden"
      />

      {/* Fixed 48px Floating Tool Rail */}
      <aside
        aria-label="CAD Tool Rail"
        className="pointer-events-auto glass-panel w-[48px] py-2 flex flex-col items-center gap-1.5 max-h-full overflow-y-auto overscroll-contain"
      >
        {tools.map((t) => {
          const Icon = t.icon;
          const isActive = activeTool === t.id;
          return (
            <IconButtonWithTooltip
              key={t.id}
              label={t.label}
              shortcut={t.shortcut}
              description={t.description}
              active={isActive}
              placement="right"
              size="md"
              onClick={() => {
                if (t.action) {
                  t.action();
                  return;
                }
                setActiveMode('2d');
                setActiveTool(t.id);
              }}
            >
              <Icon className="w-4 h-4" />
            </IconButtonWithTooltip>
          );
        })}

        <div className="w-6 h-px bg-[color:var(--border-hairline)] my-0.5 shrink-0" />

        <IconButtonWithTooltip
          label="Auto-Cover Room AI"
          description="Place optimal cameras to fill blind spots"
          placement="right"
          size="md"
          onClick={handleAutoPlaceAi}
          className="!border-[color:var(--accent-ai)]/40 hover:!border-[color:var(--accent-ai)]"
        >
          <Sparkles className="w-4 h-4 text-[color:var(--accent-ai)]" />
        </IconButtonWithTooltip>

        <IconButtonWithTooltip
          label="Auto-Route Cables to NVR"
          description="Connect all unlinked cameras with Cat6 runs"
          placement="right"
          size="md"
          onClick={handleAutoRouteCables}
          className="!border-[#BF5AF2]/45 hover:!border-[#BF5AF2]"
        >
          <Route className="w-4 h-4 text-[#BF5AF2]" />
        </IconButtonWithTooltip>

        <IconButtonWithTooltip
          label={catalogOpen ? 'Hide Camera Catalog' : 'Open Camera Catalog'}
          description="Browse 43+ Prama India, Hikvision, CP Plus, Dahua, Honeywell & more"
          active={catalogOpen}
          placement="right"
          size="md"
          onClick={toggleCatalogOpen}
        >
          <ChevronRight
            className={`w-4 h-4 glass-spring ${catalogOpen ? 'rotate-180' : ''}`}
          />
        </IconButtonWithTooltip>
      </aside>

      {/* Collapsible 236px Camera Catalog & Tool Context Drawer */}
      {catalogOpen && (
        <aside
          aria-label="Camera Catalog Drawer"
          className="pointer-events-auto glass-panel animate-panel-left w-[236px] h-full flex flex-col overflow-hidden"
        >
          {/* Contextual Tool Settings Header */}
          <div className="p-2.5 border-b border-[color:var(--border-hairline)] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[color:var(--text-secondary)]">
                Camera Library
              </span>
              <span className="text-[10px] font-mono-cad text-[color:var(--accent-primary)]">
                {filteredCatalog.length}/{CAMERAS.length}
              </span>
            </div>

            {(activeTool === 'draw-wall' || activeTool === 'draw-room') && (
              <div className="p-2 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)] mb-1">
                  Wall Material
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(['brick', 'concrete', 'drywall', 'glass'] as WallMaterial[]).map((mat) => (
                    <button
                      key={mat}
                      type="button"
                      onClick={() => setActiveWallMaterial(mat)}
                      className={`h-6 rounded-[6px] text-[10px] capitalize font-medium border cursor-pointer glass-spring ${
                        activeWallMaterial === mat
                          ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/45'
                          : 'bg-[color:var(--surface-solid)] text-[color:var(--text-secondary)] border-[color:var(--border-hairline)] hover:text-[color:var(--text-primary)]'
                      }`}
                    >
                      {mat}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeTool === 'draw-cable' && (() => {
              const activeSpec =
                CABLE_TYPES.find((c) => c.id === activeCableTypeId) ?? CABLE_TYPES[0];
              const overrideKey = `cable:${activeSpec.id}`;
              const overrides = bomSettings.priceOverrides ?? {};
              const isOverridden = overrides[overrideKey] !== undefined;
              const currentRate = overrides[overrideKey] ?? activeSpec.pricePerMeterInr;
              return (
                <div className="p-2 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] space-y-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)] mb-1">
                      Cable Spec
                    </div>
                    <select
                      aria-label="Active Cable Specification"
                      value={activeCableTypeId}
                      onChange={(e) => setActiveCableTypeId(e.target.value)}
                      className="w-full h-7 bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[6px] px-2 text-[11px] text-[color:var(--text-primary)]"
                    >
                      {CABLE_TYPES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.shortName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[color:var(--text-secondary)]">
                      Rate (₹ / m)
                    </span>
                    <div className="flex items-center gap-1">
                      {isOverridden && (
                        <Tooltip label={`Reset Default (₹${activeSpec.pricePerMeterInr}/m)`} placement="top">
                          <button
                            type="button"
                            onClick={() => {
                              const next = { ...overrides };
                              delete next[overrideKey];
                              setBomSettings({ priceOverrides: next });
                            }}
                            aria-label="Reset cable rate"
                            className="p-1 text-[#FF9F0A] cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </Tooltip>
                      )}
                      <input
                        type="number"
                        aria-label="Editable cable rate per meter"
                        min={0}
                        max={10000}
                        value={currentRate}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (!Number.isFinite(n)) return;
                          setBomSettings({
                            priceOverrides: {
                              ...overrides,
                              [overrideKey]: Math.max(0, Math.min(10000, n)),
                            },
                          });
                        }}
                        className="w-16 h-6 bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[5px] px-1.5 text-right text-[11px] font-mono-cad text-[color:var(--text-primary)]"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            {activeTool === 'measure' && measurements.length > 0 && (
              <button
                type="button"
                onClick={clearMeasurements}
                className="w-full h-7 flex items-center justify-center gap-1.5 rounded-[8px] text-[11px] font-medium bg-[#FF375F]/15 text-[#FF375F] border border-[#FF375F]/30 hover:bg-[#FF375F]/20 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                Clear {measurements.length} Measure{measurements.length > 1 ? 's' : ''}
              </button>
            )}

            {floorPlan.imageUrl && (
              <div className="p-2 rounded-[8px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10px] text-[color:var(--text-primary)] truncate font-medium">
                    {floorPlan.sourceType === 'pdf' ? 'PDF' : 'Plan'}:{' '}
                    {floorPlan.fileName ?? 'Floor Plan'}
                  </span>
                  <Tooltip label="Remove Floor Plan" placement="top">
                    <button
                      type="button"
                      onClick={clearFloorPlan}
                      aria-label="Remove Floor Plan"
                      className="text-[color:var(--text-muted)] hover:text-[#FF375F] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </Tooltip>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-[color:var(--text-secondary)] shrink-0">
                    Opacity
                  </span>
                  <input
                    type="range"
                    aria-label="Floor plan overlay opacity"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={floorPlan.opacity}
                    onChange={(e) => setFloorPlan({ opacity: Number(e.target.value) }, false)}
                    className="cad-slider w-full"
                  />
                  <span className="text-[10px] font-mono-cad text-[color:var(--text-secondary)] w-8 text-right">
                    {Math.round(floorPlan.opacity * 100)}%
                  </span>
                </div>
              </div>
            )}

            {/* Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[color:var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Prama, Hikvision, CP Plus..."
                className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] pl-8 pr-7 text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:border-[color:var(--accent-primary)]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Brand & Type Filter Chips */}
            <div className="flex flex-wrap gap-1">
              {BRAND_FILTERS.map((brand) => (
                <button
                  key={brand}
                  type="button"
                  onClick={() => setSelectedBrand(brand)}
                  className={`h-5 px-1.5 rounded-full text-[10px] font-medium border cursor-pointer glass-spring ${
                    selectedBrand === brand
                      ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/45'
                      : 'bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] border-[color:var(--border-hairline)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  {brand}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-4 gap-1">
              {TYPE_FILTERS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setSelectedType(t)}
                  className={`h-6 rounded-[6px] text-[10px] font-medium border cursor-pointer glass-spring ${
                    selectedType === t
                      ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/45'
                      : 'bg-[color:var(--surface-control)] text-[color:var(--text-muted)] border-[color:var(--border-hairline)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <div className="grid grid-cols-4 gap-1 flex-1">
                {(['All', '2MP', '4MP+', '8MP'] as MpFilter[]).map((mpOpt) => (
                  <button
                    key={mpOpt}
                    type="button"
                    onClick={() => setSelectedMp(mpOpt)}
                    className={`h-5 rounded-[5px] text-[9px] font-mono-cad font-medium border cursor-pointer glass-spring ${
                      selectedMp === mpOpt
                        ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/45'
                        : 'bg-[color:var(--surface-solid)] text-[color:var(--text-muted)] border-[color:var(--border-hairline)] hover:text-[color:var(--text-primary)]'
                    }`}
                  >
                    {mpOpt}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-pressed={stqcOnly}
                title="Filter MeitY STQC Certified CCTV Models"
                onClick={() => setStqcOnly((v) => !v)}
                className={`h-5 px-1.5 rounded-[5px] text-[9px] font-mono-cad font-semibold border cursor-pointer glass-spring shrink-0 ${
                  stqcOnly
                    ? 'bg-[#30D158]/18 text-[#30D158] border-[#30D158]/50'
                    : 'bg-[color:var(--surface-solid)] text-[color:var(--text-muted)] border-[color:var(--border-hairline)] hover:text-[color:var(--text-primary)]'
                }`}
              >
                STQC
              </button>
              <select
                aria-label="Sort cameras by price"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as CatalogSort)}
                className="h-5 px-1 rounded-[5px] bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] text-[9px] font-mono-cad text-[color:var(--text-secondary)] cursor-pointer"
              >
                <option value="default">Sort</option>
                <option value="price-asc">₹ Low</option>
                <option value="price-desc">₹ High</option>
              </select>
            </div>
          </div>

          {/* Scrollable Camera Catalog Cards */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-2 space-y-1.5">
            {filteredCatalog.map((item) => {
              const Icon = TYPE_ICON[item.type];
              const isSelected = activeCatalogId === item.id;
              const focalLabel =
                item.focalMinMm === item.focalMaxMm
                  ? `${item.focalMinMm}mm`
                  : `${item.focalMinMm}-${item.focalMaxMm}mm`;

              return (
                <div
                  key={item.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/cctv-catalog-id', item.id);
                    e.dataTransfer.effectAllowed = 'copy';
                    setActiveCatalogId(item.id);
                  }}
                  onClick={() => {
                    setActiveCatalogId(item.id);
                    setActiveMode('2d');
                    setActiveTool('add-camera');
                  }}
                  title="Click to arm Place Camera, or drag directly onto canvas"
                  className={`rounded-[10px] p-2 border cursor-pointer active:scale-[0.98] glass-spring ${
                    isSelected
                      ? 'bg-[color:var(--accent-tint)] border-[color:var(--accent-primary)]/50'
                      : 'bg-[color:var(--surface-control)] border-[color:var(--border-hairline)] hover:bg-[color:var(--surface-control-hover)] hover:border-[color:var(--border-strong)]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className="w-6 h-6 rounded-[6px] flex items-center justify-center shrink-0 border border-[color:var(--border-hairline)]"
                      style={{
                        backgroundColor: `${item.defaultColor}22`,
                        color: item.defaultColor,
                      }}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-[color:var(--text-primary)] truncate">
                        {item.name}
                      </div>
                      <div className="text-[10px] font-mono-cad text-[color:var(--text-muted)] truncate">
                        {item.model}
                      </div>
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-cad">
                    <div className="flex items-center gap-1 text-[color:var(--text-secondary)]">
                      <span className="px-1 py-0.5 rounded bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] text-[color:var(--text-primary)]">
                        {formatMpTag(item.resolutionW, item.resolutionH)}
                      </span>
                      <span>{focalLabel}</span>
                      <span>• {item.irRangeM}m</span>
                    </div>
                    <span className="font-semibold text-[#30D158]">{formatInr(item.priceINR)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[9px] font-mono-cad text-[color:var(--text-muted)]">
                    <span className="flex items-center gap-1">
                      <span>{item.ipRating}</span>
                      {item.brand === 'Prama' && (
                        <span className="px-1 rounded bg-[#FF9F0A]/15 text-[#FF9F0A] border border-[#FF9F0A]/30">
                          India
                        </span>
                      )}
                      {item.tags.includes('stqc') && (
                        <span className="px-1 rounded bg-[#30D158]/15 text-[#30D158] border border-[#30D158]/35 font-semibold">
                          STQC
                        </span>
                      )}
                    </span>
                    <span>PoE {item.powerWatts.toFixed(1)}W • IR {item.irRangeM}m</span>
                  </div>
                </div>
              );
            })}

            {filteredCatalog.length === 0 && (
              <div className="text-center py-8 text-xs text-[color:var(--text-muted)]">
                No matching cameras found.
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
