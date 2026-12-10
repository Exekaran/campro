import jsPDF from 'jspdf';
import { CABLE_TYPES } from '@/data/cameras';
import { computeSiteCoverageMetrics } from '@/engine/autoPlace';
import { calculateProjectBom } from '@/engine/bom';
import { calculateCableOrderLengthM, calculateCameraDori } from '@/engine/optics';
import { computeOccludedFovPolygon } from '@/engine/raycast';
import type { ProjectState } from '@/types/project';

function pdfInr(val: number): string {
  return `Rs. ${Math.round(val).toLocaleString('en-IN')}`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function normalizeImageToPng(src: string): Promise<{ dataUrl: string; w: number; h: number } | null> {
  const img = await loadImage(src);
  if (!img || img.naturalWidth === 0 || img.naturalHeight === 0) return null;
  const maxDim = 420;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return { dataUrl: canvas.toDataURL('image/png'), w, h };
}

/**
 * Renders a crisp high-resolution annotated 2D Site Plan (with uploaded plan image,
 * walls, raycast DORI cones, dashed cable routes, NVR rack, and numbered camera pins).
 */
async function renderHighResSitePlanCanvas(state: ProjectState): Promise<string> {
  const width = 1600;
  const height = 940;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#070b12';
  ctx.fillRect(0, 0, width, height);

  const ppm = Math.max(1, state.scale.pixelsPerMeter);
  const xs: number[] = [];
  const ys: number[] = [];

  for (const w of state.walls) {
    xs.push(w.x1, w.x2);
    ys.push(w.y1, w.y2);
  }
  for (const c of state.cameras) {
    const dori = calculateCameraDori(c, state.bomSettings.retentionDays, state.bomSettings.fps);
    const reachPx = Math.min(28, dori.effectiveDetectionM) * ppm;
    xs.push(c.x - reachPx * 0.35, c.x + reachPx * 0.35, c.x);
    ys.push(c.y - reachPx * 0.35, c.y + reachPx * 0.35, c.y);
  }
  for (const n of state.nvrNodes) {
    xs.push(n.x);
    ys.push(n.y);
  }
  if (state.floorPlan.imageUrl && state.floorPlan.width > 0) {
    xs.push(state.floorPlan.offsetX, state.floorPlan.offsetX + state.floorPlan.width);
    ys.push(state.floorPlan.offsetY, state.floorPlan.offsetY + state.floorPlan.height);
  }

  const minX = xs.length > 0 ? Math.min(...xs) : 100;
  const maxX = xs.length > 0 ? Math.max(...xs) : 900;
  const minY = ys.length > 0 ? Math.min(...ys) : 100;
  const maxY = ys.length > 0 ? Math.max(...ys) : 650;

  const pad = 90;
  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);
  const scaleFactor = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
  const tx = (x: number) => (width - spanX * scaleFactor) / 2 + (x - minX) * scaleFactor;
  const ty = (y: number) => (height - spanY * scaleFactor) / 2 + (y - minY) * scaleFactor;

  // Subtle metric grid
  const gridStepPx = ppm * scaleFactor;
  if (gridStepPx >= 10) {
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
    ctx.lineWidth = 1;
    for (let gx = (width / 2) % gridStepPx; gx < width; gx += gridStepPx) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let gy = (height / 2) % gridStepPx; gy < height; gy += gridStepPx) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }
  }

  // Uploaded floor plan backdrop
  if (state.floorPlan.imageUrl && state.floorPlan.width > 0) {
    const planImg = await loadImage(state.floorPlan.imageUrl);
    if (planImg) {
      ctx.save();
      ctx.globalAlpha = Math.max(0.25, state.floorPlan.opacity);
      ctx.drawImage(
        planImg,
        tx(state.floorPlan.offsetX),
        ty(state.floorPlan.offsetY),
        state.floorPlan.width * scaleFactor,
        state.floorPlan.height * scaleFactor
      );
      ctx.restore();
    }
  }

  const drawFovRing = (pts: number[], fill: string, stroke: string) => {
    if (pts.length < 6) return;
    ctx.beginPath();
    ctx.moveTo(tx(pts[0]), ty(pts[1]));
    for (let i = 2; i < pts.length; i += 2) {
      ctx.lineTo(tx(pts[i]), ty(pts[i + 1]));
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };

  // Occluded DORI FOV cones
  for (const cam of state.cameras) {
    const dori = calculateCameraDori(cam, state.bomSettings.retentionDays, state.bomSettings.fps);
    const blindPx = dori.blindSpotDistanceM * ppm;
    drawFovRing(
      computeOccludedFovPolygon(
        cam.x,
        cam.y,
        cam.rotationDeg,
        dori.hFovDeg,
        blindPx,
        dori.effectiveDetectionM * ppm,
        state.walls
      ),
      'rgba(59, 130, 246, 0.16)',
      'rgba(59, 130, 246, 0.45)'
    );
    drawFovRing(
      computeOccludedFovPolygon(
        cam.x,
        cam.y,
        cam.rotationDeg,
        dori.hFovDeg,
        blindPx,
        dori.effectiveObservationM * ppm,
        state.walls
      ),
      'rgba(34, 197, 94, 0.18)',
      'rgba(34, 197, 94, 0.4)'
    );
    drawFovRing(
      computeOccludedFovPolygon(
        cam.x,
        cam.y,
        cam.rotationDeg,
        dori.hFovDeg,
        blindPx,
        dori.effectiveRecognitionM * ppm,
        state.walls
      ),
      'rgba(234, 179, 8, 0.22)',
      'rgba(234, 179, 8, 0.45)'
    );
    drawFovRing(
      computeOccludedFovPolygon(
        cam.x,
        cam.y,
        cam.rotationDeg,
        dori.hFovDeg,
        blindPx,
        dori.effectiveIdentificationM * ppm,
        state.walls
      ),
      'rgba(239, 68, 68, 0.28)',
      'rgba(239, 68, 68, 0.6)'
    );
  }

  // Cable routes + length tags
  for (const cab of state.cableRoutes) {
    if (cab.points.length < 4) continue;
    const spec = CABLE_TYPES.find((c) => c.id === cab.cableTypeId) ?? CABLE_TYPES[0];
    const linkedCam = cab.cameraId
      ? state.cameras.find((c) => c.id === cab.cameraId)
      : undefined;
    const dropM = linkedCam ? linkedCam.mountingHeightM : cab.verticalDropM;
    const calc = calculateCableOrderLengthM(
      cab.points,
      ppm,
      dropM,
      state.bomSettings.cableSlackPercent
    );
    ctx.save();
    ctx.setLineDash([10, 6]);
    ctx.strokeStyle = spec.color;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(tx(cab.points[0]), ty(cab.points[1]));
    for (let i = 2; i < cab.points.length; i += 2) {
      ctx.lineTo(tx(cab.points[i]), ty(cab.points[i + 1]));
    }
    ctx.stroke();

    // Label longest segment with exact ordered meters
    let bestLen = -1;
    let lx = tx(cab.points[0]);
    let ly = ty(cab.points[1]);
    for (let i = 0; i + 3 < cab.points.length; i += 2) {
      const seg = Math.hypot(cab.points[i + 2] - cab.points[i], cab.points[i + 3] - cab.points[i + 1]);
      if (seg > bestLen) {
        bestLen = seg;
        lx = tx((cab.points[i] + cab.points[i + 2]) / 2);
        ly = ty((cab.points[i + 1] + cab.points[i + 3]) / 2);
      }
    }
    const lenLabel = `${calc.totalWithSlackM.toFixed(1)}m`;
    ctx.font = 'bold 11px monospace';
    const lw = ctx.measureText(lenLabel).width + 10;
    ctx.fillStyle = 'rgba(13, 15, 18, 0.9)';
    ctx.fillRect(lx - lw / 2, ly - 9, lw, 16);
    ctx.strokeStyle = spec.color;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeRect(lx - lw / 2, ly - 9, lw, 16);
    ctx.fillStyle = '#f5f7fa';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lenLabel, lx, ly - 0.5);
    ctx.restore();
  }

  // Walls
  for (const wall of state.walls) {
    ctx.beginPath();
    ctx.moveTo(tx(wall.x1), ty(wall.y1));
    ctx.lineTo(tx(wall.x2), ty(wall.y2));
    ctx.lineCap = 'round';
    ctx.strokeStyle = wall.material === 'glass' ? '#38bdf8' : '#e2e8f0';
    ctx.lineWidth = wall.material === 'glass' ? 3 : Math.max(4, wall.thicknessM * ppm * scaleFactor);
    ctx.stroke();
  }

  // NVR / PoE Nodes
  for (const nvr of state.nvrNodes) {
    const nx = tx(nvr.x);
    const ny = ty(nvr.y);
    ctx.fillStyle = '#581c87';
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 2.5;
    ctx.fillRect(nx - 16, ny - 16, 32, 32);
    ctx.strokeRect(nx - 16, ny - 16, 32, 32);
    ctx.fillStyle = '#f3e8ff';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('NVR', nx, ny + 4);
  }

  // Numbered cameras
  state.cameras.forEach((cam, idx) => {
    const cx = tx(cam.x);
    const cy = ty(cam.y);
    const num = String(idx + 1);

    ctx.beginPath();
    ctx.arc(cx, cy, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#06b6d4';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#090d16';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(num, cx, cy + 0.5);

    ctx.fillStyle = 'rgba(9, 13, 22, 0.9)';
    const tag = `${num}: ${cam.label}`;
    ctx.font = 'bold 12px monospace';
    const tw = ctx.measureText(tag).width + 12;
    ctx.fillRect(cx - tw / 2, cy + 18, tw, 18);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(tag, cx, cy + 27);
  });

  // Legend Strip
  ctx.fillStyle = 'rgba(12, 18, 30, 0.92)';
  ctx.fillRect(20, height - 48, 720, 32);
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(20, height - 48, 720, 32);
  ctx.font = 'bold 13px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ef4444';
  ctx.fillText('RED: ID (250 PPM)', 34, height - 32);
  ctx.fillStyle = '#eab308';
  ctx.fillText('YEL: RECOG (125)', 195, height - 32);
  ctx.fillStyle = '#22c55e';
  ctx.fillText('GRN: OBS (62.5)', 360, height - 32);
  ctx.fillStyle = '#3b82f6';
  ctx.fillText('BLU: DETECT (25)', 515, height - 32);

  // Architectural Scale Bar + North Arrow + Coverage Badge
  const cov = computeSiteCoverageMetrics(state.walls, state.cameras, state.floorPlan, ppm);
  ctx.fillStyle = 'rgba(12, 18, 30, 0.92)';
  ctx.fillRect(20, 18, 290, 30);
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(20, 18, 290, 30);
  ctx.fillStyle = cov.coveredPct >= 85 ? '#30D158' : '#FF9F0A';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(
    `COVERAGE: ${cov.coveredPct}% (${cov.coveredAreaM2}/${cov.totalAreaM2} m2)`,
    32,
    33
  );

  // North Arrow Badge (Top Right)
  ctx.beginPath();
  ctx.arc(width - 42, 42, 20, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(12, 18, 30, 0.92)';
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px monospace';
  ctx.fillText('N', width - 42, 46);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 10px sans-serif';
  ctx.fillText('^', width - 42, 32);

  // Metric Scale Bar (Bottom Right)
  const scaleMeters = 5;
  const barPx = Math.max(40, Math.min(260, scaleMeters * ppm * scaleFactor));
  ctx.fillStyle = 'rgba(12, 18, 30, 0.92)';
  ctx.fillRect(width - barPx - 44, height - 48, barPx + 24, 32);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.strokeRect(width - barPx - 44, height - 48, barPx + 24, 32);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(width - barPx - 32, height - 26);
  ctx.lineTo(width - barPx - 32, height - 20);
  ctx.lineTo(width - 32, height - 20);
  ctx.lineTo(width - 32, height - 26);
  ctx.stroke();
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.font = 'bold 11px monospace';
  ctx.fillText(`${scaleMeters} m`, width - 32 - barPx / 2, height - 34);

  return canvas.toDataURL('image/png');
}

/**
 * Generates a branded 3-page CCTV Design & GST BOQ PDF Proposal using jsPDF:
 * - Page 1: Cover Page (Company Logo/Name, Client, Site Address, Date, Summary KPIs)
 * - Page 2: High-res annotated Site Plan / Satellite Map with numbered cameras & cable routes
 * - Page 3+: Camera Schedule Table (ID, Model, Height, Focal Length, DORI) & Priced GST Quotation
 */
export async function exportProjectPdf(state: ProjectState): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;

  const bom = calculateProjectBom(
    state.cameras,
    state.cableRoutes,
    state.scale.pixelsPerMeter,
    state.bomSettings
  );

  const dateStr = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  // ==================== PAGE 1: BRANDED COVER PAGE ====================
  doc.setFillColor(9, 13, 22);
  doc.rect(0, 0, pageWidth, 88, 'F');
  doc.setFillColor(6, 182, 212);
  doc.rect(0, 88, pageWidth, 2, 'F');

  // Company Logo or Vector Emblem
  const logoPng = state.bomSettings.companyLogoDataUrl
    ? await normalizeImageToPng(state.bomSettings.companyLogoDataUrl)
    : null;

  if (logoPng) {
    const ratio = logoPng.w / logoPng.h;
    const targetH = 22;
    const targetW = Math.min(48, targetH * ratio);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(margin, 14, targetW + 4, targetH + 4, 2, 2, 'F');
    doc.addImage(logoPng.dataUrl, 'PNG', margin + 2, 16, targetW, targetH);
  } else {
    doc.setFillColor(34, 211, 238);
    doc.roundedRect(margin, 16, 18, 18, 3, 3, 'F');
    doc.setTextColor(9, 13, 22);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('DC', margin + 9, 27, { align: 'center' });
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(state.bomSettings.companyName || 'Drishti Security Systems', margin, 50);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `GSTIN: ${state.bomSettings.companyGstin || 'NA'}   •   IEC 62676-4 Security Engineering Proposal`,
    margin,
    58
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(34, 211, 238);
  doc.text('CCTV SURVEILLANCE DESIGN', margin, 74);
  doc.setFontSize(13);
  doc.setTextColor(226, 232, 240);
  doc.text('& COMMERCIAL BOQ QUOTATION', margin, 81);

  // Client & Project Details Card
  let y = 104;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 54, 3, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(8, 145, 178);
  doc.text('PROJECT & CLIENT SPECIFICATION', margin + 6, y + 9);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(`Project Name:`, margin + 6, y + 20);
  doc.setFont('helvetica', 'bold');
  doc.text(state.projectName, margin + 42, y + 20);

  doc.setFont('helvetica', 'normal');
  doc.text(`Client Name:`, margin + 6, y + 29);
  doc.setFont('helvetica', 'bold');
  doc.text(state.clientName || 'Valued Client', margin + 42, y + 29);

  doc.setFont('helvetica', 'normal');
  doc.text(`Site Address:`, margin + 6, y + 38);
  doc.setFont('helvetica', 'bold');
  doc.text((state.siteAddress || 'India').slice(0, 74), margin + 42, y + 38);

  doc.setFont('helvetica', 'normal');
  doc.text(`Proposal Date:`, margin + 6, y + 47);
  doc.setFont('helvetica', 'bold');
  doc.text(dateStr, margin + 42, y + 47);

  doc.setFont('helvetica', 'normal');
  doc.text(`Drawing Scale:`, margin + 105, y + 47);
  doc.setFont('helvetica', 'bold');
  doc.text(`1m = ${state.scale.pixelsPerMeter.toFixed(1)}px`, margin + 135, y + 47);

  // System Engineering Summary Cards on Cover Page
  y = 172;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('EXECUTIVE SYSTEM SIZING OVERVIEW', margin, y);
  y += 6;

  const cards = [
    { label: 'Total IP Cameras', val: `${bom.camCount} Units` },
    { label: 'Recommended Recorder', val: bom.recommendedNvrName },
    { label: 'PoE Budget (+20% Margin)', val: `${bom.poeBudgetWithHeadroomWatts.toFixed(0)} W` },
    { label: `H.265+ Storage (${state.bomSettings.retentionDays}d)`, val: `${bom.totalStorageTb.toFixed(2)} TB` },
    { label: 'Total Cat6 Cabling', val: `${bom.totalCat6Meters} Meters` },
    { label: `Quotation Total (Incl. ${state.bomSettings.gstPercent}% GST)`, val: pdfInr(bom.grandTotal) },
  ];

  const cardW = (pageWidth - margin * 2 - 8) / 2;
  cards.forEach((c, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const cx = margin + col * (cardW + 8);
    const cy = y + row * 22;
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(cx, cy, cardW, 18, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(c.label.toUpperCase(), cx + 4, cy + 6.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(c.val.slice(0, 34), cx + 4, cy + 13.5);
  });

  // Cover Footer
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, pageHeight - 28, pageWidth - margin, pageHeight - 28);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Design simulated per EN / IEC 62676-4 DORI standards (250 / 125 / 62.5 / 25 PPM). Validity: 30 days.',
    margin,
    pageHeight - 20
  );

  // ==================== PAGE 2: HIGH-RES SITE PLAN & SATELLITE SNAPSHOT ====================
  doc.addPage();
  doc.setFillColor(12, 18, 30);
  doc.rect(0, 0, pageWidth, 24, 'F');
  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('2. Site Layout, Numbered Cameras & Cable Routing', margin, 15);

  let p2Y = 32;
  const availW = pageWidth - margin * 2;
  const planImgUrl = await renderHighResSitePlanCanvas(state);

  if (planImgUrl) {
    const planH = state.mapSnapshotDataUrl ? 96 : 112;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Annotated 2D Site Coverage Plan (DORI Zones, Walls & Cable Runs)', margin, p2Y);
    p2Y += 3;
    doc.setDrawColor(30, 41, 59);
    doc.rect(margin, p2Y, availW, planH);
    doc.addImage(planImgUrl, 'PNG', margin, p2Y, availW, planH);
    p2Y += planH + 10;
  }

  if (state.mapSnapshotDataUrl) {
    try {
      const satImg = await normalizeImageToPng(state.mapSnapshotDataUrl);
      if (satImg) {
        const satH = Math.min(92, availW * (satImg.h / satImg.w));
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text('Satellite Map Overlay Snapshot (GPS-Locked FOV)', margin, p2Y);
        p2Y += 3;
        doc.setDrawColor(30, 41, 59);
        doc.rect(margin, p2Y, availW, satH);
        doc.addImage(satImg.dataUrl, 'PNG', margin, p2Y, availW, satH);
        p2Y += satH + 8;
      }
    } catch {
      // Skip malformed optional satellite snapshot cleanly
    }
  }

  // Brief Legend Box on Page 2
  if (p2Y < pageHeight - 36) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, p2Y, availW, 24, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text('SURVEY NOTES & CABLE ROUTE SUMMARY', margin + 4, p2Y + 6.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Cameras Placed: ${state.cameras.length}  |  Walls / Barriers: ${state.walls.length}  |  Cable Runs: ${state.cableRoutes.length}  |  Total Cat6 (+${state.bomSettings.cableSlackPercent}% slack): ${bom.totalCat6Meters} m`,
      margin + 4,
      p2Y + 13.5
    );
    doc.text(
      `Recorder: ${bom.recommendedNvrName}  |  PoE: ${bom.recommendedPoeName}  |  Storage Write: ${bom.dailyStorageGb.toFixed(1)} GB/d`,
      margin + 4,
      p2Y + 19.5
    );
  }

  // ==================== PAGE 3: CAMERA SCHEDULE + PRICED GST QUOTATION ====================
  doc.addPage();
  doc.setFillColor(12, 18, 30);
  doc.rect(0, 0, pageWidth, 24, 'F');
  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('3. Camera Schedule & Priced GST Quotation', margin, 15);

  let cursorY = 32;

  // Section 3A: Camera Schedule Table (ID, Model, Height, Focal Length, DORI)
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(`Camera Engineering Schedule (${state.cameras.length} Units)`, margin, cursorY);
  cursorY += 4;

  const schedCols = [margin, margin + 28, margin + 84, margin + 108, margin + 132];
  const drawScheduleHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, cursorY, availW, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    doc.text('ID / Label', schedCols[0] + 1.5, cursorY + 4.8);
    doc.text('Camera Model', schedCols[1] + 1.5, cursorY + 4.8);
    doc.text('Height', schedCols[2] + 1, cursorY + 4.8);
    doc.text('Focal / FOV', schedCols[3] + 1, cursorY + 4.8);
    doc.text('DORI (ID/Rec/Det)', schedCols[4] + 1, cursorY + 4.8);
    cursorY += 8;
  };
  drawScheduleHeader();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  state.cameras.forEach((cam, idx) => {
    if (cursorY > pageHeight - 30) {
      doc.addPage();
      cursorY = 18;
      drawScheduleHeader();
    }
    const dori = calculateCameraDori(
      cam,
      state.bomSettings.retentionDays,
      state.bomSettings.fps,
      state.bomSettings.recordingHoursPerDay ?? 24
    );
    doc.setTextColor(15, 23, 42);
    doc.text(`#${idx + 1} ${cam.label}`.slice(0, 17), schedCols[0] + 1.5, cursorY + 4);
    doc.text(`${cam.brand} ${cam.model}`.slice(0, 34), schedCols[1] + 1.5, cursorY + 4);
    doc.text(`${cam.mountingHeightM.toFixed(1)}m (${cam.tiltDeg}°)`, schedCols[2] + 1, cursorY + 4);
    doc.text(`${cam.focalLengthMm.toFixed(1)}mm / ${dori.hFovDeg.toFixed(0)}°`, schedCols[3] + 1, cursorY + 4);
    doc.text(
      `${dori.effectiveIdentificationM.toFixed(1)} / ${dori.effectiveRecognitionM.toFixed(1)} / ${dori.effectiveDetectionM.toFixed(1)} m`,
      schedCols[4] + 1,
      cursorY + 4
    );
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, cursorY + 5.8, pageWidth - margin, cursorY + 5.8);
    cursorY += 6.2;
  });

  cursorY += 9;
  if (cursorY > pageHeight - 75) {
    doc.addPage();
    cursorY = 18;
  }

  // Section 3B: Priced GST Quotation Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Priced Bill of Materials & GST Quotation (INR)', margin, cursorY);
  cursorY += 4;

  const drawBomHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, cursorY, availW, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    doc.text('Category & Description', margin + 2, cursorY + 4.8);
    doc.text('Qty', margin + 108, cursorY + 4.8);
    doc.text('Unit Rate', margin + 128, cursorY + 4.8);
    doc.text('Amount', pageWidth - margin - 2, cursorY + 4.8, { align: 'right' });
    cursorY += 8;
  };
  drawBomHeader();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  for (const row of bom.rows) {
    if (cursorY > pageHeight - 30) {
      doc.addPage();
      cursorY = 18;
      drawBomHeader();
    }
    doc.setTextColor(15, 23, 42);
    doc.text(`[${row.category}] ${row.item}`.slice(0, 58), margin + 2, cursorY + 4);
    doc.text(row.qtyDisplay, margin + 108, cursorY + 4);
    doc.text(pdfInr(row.rate), margin + 128, cursorY + 4);
    doc.text(pdfInr(row.amount), pageWidth - margin - 2, cursorY + 4, { align: 'right' });
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, cursorY + 5.8, pageWidth - margin, cursorY + 5.8);
    cursorY += 6.4;
  }

  if (cursorY > pageHeight - 40) {
    doc.addPage();
    cursorY = 20;
  }

  cursorY += 4;
  const summaryX = margin + 104;
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Subtotal (Excl. GST):', summaryX, cursorY);
  doc.text(pdfInr(bom.subtotal), pageWidth - margin - 2, cursorY, { align: 'right' });
  cursorY += 5.5;

  if (bom.discount > 0) {
    doc.text(`Discount (${state.bomSettings.discountPercent}%):`, summaryX, cursorY);
    doc.text(`-${pdfInr(bom.discount)}`, pageWidth - margin - 2, cursorY, { align: 'right' });
    cursorY += 5.5;
  }

  doc.text(`GST (${state.bomSettings.gstPercent}% HSN 8525):`, summaryX, cursorY);
  doc.text(pdfInr(bom.gst), pageWidth - margin - 2, cursorY, { align: 'right' });
  cursorY += 6.5;

  doc.setFillColor(12, 18, 30);
  doc.rect(summaryX - 4, cursorY - 4.5, pageWidth - margin - (summaryX - 4), 8.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(34, 211, 238);
  doc.text('Grand Total:', summaryX, cursorY + 1);
  doc.text(pdfInr(bom.grandTotal), pageWidth - margin - 2, cursorY + 1, { align: 'right' });

  // Add page numbers to all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `${state.bomSettings.companyName || 'DrishtiCAD'} • Page ${p} of ${totalPages}`,
      pageWidth - margin,
      pageHeight - 8,
      { align: 'right' }
    );
  }

  const safeSlug = state.projectName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  doc.save(`${safeSlug || 'cctv-proposal'}-boq.pdf`);
}
