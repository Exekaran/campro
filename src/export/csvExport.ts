import { calculateProjectBom } from '../engine/bom.ts';
import { triggerBlobDownload } from './download.ts';
import type { ProjectState } from '../types/project.ts';

function csvCell(val: string | number): string {
  const s = String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Generates an Excel-compatible UTF-8 BOM CSV file containing itemized BOQ quantities,
 * unit INR rates, discounts, GST, and total payable amount.
 */
export function buildBomCsvString(state: ProjectState): string {
  const boq = calculateProjectBom(
    state.cameras,
    state.cableRoutes,
    state.scale.pixelsPerMeter,
    state.bomSettings
  );

  const lines: string[] = [
    ['Project', state.projectName, 'Client', state.clientName, 'GSTIN', state.bomSettings.companyGstin]
      .map(csvCell)
      .join(','),
    ['Site Address', state.siteAddress, 'Scale', `1m = ${state.scale.pixelsPerMeter}px`]
      .map(csvCell)
      .join(','),
    '',
    ['Category', 'Item Description', 'Qty', 'Unit Rate (INR)', 'Amount (INR)'].map(csvCell).join(','),
  ];

  for (const row of boq.rows) {
    lines.push(
      [row.category, row.item, row.qtyDisplay, row.rate, Math.round(row.amount)]
        .map(csvCell)
        .join(',')
    );
  }

  lines.push('');
  lines.push(['', '', '', 'Subtotal (Excl. Tax)', Math.round(boq.subtotal)].map(csvCell).join(','));
  if (boq.discount > 0) {
    lines.push(
      ['', '', '', `Discount (${state.bomSettings.discountPercent}%)`, -Math.round(boq.discount)]
        .map(csvCell)
        .join(',')
    );
  }
  lines.push(
    ['', '', '', `GST (${state.bomSettings.gstPercent}%)`, Math.round(boq.gst)]
      .map(csvCell)
      .join(',')
  );
  lines.push(['', '', '', 'Grand Total (INR)', Math.round(boq.grandTotal)].map(csvCell).join(','));

  return `\uFEFF${lines.join('\r\n')}`;
}

export function exportBomCsv(state: ProjectState): void {
  const csv = buildBomCsvString(state);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const slug = state.projectName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  triggerBlobDownload(blob, `${slug || 'drishti-boq'}-boq.csv`);
}
