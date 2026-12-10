import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { WallMaterial } from '@/types/project';

export type ThemeMode = 'dark' | 'light' | 'system';

export interface ToastItem {
  id: string;
  message: string;
  tone?: 'info' | 'success' | 'warning';
}

interface UiState {
  themeMode: ThemeMode;
  resolvedTheme: 'dark' | 'light';
  showDoriLabels: boolean;
  showCoverageHeatmap: boolean;
  catalogOpen: boolean;
  inspectorOpen: boolean;
  zenMode: boolean;
  commandPaletteOpen: boolean;
  shortcutsModalOpen: boolean;
  permissionsModalOpen: boolean;
  activeWallMaterial: WallMaterial;
  toasts: ToastItem[];

  setThemeMode: (mode: ThemeMode) => void;
  setResolvedTheme: (theme: 'dark' | 'light') => void;
  toggleDoriLabels: () => void;
  toggleCoverageHeatmap: () => void;
  setCatalogOpen: (open: boolean) => void;
  toggleCatalogOpen: () => void;
  setInspectorOpen: (open: boolean) => void;
  toggleInspectorOpen: () => void;
  setZenMode: (zen: boolean) => void;
  toggleZenMode: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setShortcutsModalOpen: (open: boolean) => void;
  setPermissionsModalOpen: (open: boolean) => void;
  setActiveWallMaterial: (mat: WallMaterial) => void;
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: string) => void;
}

export function resolveSystemTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function getSafeViewportInsets(opts: {
  activeMode: '2d' | 'map' | '3d' | 'bom';
  zenMode: boolean;
  catalogOpen: boolean;
  inspectorOpen: boolean;
}): { top: number; right: number; bottom: number; left: number } {
  if (opts.activeMode === 'bom') {
    return { top: 64, right: 16, bottom: 16, left: 16 };
  }
  return {
    top: 64,
    left: opts.zenMode ? 12 : opts.catalogOpen ? 304 : 68,
    right: opts.zenMode || !opts.inspectorOpen ? 12 : 292,
    bottom: 14,
  };
}

function isPermissionsReviewed(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem('drishti-perm-reviewed-v1') === '1';
  } catch {
    return false;
  }
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      themeMode: 'dark',
      resolvedTheme: 'dark',
      showDoriLabels: true,
      showCoverageHeatmap: false,
      catalogOpen: typeof window !== 'undefined' ? window.innerWidth >= 1280 : true,
      inspectorOpen: typeof window !== 'undefined' ? window.innerWidth >= 1180 : false,
      zenMode: false,
      commandPaletteOpen: false,
      shortcutsModalOpen: false,
      permissionsModalOpen: !isPermissionsReviewed(),
      activeWallMaterial: 'brick',
      toasts: [],

      setThemeMode: (themeMode) => {
        const resolved = themeMode === 'system' ? resolveSystemTheme() : themeMode;
        set({ themeMode, resolvedTheme: resolved });
      },

      setResolvedTheme: (resolvedTheme) => set({ resolvedTheme }),

      toggleDoriLabels: () => set((s) => ({ showDoriLabels: !s.showDoriLabels })),
      toggleCoverageHeatmap: () =>
        set((s) => ({ showCoverageHeatmap: !s.showCoverageHeatmap })),

      setCatalogOpen: (catalogOpen) => set({ catalogOpen, zenMode: false }),
      toggleCatalogOpen: () =>
        set((s) => ({ catalogOpen: !s.catalogOpen, zenMode: false })),

      setInspectorOpen: (inspectorOpen) => set({ inspectorOpen, zenMode: false }),
      toggleInspectorOpen: () =>
        set((s) => ({ inspectorOpen: !s.inspectorOpen, zenMode: false })),

      setZenMode: (zenMode) => set({ zenMode }),
      toggleZenMode: () => set((s) => ({ zenMode: !s.zenMode })),

      setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
      setShortcutsModalOpen: (shortcutsModalOpen) => set({ shortcutsModalOpen }),
      setPermissionsModalOpen: (permissionsModalOpen) => {
        if (!permissionsModalOpen && typeof window !== 'undefined') {
          try {
            window.localStorage.setItem('drishti-perm-reviewed-v1', '1');
          } catch {
            // Ignore private-browsing storage write restrictions
          }
        }
        set({ permissionsModalOpen });
      },
      setActiveWallMaterial: (activeWallMaterial) => set({ activeWallMaterial }),

      pushToast: (message, tone = 'info') => {
        const id = `toast-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        set((s) => ({
          toasts: [...s.toasts.slice(-3), { id, message, tone }],
        }));
        window.setTimeout(() => {
          get().dismissToast(id);
        }, 3600);
      },

      dismissToast: (id) =>
        set((s) => ({
          toasts: s.toasts.filter((t) => t.id !== id),
        })),
    }),
    {
      name: 'drishti-ui-prefs-v1',
      storage: createJSONStorage(() => window.localStorage),
      partialize: (s) => ({
        themeMode: s.themeMode,
        showDoriLabels: s.showDoriLabels,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const resolved = state.themeMode === 'system' ? resolveSystemTheme() : state.themeMode;
        state.setResolvedTheme(resolved);
      },
    }
  )
);
