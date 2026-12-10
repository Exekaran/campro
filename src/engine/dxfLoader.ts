import type { WallMaterial, WallSegment } from '../types/project.ts';

interface DxfLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  layer: string;
}

interface DxfCircle {
  cx: number;
  cy: number;
  r: number;
  layer: string;
}

export interface ParsedDxfGeometry {
  lines: DxfLine[];
  circles: DxfCircle[];
  unitScaleToMeters: number;
  pixelsPerMeter: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  walls: Array<Omit<WallSegment, 'id'>>;
}

export interface RenderedDxfPlan extends ParsedDxfGeometry {
  imageUrl: string;
}

function classifyWallMaterial(layerName: string): WallMaterial {
  const upper = layerName.toUpperCase();
  if (/GLASS|GLAZ|WINDOW|CURTAIN|DOOR/.test(upper)) return 'glass';
  if (/DRY|PART|GYPSUM|STUD/.test(upper)) return 'drywall';
  if (/BRICK|MASON/.test(upper)) return 'brick';
  return 'concrete';
}

function insunitsToMeters(insunits: number | null, maxSpan: number): number {
  if (insunits === 4) return 0.001; // Millimeters
  if (insunits === 5) return 0.01; // Centimeters
  if (insunits === 6) return 1.0; // Meters
  if (insunits === 1) return 0.0254; // Inches
  if (insunits === 2) return 0.3048; // Feet
  // Heuristic when $INSUNITS is omitted: typical building > 1200 units is mm
  if (maxSpan > 1200) return 0.001;
  if (maxSpan > 220) return 0.01;
  return 1.0;
}

/**
 * Parses an ASCII AutoCAD .dxf file's ENTITIES section (LINE, LWPOLYLINE, POLYLINE/VERTEX,
 * CIRCLE, ARC) into metric canvas-aligned walls and vector geometry.
 */
