import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Box,
  Camera,
  Check,
  Command,
  Download,
  FileCode2,
  FileDown,
  FilePlus2,
  HelpCircle,
  Layers,
  LogOut,
  Map as MapIcon,
  Monitor,
  Moon,
  PanelLeft,
  PanelRight,
  Pencil,
  ReceiptIndianRupee,
  Redo2,
  ShieldCheck,
  Sparkles,
  Sun,
  Tag,
  Undo2,
  Upload,
  UserCheck,
  UserRound,
} from 'lucide-react';
import { IconButtonWithTooltip } from '@/components/ui/IconButtonWithTooltip';
import { SegmentedControl, type SegmentOption } from '@/components/ui/SegmentedControl';
import { Tooltip } from '@/components/ui/Tooltip';
import { exportProjectJson, parseProjectBackupJson } from '@/export/projectBackup';
import { useAuthStore } from '@/store/useAuthStore';
import { useProjectStore } from '@/store/useProjectStore';
import { type ThemeMode, useUiStore } from '@/store/useUiStore';
import type { WorkspaceMode } from '@/types/project';

const MODE_OPTIONS: SegmentOption<WorkspaceMode>[] = [
  { id: '2d', label: '2D Plan', icon: Layers, title: '2D Floor Plan View (1)' },
  { id: 'map', label: 'Satellite', icon: MapIcon, title: 'Satellite Map View (2)' },
  { id: '3d', label: '3D View', icon: Box, title: '3D Site Viewer (3)' },
  { id: 'bom', label: 'BOM & Quote', icon: ReceiptIndianRupee, title: 'BOM & GST Quotation (4)' },
];

const THEME_OPTIONS: Array<{
  id: ThemeMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dark', label: 'Dark Theme', icon: Moon },
  { id: 'light', label: 'Light Theme', icon: Sun },
  { id: 'system', label: 'System Theme', icon: Monitor },
];

