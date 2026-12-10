import React, { useLayoutEffect, useRef, useState } from 'react';
import { Tooltip } from '@/components/ui/Tooltip';

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  title?: string;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  compact?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  compact = false,
  className = '',
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const hasMeasuredRef = useRef(false);
  const [thumbStyle, setThumbStyle] = useState<{
    left: number;
    width: number;
    animate: boolean;
  }>({
    left: 0,
    width: 0,
    animate: false,
  });

  useLayoutEffect(() => {
    const updateThumb = (enableAnim: boolean) => {
      const btn = btnRefs.current[value];
      if (!btn) return;
      setThumbStyle({
        left: btn.offsetLeft,
        width: btn.offsetWidth,
        animate: enableAnim,
      });
    };
    const shouldAnimate = hasMeasuredRef.current;
    hasMeasuredRef.current = true;
    updateThumb(shouldAnimate);
    const onResize = () => updateThumb(false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [value, options]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex items-center p-0.5 rounded-[10px] border border-[color:var(--border-hairline)] bg-[color:var(--surface-control)]/70 select-none ${className}`}
    >
      {thumbStyle.width > 0 && (
        <span
          aria-hidden="true"
          className={`absolute top-0.5 bottom-0.5 rounded-[8px] bg-[color:var(--accent-tint)] border border-[color:var(--accent-primary)]/40 pointer-events-none ${
            thumbStyle.animate ? 'seg-thumb-spring' : ''
          }`}
          style={{
            transform: `translate3d(${thumbStyle.left - 2}px, 0, 0)`,
            width: `${thumbStyle.width}px`,
          }}
        />
      )}

      {options.map((opt) => {
        const Icon = opt.icon;
        const isActive = opt.id === value;
        return (
          <Tooltip
            key={opt.id}
            label={opt.title ?? opt.label}
            placement="bottom"
            disabled={!opt.title}
          >
            <button
              ref={(el) => {
                btnRefs.current[opt.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-label={opt.title ?? opt.label}
              onClick={() => onChange(opt.id)}
              className={`relative z-[1] flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] font-medium cursor-pointer active:scale-[0.97] glass-spring ${
                compact ? 'h-6 px-2 text-[11px]' : 'h-7 px-2.5 text-xs'
              } ${
                isActive
                  ? 'text-[color:var(--text-primary)]'
                  : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
              }`}
            >
              {Icon && (
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? 'text-[color:var(--accent-primary)]' : 'text-[color:var(--text-muted)]'
                  }`}
                />
              )}
              <span>{opt.label}</span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