export function parseAsciiDxfGeometry(dxfText: string): ParsedDxfGeometry {
  const rawLines = dxfText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<{ code: number; val: string }> = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = Number.parseInt(rawLines[i].trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push({ code, val: rawLines[i + 1].trim() });
    }
  }

  let section = '';
  let inHeaderInsunits = false;
  let insunits: number | null = null;

  const lines: DxfLine[] = [];
  const circles: DxfCircle[] = [];

  let i = 0;
  while (i < pairs.length) {
    const { code, val } = pairs[i];

    if (code === 0 && val === 'SECTION') {
      if (i + 1 < pairs.length && pairs[i + 1].code === 2) {
        section = pairs[i + 1].val.toUpperCase();
        i += 2;
        continue;
      }
    }
    if (code === 0 && val === 'ENDSEC') {
      section = '';
      inHeaderInsunits = false;
      i++;
      continue;
    }

    if (section === 'HEADER') {
      if (code === 9 && val === '$INSUNITS') {
        inHeaderInsunits = true;
      } else if (inHeaderInsunits && code === 70) {
        insunits = Number.parseInt(val, 10);
        inHeaderInsunits = false;
      }
      i++;
      continue;
    }

    if (section === 'ENTITIES' && code === 0) {
      const entityType = val.toUpperCase();
      if (entityType === 'LINE') {
        let layer = '0';
        let x1 = 0;
        let y1 = 0;
        let x2 = 0;
        let y2 = 0;
        i++;
        while (i < pairs.length && pairs[i].code !== 0) {
          const p = pairs[i];
          if (p.code === 8) layer = p.val;
          else if (p.code === 10) x1 = Number.parseFloat(p.val) || 0;
          else if (p.code === 20) y1 = Number.parseFloat(p.val) || 0;
          else if (p.code === 11) x2 = Number.parseFloat(p.val) || 0;
          else if (p.code === 21) y2 = Number.parseFloat(p.val) || 0;
          i++;
        }
        if (Math.hypot(x2 - x1, y2 - y1) > 1e-4) {
          lines.push({ x1, y1, x2, y2, layer });
        }
        continue;
      }

      if (entityType === 'LWPOLYLINE') {
        let layer = '0';
        let closed = false;
        const verts: Array<{ x: number; y: number }> = [];
        let curX: number | null = null;
        i++;
        while (i < pairs.length && pairs[i].code !== 0) {
          const p = pairs[i];
          if (p.code === 8) layer = p.val;
          else if (p.code === 70) closed = (Number.parseInt(p.val, 10) & 1) === 1;
          else if (p.code === 10) curX = Number.parseFloat(p.val) || 0;
          else if (p.code === 20 && curX !== null) {
            verts.push({ x: curX, y: Number.parseFloat(p.val) || 0 });
            curX = null;
          }
          i++;
        }
        for (let k = 0; k + 1 < verts.length; k++) {
          if (Math.hypot(verts[k + 1].x - verts[k].x, verts[k + 1].y - verts[k].y) > 1e-4) {
            lines.push({
              x1: verts[k].x,
              y1: verts[k].y,
              x2: verts[k + 1].x,
              y2: verts[k + 1].y,
              layer,
            });
          }
        }
        if (closed && verts.length >= 3) {
          const last = verts[verts.length - 1];
          const first = verts[0];
          if (Math.hypot(first.x - last.x, first.y - last.y) > 1e-4) {
            lines.push({ x1: last.x, y1: last.y, x2: first.x, y2: first.y, layer });
          }
        }
        continue;
      }

      if (entityType === 'POLYLINE') {
        let layer = '0';
        let closed = false;
        const verts: Array<{ x: number; y: number }> = [];
        i++;
        while (i < pairs.length && !(pairs[i].code === 0 && pairs[i].val.toUpperCase() === 'SEQEND')) {
          const p = pairs[i];
          if (p.code === 8 && verts.length === 0) layer = p.val;
          else if (p.code === 70 && verts.length === 0) {
            closed = (Number.parseInt(p.val, 10) & 1) === 1;
          } else if (p.code === 0 && p.val.toUpperCase() === 'VERTEX') {
            let vx = 0;
            let vy = 0;
            i++;
            while (i < pairs.length && pairs[i].code !== 0) {
              if (pairs[i].code === 10) vx = Number.parseFloat(pairs[i].val) || 0;
              else if (pairs[i].code === 20) vy = Number.parseFloat(pairs[i].val) || 0;
              i++;
            }
            verts.push({ x: vx, y: vy });
            continue;
          }
          i++;
        }
        for (let k = 0; k + 1 < verts.length; k++) {
          if (Math.hypot(verts[k + 1].x - verts[k].x, verts[k + 1].y - verts[k].y) > 1e-4) {
            lines.push({
              x1: verts[k].x,
              y1: verts[k].y,
              x2: verts[k + 1].x,
              y2: verts[k + 1].y,
              layer,
            });
          }
        }
        if (closed && verts.length >= 3) {
          const last = verts[verts.length - 1];
          const first = verts[0];
          lines.push({ x1: last.x, y1: last.y, x2: first.x, y2: first.y, layer });
        }
        continue;
      }

      if (entityType === 'CIRCLE' || entityType === 'ARC') {
        let layer = '0';
        let cx = 0;
        let cy = 0;
        let r = 0;
        let startDeg = 0;
        let endDeg = 360;
        i++;
        while (i < pairs.length && pairs[i].code !== 0) {
          const p = pairs[i];
          if (p.code === 8) layer = p.val;
          else if (p.code === 10) cx = Number.parseFloat(p.val) || 0;
          else if (p.code === 20) cy = Number.parseFloat(p.val) || 0;
          else if (p.code === 40) r = Number.parseFloat(p.val) || 0;
          else if (p.code === 50) startDeg = Number.parseFloat(p.val) || 0;
          else if (p.code === 51) endDeg = Number.parseFloat(p.val) || 360;
          i++;
        }
        if (r > 1e-4) {
          if (entityType === 'CIRCLE') {
            circles.push({ cx, cy, r, layer });
          } else {
            const sweepDeg = ((endDeg - startDeg) % 360 + 360) % 360 || 360;
            const segs = Math.max(6, Math.round(sweepDeg / 20));
            for (let s = 0; s < segs; s++) {
              const a1 = ((startDeg + (sweepDeg * s) / segs) * Math.PI) / 180;
              const a2 = ((startDeg + (sweepDeg * (s + 1)) / segs) * Math.PI) / 180;
              lines.push({
                x1: cx + Math.cos(a1) * r,
                y1: cy + Math.sin(a1) * r,
                x2: cx + Math.cos(a2) * r,
                y2: cy + Math.sin(a2) * r,
                layer,
              });
            }
          }
        }
        continue;
      }
    }

    i++;
  }

  const xs: number[] = [];
  const ys: number[] = [];
  for (const l of lines) {
    xs.push(l.x1, l.x2);
    ys.push(l.y1, l.y2);
  }
  for (const c of circles) {
    xs.push(c.cx - c.r, c.cx + c.r);
    ys.push(c.cy - c.r, c.cy + c.r);
  }

  if (xs.length === 0 || ys.length === 0) {
    throw new Error('No vector LINE, LWPOLYLINE, ARC, or CIRCLE entities found in DXF.');
  }

  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const rawSpanX = Math.max(1e-3, maxX - minX);
  const rawSpanY = Math.max(1e-3, maxY - minY);
  const unitScaleToMeters = insunitsToMeters(insunits, Math.max(rawSpanX, rawSpanY));

  const spanMetersX = Math.max(1, rawSpanX * unitScaleToMeters);
  const spanMetersY = Math.max(1, rawSpanY * unitScaleToMeters);

  // Target comfortable 860x580px working area while keeping clean pixelsPerMeter
  const targetPxPerMeter = Math.max(
    12,
    Math.min(60, Math.round(Math.min(860 / spanMetersX, 580 / spanMetersY)))
  );

  const originX = 120;
  const originY = 120;
  const toPxX = (rawX: number) =>
    originX + (rawX - minX) * unitScaleToMeters * targetPxPerMeter;
  // Flip DXF +Y (North) to canvas +Y (South)
  const toPxY = (rawY: number) =>
    originY + (maxY - rawY) * unitScaleToMeters * targetPxPerMeter;

  const walls: Array<Omit<WallSegment, 'id'>> = [];
  for (const l of lines) {
    const upperLayer = l.layer.toUpperCase();
    // Skip camera/FOV/cable layers if importing an already-exported CAD layout
    if (/FOV|CAMERA|CABLE|BLIND|DIM|TEXT|AXIS|GRID|NVR/.test(upperLayer)) continue;
    const lenM = Math.hypot(l.x2 - l.x1, l.y2 - l.y1) * unitScaleToMeters;
    if (lenM < 0.35 || lenM > 220) continue;
    const mat = classifyWallMaterial(l.layer);
    walls.push({
      x1: Math.round(toPxX(l.x1)),
      y1: Math.round(toPxY(l.y1)),
      x2: Math.round(toPxX(l.x2)),
      y2: Math.round(toPxY(l.y2)),
      heightM: mat === 'glass' ? 2.8 : 3.2,
      thicknessM: mat === 'glass' ? 0.08 : 0.2,
      material: mat,
      blocksFov: mat !== 'glass',
    });
    if (walls.length >= 260) break;
  }

  return {
    lines,
    circles,
    unitScaleToMeters,
    pixelsPerMeter: targetPxPerMeter,
    offsetX: originX - 24,
    offsetY: originY - 24,
    width: Math.round(spanMetersX * targetPxPerMeter) + 48,
    height: Math.round(spanMetersY * targetPxPerMeter) + 48,
    walls,
  };
}

