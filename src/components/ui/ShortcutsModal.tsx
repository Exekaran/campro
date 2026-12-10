import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { useUiStore } from '@/store/useUiStore';

interface ShortcutGroup {
  title: string;
  items: Array<{ keys: string[]; label: string }>;
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: '2D CAD Drawing Tools',
    items: [
      { keys: ['V'], label: 'Select & Move Tool' },
      { keys: ['C'], label: 'Place Camera Tool' },
      { keys: ['W'], label: 'Draw Wall Segment' },
      { keys: ['B'], label: 'Draw 4-Wall Room Box' },
      { keys: ['L'], label: 'Draw Cat6 Cable Route' },
      { keys: ['N'], label: 'Place NVR / PoE Rack' },
      { keys: ['M'], label: 'Calibrate Drawing Scale' },
    ],
  },
  {
    title: 'View & Workspace Ergonomics',
    items: [
      { keys: ['1–4'], label: 'Switch Mode (2D / Satellite / 3D / BOM)' },
      { keys: ['Tab'], label: 'Toggle Zen Mode (Hide Sidebars)' },
      { keys: ['0'], label: 'Fit Site Plan to Screen' },
      { keys: ['Space', 'Drag'], label: 'Temporary Hand Pan' },
      { keys: ['U'], label: 'Upload Floor Plan (PDF / Image)' },
      { keys: ['Ctrl', 'K'], label: 'Open Command Palette' },
    ],
  },
  {
    title: 'Selection, Aiming & Editing',
    items: [
      { keys: ['Arrow'], label: 'Nudge Selected Camera / NVR (0.25m)' },
      { keys: ['Shift', 'Arrow'], label: 'Coarse Nudge (1.0m)' },
      { keys: ['R'], label: 'Rotate Selected Camera (+45°)' },
      { keys: ['Shift', 'R'], label: 'Fine Rotate Selected Camera (+15°)' },
      { keys: ['Ctrl', 'Z'], label: 'Undo Last Action' },
      { keys: ['Ctrl', 'Shift', 'Z'], label: 'Redo Action' },
      { keys: ['Del'], label: 'Delete Selected Item' },
    ],
  },
];

export const ShortcutsModal: React.FC = () => {
  const open = useUiStore((s) => s.shortcutsModalOpen);
  const setOpen = useUiStore((s) => s.setShortcutsModalOpen);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-[50] bg-black/55 backdrop-blur-sm animate-backdrop-fade flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl glass-panel animate-palette-in overflow-hidden flex flex-col max-h-[84vh]">
        <div className="px-4 py-3 border-b border-[color:var(--border-hairline)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-[8px] bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] flex items-center justify-center">
              <Keyboard className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">
                DrishtiCAD Keyboard Shortcuts
              </h2>
              <p className="text-[10px] font-mono-cad text-[color:var(--text-muted)]">
                Pro CAD controls — press ? anytime to toggle
              </p>
            </div>
          </div>
          <Tooltip label="Close Shortcuts" shortcut="Esc" placement="bottom">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Keyboard Shortcuts"
              className="w-7 h-7 flex items-center justify-center rounded-[8px] text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-control-hover)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>

        <div className="p-4 overflow-y-auto overscroll-contain grid md:grid-cols-2 gap-4">
          {SHORTCUT_GROUPS.map((group) => (
            <div
              key={group.title}
              className="bg-[color:var(--surface-control)]/70 border border-[color:var(--border-hairline)] rounded-[10px] p-3 space-y-2"
            >
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--accent-primary)]">
                {group.title}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-[color:var(--text-secondary)]">{item.label}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-1.5 py-0.5 rounded bg-[color:var(--surface-solid)] border border-[color:var(--border-strong)] font-mono-cad text-[10px] text-[color:var(--text-primary)]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
