import React, { useEffect, useRef, useState } from 'react';

interface ScrubbableInputProps {
  label: React.ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  precision?: number;
  scrubSensitivity?: number;
  onScrubStart?: () => void;
  onChange: (nextValue: number) => void;
}

export const ScrubbableInput: React.FC<ScrubbableInputProps> = ({
  label,
  value,
  min,
  max,
  step = 0.1,
  unit = '',
  precision = 1,
  scrubSensitivity = 0.08,
  onScrubStart,
  onChange,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value.toFixed(precision));
  const [isScrubbing, setIsScrubbing] = useState(false);
  const dragRef = useRef<{
    startX: number;
    startVal: number;
    startedHistory: boolean;
  } | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(value.toFixed(precision));
    }
  }, [value, precision, editing]);

  const clampAndRound = (raw: number): number => {
    const clamped = Math.max(min, Math.min(max, raw));
    const snapped = Math.round(clamped / step) * step;
    const factor = 10 ** Math.max(0, precision);
    return Math.max(min, Math.min(max, Math.round(snapped * factor) / factor));
  };

  useEffect(() => {
    if (!isScrubbing) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'ew-resize';

    let rafId: number | null = null;
    let queuedValue: number | null = null;
    let lastEmitted: number | null = null;

    const flushQueued = () => {
      rafId = null;
      if (queuedValue !== null && queuedValue !== lastEmitted) {
        lastEmitted = queuedValue;
        onChange(queuedValue);
      }
      queuedValue = null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const fineScale = e.shiftKey ? 0.1 : 1;
      const deltaUnits = dx * scrubSensitivity * Math.max(step, (max - min) / 140) * 8 * fineScale;
      queuedValue = clampAndRound(drag.startVal + deltaUnits);
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushQueued);
      }
    };

    const onPointerUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      flushQueued();
      dragRef.current = null;
      setIsScrubbing(false);
      document.body.style.cursor = prevCursor;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [isScrubbing, min, max, step, precision, scrubSensitivity, onChange]);

  const commitDraft = () => {
    const parsed = parseFloat(draft);
    if (Number.isFinite(parsed)) {
      onScrubStart?.();
      onChange(clampAndRound(parsed));
    }
    setEditing(false);
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            onScrubStart?.();
            dragRef.current = {
              startX: e.clientX,
              startVal: value,
              startedHistory: true,
            };
            setIsScrubbing(true);
          }}
          title="Drag horizontally to scrub • Hold Shift for 0.1x precision"
          className="text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-ew-resize select-none"
        >
          {label}
        </span>

        {editing ? (
          <input
            autoFocus
            type="number"
            min={min}
            max={max}
            step={step}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitDraft();
              if (e.key === 'Escape') {
                setDraft(value.toFixed(precision));
                setEditing(false);
              }
            }}
            className="w-20 h-6 text-right bg-[color:var(--surface-control)] border border-[color:var(--accent-primary)] rounded-[6px] px-1.5 font-mono-cad text-[11px] text-[color:var(--text-primary)]"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(value.toFixed(precision));
              setEditing(true);
            }}
            onDoubleClick={() => {
              setDraft(value.toFixed(precision));
              setEditing(true);
            }}
            title="Click to enter exact numeric value"
            className={`px-1.5 py-0.5 rounded-[6px] font-mono-cad text-[11px] font-semibold cursor-text hover:bg-[color:var(--surface-control-hover)] ${
              isScrubbing
                ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)]'
                : 'text-[color:var(--accent-primary)]'
            }`}
          >
            {value.toFixed(precision)}
            {unit}
          </button>
        )}
      </div>

      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={() => onScrubStart?.()}
        onChange={(e) => onChange(clampAndRound(Number(e.target.value)))}
        className="cad-slider w-full"
      />
    </div>
  );
};
