export interface Point2D {
  x: number;
  y: number;
  z?: number;
  eyeHeight?: number;
}

interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Polygon2D {
  points: Point2D[];
  bounds: Bounds;
}

interface LevelPolygon extends Polygon2D {
  height: number;
}

interface Obstacle2D extends Polygon2D {
  id: string;
  door?: boolean;
  height?: number;
  blocksMovement?: boolean;
  blocksSight?: boolean;
}

interface Segment {
  a: Point2D;
  b: Point2D;
}

export interface GeometryState {
  doors?: Record<string, boolean | string>;
  smokes?: Array<{ x: number; y: number; radius: number }>;
}

export interface GeometryDataV2 {
  schemaVersion: number;
  width?: number;
  height?: number;
  gridStep?: number;
  dynamicDoors?: boolean;
  initialDoors?: Record<string, boolean | string>;
  floorContours: Array<{ points?: Array<Point2D | [number, number]> } | Array<Point2D | [number, number]>>;
  openAirContours?: Array<{ points?: Array<Point2D | [number, number]> } | Array<Point2D | [number, number]>>;
  levels?: Array<{ height: number; points: Array<Point2D | [number, number]> }>;
  obstacles?: Array<{
    id: string;
    door?: boolean;
    height?: number;
    blocksMovement?: boolean;
    blocksSight?: boolean;
    points: Array<Point2D | [number, number]>;
  }>;
}

const EPS = 1e-7;

export function distance2D(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function toPoint(p: Point2D | [number, number]): Point2D {
  return Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y };
}

function computeBounds(points: Point2D[]): Bounds {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const p of points) {
    if (p.x < left) left = p.x;
    if (p.x > right) right = p.x;
    if (p.y < top) top = p.y;
    if (p.y > bottom) bottom = p.y;
  }
  return { left, right, top, bottom };
}

function insideBounds(p: Point2D, b: Bounds): boolean {
  return p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
}

export function pointInPolygon(p: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function ccw(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

export function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) - EPS ||
    Math.min(a.x, b.x) > Math.max(c.x, d.x) + EPS ||
    Math.max(a.y, b.y) < Math.min(c.y, d.y) - EPS ||
    Math.min(a.y, b.y) > Math.max(c.y, d.y) + EPS
  ) {
    return false;
  }
  const d1 = ccw(a, b, c);
  const d2 = ccw(a, b, d);
  const d3 = ccw(c, d, a);
  const d4 = ccw(c, d, b);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) &&
    ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

export function lineIntersectsCircle(a: Point2D, b: Point2D, center: Point2D, radius: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < EPS) return distance2D(a, center) <= radius;
  const t = Math.max(0, Math.min(1, ((center.x - a.x) * dx + (center.y - a.y) * dy) / lenSq));
  const px = a.x + dx * t;
  const py = a.y + dy * t;
  return Math.hypot(px - center.x, py - center.y) <= radius;
}

export const SPLIT_STAIRWELL_WALL = {
  id: 'b-heaven-stairwell-west',
  points: [
    [663.5, 501.199],
    [665, 501.199],
    [665, 565.678],
    [663.5, 565.678],
  ] as [number, number][],
  height: 10,
  blocksMovement: true,
  blocksSight: true,
};

/**
 * High-performance continuous 2.5D polygon geometry.
 * Fixes legacy hot-path bottlenecks:
 *  1) Pre-converts all level polygons + AABBs once in constructor (zero alloc in heightAt).
 *  2) Shares static floor/edge spatial hashes across door states.
 *  3) Natively embeds connected-body shoulder sampling (no Object.create monkey-patching).
 */
export class OptimizedGeometryV2 {
  readonly data: GeometryDataV2;
  readonly step: number;
  readonly width: number;
  readonly height: number;
  readonly polygons: Polygon2D[];
  readonly levels: LevelPolygon[];
  readonly obstacles: Obstacle2D[];
  private readonly rowEdges = new Map<number, Segment[]>();
  private readonly cells = new Map<string, Segment[]>();
  private readonly airRows: Array<Map<number, Segment[]>>;
  private readonly floorCache = new Map<string, boolean>();
  private readonly sightCache = new Map<string, boolean>();

