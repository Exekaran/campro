import React from 'react';

interface GlassPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export const GlassPanel: React.FC<GlassPanelProps> = ({
  children,
  className = '',
  style,
  ...rest
}) => {
  return (
    <div
      className={`glass-panel text-[color:var(--text-primary)] ${className}`}
      style={style}
      {...rest}
    >
      {children}
    </div>
  );
};