export const TopToolbar: React.FC = () => {
  const projectName = useProjectStore((s) => s.projectName);
  const setProjectName = useProjectStore((s) => s.setProjectName);
  const activeMode = useProjectStore((s) => s.activeMode);
  const setActiveMode = useProjectStore((s) => s.setActiveMode);
  const scale = useProjectStore((s) => s.scale);
  const lastSavedAt = useProjectStore((s) => s.lastSavedAt);
  const canUndo = useProjectStore((s) => s.past.length > 0);
  const canRedo = useProjectStore((s) => s.future.length > 0);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const loadDemoWarehouse = useProjectStore((s) => s.loadDemoWarehouse);
  const resetBlankProject = useProjectStore((s) => s.resetBlankProject);
  const importProjectBackup = useProjectStore((s) => s.importProjectBackup);

  const themeMode = useUiStore((s) => s.themeMode);
  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const showDoriLabels = useUiStore((s) => s.showDoriLabels);
  const toggleDoriLabels = useUiStore((s) => s.toggleDoriLabels);
  const zenMode = useUiStore((s) => s.zenMode);
  const toggleZenMode = useUiStore((s) => s.toggleZenMode);
  const catalogOpen = useUiStore((s) => s.catalogOpen);
  const toggleCatalogOpen = useUiStore((s) => s.toggleCatalogOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const toggleInspectorOpen = useUiStore((s) => s.toggleInspectorOpen);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setShortcutsModalOpen = useUiStore((s) => s.setShortcutsModalOpen);
  const setPermissionsModalOpen = useUiStore((s) => s.setPermissionsModalOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const [isEditingName, setIsEditingName] = useState(false);
  const [draftName, setDraftName] = useState(projectName);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [menuCoords, setMenuCoords] = useState<{ top: number; right: number }>({
    top: 62,
    right: 10,
  });

  const session = useAuthStore((s) => s.session);
  const signOut = useAuthStore((s) => s.signOut);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const syncCoords = () => {
      const rect = accountMenuRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuCoords({
        top: Math.round(rect.bottom + 8),
        right: Math.max(10, Math.round(window.innerWidth - rect.right)),
      });
    };
    syncCoords();

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (accountMenuRef.current?.contains(target)) return;
      if (accountMenuPopoverRef.current?.contains(target)) return;
      setAccountMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', syncCoords);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', syncCoords);
    };
  }, [accountMenuOpen]);

  const handleSaveName = () => {
    const trimmed = draftName.trim();
    if (trimmed) setProjectName(trimmed);
    else setDraftName(projectName);
    setIsEditingName(false);
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const { exportProjectPdf } = await import('@/export/pdfExport');
      await exportProjectPdf(useProjectStore.getState());
      pushToast('PDF exported successfully.', 'success');
    } catch {
      pushToast('PDF generation failed. Check attached images or retry.', 'warning');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportDxf = async () => {
    const { exportProjectDxf } = await import('@/export/dxfExport');
    exportProjectDxf(useProjectStore.getState());
    pushToast('DXF exported (WALLS, CAMERAS, FOV, CABLES).', 'success');
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseProjectBackupJson(raw);
      importProjectBackup(parsed);
      pushToast(`Imported "${file.name}".`, 'success');
    } catch {
      pushToast('Invalid project JSON backup file.', 'warning');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <header className="glass-panel fixed top-[10px] left-[10px] right-[10px] h-[44px] z-[20] px-2.5 flex items-center justify-between gap-2 select-none overflow-hidden">
      {/* Left: Brand, Catalog Toggle & Project Title (flex-1 min-w-0 overflow-hidden prevents overlapping centered modes) */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
        {activeMode !== 'bom' && (
          <IconButtonWithTooltip
            label={catalogOpen && !zenMode ? 'Collapse Catalog Drawer' : 'Open Catalog Drawer'}
            shortcut="Tab"
            active={catalogOpen && !zenMode}
            size="sm"
            onClick={toggleCatalogOpen}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </IconButtonWithTooltip>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="w-7 h-7 rounded-[8px] bg-[color:var(--accent-primary)] flex items-center justify-center shadow-sm">
            <Camera className="w-3.5 h-3.5 text-white stroke-[2.3]" />
          </div>
          <span className="hidden xl:inline text-xs font-semibold tracking-tight text-[color:var(--text-primary)]">
            Drishti<span className="text-[color:var(--accent-primary)]">CAD</span>
          </span>
        </div>

        <div className="h-4 w-px bg-[color:var(--border-hairline)] hidden md:block shrink-0" />

        {isEditingName ? (
          <div className="flex items-center gap-1 min-w-0">
            <input
              autoFocus
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={handleSaveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveName();
                if (e.key === 'Escape') {
                  setDraftName(projectName);
                  setIsEditingName(false);
                }
              }}
              className="h-7 bg-[color:var(--surface-control)] border border-[color:var(--accent-primary)] rounded-[8px] px-2 text-xs font-medium text-[color:var(--text-primary)] w-36 xl:w-44"
            />
            <Tooltip label="Save Project Title" shortcut="Enter" placement="bottom">
              <button
                type="button"
                onClick={handleSaveName}
                aria-label="Save project name"
                className="h-7 w-7 flex items-center justify-center rounded-[8px] text-[#30D158] hover:bg-[color:var(--surface-control-hover)] cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        ) : (
          <Tooltip
            label="Rename Project"
            description="Click to edit site survey title"
            placement="bottom"
            className="inline-flex min-w-0 max-w-full"
          >
            <button
              type="button"
              onClick={() => {
                setDraftName(projectName);
                setIsEditingName(true);
              }}
              aria-label="Rename Project"
              className="group flex items-center gap-1.5 h-7 px-2 rounded-[8px] hover:bg-[color:var(--surface-control-hover)] min-w-0 max-w-full cursor-pointer glass-spring overflow-hidden"
            >
              <span className="text-xs font-medium text-[color:var(--text-primary)] truncate">
                {projectName}
              </span>
              <Pencil className="w-3 h-3 text-[color:var(--text-muted)] group-hover:text-[color:var(--accent-primary)] shrink-0" />
            </button>
          </Tooltip>
        )}

        <span className="hidden 2xl:inline-flex items-center px-2 h-6 rounded-full text-[10px] font-mono-cad border border-[color:var(--border-hairline)] bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] shrink-0">
          1m = {scale.pixelsPerMeter.toFixed(0)}px
        </span>
        {lastSavedAt && (
          <Tooltip
            label="Auto-Saved Locally"
            description={`Last saved at ${new Date(lastSavedAt).toLocaleTimeString()}`}
            placement="bottom"
            className="hidden 2xl:inline-flex shrink-0"
          >
            <span className="inline-flex items-center gap-1 px-2 h-6 rounded-full text-[10px] font-mono-cad border border-[#30D158]/30 bg-[#30D158]/10 text-[#30D158] shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#30D158]" />
              Saved
            </span>
          </Tooltip>
        )}
      </div>

      {/* Center: Apple-style SegmentedControl Mode Switcher */}
      <SegmentedControl
        options={MODE_OPTIONS}
        value={activeMode}
        onChange={setActiveMode}
        ariaLabel="Workspace View Modes"
        compact
        className="shrink-0"
      />

      {/* Right: Power Actions, Theme 3-Way Switch, Zen Mode & Exports (shrink-0 without flex-1 prevents colliding into tablist) */}
      <div className="flex items-center justify-end gap-1 shrink-0">
        {/* Command Palette Trigger */}
        <Tooltip
          label="Command Palette"
          shortcut="Ctrl+K"
          description="Search cameras, tools & quick actions"
          placement="bottom"
          className="hidden sm:inline-flex shrink-0"
        >
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label="Open Command Palette (Ctrl+K)"
            className="inline-flex items-center gap-1 h-7 px-2 rounded-[8px] border border-[color:var(--border-hairline)] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] text-[11px] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer active:scale-[0.97] glass-spring shrink-0"
          >
            <Command className="w-3 h-3 text-[color:var(--accent-primary)]" />
            <kbd className="font-mono-cad text-[10px]">K</kbd>
          </button>
        </Tooltip>

        {/* Keyboard Shortcuts Reference (?) */}
        <IconButtonWithTooltip
          label="Keyboard Shortcuts"
          shortcut="?"
          description="View all CAD tools, aiming & editing shortcuts"
          size="sm"
          wrapperClassName="hidden md:inline-flex items-center"
          onClick={() => setShortcutsModalOpen(true)}
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </IconButtonWithTooltip>

        {/* Browser Permissions & GPS Setup */}
        <IconButtonWithTooltip
          label="App Permissions & GPS"
          description="Allow Location (GPS), Persistent Storage & Clipboard permissions"
          size="sm"
          onClick={() => setPermissionsModalOpen(true)}
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[#30D158]" />
        </IconButtonWithTooltip>

        {/* Undo / Redo */}
        <IconButtonWithTooltip
          label="Undo"
          shortcut="Ctrl+Z"
          size="sm"
          disabled={!canUndo}
          onClick={undo}
        >
          <Undo2 className="w-3.5 h-3.5" />
        </IconButtonWithTooltip>
        <IconButtonWithTooltip
          label="Redo"
          shortcut="Ctrl+Shift+Z"
          size="sm"
          disabled={!canRedo}
          onClick={redo}
        >
          <Redo2 className="w-3.5 h-3.5" />
        </IconButtonWithTooltip>

        {/* DORI Edge Micro-Labels Toggle (hidden on smaller laptops since available in bottom status bar) */}
        <IconButtonWithTooltip
          label={showDoriLabels ? 'Hide DORI Distance Labels' : 'Show DORI Distance Labels'}
          active={showDoriLabels}
          size="sm"
          onClick={toggleDoriLabels}
          wrapperClassName="hidden 2xl:inline-flex items-center"
        >
          <Tag className="w-3.5 h-3.5" />
        </IconButtonWithTooltip>

        {/* 3-Way Theme Toggle (Dark | Light | System) */}
        <div
          role="group"
          aria-label="Color Theme"
          className="hidden md:flex items-center p-0.5 rounded-[8px] border border-[color:var(--border-hairline)] bg-[color:var(--surface-control)] shrink-0"
        >
          {THEME_OPTIONS.map((t) => {
            const Icon = t.icon;
            const active = themeMode === t.id;
            return (
              <Tooltip key={t.id} label={t.label} placement="bottom">
                <button
                  type="button"
                  aria-label={t.label}
                  aria-pressed={active}
                  onClick={() => setThemeMode(t.id)}
                  className={`w-6 h-6 flex items-center justify-center rounded-[6px] cursor-pointer glass-spring ${
                    active
                      ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)]'
                      : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                </button>
              </Tooltip>
            );
          })}
        </div>

        {/* Demo Warehouse & Blank Project */}
        <IconButtonWithTooltip
          label="Load Demo Warehouse"
          size="sm"
          onClick={() => {
            loadDemoWarehouse();
            pushToast('Demo Warehouse loaded.', 'success');
            window.dispatchEvent(new CustomEvent('drishti:fit-plan'));
          }}
          wrapperClassName="hidden xl:inline-flex items-center"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#FF9F0A]" />
        </IconButtonWithTooltip>
        <IconButtonWithTooltip
          label="New Blank Project"
          size="sm"
          onClick={() => {
            resetBlankProject();
            pushToast('Started blank project.', 'info');
          }}
          wrapperClassName="hidden 2xl:inline-flex items-center"
        >
          <FilePlus2 className="w-3.5 h-3.5" />
        </IconButtonWithTooltip>

        {/* JSON Backup Export / Import (also accessible via BOM View & Ctrl+K) */}
        <input
          ref={jsonFileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleImportJsonFile}
          className="hidden"
        />
        <IconButtonWithTooltip
          label="Export Project (.json)"
          size="sm"
          onClick={() => {
            exportProjectJson(useProjectStore.getState());
            pushToast('Project backup (.json) exported.', 'success');
          }}
          wrapperClassName="hidden 2xl:inline-flex items-center"
        >
          <Download className="w-3.5 h-3.5 text-[#30D158]" />
        </IconButtonWithTooltip>
        <IconButtonWithTooltip
          label="Import Project (.json)"
          size="sm"
          onClick={() => jsonFileInputRef.current?.click()}
          wrapperClassName="hidden 2xl:inline-flex items-center"
        >
          <Upload className="w-3.5 h-3.5 text-[color:var(--accent-ai)]" />
        </IconButtonWithTooltip>

        {/* Export DXF */}
        <IconButtonWithTooltip
          label="Export AutoCAD DXF"
          size="sm"
          onClick={handleExportDxf}
        >
          <FileCode2 className="w-3.5 h-3.5 text-[#FF9F0A]" />
          <span className="hidden xl:inline text-[11px]">DXF</span>
        </IconButtonWithTooltip>

        {/* Primary Export PDF CTA */}
        <Tooltip
          label="Export Branded PDF Proposal"
          description="Generates Cover Page, Annotated Plan & GST Quotation"
          placement="bottom"
          className="inline-flex shrink-0"
        >
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingPdf}
            aria-label="Export 3-Page Branded PDF Proposal"
            className="h-8 px-2.5 rounded-[8px] bg-[color:var(--accent-primary)] hover:bg-[color:var(--accent-hover)] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-60 cursor-pointer active:scale-[0.97] glass-spring whitespace-nowrap shrink-0"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{exportingPdf ? 'PDF...' : 'Export PDF'}</span>
          </button>
        </Tooltip>

        {/* Zen / Inspector Toggle */}
        {activeMode !== 'bom' && (
          <IconButtonWithTooltip
            label={zenMode ? 'Exit Zen Mode' : inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
            shortcut="Tab"
            active={!zenMode && inspectorOpen}
            size="sm"
            onClick={() => {
              if (zenMode) toggleZenMode();
              else toggleInspectorOpen();
            }}
          >
            <PanelRight className="w-3.5 h-3.5" />
          </IconButtonWithTooltip>
        )}

        {/* Account / Guest Session Menu */}
        {session && (
          <div ref={accountMenuRef} className="relative shrink-0">
            <Tooltip
              label={session.mode === 'guest' ? 'Guest Session' : session.name}
              description={
                session.mode === 'guest'
                  ? 'Click to sign in with an account or sign out'
                  : `${session.email ?? ''} · Click for account options`
              }
              placement="bottom"
            >
              <button
                type="button"
                aria-label="Account and Guest Session Menu"
                aria-expanded={accountMenuOpen}
                onClick={() => setAccountMenuOpen((o) => !o)}
                className="h-8 px-2 rounded-[8px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-[11px] font-medium text-[color:var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer active:scale-[0.97] glass-spring shrink-0"
              >
                {session.mode === 'guest' ? (
                  <UserCheck className="w-3.5 h-3.5 text-[color:var(--accent-ai)] shrink-0" />
                ) : (
                  <span className="w-4 h-4 rounded-full bg-[color:var(--accent-primary)] text-white text-[9px] font-bold inline-flex items-center justify-center shrink-0">
                    {session.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0]?.toUpperCase() ?? '')
                      .join('') || 'U'}
                  </span>
                )}
                <span className="hidden lg:inline max-w-[78px] truncate">
                  {session.mode === 'guest' ? 'Guest' : session.name.split(' ')[0]}
                </span>
              </button>
            </Tooltip>

            {accountMenuOpen &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={accountMenuPopoverRef}
                  role="menu"
                  style={{ top: menuCoords.top, right: menuCoords.right }}
                  className="fixed w-64 glass-panel p-3 space-y-2.5 z-[45] shadow-xl"
                >
                  <div className="flex items-start gap-2.5 pb-2 border-b border-[color:var(--border-hairline)]">
                    <div className="w-8 h-8 rounded-[8px] bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] flex items-center justify-center shrink-0">
                      {session.mode === 'guest' ? (
                        <UserCheck className="w-4 h-4" />
                      ) : (
                        <UserRound className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[color:var(--text-primary)] truncate">
                        {session.name}
                      </div>
                      <div className="text-[11px] text-[color:var(--text-secondary)] truncate">
                        {session.email ?? 'Guest Workspace Session'}
                      </div>
                      <div className="text-[10px] text-[color:var(--text-muted)] truncate">
                        {session.company}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const wasGuest = session.mode === 'guest';
                      setAccountMenuOpen(false);
                      signOut();
                      pushToast(
                        wasGuest ? 'Returned to Sign In screen.' : 'Signed out cleanly.',
                        'info'
                      );
                    }}
                    className="w-full h-8 px-2.5 rounded-[7px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-[#FF375F]" />
                    <span>{session.mode === 'guest' ? 'Sign In / Create Account' : 'Sign Out'}</span>
                  </button>
                </div>,
                document.body
              )}
          </div>
        )}
      </div>
    </header>
  );
};
