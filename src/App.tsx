import React, { Component, Suspense, lazy, useEffect, useRef } from 'react';
import { CalibrationModal } from '@/components/CalibrationModal';
import { LeftSidebar } from '@/components/LeftSidebar';
import { LoginPage } from '@/components/LoginPage';
import { RightInspector } from '@/components/RightInspector';
import { TopToolbar } from '@/components/TopToolbar';
import { CommandPalette } from '@/components/ui/CommandPalette';
import { PermissionsModal } from '@/components/ui/PermissionsModal';
import { ShortcutsModal } from '@/components/ui/ShortcutsModal';
import { ToastContainer } from '@/components/ui/ToastContainer';
import { buildProjectBackupPayload } from '@/export/projectBackup';
import { useCadShortcuts } from '@/hooks/useCadShortcuts';
import { useAuthStore } from '@/store/useAuthStore';
import {
  setProjectPersistenceOwner,
  useProjectStore,
} from '@/store/useProjectStore';
import { resolveSystemTheme, useUiStore } from '@/store/useUiStore';

const Designer2D = lazy(() =>
  import('@/canvas2d/Designer2D').then((m) => ({ default: m.Designer2D }))
);
const SatellitePlanner = lazy(() =>
  import('@/map/SatellitePlanner').then((m) => ({ default: m.SatellitePlanner }))
);
const Viewer3D = lazy(() =>
  import('@/viewer3d/Viewer3D').then((m) => ({ default: m.Viewer3D }))
);
const BomQuoteView = lazy(() =>
  import('@/components/BomQuoteView').then((m) => ({ default: m.BomQuoteView }))
);

const ViewportLoader: React.FC<{ label: string }> = ({ label }) => (
  <div className="w-full h-full flex items-center justify-center bg-[color:var(--canvas-bg)] text-xs font-mono-cad text-[color:var(--accent-primary)]">
    Loading {label}...
  </div>
);

class ViewportErrorBoundary extends Component<
  { children: React.ReactNode; label: string },
  { error: string | null }