/**
 * Checks whether an uploaded file starts with Autodesk binary DWG magic bytes ("AC10...").
 */
export function isBinaryDwgHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  return sig === 'AC10';
}

/**
 * Parses a DXF File in the browser, extracting walls AND rendering a crisp CAD blueprint image.
 */
export async function renderDxfFloorPlan(file: File): Promise<RenderedDxfPlan> {
  const lower = file.name.toLowerCase();
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);

  if (lower.endsWith('.dwg') || isBinaryDwgHeader(bytes)) {
    throw new Error(
      'BINARY_DWG: Proprietary binary .dwg cannot be parsed directly in browser — in AutoCAD choose Save As -> AutoCAD ASCII DXF (.dxf) and upload the .dxf file.'
    );
  }

  const text = new TextDecoder('utf-8').decode(bytes);
  const parsed = parseAsciiDxfGeometry(text);

  const scaleCanvas = 2;
  const canvasW = Math.min(2600, Math.max(400, parsed.width * scaleCanvas));
  const canvasH = Math.min(2000, Math.max(300, parsed.height * scaleCanvas));
  const sx = canvasW / Math.max(1, parsed.width);
  const sy = canvasH / Math.max(1, parsed.height);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D canvas for DXF rendering.');

  ctx.fillStyle = 'rgba(13, 15, 18, 0.35)';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const xs: number[] = [];
  const ys: number[] = [];
  for (const l of parsed.lines) {
    xs.push(l.x1, l.x2);
    ys.push(l.y1, l.y2);
  }
  for (const c of parsed.circles) {
    xs.push(c.cx - c.r, c.cx + c.r);
    ys.push(c.cy - c.r, c.cy + c.r);
  }
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);

  const toCanvasX = (rawX: number) =>
    ((24 + (rawX - minX) * parsed.unitScaleToMeters * parsed.pixelsPerMeter) * sx);
  const toCanvasY = (rawY: number) =>
    ((24 + (maxY - rawY) * parsed.unitScaleToMeters * parsed.pixelsPerMeter) * sy);

  ctx.lineCap = 'round';
  for (const l of parsed.lines) {
    const upper = l.layer.toUpperCase();
    ctx.strokeStyle = /GLASS|WINDOW|DOOR/.test(upper)
      ? 'rgba(100, 210, 255, 0.85)'
      : /CABLE/.test(upper)
      ? 'rgba(191, 90, 242, 0.65)'
      : 'rgba(226, 232, 240, 0.72)';
    ctx.lineWidth = /CABLE/.test(upper) ? 1.5 : 2.2;
    ctx.beginPath();
    ctx.moveTo(toCanvasX(l.x1), toCanvasY(l.y1));
    ctx.lineTo(toCanvasX(l.x2), toCanvasY(l.y2));
    ctx.stroke();
  }

  for (const c of parsed.circles) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(
      toCanvasX(c.cx),
      toCanvasY(c.cy),
      Math.max(2, c.r * parsed.unitScaleToMeters * parsed.pixelsPerMeter * sx),
      0,
      Math.PI * 2
    );
    ctx.stroke();
  }

  return {
    ...parsed,
    imageUrl: canvas.toDataURL('image/png'),
  };
}
