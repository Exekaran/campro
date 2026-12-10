import {
  CABLE_TYPES,
  NVR_TIERS,
  POE_SWITCH_TIERS,
  SURVEILLANCE_HDD_TIERS,
} from '../data/cameras.ts';
import {
  calculateCableOrderLengthM,
  calculateCameraDori,
} from './optics.ts';
import type { BomSettings, CableRoute, PlacedCamera } from '../types/project.ts';

export interface BomLineItem {
  overrideKey: string;
  category: 'IP Camera' | 'Recorder' | 'Networking' | 'Storage' | 'Cabling' | 'Services';
  item: string;
  qtyDisplay: string;
  qtyCount: number;
  defaultRate: number;
  rate: number;
  amount: number;
}

export interface ProjectBomSummary {
  rows: BomLineItem[];
  camCount: number;
  totalPoeWatts: number;
  poeBudgetWithHeadroomWatts: number;
  recommendedNvrName: string;
  recommendedNvrChannels: number;
  recommendedPoeName: string;
  recommendedPoePorts: number;
  recommendedPoeWatts: number;
  totalBandwidthMbps: number;
  dailyStorageGb: number;
  totalStorageTb: number;
  totalCat6Meters: number;
  maxSingleCableM: number;
  subtotal: number;
  discount: number;
  taxable: number;
  gst: number;
  grandTotal: number;
}

