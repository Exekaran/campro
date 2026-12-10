import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, OrbitControls, useFBO } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import {
  Camera as CameraIcon,
  Car,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  Moon,
  RotateCcw,
  Sun,
  User,
  Video,
} from 'lucide-react';
import { Tooltip } from '@/components/ui/Tooltip';
import { calculateCameraDori } from '@/engine/optics';
import { useProjectStore } from '@/store/useProjectStore';
import { getSafeViewportInsets, useUiStore } from '@/store/useUiStore';
import type { FloorPlan, PlacedCamera, WallSegment } from '@/types/project';

const WALL_COLORS: Record<WallSegment['material'], { color: string; opacity: number }> = {
  concrete: { color: '#94a3b8', opacity: 1 },
  brick: { color: '#8b5a4b', opacity: 1 },
  drywall: { color: '#475569', opacity: 1 },
  glass: { color: '#38bdf8', opacity: 0.3 },
};

const PIP_WIDTH = 320;
const PIP_HEIGHT = 180;
const PIP_MARGIN = 16;

function formatTimeOfDay(hourFloat: number): string {
  const clamped = Math.max(6, Math.min(23, hourFloat));
  const h24 = Math.floor(clamped);
  const mins = Math.round((clamped - h24) * 60);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 > 12 ? h24 - 12 : h24 === 0 ? 12 : h24;
  return `${h12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

interface LightingProfile {
  isNight: boolean;
  sunPos: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  ambientIntensity: number;
  skyColor: string;
  fogColor: string;
}

function computeLighting(
  hour: number,
  forceIr: boolean,
  theme: 'dark' | 'light'
): LightingProfile {
  const nightTime = hour >= 18.5;
  const isNight = forceIr || nightTime;

  if (nightTime) {
    return {
      isNight: true,
      sunPos: [-16, 22, -14],
      sunColor: '#94a3b8',
      sunIntensity: 0.2,
      ambientIntensity: 0.08,
      skyColor: '#03060c',
      fogColor: '#04070e',
    };
  }

  const solarT = Math.max(0, Math.min(1, (hour - 6) / 12));
  const elevation = Math.sin(solarT * Math.PI);
  const sunX = Math.cos(solarT * Math.PI) * 36;
  const sunY = Math.max(3, elevation * 36);
  const sunZ = 14;
  const isGolden = hour < 8.0 || hour > 16.5;
  const isDayLightTheme = theme === 'light' && !forceIr;

  return {
    isNight,
    sunPos: [sunX, sunY, sunZ],
    sunColor: isGolden ? '#fdba74' : '#fff7ed',
    sunIntensity: forceIr ? 0.3 : 0.45 + elevation * 1.15,
    ambientIntensity: forceIr ? 0.14 : (isDayLightTheme ? 0.42 : 0.28) + elevation * 0.52,
    skyColor: forceIr
      ? '#040811'
      : isDayLightTheme
      ? isGolden
        ? '#e5dccf'
        : '#dfe7f2'
      : elevation > 0.25
      ? '#0b1424'
      : '#111827',
    fogColor: forceIr ? '#050a14' : isDayLightTheme ? '#dfe7f2' : '#0a1220',
  };
}

function cameraOpticalBasis(cam: PlacedCamera): {
  dirX: number;
  dirY: number;
  dirZ: number;
} {
  const azRad = (cam.rotationDeg * Math.PI) / 180;
  const clampedTilt = Math.max(2, Math.min(82, cam.tiltDeg));
  const tiltRad = (clampedTilt * Math.PI) / 180;
  return {
    dirX: Math.cos(tiltRad) * Math.cos(azRad),
    dirY: -Math.sin(tiltRad),
    dirZ: Math.cos(tiltRad) * Math.sin(azRad),
  };
}

function classifyTargetDori(distanceM: number, cam: PlacedCamera): {
  label: string;
  color: string;
} {
  const dori = calculateCameraDori(cam);
  if (distanceM <= dori.effectiveIdentificationM) {
    return { label: 'ID (250 PPM+)', color: '#ef4444' };
  }
  if (distanceM <= dori.effectiveRecognitionM) {
    return { label: 'RECOG (125 PPM)', color: '#eab308' };
  }
  if (distanceM <= dori.effectiveObservationM) {
    return { label: 'OBS (62.5 PPM)', color: '#22c55e' };
  }
  if (distanceM <= dori.effectiveDetectionM) {
    return { label: 'DETECT (25 PPM)', color: '#3b82f6' };
  }
  return { label: 'FAR (>Detect)', color: '#94a3b8' };
}

/** Pure WebGL CanvasTexture sprite label on layer 1 (visible in main orbit view, excluded from CCTV POV) */
const SpriteLabel3D: React.FC<{
  text: string;
  yOffset?: number;
  isSelected: boolean;
  onSelect: () => void;
}> = ({ text, yOffset = 0.52, isSelected, onSelect }) => {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = 'bold 32px "JetBrains Mono", monospace';
      const metrics = ctx.measureText(text);
      const pillW = Math.min(480, metrics.width + 52);
      const pillH = 60;
      const px = (canvas.width - pillW) / 2;
      const py = (canvas.height - pillH) / 2;

      ctx.fillStyle = isSelected ? '#22d3ee' : 'rgba(9, 13, 22, 0.92)';
      ctx.strokeStyle = isSelected ? '#cffafe' : '#334155';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected ? '#090d16' : '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }, [text, isSelected]);

  useEffect(() => {
    return () => texture.dispose();
  }, [texture]);

  return (
    <sprite
      layers={1}
      position={[0, yOffset, 0]}
      scale={[3.1, 0.58, 1]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
};

/** Uploaded floor plan rendered as a textured 1:1 metric 3D ground plane */
const FloorPlanGroundMesh: React.FC<{
  floorPlan: FloorPlan;
  ppm: number;
  offsetX: number;
  offsetZ: number;
}> = ({ floorPlan, ppm, offsetX, offsetZ }) => {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!floorPlan.imageUrl) {
      setTexture(null);
      return;
    }

    let cancelled = false;
    let loadedTex: THREE.Texture | null = null;
    const loader = new THREE.TextureLoader();

    loader.load(
      floorPlan.imageUrl,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        tex.needsUpdate = true;
        loadedTex = tex;
        setTexture(tex);
      },
      undefined,
      () => {
        if (!cancelled) setTexture(null);
      }
    );

    return () => {
      cancelled = true;
      loadedTex?.dispose();
    };
  }, [floorPlan.imageUrl]);

  if (!texture || floorPlan.width <= 0 || floorPlan.height <= 0) return null;

  const widthM = floorPlan.width / ppm;
  const depthM = floorPlan.height / ppm;
  const centerX = (floorPlan.offsetX + floorPlan.width / 2) / ppm - offsetX;
  const centerZ = (floorPlan.offsetY + floorPlan.height / 2) / ppm - offsetZ;

  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[centerX, 0.004, centerZ]}
      receiveShadow
    >
      <planeGeometry args={[widthM, depthM]} />
      <meshStandardMaterial
        map={texture}
        transparent
        opacity={Math.max(0.25, floorPlan.opacity)}
        roughness={0.9}
        metalness={0.02}
      />
    </mesh>
  );
};

/** Extruded 3D architectural wall segment */
const WallMesh: React.FC<{
  wall: WallSegment;
  ppm: number;
  offsetX: number;
  offsetZ: number;
  isSelected: boolean;
  ghostMode?: boolean;
  onSelect: () => void;
}> = ({ wall, ppm, offsetX, offsetZ, isSelected, ghostMode = false, onSelect }) => {
  const x1 = wall.x1 / ppm - offsetX;
  const z1 = wall.y1 / ppm - offsetZ;
  const x2 = wall.x2 / ppm - offsetX;
  const z2 = wall.y2 / ppm - offsetZ;

  const length = Math.hypot(x2 - x1, z2 - z1);
  if (length < 0.05) return null;

  const midX = (x1 + x2) / 2;
  const midZ = (z1 + z2) / 2;
  const angleY = -Math.atan2(z2 - z1, x2 - x1);
  const style = WALL_COLORS[wall.material] ?? WALL_COLORS.brick;
  const finalOpacity = ghostMode ? Math.min(style.opacity, 0.28) : style.opacity;

  return (
    <mesh
      position={[midX, wall.heightM / 2, midZ]}
      rotation={[0, angleY, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      castShadow={wall.material !== 'glass' && !ghostMode}
      receiveShadow
    >
      <boxGeometry args={[length, wall.heightM, Math.max(0.06, wall.thicknessM)]} />
      <meshStandardMaterial
        color={isSelected ? '#22d3ee' : style.color}
        transparent={finalOpacity < 1}
        opacity={finalOpacity}
        depthWrite={!ghostMode && wall.material !== 'glass'}
        roughness={wall.material === 'glass' ? 0.12 : 0.85}
        metalness={wall.material === 'glass' ? 0.15 : 0.04}
      />
    </mesh>
  );
};

/** Draggable 1.75m Human Silhouette with realistic face test badge for DORI ID check */
const DraggableHumanTarget: React.FC<{
  position: [number, number];
  isDragging: boolean;
  onStartDrag: () => void;
  onSelectTarget: () => void;
}> = ({ position, isDragging, onStartDrag, onSelectTarget }) => {
  const faceTex = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#e7c3a8';
      ctx.fillRect(0, 0, 128, 128);
      // Hairline & brow
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, 128, 28);
      ctx.fillRect(24, 40, 26, 8);
      ctx.fillRect(78, 40, 26, 8);
      // Eyes
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(37, 56, 7, 0, Math.PI * 2);
      ctx.arc(91, 56, 7, 0, Math.PI * 2);
      ctx.fill();
      // Nose & mouth
      ctx.fillStyle = '#a16247';
      ctx.fillRect(60, 58, 8, 22);
      ctx.fillStyle = '#7f1d1d';
      ctx.fillRect(46, 92, 36, 7);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);

  useEffect(() => () => faceTex.dispose(), [faceTex]);

  return (
    <group
      position={[position[0], 0, position[1]]}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelectTarget();
        onStartDrag();
      }}
    >
      {/* Interactive floor ring */}
      <mesh layers={1} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
        <ringGeometry args={[0.38, 0.48, 32]} />
        <meshBasicMaterial
          color={isDragging ? '#22d3ee' : '#f59e0b'}
          transparent
          opacity={0.85}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Left & right legs: 0.00m -> 0.85m */}
      <mesh position={[-0.1, 0.425, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.075, 0.065, 0.85, 12]} />
        <meshStandardMaterial color="#1e293b" roughness={0.8} />
      </mesh>
      <mesh position={[0.1, 0.425, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.075, 0.065, 0.85, 12]} />
        <meshStandardMaterial color="#1e293b" roughness={0.8} />
      </mesh>

      {/* Torso: 0.85m -> 1.42m */}
      <mesh position={[0, 1.135, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.42, 0.57, 0.22]} />
        <meshStandardMaterial color="#0284c7" roughness={0.7} />
      </mesh>

      {/* Reflective hi-vis strip on chest (pops cleanly in IR night vision) */}
      <mesh position={[0, 1.16, 0]}>
        <boxGeometry args={[0.43, 0.06, 0.23]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.3} metalness={0.25} />
      </mesh>

      {/* Arms */}
      <mesh position={[-0.27, 1.12, 0]} rotation={[0, 0, 0.08]} castShadow>
        <cylinderGeometry args={[0.055, 0.048, 0.54, 10]} />
        <meshStandardMaterial color="#0369a1" roughness={0.75} />
      </mesh>
      <mesh position={[0.27, 1.12, 0]} rotation={[0, 0, -0.08]} castShadow>
        <cylinderGeometry args={[0.055, 0.048, 0.54, 10]} />
        <meshStandardMaterial color="#0369a1" roughness={0.75} />
      </mesh>

      {/* Neck: 1.42m -> 1.49m */}
      <mesh position={[0, 1.455, 0]} castShadow>
        <cylinderGeometry args={[0.055, 0.06, 0.07, 10]} />
        <meshStandardMaterial color="#e7c3a8" roughness={0.65} />
      </mesh>

      {/* Head: center y=1.62m + radius 0.13m = exact 1.75m crown height */}
      <mesh position={[0, 1.62, 0]} castShadow receiveShadow>
        <sphereGeometry args={[0.13, 18, 16]} />
        <meshStandardMaterial color="#e7c3a8" roughness={0.65} />
      </mesh>

      {/* Facial detail plane (front + rear so readable from all angles for DORI check) */}
      <mesh position={[0, 1.62, 0.128]}>
        <planeGeometry args={[0.16, 0.16]} />
        <meshStandardMaterial map={faceTex} roughness={0.6} />
      </mesh>
      <mesh position={[0, 1.62, -0.128]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[0.16, 0.16]} />
        <meshStandardMaterial color="#1e293b" roughness={0.85} />
      </mesh>

      <SpriteLabel3D
        text="Subject (1.75m) • Drag"
        yOffset={2.1}
        isSelected={isDragging}
        onSelect={onSelectTarget}
      />
    </group>
  );
};

/** Draggable 3D Car model (4.4m × 1.8m × 1.45m) with ANPR license plate texture */
const DraggableCarTarget: React.FC<{
  position: [number, number];
  rotationY: number;
  isDragging: boolean;
  isNight: boolean;
  onStartDrag: () => void;
  onSelectTarget: () => void;
}> = ({ position, rotationY, isDragging, isNight, onStartDrag, onSelectTarget }) => {
  const plateTex = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, 256, 64);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 4;
      ctx.strokeRect(3, 3, 250, 58);
      ctx.fillStyle = '#1d4ed8';
      ctx.fillRect(6, 6, 22, 52);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('IND', 17, 36);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 28px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('KA 05 MN 4821', 142, 34);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);

  useEffect(() => () => plateTex.dispose(), [plateTex]);

  const wheelPositions: Array<[number, number, number]> = [
    [-1.35, 0.34, 0.82],
    [1.35, 0.34, 0.82],
    [-1.35, 0.34, -0.82],
    [1.35, 0.34, -0.82],
  ];

  return (
    <group
      position={[position[0], 0, position[1]]}
      rotation={[0, rotationY, 0]}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelectTarget();
        onStartDrag();
      }}
    >
      {/* Interactive floor footprint ring */}
      <mesh layers={1} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
        <ringGeometry args={[2.35, 2.5, 48]} />
        <meshBasicMaterial
          color={isDragging ? '#22d3ee' : '#38bdf8'}
          transparent
          opacity={0.75}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Main vehicle lower body */}
      <mesh position={[0, 0.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[4.35, 0.58, 1.78]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.32} metalness={0.55} />
      </mesh>

      {/* Cabin roof & glass greenhouse */}
      <mesh position={[-0.2, 1.08, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.25, 0.54, 1.54]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.35} metalness={0.45} />
      </mesh>
      <mesh position={[-0.2, 1.07, 0]}>
        <boxGeometry args={[2.3, 0.38, 1.57]} />
        <meshStandardMaterial color="#0f172a" roughness={0.1} metalness={0.4} />
      </mesh>

      {/* Wheels */}
      {wheelPositions.map((wp, idx) => (
        <group key={idx} position={wp}>
          <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.34, 0.34, 0.22, 18]} />
            <meshStandardMaterial color="#0f172a" roughness={0.88} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.18, 0.18, 0.24, 12]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.35} metalness={0.65} />
          </mesh>
        </group>
      ))}

      {/* Front & Rear IND Number Plates for ANPR/Recognition distance check */}
      <mesh position={[2.19, 0.44, 0]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[0.72, 0.18]} />
        <meshStandardMaterial map={plateTex} roughness={0.4} />
      </mesh>
      <mesh position={[-2.19, 0.44, 0]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[0.72, 0.18]} />
        <meshStandardMaterial map={plateTex} roughness={0.4} />
      </mesh>

      {/* Headlights & Taillights */}
      <mesh position={[2.18, 0.56, 0.62]}>
        <boxGeometry args={[0.04, 0.14, 0.28]} />
        <meshStandardMaterial
          color="#fef9c3"
          emissive="#fef08a"
          emissiveIntensity={isNight ? 1.8 : 0.35}
        />
      </mesh>
      <mesh position={[2.18, 0.56, -0.62]}>
        <boxGeometry args={[0.04, 0.14, 0.28]} />
        <meshStandardMaterial
          color="#fef9c3"
          emissive="#fef08a"
          emissiveIntensity={isNight ? 1.8 : 0.35}
        />
      </mesh>
      <mesh position={[-2.18, 0.56, 0.62]}>
        <boxGeometry args={[0.04, 0.14, 0.28]} />
        <meshStandardMaterial
          color="#ef4444"
          emissive="#dc2626"
          emissiveIntensity={isNight ? 1.5 : 0.35}
        />
      </mesh>
      <mesh position={[-2.18, 0.56, -0.62]}>
        <boxGeometry args={[0.04, 0.14, 0.28]} />
        <meshStandardMaterial
          color="#ef4444"
          emissive="#dc2626"
          emissiveIntensity={isNight ? 1.5 : 0.35}
        />
      </mesh>

      <SpriteLabel3D
        text="Vehicle (KA 05) • Drag"
        yOffset={1.9}
        isSelected={isDragging}
        onSelect={onSelectTarget}
      />
    </group>
  );
};

interface CameraRig3DProps {
  cam: PlacedCamera;
  ppm: number;
  offsetX: number;
  offsetZ: number;
  isSelected: boolean;
  isPovSource: boolean;
  isNight: boolean;
  onSelect: () => void;
}

/** 3D Camera housing, optical frustum cone, and IR Night-Vision SpotLight */
const CameraRig3D: React.FC<CameraRig3DProps> = ({
  cam,
  ppm,
  offsetX,
  offsetZ,
  isSelected,
  isPovSource,
  isNight,
  onSelect,
}) => {
  const x = cam.x / ppm - offsetX;
  const z = cam.y / ppm - offsetZ;
  const y = cam.mountingHeightM;

  const dori = useMemo(() => calculateCameraDori(cam), [cam]);
  const yawRad = -(cam.rotationDeg * Math.PI) / 180;
  const tiltRad = (cam.tiltDeg * Math.PI) / 180;

  const spotTarget = useMemo(() => new THREE.Object3D(), []);
  const spotLightRef = useRef<THREE.SpotLight | null>(null);

  useEffect(() => {
    if (spotLightRef.current) {
      spotLightRef.current.target = spotTarget;
    }
  }, [spotTarget, isNight, cam.irRangeM]);

  const frustumGeo = useMemo(() => {
    const reach = Math.min(28, Math.max(3, dori.effectiveDetectionM * 0.72));
    const halfH = Math.tan((Math.min(130, dori.hFovDeg) * Math.PI) / 360) * reach;
    const halfV = Math.tan((Math.min(110, dori.vFovDeg) * Math.PI) / 360) * reach;

    const vertices = new Float32Array([
      0, 0, 0,
      reach, halfV, -halfH,
      reach, halfV, halfH,
      reach, -halfV, halfH,
      reach, -halfV, -halfH,
    ]);
    const indices = [
      0, 1, 2,
      0, 2, 3,
      0, 3, 4,
      0, 4, 1,
      1, 4, 3,
      1, 3, 2,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }, [dori.effectiveDetectionM, dori.hFovDeg, dori.vFovDeg]);

  useEffect(() => () => frustumGeo.dispose(), [frustumGeo]);

  // Put the active POV camera's housing on layer 1 so the CCTV lens view never clips its own shell
  const bodyLayer = isPovSource ? 1 : 0;
  const irHalfAngleRad = Math.min(Math.PI / 2.2, ((dori.hFovDeg * Math.PI) / 180) * 0.62);

  return (
    <group position={[x, y, z]}>
      {/* Vertical mounting conduit down to floor */}
      <mesh layers={bodyLayer} position={[0, -y / 2, 0]}>
        <cylinderGeometry args={[0.02, 0.02, y, 8]} />
        <meshBasicMaterial color="#334155" transparent opacity={0.42} />
      </mesh>

      <group rotation={[0, yawRad, 0]}>
        <group rotation={[0, 0, -tiltRad]}>
          {/* Wall-mount junction box & articulated L-arm behind housing */}
          <mesh layers={bodyLayer} position={[-0.22, 0.01, 0]}>
            <boxGeometry args={[0.1, 0.11, 0.11]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.5} metalness={0.35} />
          </mesh>
          <mesh layers={bodyLayer} position={[-0.14, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.025, 0.028, 0.14, 8]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.4} metalness={0.45} />
          </mesh>

          {/* Camera body */}
          <mesh
            layers={bodyLayer}
            onClick={(e) => {
              e.stopPropagation();
              onSelect();
            }}
            castShadow
          >
            {cam.type === 'Bullet' ? (
              <boxGeometry args={[0.38, 0.14, 0.14]} />
            ) : cam.type === 'PTZ' ? (
              <cylinderGeometry args={[0.13, 0.11, 0.28, 16]} />
            ) : (
              <sphereGeometry args={[0.14, 16, 12]} />
            )}
            <meshStandardMaterial
              color={isSelected ? '#22d3ee' : '#e2e8f0'}
              emissive={isSelected ? '#0891b2' : '#000000'}
              emissiveIntensity={isSelected ? 0.55 : 0}
              roughness={0.35}
              metalness={0.4}
            />
          </mesh>

          {/* Lens bezel & IR LED ring */}
          <mesh layers={bodyLayer} position={[0.19, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.052, 0.052, 0.06, 12]} />
            <meshStandardMaterial
              color={isNight ? '#ef4444' : cam.fovColor}
              emissive={isNight ? '#dc2626' : cam.fovColor}
              emissiveIntensity={isNight ? 1.4 : 0.4}
            />
          </mesh>
          {isNight && (
            <mesh layers={bodyLayer} position={[0.225, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
              <torusGeometry args={[0.056, 0.011, 8, 18]} />
              <meshBasicMaterial color="#ff4d6d" />
            </mesh>
          )}

          {/* Night-Vision IR Spotlight matching exact camera IR range */}
          {isNight && (
            <>
              <primitive object={spotTarget} position={[Math.max(4, cam.irRangeM), 0, 0]} />
              <spotLight
                ref={spotLightRef}
                position={[0.25, 0, 0]}
                color="#e2f2ff"
                intensity={isPovSource ? 58 : 26}
                distance={Math.max(5, cam.irRangeM * 1.15)}
                angle={irHalfAngleRad}
                penumbra={0.58}
                decay={1.45}
                castShadow={isPovSource}
              />
            </>
          )}

          {/* Semi-transparent 3D FOV frustum (layer 1: hidden inside live POV feed) */}
          <mesh layers={1} geometry={frustumGeo}>
            <meshBasicMaterial
              color={isNight ? '#e2e8f0' : cam.fovColor}
              transparent
              opacity={isSelected ? 0.22 : 0.09}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        </group>
      </group>

      <SpriteLabel3D
        text={`${cam.label} (${cam.mountingHeightM.toFixed(1)}m)`}
        yOffset={0.55}
        isSelected={isSelected}
        onSelect={onSelect}
      />
    </group>
  );
};

/** Dual-pass FBO Renderer: draws main Orbit View + 320x180 bottom-right Live Camera POV with GLSL IR Night Vision */
const PipFboRenderer: React.FC<{
  povCam: PlacedCamera | null;
  ppm: number;
  offsetX: number;
  offsetZ: number;
  isNight: boolean;
  showPip: boolean;
  pipRightOffset: number;
}> = ({ povCam, ppm, offsetX, offsetZ, isNight, showPip, pipRightOffset }) => {
  const { camera: mainCamera } = useThree();
  const fbo = useFBO(PIP_WIDTH * 2, PIP_HEIGHT * 2, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });

  const pipCamera = useMemo(() => {
    const c = new THREE.PerspectiveCamera(50, PIP_WIDTH / PIP_HEIGHT, 0.12, 220);
    c.layers.set(0);
    return c;
  }, []);

  const postQuad = useMemo(() => {
    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const postScene = new THREE.Scene();
    const geometry = new THREE.PlaneGeometry(2, 2);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uNightMode: { value: 0 },
        uNoiseSeed: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uNightMode;
        uniform float uNoiseSeed;
        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        void main() {
          vec4 tex = texture2D(tDiffuse, vUv);
          if (uNightMode > 0.5) {
            float lum = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
            lum = clamp((lum - 0.025) * 1.4, 0.0, 1.0);
            float vignette = smoothstep(0.95, 0.3, distance(vUv, vec2(0.5)));
            float grain = (hash(vUv * 420.0 + uNoiseSeed) - 0.5) * 0.032;
            float ir = clamp(lum * mix(0.62, 1.08, vignette) + grain, 0.0, 1.0);
            gl_FragColor = vec4(vec3(ir * 0.95, ir, ir * 0.97), 1.0);
          } else {
            gl_FragColor = tex;
          }
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    postScene.add(mesh);
    return { orthoCam, postScene, geometry, material };
  }, []);

  useEffect(() => {
    mainCamera.layers.enable(0);
    mainCamera.layers.enable(1);
    return () => {
      postQuad.geometry.dispose();
      postQuad.material.dispose();
    };
  }, [mainCamera, postQuad]);

  const pipTargetPos = useMemo(() => new THREE.Vector3(), []);
  const pipTargetLook = useMemo(() => new THREE.Vector3(), []);
  const pipCurrentLook = useMemo(() => new THREE.Vector3(), []);
  const activePovIdRef = useRef<string | null>(null);
  const transitionRemainingRef = useRef(0);

  const povOptics = useMemo(() => {
    if (!povCam) return null;
    const dori = calculateCameraDori(povCam);
    const { dirX, dirY, dirZ } = cameraOpticalBasis(povCam);
    const cx = povCam.x / ppm - offsetX;
    const cy = povCam.mountingHeightM;
    const cz = povCam.y / ppm - offsetZ;
    return {
      vFovDeg: Math.max(8, Math.min(130, dori.vFovDeg)),
      px: cx + dirX * 0.24,
      py: cy + dirY * 0.24,
      pz: cz + dirZ * 0.24,
      lx: cx + dirX * 18,
      ly: cy + dirY * 18,
      lz: cz + dirZ * 18,
    };
  }, [povCam, ppm, offsetX, offsetZ]);

  useEffect(() => {
    if (!povCam) {
      activePovIdRef.current = null;
      return;
    }
    if (activePovIdRef.current !== null && activePovIdRef.current !== povCam.id) {
      transitionRemainingRef.current = 0.28;
    }
    activePovIdRef.current = povCam.id;
  }, [povCam]);

  useFrame((state, delta) => {
    const { gl, scene, camera, size, clock } = state;

    const canRenderPip =
      showPip &&
      povOptics !== null &&
      size.width >= PIP_WIDTH + pipRightOffset + 24 &&
      size.height >= PIP_HEIGHT + 90;

    if (canRenderPip && povOptics) {
      pipTargetPos.set(povOptics.px, povOptics.py, povOptics.pz);
      pipTargetLook.set(povOptics.lx, povOptics.ly, povOptics.lz);
      pipCamera.aspect = PIP_WIDTH / PIP_HEIGHT;

      if (transitionRemainingRef.current > 0) {
        const dt = Math.min(0.05, Math.max(0.001, delta));
        transitionRemainingRef.current = Math.max(0, transitionRemainingRef.current - dt);
        const alpha = 1 - Math.exp(-dt * 16);
        pipCamera.position.lerp(pipTargetPos, alpha);
        pipCurrentLook.lerp(pipTargetLook, alpha);
        pipCamera.fov += (povOptics.vFovDeg - pipCamera.fov) * alpha;
      } else {
        pipCamera.position.copy(pipTargetPos);
        pipCurrentLook.copy(pipTargetLook);
        pipCamera.fov = povOptics.vFovDeg;
      }

      pipCamera.lookAt(pipCurrentLook);
      pipCamera.updateProjectionMatrix();

      gl.setRenderTarget(fbo);
      gl.setScissorTest(false);
      gl.clear();
      gl.render(scene, pipCamera);
      gl.setRenderTarget(null);
    }

    // Main viewport full render
    gl.setScissorTest(false);
    gl.setViewport(0, 0, size.width, size.height);
    gl.clear();
    gl.render(scene, camera);

    // Blit 320x180 Live Camera POV with IR shader shifted dynamically clear of Right Inspector
    if (canRenderPip) {
      const pipX = size.width - PIP_WIDTH - pipRightOffset;
      const pipY = PIP_MARGIN;

      postQuad.material.uniforms.tDiffuse.value = fbo.texture;
      postQuad.material.uniforms.uNightMode.value = isNight ? 1.0 : 0.0;
      postQuad.material.uniforms.uNoiseSeed.value = clock.getElapsedTime();

      gl.setScissorTest(true);
      gl.setViewport(pipX, pipY, PIP_WIDTH, PIP_HEIGHT);
      gl.setScissor(pipX, pipY, PIP_WIDTH, PIP_HEIGHT);

      const prevAutoClear = gl.autoClear;
      gl.autoClear = false;
      gl.clearDepth();
      gl.render(postQuad.postScene, postQuad.orthoCam);
      gl.autoClear = prevAutoClear;

      gl.setScissorTest(false);
      gl.setViewport(0, 0, size.width, size.height);
    }
  }, 1);

  return null;
};

export const Viewer3D: React.FC = () => {
  const cameras = useProjectStore((s) => s.cameras);
  const walls = useProjectStore((s) => s.walls);
  const nvrNodes = useProjectStore((s) => s.nvrNodes);
  const floorPlan = useProjectStore((s) => s.floorPlan);
  const scale = useProjectStore((s) => s.scale);
  const selection = useProjectStore((s) => s.selection);
  const setSelection = useProjectStore((s) => s.setSelection);
  const updateCamera = useProjectStore((s) => s.updateCamera);

  const zenMode = useUiStore((s) => s.zenMode);
  const catalogOpen = useUiStore((s) => s.catalogOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const safeInsets = getSafeViewportInsets({
    activeMode: '3d',
    zenMode,
    catalogOpen,
    inspectorOpen,
  });
  const pipRightOffset = safeInsets.right;

  const ppm = Math.max(1, scale.pixelsPerMeter);

  const { offsetX, offsetZ } = useMemo(() => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const w of walls) {
      xs.push(w.x1 / ppm, w.x2 / ppm);
      ys.push(w.y1 / ppm, w.y2 / ppm);
    }
    for (const c of cameras) {
      xs.push(c.x / ppm);
      ys.push(c.y / ppm);
    }
    if (floorPlan.imageUrl && floorPlan.width > 0) {
      xs.push(floorPlan.offsetX / ppm, (floorPlan.offsetX + floorPlan.width) / ppm);
      ys.push(floorPlan.offsetY / ppm, (floorPlan.offsetY + floorPlan.height) / ppm);
    }
    if (xs.length === 0) return { offsetX: 10, offsetZ: 8 };
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return { offsetX: (minX + maxX) / 2, offsetZ: (minY + maxY) / 2 };
  }, [walls, cameras, floorPlan.imageUrl, floorPlan.offsetX, floorPlan.offsetY, floorPlan.width, floorPlan.height, ppm]);

  // Active POV camera defaults to selected camera or first placed camera
  const povCam = useMemo(() => {
    if (selection?.type === 'camera') {
      const found = cameras.find((c) => c.id === selection.id);
      if (found) return found;
    }
    return cameras[0] ?? null;
  }, [cameras, selection]);

  // Day / Night simulation controls (6 AM to 11 PM)
  const [timeOfDay, setTimeOfDay] = useState<number>(11.5);
  const [forceIr, setForceIr] = useState<boolean>(false);
  const [showPip, setShowPip] = useState<boolean>(true);
  const [ghostWalls, setGhostWalls] = useState<boolean>(false);

  // Draggable 3D test objects in metric scene coordinates
  const [humanPos, setHumanPos] = useState<[number, number]>([-1.5, 1.2]);
  const [carPos, setCarPos] = useState<[number, number]>([2.8, 4.6]);
  const [carRotY, setCarRotY] = useState<number>(0);
  const [draggingTarget, setDraggingTarget] = useState<'human' | 'car' | null>(null);

  const orbitRef = useRef<OrbitControlsImpl | null>(null);
  const setOrbitPreset = (preset: 'iso' | 'top') => {
    const controls = orbitRef.current;
    if (!controls) return;
    controls.target.set(0, 0, 0);
    if (preset === 'iso') {
      controls.object.position.set(16, 13, 18);
    } else {
      controls.object.position.set(0.01, 26, 0.01);
    }
    controls.update();
  };
  const resolvedTheme = useUiStore((s) => s.resolvedTheme);
  const lighting = useMemo(
    () => computeLighting(timeOfDay, forceIr, resolvedTheme),
    [timeOfDay, forceIr, resolvedTheme]
  );

  const cyclePovCam = (dir: -1 | 1) => {
    if (cameras.length === 0) return;
    const idx = povCam ? cameras.findIndex((c) => c.id === povCam.id) : 0;
    const nextIdx = (idx + dir + cameras.length) % cameras.length;
    setSelection({ type: 'camera', id: cameras[nextIdx].id });
  };

  useEffect(() => {
    if (!draggingTarget) return;
    const handleUp = () => setDraggingTarget(null);
    window.addEventListener('pointerup', handleUp);
    return () => window.removeEventListener('pointerup', handleUp);
  }, [draggingTarget]);

  // Compute live target-to-POV-camera DORI distance metrics
  const humanMetrics = useMemo(() => {
    if (!povCam) return null;
    const cx = povCam.x / ppm - offsetX;
    const cz = povCam.y / ppm - offsetZ;
    const dist = Math.hypot(humanPos[0] - cx, humanPos[1] - cz);
    return { dist, dori: classifyTargetDori(dist, povCam) };
  }, [povCam, ppm, offsetX, offsetZ, humanPos]);

  const carMetrics = useMemo(() => {
    if (!povCam) return null;
    const cx = povCam.x / ppm - offsetX;
    const cz = povCam.y / ppm - offsetZ;
    const dist = Math.hypot(carPos[0] - cx, carPos[1] - cz);
    return { dist, dori: classifyTargetDori(dist, povCam) };
  }, [povCam, ppm, offsetX, offsetZ, carPos]);

  const placeTargetsInFrontOfPovCam = () => {
    if (!povCam) {
      setHumanPos([-1.5, 1.2]);
      setCarPos([2.8, 4.6]);
      return;
    }
    const { dirX, dirZ } = cameraOpticalBasis(povCam);
    const len = Math.max(0.01, Math.hypot(dirX, dirZ));
    const ux = dirX / len;
    const uz = dirZ / len;
    const cx = povCam.x / ppm - offsetX;
    const cz = povCam.y / ppm - offsetZ;
    setHumanPos([Number((cx + ux * 4.5).toFixed(2)), Number((cz + uz * 4.5).toFixed(2))]);
    setCarPos([Number((cx + ux * 8.5).toFixed(2)), Number((cz + uz * 8.5).toFixed(2))]);
  };

  return (
    <div id="cad-export-viewport" className="relative w-full h-full bg-[#060a12] select-none">
      <Canvas
        shadows
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true, powerPreference: 'high-performance' }}
        camera={{ position: [14, 15, 18], fov: 48, near: 0.1, far: 300 }}
        onPointerMissed={() => setSelection(null)}
      >
        <color attach="background" args={[lighting.skyColor]} />
        <fog attach="fog" args={[lighting.fogColor, 48, 145]} />

        <ambientLight intensity={lighting.ambientIntensity} />
        <hemisphereLight
          args={[lighting.isNight ? '#1e293b' : '#bae6fd', '#090d16', lighting.isNight ? 0.08 : 0.25]}
        />
        <directionalLight
          position={lighting.sunPos}
          color={lighting.sunColor}
          intensity={lighting.sunIntensity}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
          shadow-camera-left={-28}
          shadow-camera-right={28}
          shadow-camera-top={28}
          shadow-camera-bottom={-28}
        />

        {/* Base architectural ground slab */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} receiveShadow>
          <planeGeometry args={[140, 140]} />
          <meshStandardMaterial
            color={
              lighting.isNight
                ? '#070b14'
                : resolvedTheme === 'light'
                ? '#cbd5e1'
                : '#0d1526'
            }
            roughness={0.95}
          />
        </mesh>

        {/* Textured uploaded floor plan at exact calibrated scale */}
        <FloorPlanGroundMesh
          floorPlan={floorPlan}
          ppm={ppm}
          offsetX={offsetX}
          offsetZ={offsetZ}
        />

        <Grid
          args={[80, 80]}
          cellSize={1}
          cellThickness={0.5}
          cellColor={
            lighting.isNight ? '#111a2b' : resolvedTheme === 'light' ? '#94a3b8' : '#1b2b44'
          }
          sectionSize={5}
          sectionThickness={1}
          sectionColor={
            lighting.isNight ? '#1b2840' : resolvedTheme === 'light' ? '#64748b' : '#2a4166'
          }
          fadeDistance={60}
          position={[0, 0.008, 0]}
        />

        {/* Invisible horizontal drag plane active while dragging Human or Car */}
        {draggingTarget && (
          <mesh
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0.02, 0]}
            onPointerMove={(e) => {
              e.stopPropagation();
              const nx = Math.max(-55, Math.min(55, e.point.x));
              const nz = Math.max(-55, Math.min(55, e.point.z));
              if (draggingTarget === 'human') setHumanPos([nx, nz]);
              else setCarPos([nx, nz]);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              setDraggingTarget(null);
            }}
          >
            <planeGeometry args={[140, 140]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
        )}

        {/* Extruded 3D Walls */}
        {walls.map((w) => (
          <WallMesh
            key={w.id}
            wall={w}
            ppm={ppm}
            offsetX={offsetX}
            offsetZ={offsetZ}
            isSelected={selection?.type === 'wall' && selection.id === w.id}
            ghostMode={ghostWalls}
            onSelect={() => setSelection({ type: 'wall', id: w.id })}
          />
        ))}

        {/* Draggable 1.75m Human & 3D Car recognition test models */}
        <DraggableHumanTarget
          position={humanPos}
          isDragging={draggingTarget === 'human'}
          onStartDrag={() => setDraggingTarget('human')}
          onSelectTarget={() => undefined}
        />

        <DraggableCarTarget
          position={carPos}
          rotationY={carRotY}
          isDragging={draggingTarget === 'car'}
          isNight={lighting.isNight}
          onStartDrag={() => setDraggingTarget('car')}
          onSelectTarget={() => undefined}
        />

        {/* 3D CCTV Cameras & Frustums */}
        {cameras.map((cam) => (
          <CameraRig3D
            key={cam.id}
            cam={cam}
            ppm={ppm}
            offsetX={offsetX}
            offsetZ={offsetZ}
            isSelected={selection?.type === 'camera' && selection.id === cam.id}
            isPovSource={povCam?.id === cam.id}
            isNight={lighting.isNight}
            onSelect={() => setSelection({ type: 'camera', id: cam.id })}
          />
        ))}

        {/* 3D NVR / PoE Server Rack Cabinets */}
        {nvrNodes.map((nvr) => {
          const rx = nvr.x / ppm - offsetX;
          const rz = nvr.y / ppm - offsetZ;
          const isSelected = selection?.type === 'nvr' && selection.id === nvr.id;
          return (
            <group key={nvr.id} position={[rx, 0.9, rz]}>
              <mesh
                castShadow
                onClick={(e) => {
                  e.stopPropagation();
                  setSelection({ type: 'nvr', id: nvr.id });
                }}
              >
                <boxGeometry args={[0.65, 1.8, 0.65]} />
                <meshStandardMaterial
                  color={isSelected ? '#7e22ce' : '#1e293b'}
                  metalness={0.5}
                  roughness={0.4}
                />
              </mesh>
              {/* PoE Switch, NVR Bay, & UPS Rack Units */}
              <mesh position={[0, 0.56, 0.33]}>
                <boxGeometry args={[0.5, 0.12, 0.025]} />
                <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.35} />
              </mesh>
              <mesh position={[-0.14, 0.56, 0.345]}>
                <boxGeometry args={[0.16, 0.025, 0.01]} />
                <meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={1.1} />
              </mesh>
              <mesh position={[0, 0.34, 0.33]}>
                <boxGeometry args={[0.5, 0.16, 0.025]} />
                <meshStandardMaterial color="#22d3ee" emissive="#22d3ee" emissiveIntensity={0.65} />
              </mesh>
              <mesh position={[0, 0.1, 0.33]}>
                <boxGeometry args={[0.5, 0.14, 0.025]} />
                <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.45} />
              </mesh>
              <mesh position={[0.18, 0.1, 0.345]}>
                <boxGeometry args={[0.05, 0.04, 0.01]} />
                <meshStandardMaterial color="#f59e0b" emissive="#f59e0b" emissiveIntensity={0.9} />
              </mesh>
              <mesh position={[0, -0.45, 0.33]}>
                <boxGeometry args={[0.5, 0.34, 0.025]} />
                <meshStandardMaterial color="#0f172a" metalness={0.45} roughness={0.5} />
              </mesh>
              <SpriteLabel3D
                text={nvr.label}
                yOffset={1.2}
                isSelected={isSelected}
                onSelect={() => setSelection({ type: 'nvr', id: nvr.id })}
              />
            </group>
          );
        })}

        <OrbitControls
          ref={orbitRef}
          makeDefault
          enabled={draggingTarget === null}
          enableDamping
          dampingFactor={0.07}
          rotateSpeed={0.85}
          zoomSpeed={0.9}
          panSpeed={0.85}
          maxPolarAngle={Math.PI / 2 - 0.03}
          minDistance={3}
          maxDistance={85}
        />

        <PipFboRenderer
          povCam={povCam}
          ppm={ppm}
          offsetX={offsetX}
          offsetZ={offsetZ}
          isNight={lighting.isNight}
          showPip={showPip}
          pipRightOffset={pipRightOffset}
        />
      </Canvas>

      {/* Top HUD Controls: Orbit help + Time of Day + Target helpers (clear of floating chrome) */}
      <div
        className="pointer-events-none absolute z-[20] flex flex-wrap items-center justify-between gap-2 glass-spring"
        style={{
          top: `${safeInsets.top}px`,
          left: `${safeInsets.left}px`,
          right: `${safeInsets.right}px`,
        }}
      >
        <div className="pointer-events-auto glass-panel flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-[color:var(--text-secondary)]">
          <span className="font-semibold text-[color:var(--accent-primary)]">3D WebGL</span>
          <span>•</span>
          <span className="hidden sm:inline">Drag Person (1.75m) or Car</span>
          <Tooltip
            label="Place Targets in FOV"
            description="Move 1.75m Person (4.5m) & Car (8.5m) directly into selected camera sightline"
            placement="bottom"
          >
            <button
              type="button"
              onClick={placeTargetsInFrontOfPovCam}
              className="h-6 flex items-center gap-1 px-2 rounded-[6px] bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border border-[color:var(--accent-primary)]/40 hover:bg-[color:var(--accent-primary)]/20 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Targets in FOV
            </button>
          </Tooltip>
          <Tooltip label="Rotate Test Car (+45°)" placement="bottom">
            <button
              type="button"
              onClick={() => setCarRotY((r) => r + Math.PI / 4)}
              className="h-6 flex items-center gap-1 px-2 rounded-[6px] bg-[color:var(--surface-control)] text-[color:var(--text-primary)] border border-[color:var(--border-hairline)] hover:border-[color:var(--accent-primary)]/45 cursor-pointer"
            >
              <Car className="w-3 h-3" /> Rotate Car
            </button>
          </Tooltip>
          <Tooltip
            label={ghostWalls ? 'Solid Walls' : 'Ghost Walls (X-Ray)'}
            description="Make architectural walls 28% transparent to inspect occluded FOV frustums"
            placement="bottom"
          >
            <button
              type="button"
              onClick={() => setGhostWalls((v) => !v)}
              className={`h-6 flex items-center gap-1 px-2 rounded-[6px] border cursor-pointer glass-spring ${
                ghostWalls
                  ? 'bg-[#5AC8FA]/18 text-[#5AC8FA] border-[#5AC8FA]/45 font-semibold'
                  : 'bg-[color:var(--surface-control)] text-[color:var(--text-primary)] border-[color:var(--border-hairline)] hover:border-[color:var(--accent-primary)]/45'
              }`}
            >
              <Layers className="w-3 h-3" /> Ghost
            </button>
          </Tooltip>
          <div className="flex items-center gap-0.5 pl-1 border-l border-[color:var(--border-hairline)]">
            <Tooltip label="Isometric 3D View" description="Reset orbit camera to 3/4 isometric angle" placement="bottom">
              <button
                type="button"
                onClick={() => setOrbitPreset('iso')}
                className="h-6 flex items-center gap-1 px-1.5 rounded-[6px] bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] border border-[color:var(--border-hairline)] cursor-pointer"
              >
                <Compass className="w-3 h-3" /> Iso
              </button>
            </Tooltip>
            <Tooltip label="Top-Down Plan View" description="Look straight down onto 3D floor plan" placement="bottom">
              <button
                type="button"
                onClick={() => setOrbitPreset('top')}
                className="h-6 flex items-center gap-1 px-1.5 rounded-[6px] bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] border border-[color:var(--border-hairline)] cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" /> Top
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Time-of-Day & Night Vision IR Control Card */}
        <div className="pointer-events-auto glass-panel flex flex-wrap items-center gap-2 px-3 py-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[color:var(--text-primary)]">
            {lighting.isNight ? (
              <Moon className="w-3.5 h-3.5 text-[color:var(--accent-ai)]" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-[#FF9F0A]" />
            )}
            <span className="font-mono-cad w-16">{formatTimeOfDay(timeOfDay)}</span>
          </div>

          <input
            type="range"
            aria-label="Time of day solar simulation"
            min={6}
            max={23}
            step={0.25}
            value={timeOfDay}
            onChange={(e) => setTimeOfDay(Number(e.target.value))}
            className="cad-slider w-24 sm:w-32"
          />

          <Tooltip
            label={lighting.isNight ? 'Disable Forced IR Night Vision' : 'Force IR Night Vision'}
            description="Simulate monochrome IR LEDs and range cone in Live Camera POV"
            placement="bottom"
          >
            <button
              type="button"
              onClick={() => setForceIr((v) => !v)}
              className={`h-6 px-2 rounded-[6px] text-[11px] font-semibold border cursor-pointer glass-spring ${
                lighting.isNight
                  ? 'bg-[#30D158]/20 text-[#30D158] border-[#30D158]/50'
                  : 'bg-[color:var(--surface-control)] text-[color:var(--text-secondary)] border-[color:var(--border-hairline)] hover:text-[color:var(--text-primary)]'
              }`}
            >
              {lighting.isNight ? 'IR Night Vision ON' : 'IR Mode'}
            </button>
          </Tooltip>

          <Tooltip
            label={showPip ? 'Hide Live Camera POV' : 'Show Live Camera POV'}
            description="Toggle 320x180 picture-in-picture feed from the active camera lens"
            placement="bottom"
          >
            <button
              type="button"
              onClick={() => setShowPip((v) => !v)}
              className="h-6 flex items-center gap-1 px-2 rounded-[6px] text-[11px] bg-[color:var(--surface-control)] text-[color:var(--text-primary)] border border-[color:var(--border-hairline)] hover:border-[color:var(--accent-primary)]/45 cursor-pointer"
            >
              {showPip ? (
                <Eye className="w-3.5 h-3.5 text-[color:var(--accent-primary)]" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
              <span>POV</span>
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Live Target DORI Telemetry Pill (Bottom Left, clear of Left Rail/Drawer) */}
      {povCam && humanMetrics && carMetrics && (
        <div
          className="pointer-events-none absolute bottom-4 z-[20] glass-panel px-3 py-2 space-y-1 text-[11px] font-mono-cad glass-spring"
          style={{ left: `${safeInsets.left}px` }}
        >
          <div className="text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
            Live DORI Check vs {povCam.label.split(' ')[0]}
          </div>
          <div className="flex items-center gap-2 text-[color:var(--text-primary)]">
            <User className="w-3.5 h-3.5 text-[#FF9F0A]" />
            <span>Human 1.75m: {humanMetrics.dist.toFixed(1)}m</span>
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
              style={{
                backgroundColor: `${humanMetrics.dori.color}25`,
                color: humanMetrics.dori.color,
              }}
            >
              {humanMetrics.dori.label}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[color:var(--text-primary)]">
            <Car className="w-3.5 h-3.5 text-[#64D2FF]" />
            <span>Car (KA 05): {carMetrics.dist.toFixed(1)}m</span>
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
              style={{
                backgroundColor: `${carMetrics.dori.color}25`,
                color: carMetrics.dori.color,
              }}
            >
              {carMetrics.dori.label}
            </span>
          </div>
        </div>
      )}

      {/* Bottom-Right Live 320x180 Camera POV PiP Frame (z-25; dynamically shifts left when Right Inspector is open!) */}
      {showPip && povCam && (
        <div
          className="pointer-events-none fixed bottom-4 z-[25] flex flex-col glass-spring"
          style={{ width: `${PIP_WIDTH}px`, right: `${pipRightOffset}px` }}
        >
          {/* Compact header bar directly above the 320x180 WebGL viewport rectangle */}
          <div className="pointer-events-auto glass-panel !rounded-b-none !border-b-0 flex items-center justify-between gap-2 px-2.5 py-1 text-[10px] font-mono-cad">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  lighting.isNight ? 'bg-[#30D158] animate-pulse' : 'bg-[#FF375F] animate-pulse'
                }`}
              />
              <Video className="w-3 h-3 text-[color:var(--accent-primary)] shrink-0" />
              <select
                aria-label="Select POV camera feed"
                value={povCam.id}
                onChange={(e) => setSelection({ type: 'camera', id: e.target.value })}
                className="bg-transparent text-[color:var(--text-primary)] font-semibold truncate cursor-pointer"
              >
                {cameras.map((c) => (
                  <option
                    key={c.id}
                    value={c.id}
                    className="bg-[color:var(--surface-solid)] text-[color:var(--text-primary)]"
                  >
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1 shrink-0 text-[9px]">
              <div className="flex items-center gap-0.5 mr-0.5">
                <Tooltip label="Pan Camera Aim -15°" placement="top">
                  <button
                    type="button"
                    onClick={() =>
                      updateCamera(povCam.id, {
                        rotationDeg: (povCam.rotationDeg - 15 + 360) % 360,
                      })
                    }
                    className="h-4 px-1 rounded hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer"
                  >
                    -15°
                  </button>
                </Tooltip>
                <Tooltip label="Pan Camera Aim +15°" placement="top">
                  <button
                    type="button"
                    onClick={() =>
                      updateCamera(povCam.id, {
                        rotationDeg: (povCam.rotationDeg + 15) % 360,
                      })
                    }
                    className="h-4 px-1 rounded hover:bg-[color:var(--surface-control-hover)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer"
                  >
                    +15°
                  </button>
                </Tooltip>
              </div>
              {cameras.length > 1 && (
                <div className="flex items-center gap-0.5 mr-0.5">
                  <Tooltip label="Previous Camera" placement="top">
                    <button
                      type="button"
                      onClick={() => cyclePovCam(-1)}
                      aria-label="Previous POV camera"
                      className="w-4 h-4 rounded hover:bg-[color:var(--surface-control-hover)] flex items-center justify-center text-[color:var(--text-secondary)] cursor-pointer"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                  </Tooltip>
                  <Tooltip label="Next Camera" placement="top">
                    <button
                      type="button"
                      onClick={() => cyclePovCam(1)}
                      aria-label="Next POV camera"
                      className="w-4 h-4 rounded hover:bg-[color:var(--surface-control-hover)] flex items-center justify-center text-[color:var(--text-secondary)] cursor-pointer"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  </Tooltip>
                </div>
              )}
              <span className="text-[color:var(--text-muted)]">
                {povCam.focalLengthMm.toFixed(1)}mm
              </span>
              <span
                className={`px-1.5 py-0.5 rounded font-semibold ${
                  lighting.isNight
                    ? 'bg-[#30D158]/20 text-[#30D158] border border-[#30D158]/40'
                    : 'bg-[color:var(--accent-tint)] text-[color:var(--accent-primary)] border border-[color:var(--accent-primary)]/35'
                }`}
              >
                {lighting.isNight ? `IR ${povCam.irRangeM}m` : 'DAY'}
              </span>
            </div>
          </div>

          {/* Transparent 320x180 reticle border aligned pixel-for-pixel with WebGL viewport */}
          <div
            data-testid="live-camera-pov-frame"
            className="relative border border-[color:var(--accent-primary)]/60 rounded-b-[12px] shadow-2xl overflow-hidden"
            style={{ width: `${PIP_WIDTH}px`, height: `${PIP_HEIGHT}px` }}
          >
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute top-1.5 left-2 text-[9px] font-mono-cad text-white/85 drop-shadow">
                {povCam.resolutionW}×{povCam.resolutionH} • H-FOV{' '}
                {calculateCameraDori(povCam).hFovDeg.toFixed(0)}°
              </div>
              <div className="absolute bottom-1.5 right-2 text-[9px] font-mono-cad text-white/80 drop-shadow">
                {lighting.isNight ? 'MONO-IR' : 'RGB-LIVE'}
              </div>
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 border border-white/35 rounded-full" />
            </div>
          </div>
        </div>
      )}

      {showPip && !povCam && (
        <div
          className="pointer-events-none fixed bottom-4 z-[25] w-[320px] h-[180px] glass-panel flex flex-col items-center justify-center gap-1.5 text-[color:var(--text-muted)] text-xs glass-spring"
          style={{ right: `${pipRightOffset}px` }}
        >
          <CameraIcon className="w-5 h-5" />
          <span>Place a camera in 2D or Satellite to inspect Live POV</span>
        </div>
      )}
    </div>
  );
};
