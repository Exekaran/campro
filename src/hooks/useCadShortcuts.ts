import { useEffect } from 'react';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';

/**
 * Centralized CAD keyboard shortcuts manager.
 * Safely ignores keypresses while typing inside inputs, textareas, or selects.
 */
export function useCadShortcuts(): void {
  const setActiveMode = useProjectStore((s) => s.setActiveMode);
  const setActiveTool = useProjectStore((s) => s.setActiveTool);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);
  const deleteSelected = useProjectStore((s) => s.deleteSelected);

  const toggleZenMode = useUiStore((s) => s.toggleZenMode);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen);
  const shortcutsModalOpen = useUiStore((s) => s.shortcutsModalOpen);
  const setShortcutsModalOpen = useUiStore((s) => s.setShortcutsModalOpen);
  const permissionsModalOpen = useUiStore((s) => s.permissionsModalOpen);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsModalOpen(false);
        setCommandPaletteOpen(!commandPaletteOpen);
        return;
      }

      if (commandPaletteOpen || shortcutsModalOpen || permissionsModalOpen) return;

      const target = e.target as HTMLElement | null;
      const isEditingText =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isEditingText) return;

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        toggleZenMode();
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
        return;
      }

      if (mod || e.altKey) return;

      switch (e.key.toLowerCase()) {
        case '1':
          setActiveMode('2d');
          break;
        case '2':
          setActiveMode('map');
          break;
        case '3':
          setActiveMode('3d');
          break;
        case '4':
          setActiveMode('bom');
          break;
        case 'v':
          setActiveMode('2d');
          setActiveTool('select');
          break;
        case 'c':
          setActiveMode('2d');
          setActiveTool('add-camera');
          break;
        case 'w':
          setActiveMode('2d');
          setActiveTool('draw-wall');
          break;
        case 'b':
          setActiveMode('2d');
          setActiveTool('draw-room');
          break;
        case 'l':
          setActiveMode('2d');
          setActiveTool('draw-cable');
          break;
        case 'm':
          setActiveMode('2d');
          setActiveTool('calibrate');
          break;
        case 'n':
          setActiveMode('2d');
          setActiveTool('add-nvr');
          break;
        case 'r': {
          const st = useProjectStore.getState();
          if (st.selection?.type === 'camera') {
            const cam = st.cameras.find((c) => c.id === st.selection!.id);
            if (cam) {
              const stepDeg = e.shiftKey ? 15 : 45;
              st.updateCamera(
                cam.id,
                { rotationDeg: (cam.rotationDeg + stepDeg) % 360 },
                true
              );
            }
          }
          break;
        }
        case 'arrowup':
        case 'arrowdown':
        case 'arrowleft':
        case 'arrowright': {
          const st = useProjectStore.getState();
          if (!st.selection || (st.selection.type !== 'camera' && st.selection.type !== 'nvr')) {
            break;
          }
          e.preventDefault();
          const stepPx = st.scale.pixelsPerMeter * (e.shiftKey ? 1.0 : 0.25);
          const dx = e.key === 'ArrowRight' ? stepPx : e.key === 'ArrowLeft' ? -stepPx : 0;
          const dy = e.key === 'ArrowDown' ? stepPx : e.key === 'ArrowUp' ? -stepPx : 0;
          if (st.selection.type === 'camera') {
            const cam = st.cameras.find((c) => c.id === st.selection!.id);
            if (cam) st.updateCamera(cam.id, { x: cam.x + dx, y: cam.y + dy }, true);
          } else {
            const nvr = st.nvrNodes.find((n) => n.id === st.selection!.id);
            if (nvr) st.updateNvrNode(nvr.id, { x: nvr.x + dx, y: nvr.y + dy }, true);
          }
          break;
        }
        case 'u':
          document.getElementById('drishti-floorplan-input')?.click();
          break;
        case '?':
          e.preventDefault();
          setShortcutsModalOpen(true);
          break;
        case '0':
          e.preventDefault();
          setActiveMode('2d');
          window.dispatchEvent(new CustomEvent('drishti:fit-plan'));
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undo,
    redo,
    deleteSelected,
    setActiveMode,
    setActiveTool,
    toggleZenMode,
    setCommandPaletteOpen,
    commandPaletteOpen,
    shortcutsModalOpen,
    setShortcutsModalOpen,
    permissionsModalOpen,
  ]);
}
