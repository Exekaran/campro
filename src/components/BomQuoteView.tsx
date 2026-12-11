import React, { useMemo, useRef, useState } from 'react';
import {
  Building2,
  Cable,
  Download,
  FileCode2,
  FileDown,
  FileSpreadsheet,
  HardDrive,
  ImagePlus,
  ReceiptIndianRupee,
  RotateCcw,
  ShieldCheck,
  Upload,
  Zap,
} from 'lucide-react';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { Tooltip } from '@/components/ui/Tooltip';
import { CABLE_TYPES } from '@/data/cameras';
import { calculateProjectBom } from '@/engine/bom';
import {
  calculateCableOrderLengthM,
  calculateCameraDori,
  evaluateCableRunCompliance,
  formatInr,
} from '@/engine/optics';
import { exportBomCsv } from '@/export/csvExport';
import { exportProjectJson, parseProjectBackupJson } from '@/export/projectBackup';
import { useAuthStore } from '@/store/useAuthStore';
import { useProjectStore } from '@/store/useProjectStore';

export const BomQuoteView: React.FC = () => {
  const [activeSubTab, setActiveSubTab] = useState<'boq' | 'schedule' | 'engineering'>('boq');
  const projectName = useProjectStore((s) => s.projectName);
  const clientName = useProjectStore((s) => s.clientName);
  const siteAddress = useProjectStore((s) => s.siteAddress);
  const setClientMeta = useProjectStore((s) => s.setClientMeta);
  const cameras = useProjectStore((s) => s.cameras);
  const cableRoutes = useProjectStore((s) => s.cableRoutes);
  const scale = useProjectStore((s) => s.scale);
  const bomSettings = useProjectStore((s) => s.bomSettings);
  const setBomSettings = useProjectStore((s) => s.setBomSettings);
  const importProjectBackup = useProjectStore((s) => s.importProjectBackup);

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const jsonImportRef = useRef<HTMLInputElement | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 4000);
  };

  const boq = useMemo(
    () => calculateProjectBom(cameras, cableRoutes, scale.pixelsPerMeter, bomSettings),
    [cameras, cableRoutes, scale.pixelsPerMeter, bomSettings]
  );

  const sanitizeNumber = (raw: string, min: number, max: number, fallback: number): number => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };

  const handleUnitPriceChange = (overrideKey: string, valueStr: string) => {
    const parsed = sanitizeNumber(valueStr, 0, 10_000_000, 0);
    setBomSettings({
      priceOverrides: {
        ...(bomSettings.priceOverrides ?? {}),
        [overrideKey]: parsed,
      },
    });
  };

  const handleResetRowPrice = (overrideKey: string) => {
    const next = { ...(bomSettings.priceOverrides ?? {}) };
    delete next[overrideKey];
    setBomSettings({ priceOverrides: next });
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBomSettings({ companyLogoDataUrl: reader.result });
        showNotice('Company logo attached for PDF Cover Page.');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleJsonImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseProjectBackupJson(text);
      importProjectBackup(parsed);
      showNotice(`Imported "${file.name}" cleanly.`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to parse project JSON.');
    } finally {
      e.target.value = '';
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const { exportProjectPdf } = await import('@/export/pdfExport');
      await exportProjectPdf(useProjectStore.getState());
      showNotice('3-page branded PDF proposal downloaded.');
    } catch {
      showNotice('Failed to generate PDF proposal. Verify attached logo image format.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportDxf = async () => {
    const { exportProjectDxf } = await import('@/export/dxfExport');
    exportProjectDxf(useProjectStore.getState());
    showNotice('AutoCAD DXF exported with WALLS, CAMERAS, FOV, and CABLES layers.');
  };

  const overrideCount = Object.keys(bomSettings.priceOverrides ?? {}).length;

  return (
    <div
      id="cad-export-viewport"
      className="w-full h-full overflow-y-auto overscroll-contain bg-[color:var(--canvas-bg)] pt-[64px] pb-8 px-4 sm:px-6"
    >
      <div className="max-w-5xl mx-auto space-y-4">
        {/* Hidden file inputs */}
        <input
          ref={logoInputRef}
          type="file"
          accept="image/*"
          onChange={handleLogoUpload}
          className="hidden"
        />
        <input
          ref={jsonImportRef}
          type="file"
          accept=".json,application/json"
          onChange={handleJsonImport}
          className="hidden"
        />

        {/* Header & Client Info */}
        <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] shadow-floating rounded-[12px] p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-2 flex-1 min-w-0">
              <div className="flex items-center gap-2 text-[color:var(--accent-primary)] text-xs font-semibold uppercase tracking-wider">
                <ReceiptIndianRupee className="w-4 h-4" />
                Indian GST BOQ & Commercial Quotation
              </div>
              <h1 className="text-xl font-bold text-[color:var(--text-primary)]">{projectName}</h1>
              <div className="grid sm:grid-cols-2 gap-2 pt-1">
                <input
                  value={clientName}
                  onChange={(e) => setClientMeta({ clientName: e.target.value })}
                  placeholder="Client Name"
                  className="h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 text-xs text-[color:var(--text-primary)] focus:border-[color:var(--accent-primary)]"
                />
                <input
                  value={siteAddress}
                  onChange={(e) => setClientMeta({ siteAddress: e.target.value })}
                  placeholder="Site Address / City"
                  className="h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 text-xs text-[color:var(--text-primary)] focus:border-[color:var(--accent-primary)]"
                />
              </div>
            </div>

            <div className="bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[10px] px-5 py-3 text-right shrink-0">
              <div className="text-[11px] text-[color:var(--text-secondary)]">
                Grand Total (Incl. {bomSettings.gstPercent}% GST)
              </div>
              <div className="text-2xl font-mono-cad font-bold text-[#30D158] mt-0.5">
                {formatInr(boq.grandTotal)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[color:var(--border-hairline)]">
            <Tooltip
              label="Export 3-Page Branded PDF"
              description="Generate Cover Page, Site Plan Snapshot, Camera Schedule & GST Quotation"
              placement="bottom"
            >
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                className="h-9 flex items-center gap-1.5 px-3 rounded-[8px] text-xs font-semibold bg-[color:var(--accent-primary)] hover:bg-[color:var(--accent-hover)] text-white cursor-pointer disabled:opacity-60 active:scale-[0.97] glass-spring"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{exportingPdf ? 'Generating PDF...' : 'Export 3-Page PDF'}</span>
              </button>
            </Tooltip>
            <Tooltip
              label="Export AutoCAD DXF"
              description="Save WALLS, CAMERAS, FOV & CABLES into layered .dxf CAD file"
              placement="bottom"
            >
              <button
                type="button"
                onClick={handleExportDxf}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-xs font-medium bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] text-[#FF9F0A] border border-[color:var(--border-hairline)] cursor-pointer active:scale-[0.97] glass-spring"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>DXF</span>
              </button>
            </Tooltip>
            <Tooltip
              label="Export BOQ Spreadsheet (.csv)"
              description="Download itemized Bill of Materials, GST summary & Camera Schedule for Excel"
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => {
                  exportBomCsv(useProjectStore.getState());
                  showNotice('BOQ Spreadsheet (.csv) downloaded for Excel.');
                }}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-xs font-medium bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] text-[#5AC8FA] border border-[color:var(--border-hairline)] cursor-pointer active:scale-[0.97] glass-spring"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>BOQ CSV</span>
              </button>
            </Tooltip>
            <Tooltip
              label="Export Project (.json)"
              description="Save full editable backup (disabled in Guest mode)"
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => {
                  if (useAuthStore.getState().session?.mode === 'guest') {
                    showNotice('Guest workspaces cannot save project files. Sign in to save safely.');
                    return;
                  }
                  exportProjectJson(useProjectStore.getState());
                  showNotice('Project backup (.json) downloaded.');
                }}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-xs font-medium bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] border border-[color:var(--border-hairline)] cursor-pointer active:scale-[0.97] glass-spring"
              >
                <Download className="w-3.5 h-3.5 text-[#30D158]" />
                <span>Export Project (.json)</span>
              </button>
            </Tooltip>
            <Tooltip
              label="Import Project (.json)"
              description="Restore a previously saved DrishtiCAD .json project file"
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => jsonImportRef.current?.click()}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-xs font-medium bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)] border border-[color:var(--border-hairline)] cursor-pointer active:scale-[0.97] glass-spring"
              >
                <Upload className="w-3.5 h-3.5 text-[color:var(--accent-ai)]" />
                <span>Import Project (.json)</span>
              </button>
            </Tooltip>
          </div>
        </div>

        {notice && (
          <div className="bg-[color:var(--accent-tint)] border border-[color:var(--accent-primary)]/40 text-[color:var(--text-primary)] text-xs font-mono-cad px-4 py-2 rounded-[10px]">
            {notice}
          </div>
        )}

        {/* Installer Branding Card (for Page 1 Branded PDF Cover) */}
        <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[12px] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {bomSettings.companyLogoDataUrl ? (
              <img
                src={bomSettings.companyLogoDataUrl}
                alt="Installer Logo"
                className="w-12 h-12 rounded-[8px] object-contain bg-white p-1 border border-[color:var(--border-hairline)] shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-[8px] bg-[color:var(--surface-control)] border border-dashed border-[color:var(--border-strong)] flex items-center justify-center text-[color:var(--text-muted)] shrink-0">
                <ImagePlus className="w-5 h-5" />
              </div>
            )}
            <div className="space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[color:var(--text-secondary)]">
                PDF Cover Branding & Logo
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Tooltip label="Upload Installer Company Logo" description="Shown on Page 1 Cover of PDF Quotation" placement="top">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="h-7 px-2.5 rounded-[8px] bg-[color:var(--surface-control)] hover:bg-[color:var(--surface-control-hover)] border border-[color:var(--border-hairline)] text-[11px] text-[color:var(--accent-primary)] font-medium cursor-pointer"
                  >
                    {bomSettings.companyLogoDataUrl ? 'Change Logo' : 'Upload Company Logo'}
                  </button>
                </Tooltip>
                {bomSettings.companyLogoDataUrl && (
                  <Tooltip label="Remove Company Logo" placement="top">
                    <button
                      type="button"
                      onClick={() => setBomSettings({ companyLogoDataUrl: null })}
                      className="h-7 px-2 rounded-[8px] text-[11px] text-[#FF375F] hover:bg-[#FF375F]/10 cursor-pointer"
                    >
                      Remove
                    </button>
                  </Tooltip>
                )}
              </div>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-2.5 flex-1 max-w-xl">
            <div>
              <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
                Installer Company Name
              </label>
              <input
                value={bomSettings.companyName}
                onChange={(e) => setBomSettings({ companyName: e.target.value })}
                placeholder="Your Security Company Pvt. Ltd."
                className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 text-xs text-[color:var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
                Company GSTIN
              </label>
              <input
                value={bomSettings.companyGstin}
                onChange={(e) => setBomSettings({ companyGstin: e.target.value })}
                placeholder="29AABCD1234E1Z5"
                className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 text-xs font-mono-cad text-[color:var(--text-primary)]"
              />
            </div>
          </div>
        </div>

        {/* Engineering Sizing KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[12px] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--text-secondary)]">
              <Building2 className="w-3.5 h-3.5 text-[color:var(--accent-primary)]" /> Cameras & Recorder
            </div>
            <div className="text-lg font-mono-cad font-bold text-[color:var(--text-primary)] mt-1">
              {cameras.length} Units
            </div>
            <div className="text-[10px] text-[color:var(--accent-primary)] truncate">
              {boq.recommendedNvrName} ({cameras.length}/{boq.recommendedNvrChannels || '—'} Ch)
            </div>
          </div>
          <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[12px] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--text-secondary)]">
              <Zap className="w-3.5 h-3.5 text-[#FF9F0A]" /> PoE Budget (+20% Margin)
            </div>
            <div className="text-lg font-mono-cad font-bold text-[#FF9F0A] mt-1">
              {boq.poeBudgetWithHeadroomWatts.toFixed(1)} W
            </div>
            <div className="text-[10px] text-[color:var(--text-muted)] truncate">
              Load: {boq.totalPoeWatts.toFixed(0)}W / {boq.recommendedPoeWatts || '—'}W • {boq.recommendedPoeName}
            </div>
          </div>
          <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[12px] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--text-secondary)]">
              <HardDrive className="w-3.5 h-3.5 text-[color:var(--accent-ai)]" /> Storage ({bomSettings.retentionDays}d)
            </div>
            <div className="text-lg font-mono-cad font-bold text-[color:var(--accent-ai)] mt-1">
              {boq.totalStorageTb.toFixed(2)} TB
            </div>
            <div className="text-[10px] text-[color:var(--text-muted)]">
              {boq.totalBandwidthMbps.toFixed(1)} Mbps • {boq.dailyStorageGb.toFixed(1)} GB/day
            </div>
          </div>
          <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[12px] p-3.5">
            <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--text-secondary)]">
              <Cable className="w-3.5 h-3.5 text-[#BF5AF2]" /> Total Cat6 Cabling
            </div>
            <div className="text-lg font-mono-cad font-bold text-[#BF5AF2] mt-1">
              {boq.totalCat6Meters} m
            </div>
            <div className="text-[10px] text-[color:var(--text-muted)]">
              Max run {boq.maxSingleCableM.toFixed(1)}m {boq.maxSingleCableM > 100 ? '(>100m Alert)' : '(IEEE Pass)'}
            </div>
          </div>
        </div>

        {/* Adjustable Commercial Parameters */}
        <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[12px] p-4 grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
              Retention (Days)
            </label>
            <input
              type="number"
              min={1}
              max={180}
              value={bomSettings.retentionDays}
              onChange={(e) =>
                setBomSettings({
                  retentionDays: sanitizeNumber(
                    e.target.value,
                    1,
                    180,
                    bomSettings.retentionDays
                  ),
                })
              }
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 font-mono-cad text-[color:var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
              Duty Cycle
            </label>
            <select
              aria-label="Recording Duty Cycle"
              value={bomSettings.recordingHoursPerDay ?? 24}
              onChange={(e) =>
                setBomSettings({
                  recordingHoursPerDay: sanitizeNumber(e.target.value, 1, 24, 24),
                })
              }
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2 font-mono-cad text-[color:var(--text-primary)] cursor-pointer"
            >
              <option value={24}>24h Continuous</option>
              <option value={16}>16h Business</option>
              <option value={12}>12h Motion</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
              Recording FPS
            </label>
            <select
              aria-label="Recording FPS"
              value={bomSettings.fps}
              onChange={(e) =>
                setBomSettings({
                  fps: sanitizeNumber(e.target.value, 1, 60, bomSettings.fps),
                })
              }
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 font-mono-cad text-[color:var(--text-primary)] cursor-pointer"
            >
              {[15, 20, 25, 30].map((fpsVal) => (
                <option key={fpsVal} value={fpsVal}>
                  {fpsVal} FPS
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
              Install / Labour per Cam (₹)
            </label>
            <input
              type="number"
              min={0}
              max={500000}
              step={50}
              value={bomSettings.installationPerCamInr}
              onChange={(e) => {
                const nextOverrides = { ...(bomSettings.priceOverrides ?? {}) };
                delete nextOverrides['install:per-cam'];
                setBomSettings({
                  installationPerCamInr: sanitizeNumber(
                    e.target.value,
                    0,
                    500_000,
                    bomSettings.installationPerCamInr
                  ),
                  priceOverrides: nextOverrides,
                });
              }}
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 font-mono-cad text-[color:var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
              Cable Slack (%)
            </label>
            <input
              type="number"
              min={0}
              max={40}
              value={bomSettings.cableSlackPercent}
              onChange={(e) =>
                setBomSettings({
                  cableSlackPercent: sanitizeNumber(
                    e.target.value,
                    0,
                    40,
                    bomSettings.cableSlackPercent
                  ),
                })
              }
              className="w-full h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2.5 font-mono-cad text-[color:var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[color:var(--text-muted)] mb-1">
              GST % / Discount %
            </label>
            <div className="flex gap-1.5">
              <input
                type="number"
                aria-label="GST Percent"
                min={0}
                max={28}
                value={bomSettings.gstPercent}
                onChange={(e) =>
                  setBomSettings({
                    gstPercent: sanitizeNumber(e.target.value, 0, 28, bomSettings.gstPercent),
                  })
                }
                className="w-1/2 h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2 font-mono-cad text-[color:var(--text-primary)]"
              />
              <input
                type="number"
                aria-label="Discount Percent"
                min={0}
                max={50}
                value={bomSettings.discountPercent}
                onChange={(e) =>
                  setBomSettings({
                    discountPercent: sanitizeNumber(
                      e.target.value,
                      0,
                      50,
                      bomSettings.discountPercent
                    ),
                  })
                }
                className="w-1/2 h-8 bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] rounded-[8px] px-2 font-mono-cad text-[color:var(--text-primary)]"
              />
            </div>
          </div>
        </div>

        {/* Itemized Editable BOQ Table / Camera Schedule Preview */}
        <div className="bg-[color:var(--surface-solid)] border border-[color:var(--border-hairline)] rounded-[12px] overflow-hidden">
          <div className="px-4 py-2.5 bg-[color:var(--surface-control)] border-b border-[color:var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl
              options={[
                { id: 'boq', label: 'Priced GST BOQ (INR)' },
                { id: 'schedule', label: `Camera Schedule (${cameras.length})` },
                { id: 'engineering', label: `Cable & PoE Audit (${cableRoutes.length})` },
              ]}
              value={activeSubTab}
              onChange={setActiveSubTab}
              ariaLabel="BOM Table View"
              compact
            />
            {activeSubTab === 'boq' && overrideCount > 0 && (
              <button
                type="button"
                onClick={() => setBomSettings({ priceOverrides: {} })}
                className="flex items-center gap-1 text-[11px] text-[#FF9F0A] hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Reset {overrideCount} Custom Price
                {overrideCount > 1 ? 's' : ''}
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
          {activeSubTab === 'engineering' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[color:var(--surface-control)]/70 border-b border-[color:var(--border-hairline)] text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
                  <th className="py-3 px-4">Cable Run</th>
                  <th className="py-3 px-4">Cable Spec</th>
                  <th className="py-3 px-4 text-right">2D / Drop / Total</th>
                  <th className="py-3 px-4 text-right">48V PoE Delivery</th>
                  <th className="py-3 px-4 text-right">IEEE 100m Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--border-hairline)]">
                {cableRoutes.map((cab) => {
                  const spec = CABLE_TYPES.find((t) => t.id === cab.cableTypeId) ?? CABLE_TYPES[0];
                  const linkedCam = cab.cameraId
                    ? cameras.find((c) => c.id === cab.cameraId)
                    : undefined;
                  const dropM = linkedCam ? linkedCam.mountingHeightM : cab.verticalDropM;
                  const calc = calculateCableOrderLengthM(
                    cab.points,
                    scale.pixelsPerMeter,
                    dropM,
                    bomSettings.cableSlackPercent
                  );
                  const audit = evaluateCableRunCompliance(
                    calc.totalWithSlackM,
                    linkedCam?.powerWatts ?? 7.5
                  );
                  const pillColor =
                    audit.status === 'over-limit'
                      ? 'bg-[#FF375F]/15 text-[#FF375F] border-[#FF375F]/40'
                      : audit.status === 'caution'
                      ? 'bg-[#FF9F0A]/15 text-[#FF9F0A] border-[#FF9F0A]/40'
                      : 'bg-[#30D158]/15 text-[#30D158] border-[#30D158]/40';
                  return (
                    <tr key={cab.id} className="hover:bg-[color:var(--surface-control-hover)]/60">
                      <td className="py-2.5 px-4 font-mono-cad font-semibold text-[color:var(--accent-primary)]">
                        {cab.label}
                        {linkedCam && (
                          <span className="ml-1.5 text-[10px] font-normal text-[color:var(--text-muted)]">
                            ({linkedCam.powerWatts}W)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-[color:var(--text-primary)]">{spec.shortName}</td>
                      <td className="py-2.5 px-4 text-right font-mono-cad text-[color:var(--text-secondary)]">
                        {calc.horizontalM.toFixed(1)}m + {calc.verticalDropM.toFixed(1)}m →{' '}
                        <strong className="text-[color:var(--text-primary)]">
                          {calc.totalWithSlackM.toFixed(1)}m
                        </strong>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-cad text-[color:var(--text-primary)]">
                        {audit.deliveredVoltageV}V{' '}
                        <span className="text-[10px] text-[color:var(--text-muted)]">
                          (-{audit.voltageDropV}V)
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono-cad font-semibold border ${pillColor}`}>
                          {audit.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {cableRoutes.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[color:var(--text-muted)]">
                      No cable routes drawn yet. Use Auto-Route Cables or tool L in 2D Plan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : activeSubTab === 'schedule' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[color:var(--surface-control)]/70 border-b border-[color:var(--border-hairline)] text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
                  <th className="py-3 px-4">ID / Label</th>
                  <th className="py-3 px-4">Model</th>
                  <th className="py-3 px-4 text-right">Height / Tilt</th>
                  <th className="py-3 px-4 text-right">Focal / H-FOV</th>
                  <th className="py-3 px-4 text-right">ID / Recog / Obs / Det (m)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--border-hairline)]">
                {cameras.map((cam, idx) => {
                  const dori = calculateCameraDori(
                    cam,
                    bomSettings.retentionDays,
                    bomSettings.fps,
                    bomSettings.recordingHoursPerDay ?? 24
                  );
                  return (
                    <tr key={cam.id} className="hover:bg-[color:var(--surface-control-hover)]/60">
                      <td className="py-2.5 px-4 font-mono-cad font-semibold text-[color:var(--accent-primary)]">
                        #{idx + 1} {cam.label}
                      </td>
                      <td className="py-2.5 px-4 text-[color:var(--text-primary)]">
                        {cam.brand} {cam.model}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-cad text-[color:var(--text-secondary)]">
                        {cam.mountingHeightM.toFixed(1)}m / {cam.tiltDeg}°
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-cad text-[color:var(--text-secondary)]">
                        {cam.focalLengthMm.toFixed(1)}mm / {dori.hFovDeg.toFixed(0)}°
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-cad text-[color:var(--text-primary)]">
                        <span className="text-[#FF375F]">{dori.effectiveIdentificationM.toFixed(1)}</span>
                        {' / '}
                        <span className="text-[#FF9F0A]">{dori.effectiveRecognitionM.toFixed(1)}</span>
                        {' / '}
                        <span className="text-[#30D158]">{dori.effectiveObservationM.toFixed(1)}</span>
                        {' / '}
                        <span className="text-[#64D2FF]">{dori.effectiveDetectionM.toFixed(1)}</span>
                      </td>
                    </tr>
                  );
                })}
                {cameras.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[color:var(--text-muted)]">
                      No cameras placed yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[color:var(--surface-control)]/70 border-b border-[color:var(--border-hairline)] text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Item Description</th>
                <th className="py-3 px-4 text-right">Qty</th>
                <th className="py-3 px-4 text-right">Unit Rate (₹)</th>
                <th className="py-3 px-4 text-right">Amount (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[color:var(--border-hairline)]">
              {boq.rows.map((row) => {
                const isOverridden =
                  (bomSettings.priceOverrides ?? {})[row.overrideKey] !== undefined;
                return (
                  <tr key={row.overrideKey} className="hover:bg-[color:var(--surface-control-hover)]/60">
                    <td className="py-2.5 px-4">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[color:var(--surface-control)] border border-[color:var(--border-hairline)] text-[color:var(--accent-primary)]">
                        {row.category}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[color:var(--text-primary)]">{row.item}</td>
                    <td className="py-2.5 px-4 text-right font-mono-cad text-[color:var(--text-secondary)] whitespace-nowrap">
                      {row.qtyDisplay}
                    </td>
                    <td className="py-2 px-4 text-right font-mono-cad">
                      <div className="inline-flex items-center justify-end gap-1">
                        {isOverridden && (
                          <Tooltip label={`Restore Default Rate (₹${row.defaultRate})`} placement="top">
                            <button
                              type="button"
                              onClick={() => handleResetRowPrice(row.overrideKey)}
                              className="p-1 text-[#FF9F0A] cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          </Tooltip>
                        )}
                        <input
                          type="number"
                          min={0}
                          aria-label={`Unit price for ${row.item}`}
                          value={row.rate}
                          onChange={(e) => handleUnitPriceChange(row.overrideKey, e.target.value)}
                          className={`w-24 h-7 text-right bg-[color:var(--surface-control)] border rounded-[6px] px-2 font-mono-cad ${
                            isOverridden
                              ? 'border-[#FF9F0A]/60 text-[#FF9F0A]'
                              : 'border-[color:var(--border-hairline)] text-[color:var(--text-primary)]'
                          }`}
                        />
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono-cad font-semibold text-[color:var(--text-primary)] whitespace-nowrap">
                      {formatInr(row.amount)}
                    </td>
                  </tr>
                );
              })}
              {boq.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[color:var(--text-muted)]">
                    Place cameras or cables in the 2D Floor Plan to generate your BOQ automatically.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          )}
          </div>

          {/* Totals Footer */}
          {activeSubTab === 'boq' && boq.rows.length > 0 && (
            <div className="bg-[color:var(--surface-control)] border-t border-[color:var(--border-hairline)] p-4 flex flex-col items-end gap-1.5 text-xs font-mono-cad">
              <div className="flex justify-between w-64 text-[color:var(--text-secondary)]">
                <span>Subtotal (Excl. Tax)</span>
                <span>{formatInr(boq.subtotal)}</span>
              </div>
              {boq.discount > 0 && (
                <div className="flex justify-between w-64 text-[#FF9F0A]">
                  <span>Discount ({bomSettings.discountPercent}%)</span>
                  <span>-{formatInr(boq.discount)}</span>
                </div>
              )}
              <div className="flex justify-between w-64 text-[color:var(--text-secondary)]">
                <span>GST ({bomSettings.gstPercent}% HSN 8525)</span>
                <span>{formatInr(boq.gst)}</span>
              </div>
              <div className="flex justify-between w-64 text-sm font-bold text-[#30D158] pt-1.5 border-t border-[color:var(--border-hairline)]">
                <span>Grand Total</span>
                <span>{formatInr(boq.grandTotal)}</span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[color:var(--text-muted)] pb-4">
          <ShieldCheck className="w-4 h-4 text-[#30D158]" />
          <span>
            Indicative Indian system-integrator pricing in INR. Edit any unit price inline above; changes reflect directly in your 3-page PDF quotation.
          </span>
        </div>
      </div>
    </div>
  );
};
