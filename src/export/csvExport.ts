import { CABLE_TYPES } from '../data/cameras.ts';
import { calculateProjectBom } from '../engine/bom.ts';
import {
  calculateCableOrderLengthM,
  calculateCameraDori,
  evaluateCableRunCompliance,
} from '../engine/optics.ts';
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

  // Section 2: Camera Engineering Schedule
  if (state.cameras.length > 0) {
    lines.push('');
    lines.push(['CAMERA ENGINEERING SCHEDULE'].map(csvCell).join(','));
    lines.push(
      [
        'ID / Label',
        'Model',
        'Height (m)',
        'Tilt (deg)',
        'Focal (mm)',
        'H-FOV (deg)',
        'DORI ID / Rec / Obs / Det (m)',
        'IR (m)',
        'PoE (W)',
        `Storage ${state.bomSettings.retentionDays}d (TB)`,
      ]
        .map(csvCell)
        .join(',')
    );
    for (const cam of state.cameras) {
      const dori = calculateCameraDori(
        cam,
        state.bomSettings.retentionDays,
        state.bomSettings.fps,
        state.bomSettings.recordingHoursPerDay ?? 24
      );
      lines.push(
        [
          cam.label,
          `${cam.brand} ${cam.model}`,
          cam.mountingHeightM.toFixed(1),
          cam.tiltDeg,
          cam.focalLengthMm.toFixed(1),
          dori.hFovDeg.toFixed(0),
          `${dori.effectiveIdentificationM.toFixed(1)} / ${dori.effectiveRecognitionM.toFixed(1)} / ${dori.effectiveObservationM.toFixed(1)} / ${dori.effectiveDetectionM.toFixed(1)}`,
          cam.irRangeM,
          cam.powerWatts,
          dori.storage30DaysTb.toFixed(2),
        ]
          .map(csvCell)
          .join(',')
      );
    }
  }

  // Section 3: Cable & IEEE 802.3af/at PoE Audit
  if (state.cableRoutes.length > 0) {
    lines.push('');
    lines.push(['CABLE & IEEE POE AUDIT'].map(csvCell).join(','));
    lines.push(
      [
        'Cable Run',
        'Cable Spec',
        '2D Path (m)',
        'Vertical Drop (m)',
        `Total + ${state.bomSettings.cableSlackPercent}% Slack (m)`,
        '48V PD Delivery (V)',
        'IEEE 100m Status',
      ]
        .map(csvCell)
        .join(',')
    );
    for (const cab of state.cableRoutes) {
      const spec = CABLE_TYPES.find((c) => c.id === cab.cableTypeId) ?? CABLE_TYPES[0];
      const linkedCam = cab.cameraId
        ? state.cameras.find((c) => c.id === cab.cameraId)
        : undefined;
      const dropM = linkedCam ? linkedCam.mountingHeightM : cab.verticalDropM;
      const calc = calculateCableOrderLengthM(
        cab.points,
        state.scale.pixelsPerMeter,
        dropM,
        state.bomSettings.cableSlackPercent
      );
      const audit = evaluateCableRunCompliance(
        calc.totalWithSlackM,
        linkedCam?.powerWatts ?? 7.5
      );
      lines.push(
        [
          cab.label,
          spec.shortName,
          calc.horizontalM.toFixed(1),
          calc.verticalDropM.toFixed(1),
          calc.totalWithSlackM.toFixed(1),
          audit.deliveredVoltageV,
          audit.label,
        ]
          .map(csvCell)
          .join(',')
      );
    }
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function exportBomCsv(state: ProjectState): void {
  const csv = buildBomCsvString(state);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const slug = state.projectName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  triggerBlobDownload(blob, `${slug || 'drishti-boq'}-boq.csv`);
}
