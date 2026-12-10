import React, { useEffect, useState } from 'react';
import { Scaling, X } from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';

export const CalibrationModal: React.FC = () => {
  const pendingCalibrationPx = useProjectStore((s) => s.pendingCalibrationPx);
  const setPendingCalibrationPx = useProjectStore((s) => s.setPendingCalibrationPx);
  const applyCalibration = useProjectStore((s) => s.applyCalibration);
  const pushToast = useUiStore((s) => s.pushToast);

  const [metersInput, setMetersInput] = useState('3.0');

  useEffect(() => {
    if (!pendingCalibrationPx) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPendingCalibrationPx(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingCalibrationPx, setPendingCalibrationPx]);

  if (!pendingCalibrationPx) return null;

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(metersInput);
    if (!Number.isFinite(val) || val < 0.05) {
      pushToast('Please enter a valid positive distance (>= 0.05 m).', 'warning');
      return;
    }
    applyCalibration(val);
    pushToast(`Scale calibrated (${val} m reference).`, 'success');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Calibrate Drawing Scale"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setPendingCalibrationPx(null);
      }}
      className="fixed inset-0 z-[50] bg-black/55 backdrop-blur-sm animate-backdrop-fade flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleApply}
        className="w-full max-w-sm glass-panel animate-palette-in p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-[8px] bg-[#FF9F0A]/15 text-[#FF9F0A] flex items-center justify-center">
              <Scaling className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">
                Calibrate Drawing Scale
              </h2>
              <p className="text-[11px] font-mono-cad text-[color:var(--text-muted)]">
                Measured span: {Math.round(pendingCalibrationPx)} px
              </p>
            </div>
          </div>
          <Tooltip label="Close Calibration" shortcut="Esc" placement="bottom">
            <button
              type="button"
              aria-label="Close calibration modal"
              onClick={() => setPendingCalibrationPx(null)}
              className="w-7 h-7 flex items-center justify-center rounded-[8px] text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>

        <div>
          <label className="block text-xs text-[color:var(--text-secondary)] mb-1.5">
            Enter actual real-world length (in meters)
          </label>
          <input
            autoFocus
            type="number"
            min="0.1"
            max="500"
            step="0.05"
            value={metersInput}
            onChange={(e) => setMetersInput(e.target.value)}
            className="w-full h-9 bg-[color:var(--surface-control)] border border-[color:var(--border-strong)] rounded-[8px] px-3 text-sm font-mono-cad text-[color:var(--accent-primary)]"
          />
          <div className="flex gap-1.5 mt-2">
            {['1.0', '3.0', '5.0', '10.0'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setMetersInput(preset)}
                className="h-6 px-2 rounded-[6px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[11px] font-mono-cad text-[color:var(--text-secondary)] hover:border-[color:var(--accent-primary)]/50 cursor-pointer"
              >
                {preset} m
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => setPendingCalibrationPx(null)}
            className="h-8 px-3 rounded-[8px] text-xs text-[color:var(--text-secondary)] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-8 px-4 rounded-[8px] text-xs font-semibold bg-[color:var(--accent-primary)] hover:bg-[color:var(--accent-hover)] text-white cursor-pointer"
          >
            Apply Scale
          </button>
        </div>
      </form>
    </div>
  );
};
