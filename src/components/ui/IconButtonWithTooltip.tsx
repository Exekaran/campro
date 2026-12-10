import React from 'react';
import { Tooltip, type TooltipPlacement } from '@/components/ui/Tooltip';

interface IconButtonWithTooltipProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  label: string;
  shortcut?: string;
  description?: string;
  active?: boolean;
  size?: 'sm' | 'md' | 'lg';
  placement?: TooltipPlacement;
  wrapperClassName?: string;
  children: React.ReactNode;
}

export const IconButtonWithTooltip: React.FC<IconButtonWithTooltipProps> = ({
  label,
  shortcut,
  description,
  active = false,
  size = 'md',
  placement = 'bottom',
  wrapperClassName = 'inline-flex items-center',
  className = '',
  children,
  onClick,
  ...rest
}) => {
  const sizeClass =
    size === 'sm' ? 'h-7 min-w-7 px-1.5' : size === 'lg' ? 'h-9 min-w-9 px-3' : 'h-8 min-w-8 px-2';

  return (
    <Tooltip
      label={label}
      shortcut={shortcut}
      description={description}
      placement={placement}
      className={wrapperClassName}
    >
      <button
        type="button"
        aria-label={shortcut ? `${label} (${shortcut})` : label}
        onClick={onClick}
        className={`inline-flex items-center justify-center gap-1.5 rounded-[8px] border text-xs font-medium cursor-pointer active:scale-[0.97] disabled:opacity-35 disabled:pointer-events-none glass-spring ${sizeClass} ${
          active
            ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border-[color:var(--accent-primary)]/45'
            : 'bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] border-[color:var(--border-hairline)] hover:bg-[color:var(--surface-control-hover)] hover:text-[color:var(--text-primary)] hover:border-[color:var(--border-strong)]'
        } ${className}`}
        {...rest}
      >
        {children}
      </button>
    </Tooltip>
  );
};