  constructor(data: GeometryDataV2, mapId?: string) {
    if (data.schemaVersion !== 2 || !data.floorContours?.length) {
      throw new Error('缺少版本化多边形地图');
    }
    const rawObstacles = [...(data.obstacles ?? [])];
    if (mapId === 'split' && !rawObstacles.some((o) => o.id === SPLIT_STAIRWELL_WALL.id)) {
      rawObstacles.push(SPLIT_STAIRWELL_WALL);
    }

    this.data = { ...data, obstacles: rawObstacles };
    this.step = data.gridStep || 6;
    this.width = data.width || 960;
    this.height = data.height || 960;

    this.polygons = data.floorContours.map((c) => {
      const raw = Array.isArray(c) ? c : (c.points ?? []);
      const points = raw.map(toPoint);
      return { points, bounds: computeBounds(points) };
    });

    this.levels = (data.levels ?? []).map((z) => {
      const points = z.points.map(toPoint);
      return { height: z.height, points, bounds: computeBounds(points) };
    });

    this.obstacles = rawObstacles.map((o) => {
      const points = o.points.map(toPoint);
      return {
        id: o.id,
        door: o.door,
        height: o.height,
        blocksMovement: o.blocksMovement,
        blocksSight: o.blocksSight,
        points,
        bounds: computeBounds(points),
      };
    });

    for (const poly of this.polygons) {
      for (let i = 0; i < poly.points.length; i++) {
        const a = poly.points[i]!;
        const b = poly.points[(i + 1) % poly.points.length]!;
        const edge: Segment = { a, b };
        const yMin = Math.floor(Math.min(a.y, b.y) / 32);
        const yMax = Math.floor(Math.max(a.y, b.y) / 32);
        const xMin = Math.floor(Math.min(a.x, b.x) / 32);
        const xMax = Math.floor(Math.max(a.x, b.x) / 32);
        for (let y = yMin; y <= yMax; y++) {
          let list = this.rowEdges.get(y);
          if (!list) {
            list = [];
            this.rowEdges.set(y, list);
          }
          list.push(edge);
          for (let x = xMin; x <= xMax; x++) {
            const key = `${x}:${y}`;
            let cell = this.cells.get(key);
            if (!cell) {
              cell = [];
              this.cells.set(key, cell);
            }
            cell.push(edge);
          }
        }
      }
    }

    this.airRows = (data.openAirContours ?? []).map((c) => {
      const rows = new Map<number, Segment[]>();
      const raw = Array.isArray(c) ? c : (c.points ?? []);
      const pts = raw.map(toPoint);
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        const yMin = Math.floor(Math.min(a.y, b.y) / 32);
        const yMax = Math.floor(Math.max(a.y, b.y) / 32);
        for (let y = yMin; y <= yMax; y++) {
          let list = rows.get(y);
          if (!list) {
            list = [];
            rows.set(y, list);
          }
          list.push({ a, b });
        }
      }
      return rows;
    });
  }

  inFloor(p: Point2D): boolean {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    let hit = false;
    const edges = this.rowEdges.get(Math.floor(p.y / 32));
    if (!edges) return false;
    for (let i = 0; i < edges.length; i++) {
      const { a, b } = edges[i]!;
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
        hit = !hit;
      }
    }
    return hit;
  }

  isObstacleActive(o: Obstacle2D, state?: GeometryState): boolean {
    if (!o.door) return true;
    const val = state?.doors?.[o.id] ?? this.data.initialDoors?.[o.id];
    return !(val === true || val === 'open' || val === 'destroyed');
  }

  contains(p: Point2D, state?: GeometryState): boolean {
    if (!this.inFloor(p)) return false;
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i]!;
      if (
        this.isObstacleActive(o, state) &&
        o.blocksMovement !== false &&
        insideBounds(p, o.bounds) &&
        pointInPolygon(p, o.points)
      ) {
        return false;
      }
    }
    return true;
  }

  inSight(p: Point2D): boolean {
    if (this.inFloor(p)) return true;
    for (let i = 0; i < this.airRows.length; i++) {
      const edges = this.airRows[i]!.get(Math.floor(p.y / 32));
      if (!edges) continue;
      let hit = false;
      for (let j = 0; j < edges.length; j++) {
        const { a, b } = edges[j]!;
        if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
          hit = !hit;
        }
      }
      if (hit) return true;
    }
    return false;
  }

  /** Zero-allocation level height lookup using pre-converted polygons & AABBs */
  heightAt(p: Point2D): number {
    let h = 0;
    for (let i = 0; i < this.levels.length; i++) {
      const z = this.levels[i]!;
      if (z.height > h && insideBounds(p, z.bounds) && pointInPolygon(p, z.points)) {
        h = z.height;
      }
    }
    return h;
  }

  floorSegment(a: Point2D, b: Point2D): boolean {
    const key = `${a.x.toFixed(1)}:${a.y.toFixed(1)}:${b.x.toFixed(1)}:${b.y.toFixed(1)}`;
    const cached = this.floorCache.get(key);
    if (cached !== undefined) return cached;

    let legal = this.inFloor(a) && this.inFloor(b);
    if (legal) {
      const seen = new Set<Segment>();
      const dy = b.y - a.y;
      const yMin = Math.floor((Math.min(a.y, b.y) - EPS) / 32);
      const yMax = Math.floor((Math.max(a.y, b.y) + EPS) / 32);
      outer: for (let y = yMin; y <= yMax; y++) {
        const lo =
          Math.abs(dy) < EPS ? 0 : Math.max(0, Math.min((y * 32 - a.y) / dy, ((y + 1) * 32 - a.y) / dy));
        const hi =
          Math.abs(dy) < EPS ? 1 : Math.min(1, Math.max((y * 32 - a.y) / dy, ((y + 1) * 32 - a.y) / dy));
        const xa = a.x + (b.x - a.x) * lo;
        const xb = a.x + (b.x - a.x) * hi;
        const xMin = Math.floor((Math.min(xa, xb) - EPS) / 32);
        const xMax = Math.floor((Math.max(xa, xb) + EPS) / 32);
        for (let x = xMin; x <= xMax; x++) {
          const cell = this.cells.get(`${x}:${y}`);
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const edge = cell[k]!;
            if (seen.has(edge)) continue;
            seen.add(edge);
            if (segmentsIntersect(a, b, edge.a, edge.b)) {
              legal = false;
              break outer;
            }
          }
        }
      }
    }
    if (this.floorCache.size > 40000) this.floorCache.clear();
    this.floorCache.set(key, legal);
    return legal;
  }

  sightSegment(a: Point2D, b: Point2D): boolean {
    if (!this.airRows.length || this.floorSegment(a, b)) return this.floorSegment(a, b);
    const key = `${a.x.toFixed(1)}:${a.y.toFixed(1)}:${b.x.toFixed(1)}:${b.y.toFixed(1)}`;
    const cached = this.sightCache.get(key);
    if (cached !== undefined) return cached;

    const cuts = [0, 1];
    const rx = b.x - a.x;
    const ry = b.y - a.y;
    const seen = new Set<Segment>();
    const yMin = Math.floor(Math.min(a.y, b.y) / 32);
    const yMax = Math.floor(Math.max(a.y, b.y) / 32);
    for (let y = yMin; y <= yMax; y++) {
      const lo =
        Math.abs(ry) < EPS ? 0 : Math.max(0, Math.min((y * 32 - a.y) / ry, ((y + 1) * 32 - a.y) / ry));
      const hi =
        Math.abs(ry) < EPS ? 1 : Math.min(1, Math.max((y * 32 - a.y) / ry, ((y + 1) * 32 - a.y) / ry));
      const xa = a.x + rx * lo;
      const xb = a.x + rx * hi;
      const xMin = Math.floor(Math.min(xa, xb) / 32);
      const xMax = Math.floor(Math.max(xa, xb) / 32);
      for (let x = xMin; x <= xMax; x++) {
        const cell = this.cells.get(`${x}:${y}`);
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const edge = cell[k]!;
          if (seen.has(edge)) continue;
          seen.add(edge);
          const { a: c, b: d } = edge;
          const sx = d.x - c.x;
          const sy = d.y - c.y;
          const den = rx * sy - ry * sx;
          if (Math.abs(den) < EPS) continue;
          const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
          const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
          if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
        }
      }
    }
    cuts.sort((m, n) => m - n);
    let legal = true;
    for (let i = 1; i < cuts.length; i++) {
      const t = (cuts[i - 1]! + cuts[i]!) / 2;
      if (!this.inSight({ x: a.x + rx * t, y: a.y + ry * t })) {
        legal = false;
        break;
      }
    }
    if (this.sightCache.size > 15000) this.sightCache.clear();
    this.sightCache.set(key, legal);
    return legal;
  }

  private crossesObstacle(a: Point2D, b: Point2D, o: Obstacle2D): boolean {
    if (
      Math.max(a.x, b.x) < o.bounds.left ||
      Math.min(a.x, b.x) > o.bounds.right ||
      Math.max(a.y, b.y) < o.bounds.top ||
      Math.min(a.y, b.y) > o.bounds.bottom
    ) {
      return false;
    }
    if (pointInPolygon(a, o.points) || pointInPolygon(b, o.points)) return true;
    for (let i = 0; i < o.points.length; i++) {
      if (segmentsIntersect(a, b, o.points[i]!, o.points[(i + 1) % o.points.length]!)) return true;
    }
    return false;
  }

  canWalk(a: Point2D, b: Point2D, state?: GeometryState): boolean {
    if (!this.contains(a, state) || !this.contains(b, state) || !this.floorSegment(a, b)) return false;
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i]!;
      if (this.isObstacleActive(o, state) && o.blocksMovement !== false && this.crossesObstacle(a, b, o)) {
        return false;
      }
    }
    return true;
  }

  canObserve(a: Point2D, b: Point2D, state?: GeometryState): boolean {
    if (!this.inSight(a) || !this.inSight(b) || !this.sightSegment(a, b)) return false;
    const za = (a.z ?? this.heightAt(a)) + (a.eyeHeight ?? 1.6);
    const zb = (b.z ?? this.heightAt(b)) + (b.eyeHeight ?? 1.6);
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i]!;
      if (!this.isObstacleActive(o, state) || o.blocksSight === false || !this.crossesObstacle(a, b, o)) {
        continue;
      }
      const z = this.heightAt(o.points[0]!) + (o.height ?? 10);
      let blocked = false;
      for (let j = 0; j < o.points.length; j++) {
        const c = o.points[j]!;
        const d = o.points[(j + 1) % o.points.length]!;
        if (!segmentsIntersect(a, b, c, d)) continue;
        const rx = b.x - a.x;
        const ry = b.y - a.y;
        const sx = d.x - c.x;
        const sy = d.y - c.y;
        const den = rx * sy - ry * sx;
        const t = Math.abs(den) < EPS ? 0.5 : ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
        if (za + (zb - za) * t <= z + EPS) {
          blocked = true;
          break;
        }
      }
      if (blocked || pointInPolygon(a, o.points) || pointInPolygon(b, o.points)) return false;
    }
    if (state?.smokes?.length) {
      for (let i = 0; i < state.smokes.length; i++) {
        const s = state.smokes[i]!;
        if (lineIntersectsCircle(a, b, s, s.radius)) return false;
      }
    }
    return true;
  }

  private bodyConnected(center: Point2D, offset: Point2D, state?: GeometryState): boolean {
    return Math.hypot(center.x - offset.x, center.y - offset.y) < EPS || this.canWalk(center, offset, state);
  }

  visibleFraction(a: Point2D, b: Point2D, state?: GeometryState): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * 2.5;
    const ny = (dx / len) * 2.5;
    const az = a.z ?? this.heightAt(a);
    const bz = b.z ?? this.heightAt(b);
    const origin: Point2D = { x: a.x, y: a.y, z: az, eyeHeight: a.eyeHeight ?? 1.6 };
    let hits = 0;
    for (const s of [-1, 0, 1]) {
      const sample: Point2D = { x: b.x + nx * s, y: b.y + ny * s, z: bz, eyeHeight: b.eyeHeight ?? 1.6 };
      if (this.bodyConnected(b, sample, state) && this.canObserve(origin, sample, state)) hits++;
    }
    return hits / 3;
  }
}