> {
  constructor(props: { children: React.ReactNode; label: string }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(err: Error) {
    return { error: err.message };
  }

  componentDidUpdate(prevProps: { label: string }) {
    if (prevProps.label !== this.props.label && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[color:var(--canvas-bg)] p-6">
          <div className="max-w-md glass-panel p-5 text-center space-y-2 border-[#FF375F]/40">
            <div className="text-sm font-semibold text-[#FF375F]">
              {this.props.label} failed to initialize
            </div>
            <p className="text-xs text-[color:var(--text-secondary)] font-mono-cad">
              {this.state.error}
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AuthenticatedWorkspace() {
  useCadShortcuts();

  const activeMode = useProjectStore((s) => s.activeMode);
  const selection = useProjectStore((s) => s.selection);

  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const zenMode = useUiStore((s) => s.zenMode);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const setInspectorOpen = useUiStore((s) => s.setInspectorOpen);
  const setCatalogOpen = useUiStore((s) => s.setCatalogOpen);
  const activeWallMaterial = useUiStore((s) => s.activeWallMaterial);

  // Responsive laptop ergonomics: auto-collapse wide catalog drawer below 1280px
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1280) {
        setCatalogOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setCatalogOpen]);

  // Auto-open Right Inspector when selecting an element (respecting Zen Mode)
  useEffect(() => {
    if (selection && !zenMode && activeMode !== 'bom') {
      setInspectorOpen(true);
    }
  }, [selection, zenMode, activeMode, setInspectorOpen]);

  return (
    <div
      data-view-mode={activeMode}
      data-theme={resolvedTheme}
      className="relative w-screen h-screen bg-[color:var(--canvas-bg)] text-[color:var(--text-primary)] overflow-hidden"
    >
      {/* Full-Bleed Primary Workspace Canvas / Map / 3D / BOM (z-0) */}
      <main className="absolute inset-0 z-0 overflow-hidden">
        <ViewportErrorBoundary label={activeMode.toUpperCase()}>
          {activeMode === '2d' && (
            <Suspense fallback={<ViewportLoader label="2D CAD Engine" />}>
              <Designer2D activeWallMaterial={activeWallMaterial} />
            </Suspense>
          )}
          {activeMode === 'map' && (
            <Suspense fallback={<ViewportLoader label="Satellite Map" />}>
              <SatellitePlanner />
            </Suspense>
          )}
          {activeMode === '3d' && (
            <Suspense fallback={<ViewportLoader label="3D WebGL Engine" />}>
              <Viewer3D />
            </Suspense>
          )}
          {activeMode === 'bom' && (
            <Suspense fallback={<ViewportLoader label="BOQ & Quotation" />}>
              <BomQuoteView />
            </Suspense>
          )}
        </ViewportErrorBoundary>
      </main>

      {/* Floating Chrome Layer (z-20) */}
      <TopToolbar />
      {activeMode !== 'bom' && !zenMode && <LeftSidebar />}
      {activeMode !== 'bom' && !zenMode && inspectorOpen && <RightInspector />}

      {/* Modals & Command Palette */}
      <CommandPalette />
      <ShortcutsModal />
      <PermissionsModal />
      <CalibrationModal />
    </div>
  );
}

export function App() {
  const session = useAuthStore((s) => s.session);
  const bootstrapSession = useAuthStore((s) => s.bootstrapSession);
  const refreshCloudProjects = useAuthStore((s) => s.refreshCloudProjects);
  const loadCloudProject = useAuthStore((s) => s.loadCloudProject);
  const saveCloudProject = useAuthStore((s) => s.saveCloudProject);

  const themeMode = useUiStore((s) => s.themeMode);
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const setResolvedTheme = useUiStore((s) => s.setResolvedTheme);

  const cloudSyncTimerRef = useRef<number | null>(null);
  const lastOwnerKeyRef = useRef<string>('__init__');

  // Verify backend session cookie on startup
  useEffect(() => {
    void bootstrapSession();
  }, [bootstrapSession]);

  // Isolate saved project storage per signed-in user; strictly disable all writes in Guest mode
  useEffect(() => {
    const ownerId = session && session.mode !== 'guest' ? session.id : null;
    const nextOwnerKey = session ? `${session.mode}:${session.id}` : 'logged-out';
    if (lastOwnerKeyRef.current === nextOwnerKey) return;
    lastOwnerKeyRef.current = nextOwnerKey;

    if (cloudSyncTimerRef.current !== null) {
      window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }

    setProjectPersistenceOwner(ownerId);
    const projectStore = useProjectStore.getState();
    projectStore.resetBlankProject();

    if (!ownerId) {
      return;
    }

    void (async () => {
      await useProjectStore.persist.rehydrate();
      const projects = await refreshCloudProjects();
      const s = useProjectStore.getState();
      const isLocalBlank =
        s.cameras.length === 0 &&
        s.walls.length === 0 &&
        s.cableRoutes.length === 0 &&
        !s.floorPlan.imageUrl;

      if (isLocalBlank && projects.length > 0) {
        const latest = await loadCloudProject(projects[0].id);
        if (latest) {
          useProjectStore.getState().importProjectBackup(latest);
        }
      }
    })();
  }, [session, refreshCloudProjects, loadCloudProject]);

  // Debounced cloud backup for authenticated (non-guest) users only
  useEffect(() => {
    if (!session || session.mode === 'guest') return;

    const unsubscribe = useProjectStore.subscribe((state, prev) => {
      const changed =
        state.cameras !== prev.cameras ||
        state.walls !== prev.walls ||
        state.cableRoutes !== prev.cableRoutes ||
        state.nvrNodes !== prev.nvrNodes ||
        state.floorPlan !== prev.floorPlan ||
        state.projectName !== prev.projectName ||
        state.clientName !== prev.clientName ||
        state.bomSettings !== prev.bomSettings ||
        state.scale !== prev.scale;

      if (!changed) return;
      const hasContent =
        state.cameras.length > 0 ||
        state.walls.length > 0 ||
        state.cableRoutes.length > 0 ||
        Boolean(state.floorPlan.imageUrl);
      if (!hasContent) return;

      if (cloudSyncTimerRef.current !== null) {
        window.clearTimeout(cloudSyncTimerRef.current);
      }
      cloudSyncTimerRef.current = window.setTimeout(() => {
        const currentSession = useAuthStore.getState().session;
        if (!currentSession || currentSession.mode === 'guest') return;
        const payload = buildProjectBackupPayload(useProjectStore.getState());
        void saveCloudProject(payload);
      }, 2200);
    });

    return () => {
      unsubscribe();
      if (cloudSyncTimerRef.current !== null) {
        window.clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = null;
      }
    };
  }, [session, saveCloudProject]);

  // Apply Dark / Light / System theme onto <html> with crisp transition across Login & Workspace
  useEffect(() => {
    const syncTheme = () => {
      const nextResolved = themeMode === 'system' ? resolveSystemTheme() : themeMode;
      setResolvedTheme(nextResolved);
      document.documentElement.setAttribute('data-theme', nextResolved);
      document.documentElement.classList.toggle('dark', nextResolved === 'dark');
    };
    syncTheme();

    if (themeMode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => syncTheme();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [themeMode, setResolvedTheme]);

  return (
    <div data-theme={resolvedTheme} className="min-h-screen bg-[color:var(--canvas-bg)] text-[color:var(--text-primary)]">
      {session ? <AuthenticatedWorkspace /> : <LoginPage />}
      <ToastContainer />
    </div>
  );
}

export default App;
