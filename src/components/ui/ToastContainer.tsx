import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { useProjectStore } from '@/store/useProjectStore';
import { getSafeViewportInsets, useUiStore } from '@/store/useUiStore';

export const ToastContainer: React.FC = () => {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);
  const zenMode = useUiStore((s) => s.zenMode);
  const catalogOpen = useUiStore((s) => s.catalogOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const activeMode = useProjectStore((s) => s.activeMode);

  if (toasts.length === 0) return null;

  const safeInsets = getSafeViewportInsets({
    activeMode,
    zenMode,
    catalogOpen,
    inspectorOpen,
  });

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-14 z-[35] flex flex-col gap-2 max-w-xs glass-spring"
      style={{ left: `${Math.max(12, safeInsets.left)}px` }}
    >
      {toasts.map((t) => {
        const Icon =
          t.tone === 'success' ? CheckCircle2 : t.tone === 'warning' ? AlertTriangle : Info;
        const iconColor =
          t.tone === 'success'
            ? 'text-[#30D158]'
            : t.tone === 'warning'
            ? 'text-[#FF9F0A]'
            : 'text-[color:var(--accent-ai)]';

        return (
          <div
            key={t.id}
            className="pointer-events-auto glass-panel animate-toast-in px-3 py-2 flex items-center gap-2 text-xs text-[color:var(--text-primary)]"
          >
            <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
            <span className="flex-1 font-medium leading-snug">{t.message}</span>
            <Tooltip label="Dismiss Notification" placement="top">
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss notification"
                className="p-0.5 rounded text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          </div>
        );
      })}
    </div>
  );
};
