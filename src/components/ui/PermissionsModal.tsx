import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  HardDrive,
  Loader2,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { useProjectStore } from '@/store/useProjectStore';
import { useUiStore } from '@/store/useUiStore';

type PermStatus = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'ready';

function StatusPill({ status }: { status: PermStatus }) {
  const styles: Record<PermStatus, string> = {
    granted: 'bg-[#30D158]/15 text-[#30D158] border-[#30D158]/40',
    ready: 'bg-[#30D158]/15 text-[#30D158] border-[#30D158]/40',
    prompt: 'bg-[#FF9F0A]/15 text-[#FF9F0A] border-[#FF9F0A]/40',
    denied: 'bg-[#FF375F]/15 text-[#FF375F] border-[#FF375F]/40',
    unsupported: 'bg-[color:var(--surface-control)] text-[color:var(--text-muted)] border-[color:var(--border-hairline)]',
  };
  const labels: Record<PermStatus, string> = {
    granted: 'Allowed',
    ready: 'Active',
    prompt: 'Needs Allow',
    denied: 'Blocked in Browser',
    unsupported: 'Unavailable',
  };
  return (
    <span
      className={`px-2 py-0.5 rounded-full text-[10px] font-mono-cad font-semibold border shrink-0 ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}

export const PermissionsModal: React.FC = () => {
  const open = useUiStore((s) => s.permissionsModalOpen);
  const setOpen = useUiStore((s) => s.setPermissionsModalOpen);
  const pushToast = useUiStore((s) => s.pushToast);
  const setMapConfig = useProjectStore((s) => s.setMapConfig);

  const [geoStatus, setGeoStatus] = useState<PermStatus>('prompt');
  const [storageStatus, setStorageStatus] = useState<PermStatus>('prompt');
  const [clipboardStatus, setClipboardStatus] = useState<PermStatus>('ready');
  const [requesting, setRequesting] = useState(false);

  const refreshStatuses = useCallback(async () => {
    if (typeof navigator === 'undefined') return;

    if (!('geolocation' in navigator)) {
      setGeoStatus('unsupported');
    } else if (navigator.permissions?.query) {
      try {
        const res = await navigator.permissions.query({ name: 'geolocation' });
        setGeoStatus(res.state as PermStatus);
      } catch {
        setGeoStatus('prompt');
      }
    }

    if (navigator.storage?.persisted) {
      try {
        const isPersisted = await navigator.storage.persisted();
        setStorageStatus(isPersisted ? 'granted' : 'prompt');
      } catch {
        setStorageStatus('ready');
      }
    } else {
      setStorageStatus('ready');
    }

    if (navigator.permissions?.query) {
      try {
        const clip = await navigator.permissions.query({
          name: 'clipboard-write' as PermissionName,
        });
        setClipboardStatus(clip.state as PermStatus);
      } catch {
        setClipboardStatus('clipboard' in navigator ? 'ready' : 'unsupported');
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshStatuses();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen, refreshStatuses]);

  if (!open) return null;

  const requestLocation = (): Promise<boolean> =>
    new Promise((resolve) => {
      if (!('geolocation' in navigator)) {
        setGeoStatus('unsupported');
        resolve(false);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGeoStatus('granted');
          setMapConfig({
            centerLat: pos.coords.latitude,
            centerLng: pos.coords.longitude,
            anchorLat: pos.coords.latitude,
            anchorLng: pos.coords.longitude,
            zoom: 19,
          });
          resolve(true);
        },
        (err) => {
          setGeoStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'prompt');
          resolve(false);
        },
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 60000 }
      );
    });

  const handleAllowAll = async () => {
    setRequesting(true);
    try {
      if (navigator.storage?.persist) {
        try {
          const ok = await navigator.storage.persist();
          setStorageStatus(ok ? 'granted' : 'ready');
        } catch {
          setStorageStatus('ready');
        }
      }

      const gpsGranted = await requestLocation();
      await refreshStatuses();

      if (gpsGranted) {
        pushToast('Permissions granted — Satellite GPS & Local Storage active.', 'success');
      } else {
        pushToast(
          'Storage active. Allow Location in browser address bar if you want GPS site lookup.',
          'info'
        );
      }
      setOpen(false);
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="App Permissions Setup"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      className="fixed inset-0 z-[50] bg-black/55 backdrop-blur-sm animate-backdrop-fade flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg glass-panel animate-palette-in overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-[color:var(--border-hairline)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[9px] bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">
                Allow Necessary App Permissions
              </h2>
              <p className="text-[11px] text-[color:var(--text-muted)]">
                Enable browser access for full GPS survey, offline storage &amp; exports
              </p>
            </div>
          </div>
          <Tooltip label="Dismiss" shortcut="Esc" placement="bottom">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Permissions Dialog"
              className="w-7 h-7 flex items-center justify-center rounded-[8px] text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-control-hover)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>

        <div className="p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-3 p-2.5 rounded-[10px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)]">
            <div className="flex items-start gap-2.5 min-w-0">
              <MapPin className="w-4 h-4 text-[color:var(--accent-primary)] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[color:var(--text-primary)]">
                  Location / GPS Access
                </div>
                <div className="text-[11px] text-[color:var(--text-secondary)]">
                  Centers Satellite Map directly onto your current customer survey site.
                </div>
              </div>
            </div>
            <StatusPill status={geoStatus} />
          </div>

          <div className="flex items-center justify-between gap-3 p-2.5 rounded-[10px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)]">
            <div className="flex items-start gap-2.5 min-w-0">
              <HardDrive className="w-4 h-4 text-[#5AC8FA] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[color:var(--text-primary)]">
                  Persistent Project Storage
                </div>
                <div className="text-[11px] text-[color:var(--text-secondary)]">
                  Protects saved floor plans, camera layouts &amp; GST rates offline in browser storage.
                </div>
              </div>
            </div>
            <StatusPill status={storageStatus} />
          </div>

          <div className="flex items-center justify-between gap-3 p-2.5 rounded-[10px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)]">
            <div className="flex items-start gap-2.5 min-w-0">
              <ClipboardCheck className="w-4 h-4 text-[#FF9F0A] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[color:var(--text-primary)]">
                  Clipboard &amp; Share Access
                </div>
                <div className="text-[11px] text-[color:var(--text-secondary)]">
                  Allows quick copy/paste of GPS coordinates and quotation summaries.
                </div>
              </div>
            </div>
            <StatusPill status={clipboardStatus} />
          </div>

          <div className="flex items-center justify-between gap-3 p-2.5 rounded-[10px] bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)]">
            <div className="flex items-start gap-2.5 min-w-0">
              <FileCheck2 className="w-4 h-4 text-[#30D158] shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-[color:var(--text-primary)]">
                  File Import &amp; PDF/DXF/CSV Downloads
                </div>
                <div className="text-[11px] text-[color:var(--text-secondary)]">
                  Reads uploaded PDF/PNG blueprints locally (never uploaded to external servers).
                </div>
              </div>
            </div>
            <StatusPill status="ready" />
          </div>

          {geoStatus === 'denied' && (
            <div className="flex items-start gap-2 p-2.5 rounded-[8px] bg-[#FF375F]/12 border border-[#FF375F]/35 text-[11px] text-[#FF375F]">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Location is currently blocked by your browser settings. Click the lock/site-info
                icon in the address bar to set Location to Allow.
              </span>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[color:var(--border-hairline)] bg-[color:var(--surface-control)]/50 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-8 px-3 rounded-[8px] text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] cursor-pointer"
          >
            Continue Offline
          </button>

          <button
            type="button"
            onClick={handleAllowAll}
            disabled={requesting}
            className="h-8 px-4 rounded-[8px] text-xs font-semibold bg-[color:var(--accent-primary)] hover:bg-[color:var(--accent-hover)] text-white inline-flex items-center gap-1.5 shadow-sm disabled:opacity-60 cursor-pointer active:scale-[0.97] glass-spring"
          >
            {requesting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Requesting...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Allow All Permissions</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
