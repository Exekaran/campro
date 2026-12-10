import { triggerBlobDownload } from './download.ts';
import type { BomSettings, FloorPlan, MapConfig, ProjectSnapshot, ProjectState } from '../types/project.ts';

export interface ProjectBackupFile {
  schemaVersion: number;
  exportedAt: string;
  projectName: string;
  clientName: string;
  siteAddress: string;
  cameras: ProjectSnapshot['cameras'];
  walls: ProjectSnapshot['walls'];
  cableRoutes: ProjectSnapshot['cableRoutes'];
  nvrNodes: ProjectSnapshot['nvrNodes'];
  measurements: ProjectSnapshot['measurements'];
  scale: ProjectSnapshot['scale'];
  floorPlan: FloorPlan;
  mapConfig: MapConfig;
  bomSettings: BomSettings;
}

export function buildProjectBackupPayload(state: ProjectState): ProjectBackupFile {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    projectName: state.projectName,
    clientName: state.clientName,
    siteAddress: state.siteAddress,
    cameras: state.cameras,
    walls: state.walls,
    cableRoutes: state.cableRoutes,
    nvrNodes: state.nvrNodes,
    measurements: state.measurements,
    scale: state.scale,
    floorPlan: state.floorPlan,
    mapConfig: state.mapConfig,
    bomSettings: state.bomSettings,
  };
}

export function exportProjectJson(state: ProjectState): void {
  const payload = buildProjectBackupPayload(state);
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const slug = state.projectName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  triggerBlobDownload(blob, `${slug || 'drishti-cctv-project'}.json`);
}

export function parseProjectBackupJson(rawText: string): Partial<ProjectBackupFile> {
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid JSON structure.');
  }
  const hasAnyDesignData =
    Array.isArray(parsed.cameras) ||
    Array.isArray(parsed.walls) ||
    Array.isArray(parsed.cableRoutes) ||
    Array.isArray(parsed.nvrNodes) ||
    Array.isArray(parsed.measurements);
  if (!hasAnyDesignData) {
    throw new Error('Selected JSON does not appear to be a valid DrishtiCAD project backup.');
  }
  return parsed as Partial<ProjectBackupFile>;
}
