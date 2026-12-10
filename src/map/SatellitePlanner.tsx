import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Building2,
  Camera,
  CheckCircle2,
  Compass,
  Crosshair,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Search,
} from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { calculateCameraDori } from '@/engine/optics';
import { useProjectStore } from '@/store/useProjectStore';
import { getSafeViewportInsets, useUiStore } from '@/store/useUiStore';
import type { WallSegment } from '@/types/project';

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

interface OverpassElement {
  type: 'node' | 'way';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
}

const INDIAN_CITY_PRESETS = [
  { name: 'Bengaluru (MG Rd)', lat: 12.9756, lng: 77.6066 },
  { name: 'Mumbai (BKC)', lat: 19.0653, lng: 72.8682 },
  { name: 'Delhi NCR (CP)', lat: 28.6315, lng: 77.2167 },
  { name: 'Hyderabad (HITEC)', lat: 17.4435, lng: 78.3772 },
  { name: 'Pune (Baner)', lat: 18.559, lng: 73.7868 },
  { name: 'Chennai (T. Nagar)', lat: 13.0418, lng: 80.2341 },
];

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const DEFAULT_LAT = 12.9756;
const DEFAULT_LNG = 77.6066;
const PLAN_ORIGIN_X = 520;
const PLAN_ORIGIN_Y = 360;
const METERS_PER_DEG_LAT = 111320;

function finiteCoord(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function buildSectorLatLngs(
  lat: number,
  lng: number,
  centerRad: number,
  halfFovRad: number,
  reachM: number
): [number, number][] {
  const localMetersPerDegLng =
    METERS_PER_DEG_LAT * Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const pts: [number, number][] = [[lat, lng]];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const ang = centerRad - halfFovRad + (i / steps) * (halfFovRad * 2);
    const rxM = Math.cos(ang) * reachM;
    const ryM = Math.sin(ang) * reachM;
    pts.push([lat - ryM / METERS_PER_DEG_LAT, lng + rxM / localMetersPerDegLng]);
  }
  return pts;
}

