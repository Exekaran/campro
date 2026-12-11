import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Building2,
  Camera,
  Download,
  FileCode2,
  FileDown,
  FilePlus2,
  FileSpreadsheet,
  Keyboard,
  Layers,
  Map as MapIcon,
  Monitor,
  Moon,
  PanelLeft,
  Radar,
  ReceiptIndianRupee,
  Route,
  Scaling,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Warehouse,
} from 'lucide-react';
import { CAMERAS } from '@/data/cameras';
import { generateAutoPlaceCameras } from '@/engine/autoPlace';
import { formatInr } from '@/engine/optics';
import { exportBomCsv } from '@/export/csvExport';
import { exportProjectJson } from '@/export/projectBackup';
import { useAuthStore } from '@/store/useAuthStore';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';

interface PaletteCommand {
  id: string;
  category: 'Mode' | 'Action' | 'Camera Catalog';
  title: string;
  subtitle: string;
  shortcut?: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void | Promise<void>;
}

function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  if (t.includes(q)) return 100 - t.indexOf(q);
  // Ordered subsequence fuzzy match
  let qi = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) qi++;
  }
  return qi === q.length ? 20 : 0;
}

export const CommandPalette: React.FC = () => {
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setShortcutsModalOpen = useUiStore((s) => s.setShortcutsModalOpen);
  const setPermissionsModalOpen = useUiStore((s) => s.setPermissionsModalOpen);
  const toggleZenMode = useUiStore((s) => s.toggleZenMode);
  const toggleCoverageHeatmap = useUiStore((s) => s.toggleCoverageHeatmap);
  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const pushToast = useUiStore((s) => s.pushToast);

  const setActiveMode = useProjectStore((s) => s.setActiveMode);
  const setActiveTool = useProjectStore((s) => s.setActiveTool);
  const setActiveCatalogId = useProjectStore((s) => s.setActiveCatalogId);
  const autoRouteCablesToNvr = useProjectStore((s) => s.autoRouteCablesToNvr);
  const loadDemoWarehouse = useProjectStore((s) => s.loadDemoWarehouse);
  const loadSampleProject = useProjectStore((s) => s.loadSampleProject);
  const resetBlankProject = useProjectStore((s) => s.resetBlankProject);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  const commands = useMemo<PaletteCommand[]>(() => {
    const modeCmds: PaletteCommand[] = [
      {
        id: 'mode-2d',
        category: 'Mode',
        title: 'Switch to 2D Floor Plan',
        subtitle: 'Interactive CAD layout, raycasted DORI & cable routing',
        shortcut: '1',
        keywords: '2d plan floorplan canvas design',
        icon: Layers,
        run: () => setActiveMode('2d'),
      },
      {
        id: 'mode-map',
        category: 'Mode',
        title: 'Switch to Satellite Map',
        subtitle: 'Esri aerial view, Nominatim search & OSM building import',
        shortcut: '2',
        keywords: 'satellite leaflet map gps aerial',
        icon: MapIcon,
        run: () => setActiveMode('map'),
      },
      {
        id: 'mode-3d',
        category: 'Mode',
        title: 'Switch to 3D View',
        subtitle: 'WebGL extrusion, Live 320x180 Camera POV & Night IR',
        shortcut: '3',
        keywords: '3d viewer three webgl pov night ir',
        icon: Box,
        run: () => setActiveMode('3d'),
      },
      {
        id: 'mode-bom',
        category: 'Mode',
        title: 'Switch to BOM & Quote',
        subtitle: 'INR GST quotation, NVR/PoE sizing & unit rate editor',
        shortcut: '4',
        keywords: 'bom boq quote quotation gst invoice',
        icon: ReceiptIndianRupee,
        run: () => setActiveMode('bom'),
      },
    ];

    const actionCmds: PaletteCommand[] = [
      {
        id: 'act-auto-cover',
        category: 'Action',
        title: 'Auto-Cover Room AI',
        subtitle: 'Place optimal corner & entry cameras to eliminate blind spots',
        keywords: 'ai auto cover room blind spots optimal',
        icon: Sparkles,
        run: () => {
          const st = useProjectStore.getState();
          const model = CAMERAS.find((c) => c.id === st.activeCatalogId) ?? CAMERAS[0];
          const res = generateAutoPlaceCameras(
            st.walls,
            st.cameras,
            st.floorPlan,
            st.scale.pixelsPerMeter,
            model
          );
          const count = st.addAutoPlacedCameras(res.placements);
          setActiveMode('2d');
          setActiveTool('select');
          pushToast(
            count > 0
              ? `${count} cameras auto-placed (${res.coverageBeforePct}% → ${res.coverageAfterPct}%).`
              : `Coverage already ${res.coverageBeforePct}% optimal.`,
            count > 0 ? 'success' : 'info'
          );
        },
      },
      {
        id: 'act-calibrate',
        category: 'Action',
        title: 'Calibrate Scale',
        subtitle: 'Click two points of a known distance on floor plan',
        shortcut: 'M',
        keywords: 'calibrate scale meters ruler',
        icon: Scaling,
        run: () => {
          setActiveMode('2d');
          setActiveTool('calibrate');
        },
      },
      {
        id: 'act-import-osm',
        category: 'Action',
        title: 'Import OSM Buildings',
        subtitle: 'Fetch OpenStreetMap building footprints in current Satellite bounds',
        keywords: 'osm overpass import buildings map walls',
        icon: Building2,
        run: () => {
          setActiveMode('map');
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent('drishti:import-osm'));
          }, 180);
        },
      },
      {
        id: 'act-zen',
        category: 'Action',
        title: 'Toggle Zen Sidebars',
        subtitle: 'Hide or restore side panels for full-canvas focus',
        shortcut: 'Tab',
        keywords: 'zen sidebars hide collapse workspace',
        icon: PanelLeft,
        run: () => toggleZenMode(),
      },
      {
        id: 'act-theme-dark',
        category: 'Action',
        title: 'Switch Theme: Apple Pro Studio (Dark)',
        subtitle: 'Apply precision low-glare dark CAD surface theme',
        keywords: 'theme dark studio mode color',
        icon: Moon,
        run: () => {
          setThemeMode('dark');
          pushToast('Switched to Dark theme.', 'info');
        },
      },
      {
        id: 'act-theme-light',
        category: 'Action',
        title: 'Switch Theme: Precision Paper (Light)',
        subtitle: 'Apply crisp architectural daylight theme',
        keywords: 'theme light paper mode daylight',
        icon: Sun,
        run: () => {
          setThemeMode('light');
          pushToast('Switched to Light theme.', 'info');
        },
      },
      {
        id: 'act-theme-system',
        category: 'Action',
        title: 'Switch Theme: Follow OS System',
        subtitle: 'Automatically match operating system Dark / Light mode',
        keywords: 'theme system auto os preference',
        icon: Monitor,
        run: () => {
          setThemeMode('system');
          pushToast('Theme set to System.', 'info');
        },
      },
      {
        id: 'act-export-pdf',
        category: 'Action',
        title: 'Export PDF',
        subtitle: 'Download 3-page branded proposal (Cover, Plan, GST Quotation)',
        keywords: 'export pdf proposal report quote',
        icon: FileDown,
        run: async () => {
          const { exportProjectPdf } = await import('@/export/pdfExport');
          await exportProjectPdf(useProjectStore.getState());
          pushToast('PDF exported successfully.', 'success');
        },
      },
      {
        id: 'act-export-dxf',
        category: 'Action',
        title: 'Export DXF',
        subtitle: 'Download AutoCAD drawing with WALLS, CAMERAS, FOV, CABLES layers',
        keywords: 'export dxf autocad cad layers',
        icon: FileCode2,
        run: async () => {
          const { exportProjectDxf } = await import('@/export/dxfExport');
          exportProjectDxf(useProjectStore.getState());
          pushToast('DXF exported successfully.', 'success');
        },
      },
      {
        id: 'act-demo-warehouse',
        category: 'Action',
        title: 'Load Demo Warehouse',
        subtitle: '24m x 15m bay with concrete walls, interior pillars, NVR & 4 cameras',
        keywords: 'demo warehouse template sample preload',
        icon: Warehouse,
        run: () => {
          loadDemoWarehouse();
          setActiveMode('2d');
          pushToast('Demo Warehouse loaded.', 'success');
          window.setTimeout(() => window.dispatchEvent(new CustomEvent('drishti:fit-plan')), 60);
        },
      },
      {
        id: 'act-demo-showroom',
        category: 'Action',
        title: 'Load Showroom Sample',
        subtitle: '18m x 12m retail showroom with vault & glass entry layout',
        keywords: 'sample showroom template retail preload',
        icon: Building2,
        run: () => {
          loadSampleProject();
          setActiveMode('2d');
          pushToast('Showroom Sample loaded.', 'success');
          window.setTimeout(() => window.dispatchEvent(new CustomEvent('drishti:fit-plan')), 60);
        },
      },
      {
        id: 'act-new-blank-project',
        category: 'Action',
        title: 'New Blank Project',
        subtitle: 'Clear workspace to zero cameras/walls and open Quick-Start card',
        keywords: 'new blank clear reset empty project welcome',
        icon: FilePlus2,
        run: () => {
          resetBlankProject();
          setActiveMode('2d');
          pushToast('Started blank project.', 'info');
          window.setTimeout(() => window.dispatchEvent(new CustomEvent('drishti:fit-plan')), 60);
        },
      },
      {
        id: 'act-draw-room',
        category: 'Action',
        title: 'Draw Room Box (4 Walls)',
        subtitle: 'Click two opposite corners in 2D Plan to create a closed rectangular room',
        shortcut: 'B',
        keywords: 'draw room box perimeter walls rectangle',
        icon: Square,
        run: () => {
          setActiveMode('2d');
          setActiveTool('draw-room');
          pushToast('Click two corners on the canvas to draw a 4-wall room.', 'info');
        },
      },
      {
        id: 'act-auto-route-cables',
        category: 'Action',
        title: 'Auto-Route Cat6 Cables to NVR',
        subtitle: 'Generate orthogonal L-shaped runs from unlinked cameras to nearest NVR rack',
        keywords: 'auto route cable cat6 nvr wiring connect',
        icon: Route,
        run: () => {
          const { addedCount } = autoRouteCablesToNvr();
          setActiveMode('2d');
          pushToast(
            addedCount > 0
              ? `Auto-routed ${addedCount} Cat6 cable run${addedCount === 1 ? '' : 's'} to NVR.`
              : 'No unlinked cameras left to route (all cameras already wired).',
            addedCount > 0 ? 'success' : 'info'
          );
        },
      },
      {
        id: 'act-toggle-heatmap',
        category: 'Action',
        title: 'Toggle Blind-Spot Coverage Heatmap',
        subtitle: 'Highlight unmonitored interior dead zones on the 2D Floor Plan canvas',
        keywords: 'coverage heatmap blind spot dead zone gaps audit',
        icon: Radar,
        run: () => {
          toggleCoverageHeatmap();
          setActiveMode('2d');
          pushToast('Toggled blind-spot heatmap overlay.', 'info');
        },
      },
      {
        id: 'act-export-csv',
        category: 'Action',
        title: 'Export BOQ Spreadsheet (.csv)',
        subtitle: 'Download itemized Excel CSV bill of materials and camera schedule',
        keywords: 'export csv excel spreadsheet boq bom table',
        icon: FileSpreadsheet,
        run: () => {
          exportBomCsv(useProjectStore.getState());
          pushToast('BOQ Spreadsheet (.csv) downloaded.', 'success');
        },
      },
      {
        id: 'act-shortcuts-help',
        category: 'Action',
        title: 'Show Keyboard Shortcuts',
        subtitle: 'Open full quick-reference modal for CAD tools, navigation & aiming keys',
        shortcut: '?',
        keywords: 'shortcuts keyboard help keys hotkey reference',
        icon: Keyboard,
        run: () => setShortcutsModalOpen(true),
      },
      {
        id: 'act-app-permissions',
        category: 'Action',
        title: 'Manage App Permissions (GPS & Storage)',
        subtitle: 'Allow Location GPS, Offline Persistent Storage & Clipboard permissions',
        keywords: 'permissions allow location gps storage browser setup',
        icon: ShieldCheck,
        run: () => setPermissionsModalOpen(true),
      },
      {
        id: 'act-export-json',
        category: 'Action',
        title: 'Export Project (.json)',
        subtitle: 'Download editable project backup (signed-in accounts only)',
        keywords: 'export json backup save project file',
        icon: Download,
        run: () => {
          if (useAuthStore.getState().session?.mode === 'guest') {
            pushToast('Guest workspaces cannot save project files. Sign in to save safely.', 'warning');
            return;
          }
          exportProjectJson(useProjectStore.getState());
          pushToast('Project backup (.json) exported.', 'success');
        },
      },
    ];

    const camCmds: PaletteCommand[] = CAMERAS.map((cam) => ({
      id: `cam-${cam.id}`,
      category: 'Camera Catalog',
      title: `${cam.brand} ${cam.model}`,
      subtitle: `${cam.name} • ${cam.type} • ${cam.focalMinMm}-${cam.focalMaxMm}mm • IR ${cam.irRangeM}m • ${formatInr(cam.priceINR)}`,
      keywords: `${cam.brand} ${cam.model} ${cam.name} ${cam.type} ${cam.tags.join(' ')}`,
      icon: Camera,
      run: () => {
        setActiveCatalogId(cam.id);
        setActiveMode('2d');
        setActiveTool('add-camera');
        pushToast(`Armed ${cam.brand} ${cam.model} — click canvas to place.`, 'info');
      },
    }));

    return [...actionCmds, ...modeCmds, ...camCmds];
  }, [
    setActiveMode,
    setActiveTool,
    setActiveCatalogId,
    toggleZenMode,
    setShortcutsModalOpen,
    setPermissionsModalOpen,
    toggleCoverageHeatmap,
    autoRouteCablesToNvr,
    setThemeMode,
    loadDemoWarehouse,
    loadSampleProject,
    resetBlankProject,
    pushToast,
  ]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return commands.slice(0, 18);
    return commands
      .map((cmd) => ({
        cmd,
        score: Math.max(
          fuzzyScore(cmd.title, q) * 1.4,
          fuzzyScore(`${cmd.title} ${cmd.subtitle} ${cmd.keywords}`, q)
        ),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 20)
      .map((r) => r.cmd);
  }, [commands, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-idx="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!open) return null;

  const executeItem = (item?: PaletteCommand) => {
    if (!item) return;
    setOpen(false);
    void item.run();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      className="fixed inset-0 z-[50] bg-black/45 backdrop-blur-sm animate-backdrop-fade flex items-start justify-center pt-[12vh] px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-xl glass-panel animate-palette-in overflow-hidden">
        <div className="flex items-center gap-2.5 px-3.5 h-12 border-b border-[color:var(--border-hairline)]">
          <Search className="w-4 h-4 text-[color:var(--accent-primary)] shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => (results.length > 0 ? (i + 1) % results.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) =>
                  results.length > 0 ? (i - 1 + results.length) % results.length : 0
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                executeItem(results[activeIndex]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
              }
            }}
            placeholder="Search cameras, tools, modes, or exports..."
            className="flex-1 bg-transparent text-sm text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)]"
          />
          <kbd className="px-1.5 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[10px] font-mono-cad text-[color:var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[54vh] overflow-y-auto p-1.5 space-y-0.5">
          {results.map((item, idx) => {
            const Icon = item.icon;
            const active = idx === activeIndex;
            return (
              <button
                key={item.id}
                type="button"
                data-palette-idx={idx}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => executeItem(item)}
                className={`w-full text-left flex items-center justify-between gap-3 px-3 py-2 rounded-[8px] cursor-pointer glass-spring ${
                  active
                    ? 'bg-[color:var(--accent-tint)] text-[color:var(--text-primary)]'
                    : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-control-hover)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0 border ${
                      active
                        ? 'bg-[color:var(--accent-primary)] text-white border-transparent'
                        : 'bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] border-[color:var(--border-hairline)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[color:var(--text-primary)] truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-[color:var(--text-muted)] truncate">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[color:var(--text-muted)]">
                    {item.category}
                  </span>
                  {item.shortcut && (
                    <kbd className="px-1.5 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-strong)] font-mono-cad text-[10px] text-[color:var(--text-primary)]">
                      {item.shortcut}
                    </kbd>
                  )}
                </div>
              </button>
            );
          })}

          {results.length === 0 && (
            <div className="py-8 text-center text-xs text-[color:var(--text-muted)]">
              No matching commands or camera models.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