export function calculateProjectBom(
  cameras: PlacedCamera[],
  cableRoutes: CableRoute[],
  pixelsPerMeter: number,
  bomSettings: BomSettings
): ProjectBomSummary {
  const overrides = bomSettings.priceOverrides ?? {};
  const camCount = cameras.length;
  const totalPoeWatts = cameras.reduce((acc, c) => acc + c.powerWatts, 0);
  // Require +20% PoE headroom per security engineering standard
  const poeBudgetWithHeadroomWatts = totalPoeWatts * 1.2;

  const hoursPerDay = bomSettings.recordingHoursPerDay ?? 24;
  const totalBandwidthMbps = cameras.reduce(
    (acc, c) =>
      acc +
      calculateCameraDori(c, bomSettings.retentionDays, bomSettings.fps, hoursPerDay).bandwidthMbps,
    0
  );
  const totalStorageTb = cameras.reduce(
    (acc, c) =>
      acc +
      calculateCameraDori(c, bomSettings.retentionDays, bomSettings.fps, hoursPerDay).storage30DaysTb,
    0
  );

  const groupedCams = new Map<
    string,
    { brand: string; model: string; qty: number; defaultRate: number }
  >();
  for (const c of cameras) {
    const prev = groupedCams.get(c.catalogId);
    if (prev) {
      prev.qty += 1;
    } else {
      groupedCams.set(c.catalogId, {
        brand: c.brand,
        model: c.model,
        qty: 1,
        defaultRate: c.priceINR,
      });
    }
  }

  const rows: BomLineItem[] = [];

  for (const [catalogId, g] of groupedCams.entries()) {
    const key = `cam:${catalogId}`;
    const rate = overrides[key] ?? g.defaultRate;
    rows.push({
      overrideKey: key,
      category: 'IP Camera',
      item: `${g.brand} ${g.model} (HSN 85258900)`,
      qtyDisplay: `${g.qty} Nos`,
      qtyCount: g.qty,
      defaultRate: g.defaultRate,
      rate,
      amount: g.qty * rate,
    });
  }

  let recommendedNvrName = 'None';
  let recommendedNvrChannels = 0;
  let recommendedPoeName = 'None';
  let recommendedPoePorts = 0;
  let recommendedPoeWatts = 0;

  if (camCount > 0) {
    const chNeeded = bomSettings.nvrChannelMargin ? camCount + 2 : camCount;
    const nvr =
      NVR_TIERS.find((n) => n.channels >= chNeeded) ?? NVR_TIERS[NVR_TIERS.length - 1];
    recommendedNvrName = nvr.name;
    recommendedNvrChannels = nvr.channels;
    const nvrKey = `nvr:${nvr.channels}`;
    const nvrRate = overrides[nvrKey] ?? nvr.priceInr;
    rows.push({
      overrideKey: nvrKey,
      category: 'Recorder',
      item: nvr.name,
      qtyDisplay: '1 No',
      qtyCount: 1,
      defaultRate: nvr.priceInr,
      rate: nvrRate,
      amount: nvrRate,
    });

    const poe =
      POE_SWITCH_TIERS.find(
        (p) => p.ports >= camCount && p.watts >= poeBudgetWithHeadroomWatts
      ) ?? POE_SWITCH_TIERS[POE_SWITCH_TIERS.length - 1];
    recommendedPoeName = poe.name;
    recommendedPoePorts = poe.ports;
    recommendedPoeWatts = poe.watts;
    const poeKey = `poe:${poe.ports}`;
    const poeRate = overrides[poeKey] ?? poe.priceInr;
    rows.push({
      overrideKey: poeKey,
      category: 'Networking',
      item: `${poe.name} (Load ${totalPoeWatts.toFixed(0)}W +20% = ${poeBudgetWithHeadroomWatts.toFixed(0)}W / ${poe.watts}W)`,
      qtyDisplay: '1 No',
      qtyCount: 1,
      defaultRate: poe.priceInr,
      rate: poeRate,
      amount: poeRate,
    });

    const targetTb = Math.max(1, Math.ceil(totalStorageTb));
    const hdd =
      SURVEILLANCE_HDD_TIERS.find((h) => h.tb >= targetTb) ??
      SURVEILLANCE_HDD_TIERS[SURVEILLANCE_HDD_TIERS.length - 1];
    const hddQty = Math.max(1, Math.ceil(targetTb / hdd.tb));
    const hddKey = `hdd:${hdd.tb}`;
    const hddRate = overrides[hddKey] ?? hdd.priceInr;
    rows.push({
      overrideKey: hddKey,
      category: 'Storage',
      item: `${hdd.name} (${bomSettings.retentionDays}d H.265+)`,
      qtyDisplay: `${hddQty} Nos`,
      qtyCount: hddQty,
      defaultRate: hdd.priceInr,
      rate: hddRate,
      amount: hddQty * hddRate,
    });
  }

  const cableTotals = new Map<string, number>();
  let totalCat6Meters = 0;
  let maxSingleCableM = 0;

  for (const cb of cableRoutes) {
    const linkedCam = cb.cameraId ? cameras.find((c) => c.id === cb.cameraId) : undefined;
    const dropM = linkedCam ? linkedCam.mountingHeightM : cb.verticalDropM;
    const calc = calculateCableOrderLengthM(
      cb.points,
      pixelsPerMeter,
      dropM,
      bomSettings.cableSlackPercent
    );
    cableTotals.set(cb.cableTypeId, (cableTotals.get(cb.cableTypeId) ?? 0) + calc.totalWithSlackM);
    maxSingleCableM = Math.max(maxSingleCableM, calc.totalWithSlackM);
    if (cb.cableTypeId.startsWith('cat6')) {
      totalCat6Meters += calc.totalWithSlackM;
    }
  }

  for (const [id, meters] of cableTotals.entries()) {
    const spec = CABLE_TYPES.find((c) => c.id === id) ?? CABLE_TYPES[0];
    const qtyM = Math.ceil(meters);
    const cableKey = `cable:${id}`;
    const cableRate = overrides[cableKey] ?? spec.pricePerMeterInr;
    rows.push({
      overrideKey: cableKey,
      category: 'Cabling',
      item: `${spec.name} (+${bomSettings.cableSlackPercent}% slack)`,
      qtyDisplay: `${qtyM} m`,
      qtyCount: qtyM,
      defaultRate: spec.pricePerMeterInr,
      rate: cableRate,
      amount: qtyM * cableRate,
    });
  }

  if (camCount > 0 && bomSettings.installationPerCamInr > 0) {
    const installKey = 'install:per-cam';
    const installRate = overrides[installKey] ?? bomSettings.installationPerCamInr;
    rows.push({
      overrideKey: installKey,
      category: 'Services',
      item: 'Installation, PVC/GI Conduit, RJ45 Termination & NVR Commissioning',
      qtyDisplay: `${camCount} Pts`,
      qtyCount: camCount,
      defaultRate: bomSettings.installationPerCamInr,
      rate: installRate,
      amount: camCount * installRate,
    });
  }

  const subtotal = rows.reduce((acc, r) => acc + r.amount, 0);
  const discount = subtotal * (bomSettings.discountPercent / 100);
  const taxable = subtotal - discount;
  const gst = taxable * (bomSettings.gstPercent / 100);
  const grandTotal = taxable + gst;

  const safeDays = Math.max(1, bomSettings.retentionDays);
  const dailyStorageGb = (totalStorageTb * 1000) / safeDays;

  return {
    rows,
    camCount,
    totalPoeWatts,
    poeBudgetWithHeadroomWatts,
    recommendedNvrName,
    recommendedNvrChannels,
    recommendedPoeName,
    recommendedPoePorts,
    recommendedPoeWatts,
    totalBandwidthMbps,
    dailyStorageGb,
    totalStorageTb,
    totalCat6Meters: Math.ceil(totalCat6Meters),
    maxSingleCableM,
    subtotal,
    discount,
    taxable,
    gst,
    grandTotal,
  };
}