export const SatellitePlanner: React.FC = () => {
  const mapStageRef = useRef<HTMLDivElement | null>(null);
  const setPermissionsModalOpen = useUiStore((s) => s.setPermissionsModalOpen);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayLayerRef = useRef<L.LayerGroup | null>(null);
  const buildingLayerRef = useRef<L.LayerGroup | null>(null);
  const importedPolygonsRef = useRef<Array<Array<[number, number]>>>([]);

  const mapConfig = useProjectStore((s) => s.mapConfig);
  const setMapConfig = useProjectStore((s) => s.setMapConfig);
  const setClientMeta = useProjectStore((s) => s.setClientMeta);
  const cameras = useProjectStore((s) => s.cameras);
  const scale = useProjectStore((s) => s.scale);
  const selection = useProjectStore((s) => s.selection);
  const showDoriZones = useProjectStore((s) => s.showDoriZones);
  const activeCatalogId = useProjectStore((s) => s.activeCatalogId);
  const mapSnapshotDataUrl = useProjectStore((s) => s.mapSnapshotDataUrl);

  const setSelection = useProjectStore((s) => s.setSelection);
  const updateCamera = useProjectStore((s) => s.updateCamera);
  const addCameraFromCatalog = useProjectStore((s) => s.addCameraFromCatalog);
  const importWalls = useProjectStore((s) => s.importWalls);
  const setMapSnapshot = useProjectStore((s) => s.setMapSnapshot);

  const zenMode = useUiStore((s) => s.zenMode);
  const catalogOpen = useUiStore((s) => s.catalogOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const safeInsets = getSafeViewportInsets({
    activeMode: 'map',
    zenMode,
    catalogOpen,
    inspectorOpen,
  });

  const safeCenterLat = finiteCoord(mapConfig.centerLat, DEFAULT_LAT);
  const safeCenterLng = finiteCoord(mapConfig.centerLng, DEFAULT_LNG);
  const safeAnchorLat = finiteCoord(mapConfig.anchorLat, safeCenterLat);
  const safeAnchorLng = finiteCoord(mapConfig.anchorLng, safeCenterLng);
  const safePpm = Math.max(1, finiteCoord(scale.pixelsPerMeter, 40));

  const [tileMode, setTileMode] = useState<'satellite' | 'street'>(
    mapConfig.style === 'street' ? 'street' : 'satellite'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<NominatimResult[]>([]);
  const [importingBuildings, setImportingBuildings] = useState(false);
  const [capturingSnapshot, setCapturingSnapshot] = useState(false);
  const [placeMode, setPlaceMode] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const placeModeRef = useRef(placeMode);
  placeModeRef.current = placeMode;

  const anchorRef = useRef({
    lat: safeAnchorLat,
    lng: safeAnchorLng,
    ppm: safePpm,
    catalogId: activeCatalogId,
  });
  anchorRef.current = {
    lat: safeAnchorLat,
    lng: safeAnchorLng,
    ppm: safePpm,
    catalogId: activeCatalogId,
  };

  const showToast = (msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => {
      setStatusMessage((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  // Initialize Leaflet map cleanly (completely decoupled from Konva 2D stage)
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [safeCenterLat, safeCenterLng],
      zoom: Math.min(20, Math.max(3, finiteCoord(mapConfig.zoom, 19))),
      zoomControl: false,
      fadeAnimation: false,
      zoomAnimation: true,
      preferCanvas: false,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(map);

    const buildingGroup = L.layerGroup().addTo(map);
    const overlayGroup = L.layerGroup().addTo(map);
    buildingLayerRef.current = buildingGroup;
    overlayLayerRef.current = overlayGroup;

    map.on('moveend', () => {
      const center = map.getCenter();
      if (Number.isFinite(center.lat) && Number.isFinite(center.lng)) {
        setMapConfig({
          centerLat: center.lat,
          centerLng: center.lng,
          zoom: map.getZoom(),
        });
      }
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!placeModeRef.current) return;
      const { lat, lng } = e.latlng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const { lat: anchorLat, lng: anchorLng, ppm, catalogId } = anchorRef.current;
      const metersPerDegLng =
        METERS_PER_DEG_LAT * Math.max(0.05, Math.cos((anchorLat * Math.PI) / 180));
      const dxM = (lng - anchorLng) * metersPerDegLng;
      const dyM = (anchorLat - lat) * METERS_PER_DEG_LAT;
      const x = Math.round(PLAN_ORIGIN_X + dxM * ppm);
      const y = Math.round(PLAN_ORIGIN_Y + dyM * ppm);
      addCameraFromCatalog(catalogId, x, y, { lat, lng });
      setPlaceMode(false);
    });

    mapRef.current = map;
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 60);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      overlayLayerRef.current = null;
      buildingLayerRef.current = null;
    };
  }, []);

  // Swap Esri World Imagery / OSM Street tile layer cleanly (StrictMode-safe cleanup)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const url =
      tileMode === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

    const layer = L.tileLayer(url, {
      maxNativeZoom: tileMode === 'satellite' ? 18 : 19,
      maxZoom: 21,
      attribution: tileMode === 'satellite' ? 'Esri World Imagery' : 'OpenStreetMap',
      updateWhenIdle: false,
      keepBuffer: 4,
    }).addTo(map);

    return () => {
      layer.remove();
    };
  }, [tileMode]);

  // Render GPS-locked cameras and exact real-world meter FOV GeoJSON/SVG polygons
  useEffect(() => {
    const group = overlayLayerRef.current;
    if (!group) return;

    group.clearLayers();

    const ppm = safePpm;
    const anchorLat = safeAnchorLat;
    const anchorLng = safeAnchorLng;
    const metersPerDegLng =
      METERS_PER_DEG_LAT * Math.max(0.05, Math.cos((anchorLat * Math.PI) / 180));

    const avgX =
      cameras.length > 0
        ? cameras.reduce((acc, c) => acc + c.x / ppm, 0) / cameras.length
        : PLAN_ORIGIN_X / ppm;
    const avgY =
      cameras.length > 0
        ? cameras.reduce((acc, c) => acc + c.y / ppm, 0) / cameras.length
        : PLAN_ORIGIN_Y / ppm;

    for (const cam of cameras) {
      const dxM = finiteCoord(cam.x, PLAN_ORIGIN_X) / ppm - avgX;
      const dyM = finiteCoord(cam.y, PLAN_ORIGIN_Y) / ppm - avgY;
      const computedLat = anchorLat - dyM / METERS_PER_DEG_LAT;
      const computedLng = anchorLng + dxM / metersPerDegLng;
      const lat = typeof cam.lat === 'number' && Number.isFinite(cam.lat) ? cam.lat : computedLat;
      const lng = typeof cam.lng === 'number' && Number.isFinite(cam.lng) ? cam.lng : computedLng;

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const dori = calculateCameraDori(cam);
      const halfFovRad = (Math.min(359, dori.hFovDeg) * Math.PI) / 360;
      const centerRad = (cam.rotationDeg * Math.PI) / 180;

      const detReachM = Math.max(3, Math.min(120, dori.effectiveDetectionM));
      L.polygon(buildSectorLatLngs(lat, lng, centerRad, halfFovRad, detReachM), {
        color: showDoriZones ? '#3b82f6' : cam.fovColor,
        weight: 1.5,
        fillColor: showDoriZones ? '#3b82f6' : cam.fovColor,
        fillOpacity: 0.2,
      }).addTo(group);

      if (showDoriZones && cam.showDori) {
        const obsReachM = Math.max(2, Math.min(120, dori.effectiveObservationM));
        const recReachM = Math.max(1.5, Math.min(120, dori.effectiveRecognitionM));
        const idReachM = Math.max(1, Math.min(120, dori.effectiveIdentificationM));

        L.polygon(buildSectorLatLngs(lat, lng, centerRad, halfFovRad, obsReachM), {
          color: '#22c55e',
          weight: 1,
          fillColor: '#22c55e',
          fillOpacity: 0.18,
          interactive: false,
        }).addTo(group);

        L.polygon(buildSectorLatLngs(lat, lng, centerRad, halfFovRad, recReachM), {
          color: '#eab308',
          weight: 1,
          fillColor: '#eab308',
          fillOpacity: 0.22,
          interactive: false,
        }).addTo(group);

        L.polygon(buildSectorLatLngs(lat, lng, centerRad, halfFovRad, idReachM), {
          color: '#ef4444',
          weight: 1,
          fillColor: '#ef4444',
          fillOpacity: 0.28,
          interactive: false,
        }).addTo(group);
      }

      const isSelected = selection?.type === 'camera' && selection.id === cam.id;
      const shortTag = cam.label.split(' ')[0] || cam.label;

      const icon = L.divIcon({
        className: 'drishti-leaflet-pin',
        html: `<button type="button" title="${cam.label}" style="transform:translate(-50%,-50%)" class="px-1.5 py-0.5 rounded-full text-[9px] font-mono font-semibold border shadow-md whitespace-nowrap cursor-pointer ${
          isSelected
            ? 'bg-cyan-400 text-slate-950 border-white scale-110'
            : 'bg-slate-950/90 text-slate-100 border-cyan-400/70'
        }">${isSelected ? cam.label : shortTag}</button>`,
        iconSize: [0, 0],
      });

      const marker = L.marker([lat, lng], { icon, draggable: true }).addTo(group);
      marker.on('click', () => setSelection({ type: 'camera', id: cam.id }));
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        if (!Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return;
        const movedDxM = (pos.lng - anchorLng) * metersPerDegLng;
        const movedDyM = (anchorLat - pos.lat) * METERS_PER_DEG_LAT;
        updateCamera(
          cam.id,
          {
            lat: pos.lat,
            lng: pos.lng,
            x: Math.round(PLAN_ORIGIN_X + movedDxM * ppm),
            y: Math.round(PLAN_ORIGIN_Y + movedDyM * ppm),
          },
          true
        );
      });
    }
  }, [
    cameras,
    safePpm,
    safeAnchorLat,
    safeAnchorLng,
    selection,
    showDoriZones,
    setSelection,
    updateCamera,
  ]);

  const moveSiteTo = (lat: number, lng: number, zoom = 19, addressLabel?: string) => {
    setMapConfig({
      centerLat: lat,
      centerLng: lng,
      anchorLat: lat,
      anchorLng: lng,
      zoom,
    });
    if (addressLabel) {
      setClientMeta({ siteAddress: addressLabel });
    }
    mapRef.current?.flyTo([lat, lng], zoom, { duration: 0.85 });
  };

  // Nominatim Address Search
  const handleAddressSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchResults([]);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
      const data = (await res.json()) as NominatimResult[];
      setSearchResults(data);
      if (data.length === 0) {
        showToast(`No address matches found for "${q}".`);
      }
    } catch {
      showToast('Address search failed. Please check network connectivity.');
    } finally {
      setSearching(false);
    }
  };

  // Overpass API: Import Nearby Building Footprints -> WallSegments (with automatic mirror fallback)
  const handleImportNearbyBuildings = async () => {
    const map = mapRef.current;
    if (!map) return;

    setImportingBuildings(true);
    try {
      const bounds = map.getBounds();
      const center = map.getCenter();
      // Clamp query radius to ~350m around view center so Overpass responds swiftly
      const maxHalfSpan = 0.0032;
      const south = Math.max(bounds.getSouth(), center.lat - maxHalfSpan);
      const north = Math.min(bounds.getNorth(), center.lat + maxHalfSpan);
      const west = Math.max(bounds.getWest(), center.lng - maxHalfSpan);
      const east = Math.min(bounds.getEast(), center.lng + maxHalfSpan);

      const query = `[out:json][timeout:12];(way["building"](${south},${west},${north},${east}););out body;>;out skel qt;`;
      let json: { elements?: OverpassElement[] } | null = null;
      let lastStatus = 0;

      for (const endpoint of OVERPASS_ENDPOINTS) {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 12000);
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `data=${encodeURIComponent(query)}`,
            signal: controller.signal,
          });
          lastStatus = res.status;
          if (res.ok) {
            json = (await res.json()) as { elements?: OverpassElement[] };
            break;
          }
        } catch {
          // Try next Overpass mirror
        } finally {
          window.clearTimeout(timer);
        }
      }

      if (!json) {
        throw new Error(`Overpass unavailable (${lastStatus || 'network'})`);
      }

      const elements = json.elements ?? [];
      const nodes = new Map<number, { lat: number; lon: number }>();
      const ways: OverpassElement[] = [];

      for (const el of elements) {
        if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) {
          nodes.set(el.id, { lat: el.lat, lon: el.lon });
        } else if (el.type === 'way' && el.nodes && el.nodes.length >= 3) {
          ways.push(el);
        }
      }

      if (ways.length === 0) {
        showToast('No mapped OSM building footprints found in this view.');
        return;
      }

      // Anchor imported walls around current map center
      const anchorLat = center.lat;
      const anchorLng = center.lng;
      setMapConfig({ anchorLat, anchorLng });

      const ppm = safePpm;
      const metersPerDegLng =
        METERS_PER_DEG_LAT * Math.max(0.05, Math.cos((anchorLat * Math.PI) / 180));

      const newWalls: Array<Omit<WallSegment, 'id'>> = [];
      const importedPolys: Array<Array<[number, number]>> = [];
      buildingLayerRef.current?.clearLayers();

      for (const way of ways.slice(0, 45)) {
        const coords: Array<{ lat: number; lon: number }> = [];
        for (const nid of way.nodes ?? []) {
          const nd = nodes.get(nid);
          if (nd) coords.push(nd);
        }
        if (coords.length < 3) continue;

        const polyLatLngs: Array<[number, number]> = coords.map((c) => [c.lat, c.lon]);
        importedPolys.push(polyLatLngs);

        // Draw crisp building outline directly on Leaflet map
        if (buildingLayerRef.current) {
          L.polygon(polyLatLngs, {
            color: '#22d3ee',
            weight: 1.5,
            dashArray: '4 3',
            fillColor: '#0ea5e9',
            fillOpacity: 0.12,
          }).addTo(buildingLayerRef.current);
        }

        const levels = Number(way.tags?.['building:levels']);
        const rawHeight = Number(way.tags?.height);
        const heightM =
          Number.isFinite(rawHeight) && rawHeight > 0
            ? rawHeight
            : Number.isFinite(levels) && levels > 0
            ? levels * 3.2
            : 4.0;

        for (let i = 0; i < coords.length - 1; i++) {
          const p1 = coords[i];
          const p2 = coords[i + 1];
          const x1 = Math.round(
            PLAN_ORIGIN_X + (p1.lon - anchorLng) * metersPerDegLng * ppm
          );
          const y1 = Math.round(
            PLAN_ORIGIN_Y + (anchorLat - p1.lat) * METERS_PER_DEG_LAT * ppm
          );
          const x2 = Math.round(
            PLAN_ORIGIN_X + (p2.lon - anchorLng) * metersPerDegLng * ppm
          );
          const y2 = Math.round(
            PLAN_ORIGIN_Y + (anchorLat - p2.lat) * METERS_PER_DEG_LAT * ppm
          );

          if (Math.hypot(x2 - x1, y2 - y1) >= 4) {
            newWalls.push({
              x1,
              y1,
              x2,
              y2,
              heightM: Number(heightM.toFixed(1)),
              thicknessM: 0.25,
              material: 'concrete',
              blocksFov: true,
            });
          }
        }
      }

      importedPolygonsRef.current = importedPolys;
      const addedWalls = importWalls(newWalls, false);
      showToast(
        `Imported ${ways.slice(0, 45).length} buildings (${addedWalls} walls) into 2D & 3D.`
      );
    } catch {
      showToast('Overpass API busy across mirrors. Zoom closer and retry in a few seconds.');
    } finally {
      setImportingBuildings(false);
    }
  };

  const importBuildingsRef = useRef(handleImportNearbyBuildings);
  importBuildingsRef.current = handleImportNearbyBuildings;

  useEffect(() => {
    const onImportOsm = () => {
      void importBuildingsRef.current();
    };
    window.addEventListener('drishti:import-osm', onImportOsm);
    return () => window.removeEventListener('drishti:import-osm', onImportOsm);
  }, []);

  // Capture clean map snapshot onto an untainted canvas for PDF BOQ report
  const handleCaptureSnapshot = async () => {
    const map = mapRef.current;
    const container = mapContainerRef.current;
    if (!map || !container) return;

    setCapturingSnapshot(true);
    try {
      const rect = container.getBoundingClientRect();
      const width = Math.max(640, Math.round(rect.width));
      const height = Math.max(360, Math.round(rect.height));
      const dpr = 1.5;

      const out = document.createElement('canvas');
      out.width = Math.round(width * dpr);
      out.height = Math.round(height * dpr);
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable');

      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#070b12';
      ctx.fillRect(0, 0, width, height);

      // Subtle CAD grid backdrop in case individual tiles fail CORS
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= width; gx += 40) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
        ctx.stroke();
      }
      for (let gy = 0; gy <= height; gy += 40) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(width, gy);
        ctx.stroke();
      }

      // Composite visible map tiles via Blob fetch so cache/CORS mismatches never taint canvas
      const tileImgs = Array.from(
        container.querySelectorAll<HTMLImageElement>('.leaflet-tile-pane img')
      );
      let drawnTiles = 0;
      await Promise.all(
        tileImgs.map(async (img) => {
          if (!img.complete || img.naturalWidth === 0 || !img.src) return;
          const tRect = img.getBoundingClientRect();
          if (tRect.width <= 0 || tRect.height <= 0) return;
          const dx = tRect.left - rect.left;
          const dy = tRect.top - rect.top;
          if (dx + tRect.width < 0 || dy + tRect.height < 0 || dx > width || dy > height) {
            return;
          }
          try {
            const resp = await fetch(img.src, { mode: 'cors', cache: 'force-cache' });
            if (!resp.ok) return;
            const blob = await resp.blob();
            const bitmap = await createImageBitmap(blob);
            ctx.drawImage(bitmap, dx, dy, tRect.width, tRect.height);
            bitmap.close();
            drawnTiles++;
          } catch {
            // Skip CORS-blocked tile without tainting output canvas
          }
        })
      );

      // Draw imported building outlines
      for (const poly of importedPolygonsRef.current) {
        if (poly.length < 3) continue;
        ctx.beginPath();
        poly.forEach(([lat, lng], idx) => {
          const pt = map.latLngToContainerPoint([lat, lng]);
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(14, 165, 233, 0.16)';
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.5;
        ctx.fill();
        ctx.stroke();
      }

      // Draw DORI FOV polygons and camera pins locked to GPS
      const metersPerDegLng =
        METERS_PER_DEG_LAT * Math.max(0.05, Math.cos((safeAnchorLat * Math.PI) / 180));
      const avgX =
        cameras.length > 0
          ? cameras.reduce((acc, c) => acc + c.x / safePpm, 0) / cameras.length
          : PLAN_ORIGIN_X / safePpm;
      const avgY =
        cameras.length > 0
          ? cameras.reduce((acc, c) => acc + c.y / safePpm, 0) / cameras.length
          : PLAN_ORIGIN_Y / safePpm;

      const drawSector = (
        lat: number,
        lng: number,
        centerRad: number,
        halfFovRad: number,
        reachM: number,
        stroke: string,
        fill: string
      ) => {
        const coords = buildSectorLatLngs(lat, lng, centerRad, halfFovRad, reachM);
        ctx.beginPath();
        coords.forEach(([plat, plng], i) => {
          const pt = map.latLngToContainerPoint([plat, plng]);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.4;
        ctx.fill();
        ctx.stroke();
      };

      for (const cam of cameras) {
        const dxM = finiteCoord(cam.x, PLAN_ORIGIN_X) / safePpm - avgX;
        const dyM = finiteCoord(cam.y, PLAN_ORIGIN_Y) / safePpm - avgY;
        const lat =
          typeof cam.lat === 'number' && Number.isFinite(cam.lat)
            ? cam.lat
            : safeAnchorLat - dyM / METERS_PER_DEG_LAT;
        const lng =
          typeof cam.lng === 'number' && Number.isFinite(cam.lng)
            ? cam.lng
            : safeAnchorLng + dxM / metersPerDegLng;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const dori = calculateCameraDori(cam);
        const halfFovRad = (Math.min(359, dori.hFovDeg) * Math.PI) / 360;
        const centerRad = (cam.rotationDeg * Math.PI) / 180;

        drawSector(
          lat,
          lng,
          centerRad,
          halfFovRad,
          Math.max(3, Math.min(120, dori.effectiveDetectionM)),
          '#3b82f6',
          'rgba(59, 130, 246, 0.22)'
        );
        if (showDoriZones && cam.showDori) {
          drawSector(
            lat,
            lng,
            centerRad,
            halfFovRad,
            Math.max(2, Math.min(120, dori.effectiveObservationM)),
            '#22c55e',
            'rgba(34, 197, 94, 0.2)'
          );
          drawSector(
            lat,
            lng,
            centerRad,
            halfFovRad,
            Math.max(1.5, Math.min(120, dori.effectiveRecognitionM)),
            '#eab308',
            'rgba(234, 179, 8, 0.24)'
          );
          drawSector(
            lat,
            lng,
            centerRad,
            halfFovRad,
            Math.max(1, Math.min(120, dori.effectiveIdentificationM)),
            '#ef4444',
            'rgba(239, 68, 68, 0.3)'
          );
        }

        const pt = map.latLngToContainerPoint([lat, lng]);
        const tag = cam.label.split(' ')[0] || cam.label;
        ctx.font = 'bold 10px monospace';
        const tw = ctx.measureText(tag).width + 12;
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(pt.x - tw / 2, pt.y - 9, tw, 18, 9);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#e2e8f0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, pt.x, pt.y);
      }

      // Draw crisp GPS metadata bar on captured report image
      const c = map.getCenter();
      ctx.fillStyle = 'rgba(7, 11, 18, 0.85)';
      ctx.fillRect(10, height - 30, 310, 22);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '10px monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `GPS ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)} • z${map.getZoom()} • ${tileMode.toUpperCase()}`,
        16,
        height - 19
      );

      const dataUrl = out.toDataURL('image/png');
      setMapSnapshot(dataUrl);
      showToast(
        drawnTiles > 0
          ? 'Satellite map snapshot saved for PDF report.'
          : 'Site geo-overlay snapshot saved for PDF report.'
      );
    } catch {
      showToast('Failed to compose site map snapshot.');
    } finally {
      setCapturingSnapshot(false);
    }
  };

  return (
    <div
      id="cad-export-viewport"
      ref={mapStageRef}
      className="relative w-full h-full bg-[color:var(--canvas-bg)]"
    >
      <div
        ref={mapContainerRef}
        className={`w-full h-full z-0 ${placeMode ? 'cursor-crosshair' : ''}`}
      />

      {/* Top Controls Bar (positioned clear of floating Top Bar, Left Rail/Catalog & Right Inspector) */}
      <div
        data-snapshot-ignore="true"
        className="absolute z-[400] flex flex-col gap-2 pointer-events-none glass-spring"
        style={{
          top: `${safeInsets.top}px`,
          left: `${safeInsets.left}px`,
          right: `${safeInsets.right}px`,
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Nominatim Address Search */}
          <div className="relative pointer-events-auto">
            <form
              onSubmit={handleAddressSearch}
              className="flex items-center glass-panel p-1"
            >
              <Search className="w-3.5 h-3.5 text-[color:var(--text-muted)] ml-2 mr-1.5 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search site address, city, or PIN..."
                className="bg-transparent text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] w-48 sm:w-56 pr-2"
              />
              <Tooltip
                label="Search Site Address"
                description="Geocode street address, landmark or PIN code via OpenStreetMap Nominatim"
                placement="bottom"
              >
                <button
                  type="submit"
                  disabled={searching}
                  className="h-7 px-2.5 rounded-[8px] bg-[color:var(--accent-primary)] hover:bg-[color:var(--accent-hover)] text-white text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {searching ? 'Finding...' : 'Go'}
                </button>
              </Tooltip>
            </form>

            {searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 glass-panel overflow-hidden max-h-56 overflow-y-auto z-50">
                {searchResults.map((res) => (
                  <button
                    key={res.place_id}
                    type="button"
                    onClick={() => {
                      moveSiteTo(Number(res.lat), Number(res.lon), 19, res.display_name);
                      setSearchResults([]);
                      setSearchQuery(res.display_name.split(',')[0] ?? '');
                    }}
                    className="w-full text-left px-3 py-2 text-[11px] text-[color:var(--text-primary)] hover:bg-[color:var(--accent-tint)] border-b border-[color:var(--border-hairline)] last:border-none cursor-pointer"
                  >
                    {res.display_name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Action Buttons: Place Camera, My GPS, Import Buildings, Capture Snapshot, Tile Mode */}
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            <Tooltip
              label="Locate My Site (GPS)"
              description="Center satellite map onto your live GPS coordinates"
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => {
                  if (!('geolocation' in navigator)) {
                    showToast('GPS location is unavailable in this browser.');
                    return;
                  }
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      moveSiteTo(pos.coords.latitude, pos.coords.longitude, 19);
                      showToast('Centered map on your current GPS location.');
                    },
                    () => {
                      setPermissionsModalOpen(true);
                      showToast('Please allow Location permission to use GPS lookup.');
                    },
                    { enableHighAccuracy: true, timeout: 7000 }
                  );
                }}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-[11px] font-medium glass-panel hover:bg-[color:var(--surface-control-hover)] text-[color:var(--accent-ai)] cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                <span>My GPS</span>
              </button>
            </Tooltip>

            <Tooltip
              label={placeMode ? 'Cancel Camera Placement' : 'Place Camera on Map'}
              description="Click anywhere on the satellite view to drop the active camera model"
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => setPlaceMode((v) => !v)}
                className={`h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-[11px] font-medium border shadow-sm cursor-pointer glass-spring ${
                  placeMode
                    ? 'bg-[color:var(--accent-primary)] text-white border-[color:var(--accent-hover)] font-semibold'
                    : 'glass-panel hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-primary)]'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>{placeMode ? 'Click Map' : 'Place Cam'}</span>
              </button>
            </Tooltip>

            <Tooltip
              label="Import OSM Buildings"
              description="Fetch OpenStreetMap building footprints in current view and convert them into 3D CAD walls"
              placement="bottom"
            >
              <button
                type="button"
                onClick={handleImportNearbyBuildings}
                disabled={importingBuildings}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-[11px] font-medium glass-panel text-[#30D158] hover:bg-[#30D158]/10 disabled:opacity-60 cursor-pointer"
              >
                {importingBuildings ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Building2 className="w-3.5 h-3.5" />
                )}
                <span>{importingBuildings ? 'Importing...' : 'Import Buildings'}</span>
              </button>
            </Tooltip>

            <Tooltip
              label="Capture Map Snapshot"
              description="Save high-res satellite view image for Page 2 of PDF quotation report"
              placement="bottom"
            >
              <button
                type="button"
                onClick={handleCaptureSnapshot}
                disabled={capturingSnapshot}
                className="h-8 flex items-center gap-1.5 px-2.5 rounded-[8px] text-[11px] font-medium glass-panel text-[#FF9F0A] hover:bg-[#FF9F0A]/10 disabled:opacity-60 cursor-pointer"
              >
                {capturingSnapshot ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : mapSnapshotDataUrl ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#30D158]" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
                <span>{mapSnapshotDataUrl ? 'Snapshot Ready' : 'Snapshot'}</span>
              </button>
            </Tooltip>

            <div className="flex items-center gap-1 glass-panel p-1">
              <Tooltip label="Satellite Imagery" description="Esri World Imagery aerial tiles" placement="bottom">
                <button
                  type="button"
                  onClick={() => {
                    setTileMode('satellite');
                    setMapConfig({ style: 'satellite' });
                  }}
                  className={`h-6 flex items-center gap-1 px-2 rounded-[6px] text-[11px] font-medium cursor-pointer ${
                    tileMode === 'satellite'
                      ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)]'
                      : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  <Compass className="w-3.5 h-3.5" /> Satellite
                </button>
              </Tooltip>
              <Tooltip label="Street Map" description="OpenStreetMap vector road & label layer" placement="bottom">
                <button
                  type="button"
                  onClick={() => {
                    setTileMode('street');
                    setMapConfig({ style: 'street' });
                  }}
                  className={`h-6 flex items-center gap-1 px-2 rounded-[6px] text-[11px] font-medium cursor-pointer ${
                    tileMode === 'street'
                      ? 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)]'
                      : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" /> Street
                </button>
              </Tooltip>
            </div>
          </div>
        </div>

        {/* Indian City Presets Bar */}
        <div className="pointer-events-auto self-start flex flex-wrap items-center gap-1 glass-panel p-1 max-w-full">
          <span className="flex items-center gap-1 px-2 text-[11px] font-medium text-[color:var(--accent-primary)] shrink-0">
            <MapPin className="w-3.5 h-3.5" /> India Sites:
          </span>
          {INDIAN_CITY_PRESETS.map((city) => (
            <Tooltip
              key={city.name}
              label={`Jump to ${city.name}`}
              description="Center satellite view at zoom 19 for quick site survey"
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => moveSiteTo(city.lat, city.lng, 19, city.name)}
                className="h-6 px-2 rounded-[6px] text-[11px] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-control-hover)] hover:text-[color:var(--text-primary)] whitespace-nowrap cursor-pointer"
              >
                {city.name}
              </button>
            </Tooltip>
          ))}
        </div>

        {statusMessage && (
          <div className="self-start glass-panel border-[color:var(--accent-primary)]/40 text-[color:var(--text-primary)] text-xs font-mono-cad px-3 py-1.5">
            {statusMessage}
          </div>
        )}
      </div>

      {/* Snapshot Thumbnail Badge */}
      {mapSnapshotDataUrl && (
        <div
          data-snapshot-ignore="true"
          className="absolute bottom-10 z-[400] glass-panel p-1.5 flex items-center gap-2"
          style={{ left: `${safeInsets.left}px` }}
        >
          <img
            src={mapSnapshotDataUrl}
            alt="Map snapshot preview"
            className="w-16 h-11 object-cover rounded-[6px] border border-[color:var(--border-hairline)]"
          />
          <div className="pr-1">
            <div className="text-[10px] font-semibold text-[#30D158]">PDF Map Ready</div>
            <Tooltip label="Clear Map Snapshot" placement="top">
              <button
                type="button"
                onClick={() => setMapSnapshot(null)}
                className="text-[10px] text-[color:var(--text-muted)] hover:text-[#FF375F] cursor-pointer"
              >
                Clear
              </button>
            </Tooltip>
          </div>
        </div>
      )}
    </div>
  );
};
