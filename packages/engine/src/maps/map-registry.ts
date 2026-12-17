import fs from 'node:fs';
import path from 'node:path';
import { MAP_IDS, type MapId } from '@val-manager/shared';
import { OptimizedGeometryV2, distance2D, type Point2D } from '../geometry.ts';
import { PREBAKED_DIR, prebakeMap, type MapEdge, type MapPost, type PrebakedMapArtifact } from './prebake.ts';

export type { MapEdge, MapPost, PrebakedMapArtifact };

export interface LoadedMap {
  readonly id: MapId;
  readonly data: PrebakedMapArtifact;
  readonly geometry: OptimizedGeometryV2;
  readonly postsByNode: Map<string, MapPost[]>;
  readonly adjacency: Map<string, Array<{ to: string; seconds: number; edge: MapEdge }>>;
  getStaticVisibility(postA: string, postB: string): number;
  getSiteNode(siteKey: string): string;
  getNodeRegion(nodeId: string): string;
  getShortestPath(fromNode: string, toNode: string): string[];
  getTravelSeconds(fromNode: string, toNode: string): number;
  pickPost(nodeId: string, preferredIndex?: number): MapPost;
}

const mapCache = new Map<MapId, LoadedMap>();

function buildAdjacency(data: PrebakedMapArtifact): Map<string, Array<{ to: string; seconds: number; edge: MapEdge }>> {
  const adj = new Map<string, Array<{ to: string; seconds: number; edge: MapEdge }>>();
  const add = (from: string, to: string, seconds: number, edge: MapEdge) => {
    let list = adj.get(from);
    if (!list) {
      list = [];
      adj.set(from, list);
    }
    list.push({ to, seconds, edge });
  };

  for (const edge of data.edges) {
    const aNode = data.nodes[edge.a];
    const bNode = data.nodes[edge.b];
    const dist = aNode && bNode ? distance2D(aNode, bNode) : 100;
    const baseSec = edge.seconds ?? Math.max(1.2, dist / (data.navigationSpeed.run || 52));
    const sec = baseSec + (edge.traverseSeconds ?? 0);
    add(edge.a, edge.b, sec, edge);
    add(edge.b, edge.a, sec, edge);
  }
  return adj;
}

function createLoadedMap(data: PrebakedMapArtifact): LoadedMap {
  const geometry = new OptimizedGeometryV2(data.geometry, data.id);
  const postsByNode = new Map<string, MapPost[]>();
  for (const post of Object.values(data.positions)) {
    let list = postsByNode.get(post.node);
    if (!list) {
      list = [];
      postsByNode.set(post.node, list);
    }
    list.push(post);
  }

  const adjacency = buildAdjacency(data);
  const pathCache = new Map<string, { nodes: string[]; seconds: number }>();

  const computePath = (fromNode: string, toNode: string): { nodes: string[]; seconds: number } => {
    if (fromNode === toNode) return { nodes: [fromNode], seconds: 0 };
    const key = `${fromNode}->${toNode}`;
    const cached = pathCache.get(key);
    if (cached) return cached;

    const dist = new Map<string, number>([[fromNode, 0]]);
    const prev = new Map<string, string>();
    const visited = new Set<string>();
    const queue = [fromNode];

    while (queue.length > 0) {
      queue.sort((a, b) => (dist.get(a) ?? Infinity) - (dist.get(b) ?? Infinity));
      const cur = queue.shift()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      if (cur === toNode) break;
      const curDist = dist.get(cur) ?? Infinity;
      for (const next of adjacency.get(cur) ?? []) {
        const alt = curDist + next.seconds;
        if (alt < (dist.get(next.to) ?? Infinity)) {
          dist.set(next.to, alt);
          prev.set(next.to, cur);
          queue.push(next.to);
        }
      }
    }

    const nodes: string[] = [];
    let cur: string | undefined = toNode;
    while (cur !== undefined) {
      nodes.unshift(cur);
      if (cur === fromNode) break;
      cur = prev.get(cur);
    }
    const result =
      nodes[0] === fromNode
        ? { nodes, seconds: dist.get(toNode) ?? 8 }
        : { nodes: [fromNode, toNode], seconds: 8 };
    pathCache.set(key, result);
    return result;
  };

  return {
    id: data.id,
    data,
    geometry,
    postsByNode,
    adjacency,
    getStaticVisibility(postA: string, postB: string): number {
      return data.sparseVisibility[postA]?.[postB] ?? 0;
    },
    getSiteNode(siteKey: string): string {
      return data.sites[siteKey] ?? Object.values(data.sites)[0] ?? 'a_site';
    },
    getNodeRegion(nodeId: string): string {
      const node = data.nodes[nodeId];
      if (node?.region) return node.region;
      if (nodeId.startsWith('a_')) return 'A';
      if (nodeId.startsWith('b_')) return 'B';
      if (nodeId.startsWith('c_')) return 'C';
      if (nodeId.includes('mid')) return 'mid';
      return 'spawn';
    },
    getShortestPath(fromNode: string, toNode: string): string[] {
      return computePath(fromNode, toNode).nodes.slice();
    },
    getTravelSeconds(fromNode: string, toNode: string): number {
      return computePath(fromNode, toNode).seconds;
    },
    pickPost(nodeId: string, preferredIndex = 0): MapPost {
      const list = postsByNode.get(nodeId);
      if (list && list.length > 0) {
        return list[Math.abs(preferredIndex) % list.length]!;
      }
      const n = data.nodes[nodeId] ?? Object.values(data.nodes)[0]!;
      return { id: `${nodeId}-fallback`, node: nodeId, x: n.x, y: n.y, cover: 0.3 };
    },
  };
}

export function loadPrebakedMap(mapId: MapId, dir = PREBAKED_DIR): LoadedMap {
  const existing = mapCache.get(mapId);
  if (existing) return existing;

  const filePath = path.join(dir, `${mapId}.json`);
  const data: PrebakedMapArtifact = fs.existsSync(filePath)
    ? (JSON.parse(fs.readFileSync(filePath, 'utf8')) as PrebakedMapArtifact)
    : prebakeMap(mapId);

  const loaded = createLoadedMap(data);
  mapCache.set(mapId, loaded);
  return loaded;
}

export function clearMapCache(): void {
  mapCache.clear();
}

export function listSupportedMaps(): readonly MapId[] {
  return MAP_IDS;
}

export function getPlantPoint(map: LoadedMap, siteKey: string): Point2D {
  const siteNode = map.getSiteNode(siteKey);
  const post = map.pickPost(siteNode, 0);
  return { x: post.x, y: post.y };
}
