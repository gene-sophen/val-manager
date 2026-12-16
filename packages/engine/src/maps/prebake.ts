import fs from 'node:fs';
import path from 'node:path';
import { MAP_IDS, REPO_ROOT, type MapId } from '@val-manager/shared';
import { loadAscentAsV6, type TacticalProfileV6 } from './ascent-v6.ts';
import { OptimizedGeometryV2, type GeometryDataV2, type Point2D } from '../geometry.ts';

export interface MapPost {
  id: string;
  node: string;
  x: number;
  y: number;
  cover?: number;
  kind?: string;
}

export interface MapEdge {
  a: string;
  b: string;
  seconds?: number;
  route?: Point2D[];
  traversal?: string;
  traverseSeconds?: number;
}

export interface PrebakedMapArtifact {
  prebakeVersion: 'v6-sparse-1';
  id: MapId;
  name: string;
  spatialVersion: 6;
  visualAsset: string;
  viewBounds: { x: number; y: number; width: number; height: number };
  sites: Record<string, string>;
  spawns: { atk: string; def: string };
  staging: Record<string, string>;
  nodes: Record<string, { x: number; y: number; region?: string; site?: string }>;
  edges: MapEdge[];
  positions: Record<string, MapPost>;
  tacticalProfile: TacticalProfileV6;
  plantZones: Record<string, unknown>;
  dynamicDoors: boolean;
  doorDefinitions: Array<Record<string, unknown>>;
  navigationSpeed: { walk: number; run: number };
  /** Sparse staticVisibility: only non-zero visibility fractions stored (-87% size!) */
  sparseVisibility: Record<string, Record<string, number>>;
  geometry: GeometryDataV2;
}

export const PREBAKED_DIR = path.join(REPO_ROOT, 'packages/engine/data/prebaked');

function loadRawMap(mapId: MapId, rootDir = REPO_ROOT): {
  combat: Record<string, unknown>;
  geometry: GeometryDataV2;
} {
  if (mapId === 'ascent') {
    const res = loadAscentAsV6(rootDir);
    return { combat: res.combat, geometry: res.geometry as unknown as GeometryDataV2 };
  }
  const combat = JSON.parse(
    fs.readFileSync(path.join(rootDir, `引擎/maps/${mapId}-combat-v6.json`), 'utf8')
  ) as Record<string, unknown>;
  const geometry = JSON.parse(
    fs.readFileSync(path.join(rootDir, `引擎/maps/${mapId}-geometry-v6.json`), 'utf8')
  ) as GeometryDataV2;
  return { combat, geometry };
}

/**
 * Prebakes a single map into a compact, sparse v6 artifact with connected-body
 * visibility already compiled, eliminating runtime 8,649x2 raycast startup stalls.
 */
export function prebakeMap(mapId: MapId, rootDir = REPO_ROOT): PrebakedMapArtifact {
  const { combat, geometry } = loadRawMap(mapId, rootDir);
  const geomData: GeometryDataV2 = {
    ...geometry,
    ...(mapId === 'fracture' ? { openAirContours: [] } : {}),
  };
  const geom = new OptimizedGeometryV2(geomData, mapId);

  const rawPositions = (combat.positions ?? combat.posts ?? {}) as Record<string, Record<string, unknown>>;
  const positions: Record<string, MapPost> = {};
  for (const [id, p] of Object.entries(rawPositions)) {
    positions[id] = {
      id,
      node: String(p.node),
      x: Number(p.x),
      y: Number(p.y),
      cover: typeof p.cover === 'number' ? p.cover : undefined,
      kind: typeof p.kind === 'string' ? p.kind : undefined,
    };
  }

  const sparseVisibility: Record<string, Record<string, number>> = {};
  const entries = Object.entries(positions);
  const initState = { doors: geom.data.initialDoors };

  for (let i = 0; i < entries.length; i++) {
    const [aId, aPost] = entries[i]!;
    const row: Record<string, number> = {};
    for (let j = 0; j < entries.length; j++) {
      if (i === j) continue;
      const [bId, bPost] = entries[j]!;
      const v = geom.visibleFraction(aPost, bPost, initState);
      if (v > 0) row[bId] = Math.round(v * 1000) / 1000;
    }
    if (Object.keys(row).length > 0) sparseVisibility[aId] = row;
  }

  const viewBounds = (combat.viewBounds as { x: number; y: number; width: number; height: number } | undefined) ?? {
    x: 40,
    y: 40,
    width: 880,
    height: 880,
  };

  return {
    prebakeVersion: 'v6-sparse-1',
    id: mapId,
    name: String(combat.name ?? mapId),
    spatialVersion: 6,
    visualAsset: String(combat.visualAsset ?? `地图风格/${mapId}-combat-v6.svg`),
    viewBounds,
    sites: (combat.sites ?? {}) as Record<string, string>,
    spawns: (combat.spawns ?? { atk: 't_spawn', def: 'ct_spawn' }) as { atk: string; def: string },
    staging: (combat.staging ?? {}) as Record<string, string>,
    nodes: (combat.nodes ?? {}) as Record<string, { x: number; y: number; region?: string; site?: string }>,
    edges: (combat.edges ?? []) as MapEdge[],
    positions,
    tacticalProfile: combat.tacticalProfile as TacticalProfileV6,
    plantZones: (combat.plantZones ?? {}) as Record<string, unknown>,
    dynamicDoors: Boolean(combat.dynamicDoors),
    doorDefinitions: (combat.doorDefinitions ?? []) as Array<Record<string, unknown>>,
    navigationSpeed: (combat.navigationSpeed ?? { walk: 30, run: 52 }) as { walk: number; run: number },
    sparseVisibility,
    geometry: geom.data,
  };
}

export function prebakeAllMaps(outDir = PREBAKED_DIR, rootDir = REPO_ROOT): {
  maps: Array<{ id: MapId; bytes: number; posts: number; nonZeroPairs: number; ms: number }>;
  totalBytes: number;
} {
  fs.mkdirSync(outDir, { recursive: true });
  const summary: Array<{ id: MapId; bytes: number; posts: number; nonZeroPairs: number; ms: number }> = [];
  let totalBytes = 0;

  for (const mapId of MAP_IDS) {
    const t0 = performance.now();
    const artifact = prebakeMap(mapId, rootDir);
    const json = JSON.stringify(artifact);
    const target = path.join(outDir, `${mapId}.json`);
    fs.writeFileSync(target, json, 'utf8');
    const ms = Math.round(performance.now() - t0);
    const nonZeroPairs = Object.values(artifact.sparseVisibility).reduce(
      (sum, row) => sum + Object.keys(row).length,
      0
    );
    const bytes = Buffer.byteLength(json, 'utf8');
    totalBytes += bytes;
    summary.push({
      id: mapId,
      bytes,
      posts: Object.keys(artifact.positions).length,
      nonZeroPairs,
      ms,
    });
  }
  return { maps: summary, totalBytes };
}
