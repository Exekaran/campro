import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

interface TooltipProps {
  label: string;
  shortcut?: string;
  description?: string;
  placement?: TooltipPlacement;
  delayMs?: number;
  disabled?: boolean;
  className?: string;
  children: React.ReactElement;
}

/**
 * Viewport-clamped floating portal tooltip: renders above all stacking contexts and
 * overflow-hidden headers so button names & shortcuts are always crisply visible on hover.
 */
export const Tooltip: React.FC<TooltipProps> = ({
  label,
  shortcut,
  description,
  placement = 'bottom',
  delayMs = 90,
  disabled = false,
  className = 'inline-flex',
  children,
}) => {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  const hide = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setOpen(false);
  }, []);

  const show = useCallback(() => {
    if (disabled) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setOpen(true);
    }, delayMs);
  }, [delayMs, disabled]);

  const reposition = useCallback(() => {
    const anchor = triggerRef.current;
    const tip = tipRef.current;
    if (!anchor || !tip) return;

    const r = anchor.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    const gap = 8;
    const pad = 8;

    let effPlacement = placement;
    if (placement === 'bottom' && r.bottom + gap + tr.height > window.innerHeight - pad) {
      effPlacement = 'top';
    } else if (placement === 'top' && r.top - gap - tr.height < pad) {
      effPlacement = 'bottom';
    } else if (placement === 'right' && r.right + gap + tr.width > window.innerWidth - pad) {
      effPlacement = 'left';
    } else if (placement === 'left' && r.left - gap - tr.width < pad) {
      effPlacement = 'right';
    }

    let left = r.left + r.width / 2 - tr.width / 2;
    let top = r.bottom + gap;

    if (effPlacement === 'top') {
      top = r.top - gap - tr.height;
    } else if (effPlacement === 'right') {
      left = r.right + gap;
      top = r.top + r.height / 2 - tr.height / 2;
    } else if (effPlacement === 'left') {
      left = r.left - gap - tr.width;
      top = r.top + r.height / 2 - tr.height / 2;
    }

    const clampedLeft = Math.max(pad, Math.min(window.innerWidth - tr.width - pad, left));
    const clampedTop = Math.max(pad, Math.min(window.innerHeight - tr.height - pad, top));
    setCoords({ left: clampedLeft, top: clampedTop });
  }, [placement]);

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
  }, [open, reposition, label, shortcut, description]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => hide();
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, hide]);

  useEffect(() => () => hide(), [hide]);

  return (
    <>
      <span
        ref={triggerRef}
        data-tooltip-anchor={label}
        aria-describedby={open ? tooltipId : undefined}
        className={className}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') show();
        }}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={(e) => {
          if (e.target instanceof HTMLElement && e.target.matches(':focus-visible')) {
            show();
          }
        }}
        onBlur={hide}
        onPointerDown={hide}
      >
        {children}
      </span>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            id={tooltipId}
            role="tooltip"
            style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
            className="pointer-events-none fixed z-[70] max-w-[260px] glass-panel animate-pop-in px-2.5 py-1.5 text-[11px] leading-tight text-[color:var(--text-primary)] shadow-lg"
          >
            <div className="flex items-center gap-1.5 whitespace-nowrap font-medium">
              <span>{label}</span>
              {shortcut && (
                <kbd className="px-1 py-0.5 rounded bg-[color:var(--surface-control)] border border-[color:var(--border-strong)] font-mono-cad text-[10px] text-[color:var(--accent-primary)]">
                  {shortcut}
                </kbd>
              )}
            </div>
            {description && (
              <div className="mt-0.5 text-[10px] text-[color:var(--text-muted)] font-normal whitespace-normal">
                {description}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
