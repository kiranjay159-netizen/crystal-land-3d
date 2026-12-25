import * as THREE from 'three';
import {
  CITY_START_METERS,
  TOTAL_ROAD_METERS,
  type LocationOption,
  type SurfaceType,
  type ZoneType,
} from './types';

export interface RoadFrame {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  slope: number;
}

export const ROAD_HALF_WIDTH = 6.4; // 12.8 m wide scenic two-lane mountain highway
export const OFFROAD_MAX_LAT = 33.0; // Wide open-world drivable village valley, dirt trails & hills

export type SolidColliderKind = 'building' | 'tree' | 'pole' | 'barrier' | 'wall' | 'crystal';

export interface SolidCollider {
  s: number;
  lat: number;
  halfS: number;
  halfLat: number;
  kind: SolidColliderKind;
  label: string;
}

export const COLLIDER_BIN_SIZE = 50;

export function getColliderBinIndex(s: number): number {
  return Math.floor((s + 100) / COLLIDER_BIN_SIZE);
}

/**
 * Parametric 3,000-meter Nepalese Himalayan mountain highway, village off-road valley & town/city corridor.
 * Shares a single deterministic heightfield between terrain meshing, vehicle physics,
 * village dirt trails, city sidewalks, solid colliders, collectible coins, and walking human characters.
 */
export class RoadPath {
  private seed: number;
  private curveAmp: number;
  private hillAmp: number;

  constructor(loc: LocationOption) {
    this.seed = loc.seed;
    this.curveAmp = loc.curveAmp;
    this.hillAmp = loc.hillAmp;
  }

  public setLocation(loc: LocationOption): void {
    this.seed = loc.seed;
    this.curveAmp = loc.curveAmp;
    this.hillAmp = loc.hillAmp;
  }

  public getPoint(s: number, target = new THREE.Vector3()): THREE.Vector3 {
    const ramp = THREE.MathUtils.smoothstep(s, 22, 110);
    const p1 = this.seed * 0.7;

    const sweep =
      Math.sin(s * 0.0046 + p1) * 68 +
      Math.sin(s * 0.0138 + p1 * 1.9) * 28 +
      Math.cos(s * 0.0023 - p1 * 0.6) * 38 -
      Math.cos(-p1 * 0.6) * 38;
    const sharpCorners = Math.sin(s * 0.0255 + p1 * 2.7) * 9.5;
    const x = ramp * this.curveAmp * (sweep + sharpCorners);

    const y =
      ramp *
      this.hillAmp *
      (Math.sin(s * 0.0038) * 18 +
        Math.sin(s * 0.0108 + p1) * 7.2 +
        Math.cos(s * 0.021 - p1 * 0.5) * 2.1 -
        Math.cos(-p1 * 0.5) * 2.1 +
        (s / TOTAL_ROAD_METERS) * 16);

    const z = -s;
    return target.set(x, y, z);
  }

  public isBridge(s: number): boolean {
    return (s >= 440 && s <= 565) || (s >= 1910 && s <= 2035);
  }

  /** City/Town area starts at 1,480m (excluding the suspension bridge span). */
  public isCityZone(s: number): boolean {
    return s >= CITY_START_METERS && !this.isBridge(s);
  }

  public getZoneType(s: number): ZoneType {
    if (this.isBridge(s)) return 'bridge';
    if (s >= CITY_START_METERS) return 'city';
    return 'village';
  }

  /** Center lateral offset of the meandering village off-road dirt trail on either side (-1 or +1). */
  public getDirtTrailCenter(s: number, side: 1 | -1): number {
    const wave = Math.sin(s * 0.014 + side * 1.3 + this.seed * 0.5) * 5.2;
    return side * (16.5 + wave);
  }

  /** Continuous world elevation (Y in meters) at highway distance `s` and lateral offset `lat`. */
  public getTerrainHeight(s: number, lat: number): number {
    const baseY = this.getPoint(s).y;
    const absLat = Math.abs(lat);
    const bridge = this.isBridge(s);

    if (absLat <= ROAD_HALF_WIDTH + 0.1) {
      return baseY + 0.04;
    }

    if (bridge) {
      if (absLat <= ROAD_HALF_WIDTH + 2.6) {
        return baseY + 0.14;
      }
      return baseY - Math.min(22, (absLat - ROAD_HALF_WIDTH) * 0.78 + 10.5);
    }

    // City & Town zone: flat raised concrete sidewalks & level shopfront terraces!
    if (s >= CITY_START_METERS) {
      if (absLat <= ROAD_HALF_WIDTH + 5.2) {
        return baseY + 0.24;
      }
      if (absLat <= 35) {
        const distOut = absLat - (ROAD_HALF_WIDTH + 5.2);
        return baseY + 0.24 + Math.pow(distOut / 26, 1.35) * 2.2;
      }
    }

    // Smooth village transition from road shoulder into drivable meadows, dirt paths & rolling hills
    if (absLat <= ROAD_HALF_WIDTH + 2.4) {
      const t = (absLat - ROAD_HALF_WIDTH) / 2.4;
      return baseY + THREE.MathUtils.lerp(0.04, 0.02, t);
    }

    if (absLat <= 35) {
      const distOut = absLat - (ROAD_HALF_WIDTH + 2.4);
      const hillRoll =
        Math.sin(s * 0.022 + lat * 0.085 + this.seed) * 1.15 +
        Math.cos(s * 0.009 - lat * 0.055) * 1.45;
      const gentleRise = Math.pow(distOut / 26, 1.45) * 3.8;
      const side: 1 | -1 = lat >= 0 ? 1 : -1;
      const distToTrail = Math.abs(lat - this.getDirtTrailCenter(s, side));
      const trailFlatten = THREE.MathUtils.smoothstep(distToTrail, 1.8, 5.2);
      return baseY + (gentleRise + hillRoll * (distOut / 26)) * (0.45 + 0.55 * trailFlatten);
    }

    // Beyond 35m: steeper Himalayan foothills rising into dramatic mountain ridges
    const edgeBase = this.getTerrainHeight(s, Math.sign(lat) * 35) - baseY;
    const outerDist = absLat - 35;
    const ridge =
      Math.sin(s * 0.013 + lat * 0.038) * 14 +
      Math.cos(s * 0.0055 - lat * 0.022) * 19 +
      Math.sin(s * 0.031 + lat * 0.07) * 5.5;
    const slopeRise = Math.pow(outerDist / 155, 1.48) * 116;
    const valleyDip = lat > 35 && Math.sin(s * 0.0038 + 0.4) > 0.25 ? -14 : 0;
    return baseY + edgeBase + slopeRise + ridge * (outerDist / 155) + valleyDip;
  }

  /** Classify drivable ground surface at `(s, lat)` for realistic physics, dust VFX & tire audio. */
  public getSurfaceType(s: number, lat: number): SurfaceType {
    const absLat = Math.abs(lat);
    if (this.isBridge(s)) {
      return 'bridge';
    }
    if (s >= CITY_START_METERS) {
      // City/town areas are strictly paved asphalt roads
      return 'asphalt';
    }
    if (absLat <= ROAD_HALF_WIDTH + 0.35) {
      return 'asphalt';
    }
    if (absLat <= ROAD_HALF_WIDTH + 2.8) {
      return 'dirt';
    }
    const side: 1 | -1 = lat >= 0 ? 1 : -1;
    const trailCenter = this.getDirtTrailCenter(s, side);
    if (Math.abs(lat - trailCenter) <= 3.1) {
      return 'dirt';
    }
    return 'grass';
  }

  /**
   * Safe drivable lateral boundary:
   * - Village/rural areas: wide open-world off-road driving (dirt paths, grass fields, hills)
   * - City/town areas: strictly paved road inside raised curbs/sidewalks
   * - Bridges: strictly inside steel guardrails
   */
  public getOffRoadLimit(s: number): number {
    const bridgeLimit = ROAD_HALF_WIDTH - 0.55;
    const cityLimit = ROAD_HALF_WIDTH - 0.48;

    // Bridges + smooth 22m approach funnel so off-road cars guide cleanly onto bridge deck
    for (const [bStart, bEnd] of [
      [440, 565],
      [1910, 2035],
    ]) {
      if (s >= bStart - 4 && s <= bEnd + 4) {
        return bridgeLimit;
      }
      if (s >= bStart - 28 && s < bStart - 4) {
        const t = (s - (bStart - 28)) / 24;
        const outer = s >= CITY_START_METERS ? cityLimit : OFFROAD_MAX_LAT;
        return THREE.MathUtils.lerp(outer, bridgeLimit, t);
      }
      if (s > bEnd + 4 && s <= bEnd + 24 && bEnd < CITY_START_METERS) {
        const t = (s - (bEnd + 4)) / 20;
        return THREE.MathUtils.lerp(bridgeLimit, OFFROAD_MAX_LAT, t);
      }
    }

    // City/town area: strictly paved road!
    if (s >= CITY_START_METERS) {
      return cityLimit;
    }

    // Smooth funnel entering the Nepalese town/city so cars off-road are guided back onto the paved avenue
    if (s >= CITY_START_METERS - 28) {
      const t = (s - (CITY_START_METERS - 28)) / 28;
      return THREE.MathUtils.lerp(OFFROAD_MAX_LAT, cityLimit, t);
    }

    // Village/rural areas: full off-road freedom!
    return OFFROAD_MAX_LAT;
  }

  /** Surface unevenness (meters) for spring-damper suspension heave. */
  public getSurfaceBump(s: number, laneX: number): number {
    const surf = this.getSurfaceType(s, laneX);
    if (surf === 'bridge') {
      return Math.sin(s * 0.65) * 0.018;
    }
    if (surf === 'asphalt') {
      return (
        Math.sin(s * 0.19 + laneX * 0.35) * 0.022 +
        Math.cos(s * 0.43 - laneX * 0.25) * 0.012
      );
    }
    if (surf === 'dirt') {
      return (
        Math.sin(s * 0.48 + laneX * 0.72) * 0.075 +
        Math.cos(s * 1.12 - laneX * 0.55) * 0.042
      );
    }
    return (
      Math.sin(s * 0.62 + laneX * 0.85) * 0.105 +
      Math.cos(s * 1.38 + laneX * 0.65) * 0.055
    );
  }

  public getCurvature(s: number): number {
    const p0 = this.getPoint(s - 6);
    const p1 = this.getPoint(s);
    const p2 = this.getPoint(s + 6);
    const dx1 = p1.x - p0.x;
    const dx2 = p2.x - p1.x;
    return (dx2 - dx1) / 36;
  }

  public getFrame(s: number): RoadFrame {
    const p0 = this.getPoint(s);
    const p1 = this.getPoint(s + 1.2);
    const tangent = p1.clone().sub(p0).normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();
    const slope = tangent.y;
    return { pos: p0, tangent, right, up, slope };
  }
}

export interface PedestrianAgent {
  mesh: THREE.Group;
  pelvis: THREE.Object3D | null;
  head: THREE.Object3D | null;
  leftLeg: THREE.Object3D | null;
  rightLeg: THREE.Object3D | null;
  leftShin: THREE.Object3D | null;
  rightShin: THREE.Object3D | null;
  leftArm: THREE.Object3D | null;
  rightArm: THREE.Object3D | null;
  leftForearm: THREE.Object3D | null;
  rightForearm: THREE.Object3D | null;
  baseS: number;
  latOffset: number;
  followTrail: boolean;
  isCitySidewalk: boolean;
  side: 1 | -1;
  phase: number;
  walkRange: number;
  speed: number;
  worldX: number;
  worldZ: number;
  dodgeOffset: number;
  dodgeTimer: number;
}

export interface CoinItem {
  mesh: THREE.Group;
  s: number;
  laneX: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  baseY: number;
  phase: number;
  collected: boolean;
}

export interface WorldSceneryRefs {
  group: THREE.Group;
  nightGlowMaterials: THREE.MeshStandardMaterial[];
  pedestrians: PedestrianAgent[];
  coins: CoinItem[];
  colliders: SolidCollider[];
  colliderBins: Map<number, SolidCollider[]>;
  balloons: Array<{ mesh: THREE.Group; baseY: number; phase: number }>;
  clouds: Array<{ mesh: THREE.Mesh; baseX: number; phase: number; speed: number }>;
  waterUniforms: { uTime: { value: number }; uNight: { value: number } };
  chevrons: THREE.Mesh[];
}

function makeCanvasLabelTexture(text: string, bg: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#1f2937';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 120);
  ctx.fillStyle = fg;
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = text.split('\n');
  if (lines.length === 1) {
    ctx.fillText(lines[0], 128, 64);
  } else {
    ctx.fillText(lines[0], 128, 44);
    ctx.fillText(lines[1], 128, 88);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCurveSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 118, 118);
  ctx.fillStyle = '#111827';
  ctx.beginPath();
  ctx.moveTo(32, 22);
  ctx.lineTo(66, 22);
  ctx.lineTo(98, 64);
  ctx.lineTo(66, 106);
  ctx.lineTo(32, 106);
  ctx.lineTo(64, 64);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildMarketStall(canopyColor: number, woodMat: THREE.Material): THREE.Group {
  const stall = new THREE.Group();
  const postGeo = new THREE.CylinderGeometry(0.06, 0.07, 2.5, 6);
  for (const px of [-1.5, 1.5]) {
    for (const pz of [-1.0, 1.0]) {
      const post = new THREE.Mesh(postGeo, woodMat);
      post.position.set(px, 1.25, pz);
      stall.add(post);
    }
  }
  const canopyMat = new THREE.MeshStandardMaterial({
    color: canopyColor,
    roughness: 0.75,
    side: THREE.DoubleSide,
  });
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.14, 2.5), canopyMat);
  canopy.position.set(0, 2.58, 0);
  canopy.rotation.x = 0.12;
  stall.add(canopy);

  const counter = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.85, 0.9), woodMat);
  counter.position.set(0, 0.43, 0.35);
  stall.add(counter);

  const crateColors = [0xf59e0b, 0x22c55e, 0xef4444];
  for (let k = 0; k < 3; k++) {
    const crate = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.32, 0.55),
      new THREE.MeshStandardMaterial({ color: crateColors[k], roughness: 0.8 })
    );
    crate.position.set((k - 1) * 0.85, 1.0, 0.35);
    stall.add(crate);
  }
  return stall;
}

const SHOP_NAMES = [
  'HIMALAYA\nCAFE',
  'EVEREST\nMART',
  'NEPAL\nBAKERY',
  'POKHARA\nTEA HOUSE',
  'MOUNTAIN\nGEAR',
  'VALLEY\nBOOKS',
];

export function buildNepaleseWorld(
  road: RoadPath,
  roadTex: THREE.Texture,
  grassTex: THREE.Texture,
  houseTemplate: THREE.Object3D | null,
  pagodaTemplate: THREE.Object3D | null,
  pedestrianTemplate: THREE.Object3D | null
): WorldSceneryRefs {
  const group = new THREE.Group();
  const nightGlowMaterials: THREE.MeshStandardMaterial[] = [];
  const pedestrians: PedestrianAgent[] = [];
  const coins: CoinItem[] = [];
  const colliders: SolidCollider[] = [];
  const colliderBins = new Map<number, SolidCollider[]>();
  const balloons: WorldSceneryRefs['balloons'] = [];
  const clouds: WorldSceneryRefs['clouds'] = [];
  const chevrons: THREE.Mesh[] = [];

  const addCollider = (
    s: number,
    lat: number,
    halfS: number,
    halfLat: number,
    kind: SolidCollider['kind'],
    label: string
  ) => {
    const col: SolidCollider = { s, lat, halfS, halfLat, kind, label };
    colliders.push(col);
    const bMin = getColliderBinIndex(s - halfS);
    const bMax = getColliderBinIndex(s + halfS);
    for (let b = bMin; b <= bMax; b++) {
      let arr = colliderBins.get(b);
      if (!arr) {
        arr = [];
        colliderBins.set(b, arr);
      }
      arr.push(col);
    }
  };

  // 1. ROAD RIBBON + OPEN-WORLD VILLAGE TERRAIN + CITY SIDEWALKS
  const step = 5;
  const sMin = -60;
  const sMax = TOTAL_ROAD_METERS + 100;
  const count = Math.floor((sMax - sMin) / step) + 1;

  const roadPos: number[] = [];
  const roadUvs: number[] = [];
  const roadIdx: number[] = [];

  const terrPos: number[] = [];
  const terrUvs: number[] = [];
  const terrCol: number[] = [];
  const terrIdx: number[] = [];

  const terrOffsets = [
    -220, -135, -75, -42, -33, -24, -15, -ROAD_HALF_WIDTH - 0.1,
    ROAD_HALF_WIDTH + 0.1, 15, 24, 33, 42, 75, 135, 220,
  ];
  const colsPerRow = terrOffsets.length;

  for (let i = 0; i < count; i++) {
    const s = sMin + i * step;
    const f = road.getFrame(s);
    const bridge = road.isBridge(s);
    const isCity = road.isCityZone(s);

    const lp = f.pos.clone().addScaledVector(f.right, -ROAD_HALF_WIDTH);
    const rp = f.pos.clone().addScaledVector(f.right, ROAD_HALF_WIDTH);
    roadPos.push(lp.x, lp.y + 0.04, lp.z, rp.x, rp.y + 0.04, rp.z);
    roadUvs.push(0, s / 16, 1, s / 16);

    if (i < count - 1) {
      const a = i * 2;
      roadIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }

    for (let j = 0; j < colsPerRow; j++) {
      const lat = terrOffsets[j];
      const pt = f.pos.clone().addScaledVector(f.right, lat);
      const h = road.getTerrainHeight(s, lat);
      const absLat = Math.abs(lat);

      terrPos.push(pt.x, h, pt.z);
      terrUvs.push(lat / 20, s / 20);

      const relH = h - f.pos.y;
      const surf = road.getSurfaceType(s, lat);
      let tr = 0.54, tg = 0.72, tb = 0.44;
      if (bridge && absLat > ROAD_HALF_WIDTH + 1.0) {
        tr = 0.48; tg = 0.46; tb = 0.42;
      } else if (isCity && absLat <= 22) {
        // Paved urban concrete / brick plaza ground in Nepalese town areas
        tr = 0.52; tg = 0.53; tb = 0.56;
      } else if (relH > 54) {
        tr = 0.96; tg = 0.98; tb = 1.0;
      } else if (relH > 30) {
        tr = 0.52; tg = 0.53; tb = 0.55;
      } else if (relH > 14) {
        tr = 0.42; tg = 0.60; tb = 0.36;
      } else if (surf === 'dirt') {
        tr = 0.72; tg = 0.60; tb = 0.44;
      } else if (absLat <= 34) {
        const fieldTint = Math.sin(s * 0.04 + lat * 0.1) * 0.05;
        tr = 0.56 + fieldTint;
        tg = 0.74 + fieldTint * 0.6;
        tb = 0.44;
      }
      terrCol.push(tr, tg, tb);
    }

    if (i < count - 1) {
      for (let j = 0; j < colsPerRow - 1; j++) {
        if (j === 7) continue;
        const a = i * colsPerRow + j;
        const b = a + 1;
        const c = (i + 1) * colsPerRow + j;
        const d = c + 1;
        terrIdx.push(a, b, c, b, d, c);
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUvs, 2));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadTex,
    roughness: 0.42,
    metalness: 0.14,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const terrGeo = new THREE.BufferGeometry();
  terrGeo.setAttribute('position', new THREE.Float32BufferAttribute(terrPos, 3));
  terrGeo.setAttribute('uv', new THREE.Float32BufferAttribute(terrUvs, 2));
  terrGeo.setAttribute('color', new THREE.Float32BufferAttribute(terrCol, 3));
  terrGeo.setIndex(terrIdx);
  terrGeo.computeVertexNormals();
  const terrMesh = new THREE.Mesh(
    terrGeo,
    new THREE.MeshStandardMaterial({
      map: grassTex,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
    })
  );
  terrMesh.receiveShadow = true;
  group.add(terrMesh);

  // 1B. VILLAGE OFF-ROAD DIRT ROADS & MOUNTAIN PATHS (ONLY IN VILLAGE/RURAL AREAS: s < 1470!)
  const dirtPos: number[] = [];
  const dirtIdx: number[] = [];
  let dirtVertCount = 0;
  const dirtMat = new THREE.MeshStandardMaterial({
    color: 0x9c7b56,
    roughness: 0.94,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  for (const side of [-1, 1] as const) {
    let segOpen = false;
    for (let i = 0; i < count; i++) {
      const s = sMin + i * step;
      if (s >= CITY_START_METERS - 15 || road.isBridge(s) || road.isBridge(s - 12) || road.isBridge(s + 12)) {
        segOpen = false;
        continue;
      }
      const f = road.getFrame(s);
      const cLat = road.getDirtTrailCenter(s, side);
      const lLat = cLat - 2.4;
      const rLat = cLat + 2.4;
      const lp = f.pos.clone().addScaledVector(f.right, lLat);
      const rp = f.pos.clone().addScaledVector(f.right, rLat);
      lp.y = road.getTerrainHeight(s, lLat) + 0.06;
      rp.y = road.getTerrainHeight(s, rLat) + 0.06;
      dirtPos.push(lp.x, lp.y, lp.z, rp.x, rp.y, rp.z);

      if (segOpen) {
        const a = dirtVertCount - 2;
        dirtIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      dirtVertCount += 2;
      segOpen = true;
    }
  }
  if (dirtIdx.length > 0) {
    const dirtGeo = new THREE.BufferGeometry();
    dirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(dirtPos, 3));
    dirtGeo.setIndex(dirtIdx);
    dirtGeo.computeVertexNormals();
    const dirtMesh = new THREE.Mesh(dirtGeo, dirtMat);
    dirtMesh.receiveShadow = true;
    group.add(dirtMesh);
  }

  // 1C. REALISTIC RAISED CITY SIDEWALKS, CURBS, BOLLARDS & ZEBRA CROSSWALKS (s >= 1480)
  const swPos: number[] = [];
  const swIdx: number[] = [];
  let swVertCount = 0;
  const curbPos: number[] = [];
  const curbIdx: number[] = [];
  let curbVertCount = 0;

  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.78,
    metalness: 0.06,
  });
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.65,
    metalness: 0.08,
  });

  for (const side of [-1, 1] as const) {
    let segOpen = false;
    for (let i = 0; i < count; i++) {
      const s = sMin + i * step;
      if (!road.isCityZone(s)) {
        segOpen = false;
        continue;
      }
      const f = road.getFrame(s);
      const innerLat = side * (ROAD_HALF_WIDTH + 0.05);
      const outerLat = side * (ROAD_HALF_WIDTH + 4.4);
      const pIn = f.pos.clone().addScaledVector(f.right, innerLat);
      const pOut = f.pos.clone().addScaledVector(f.right, outerLat);
      const topY = f.pos.y + 0.30;

      // Sidewalk top surface
      swPos.push(pIn.x, topY, pIn.z, pOut.x, topY, pOut.z);
      // Vertical curb face from road level up to sidewalk level
      curbPos.push(pIn.x, f.pos.y + 0.04, pIn.z, pIn.x, topY + 0.04, pIn.z);

      if (segOpen) {
        const a = swVertCount - 2;
        if (side === 1) {
          swIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          curbIdx.push(curbVertCount - 2, curbVertCount - 1, curbVertCount, curbVertCount - 1, curbVertCount + 1, curbVertCount);
        } else {
          swIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
          curbIdx.push(curbVertCount - 2, curbVertCount, curbVertCount - 1, curbVertCount - 1, curbVertCount, curbVertCount + 1);
        }
      }
      swVertCount += 2;
      curbVertCount += 2;
      segOpen = true;
    }
  }
  if (swIdx.length > 0) {
    const swGeo = new THREE.BufferGeometry();
    swGeo.setAttribute('position', new THREE.Float32BufferAttribute(swPos, 3));
    swGeo.setIndex(swIdx);
    swGeo.computeVertexNormals();
    const swMesh = new THREE.Mesh(swGeo, sidewalkMat);
    swMesh.receiveShadow = true;
    group.add(swMesh);
  }
  if (curbIdx.length > 0) {
    const cGeo = new THREE.BufferGeometry();
    cGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
    cGeo.setIndex(curbIdx);
    cGeo.computeVertexNormals();
    const cMesh = new THREE.Mesh(cGeo, curbMat);
    cMesh.receiveShadow = true;
    group.add(cMesh);
  }

  // City pedestrian zebra crosswalks & reflective curb bollards
  const crosswalkMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  const stripeGeo = new THREE.PlaneGeometry(0.65, 3.4);
  stripeGeo.rotateX(-Math.PI / 2);
  for (let s = CITY_START_METERS + 40; s < TOTAL_ROAD_METERS - 60; s += 145) {
    if (!road.isCityZone(s)) continue;
    const f = road.getFrame(s);
    for (let k = -4; k <= 4; k++) {
      const stripe = new THREE.Mesh(stripeGeo, crosswalkMat);
      stripe.position.copy(f.pos).addScaledVector(f.right, k * 1.25);
      stripe.position.y += 0.08;
      stripe.lookAt(stripe.position.clone().add(f.tangent));
      group.add(stripe);
    }
  }

  // Instanced city curb safety bollards (visual reminder that off-road is blocked in city!)
  const bollardSpots: Array<{ pos: THREE.Vector3 }> = [];
  for (let s = CITY_START_METERS + 6; s < TOTAL_ROAD_METERS - 20; s += 16) {
    if (!road.isCityZone(s)) continue;
    const f = road.getFrame(s);
    for (const side of [-1, 1] as const) {
      const bp = f.pos.clone().addScaledVector(f.right, side * (ROAD_HALF_WIDTH + 0.52));
      bp.y = f.pos.y + 0.68;
      bollardSpots.push({ pos: bp });
    }
  }
  if (bollardSpots.length > 0) {
    const bolGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.78, 7);
    const bolMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4, metalness: 0.35 });
    const bolInst = new THREE.InstancedMesh(bolGeo, bolMat, bollardSpots.length);
    const bDummy = new THREE.Object3D();
    bollardSpots.forEach((b, idx) => {
      bDummy.position.copy(b.pos);
      bDummy.scale.setScalar(1);
      bDummy.rotation.set(0, 0, 0);
      bDummy.updateMatrix();
      bolInst.setMatrixAt(idx, bDummy.matrix);
    });
    bolInst.instanceMatrix.needsUpdate = true;
    group.add(bolInst);
  }

  // 2. SCULPTED DISTANT SNOW-CAPPED HIMALAYAN MOUNTAIN PEAKS
  const mountainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.03,
    flatShading: true,
  });
  for (let i = 0; i < 32; i++) {
    const sPeak = i * 115 - 120;
    const f = road.getFrame(Math.max(0, Math.min(TOTAL_ROAD_METERS, sPeak)));
    const side = i % 2 === 0 ? -1 : 1;
    const dist = 230 + (i % 3) * 72;
    const height = 180 + (i % 4) * 52;
    const radius = 118 + (i % 3) * 38;
    const coneGeo = new THREE.ConeGeometry(radius, height, 11, 5);
    const posAttr = coneGeo.attributes.position;
    const cols = new Float32Array(posAttr.count * 3);
    for (let k = 0; k < posAttr.count; k++) {
      let px = posAttr.getX(k);
      const py = posAttr.getY(k);
      let pz = posAttr.getZ(k);
      const t = (py + height / 2) / height;
      const ang = Math.atan2(pz, px);
      const jag = 1.0 + Math.sin(ang * 3 + i) * 0.16 + Math.cos(ang * 5 - i * 0.7) * 0.09;
      px *= jag;
      pz *= jag;
      posAttr.setXYZ(k, px, py, pz);

      const snowLine = 0.54 + Math.sin(ang * 4 + i) * 0.07;
      if (t > snowLine) {
        cols[k * 3] = 0.96;
        cols[k * 3 + 1] = 0.98;
        cols[k * 3 + 2] = 1.0;
      } else if (t > 0.30) {
        cols[k * 3] = 0.36;
        cols[k * 3 + 1] = 0.41;
        cols[k * 3 + 2] = 0.50;
      } else {
        cols[k * 3] = 0.20;
        cols[k * 3 + 1] = 0.36;
        cols[k * 3 + 2] = 0.28;
      }
    }
    coneGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    coneGeo.computeVertexNormals();
    const peak = new THREE.Mesh(coneGeo, mountainMat);
    peak.position.copy(f.pos).addScaledVector(f.right, side * dist);
    peak.position.y = f.pos.y + height * 0.36 - 28;
    group.add(peak);
  }

  // 3. ANIMATED SHIMMERING HIMALAYAN RIVER SHADER + SUSPENSION BRIDGES WITH SOLID BARRIERS
  const waterUniforms = {
    uTime: { value: 0 },
    uNight: { value: 0 },
  };
  const waterMat = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: waterUniforms,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uNight;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vec2 p = vWorldPos.xz * 0.08;
        float w1 = sin(p.x * 1.6 + uTime * 1.4 + sin(p.y * 0.9));
        float w2 = cos(p.y * 2.1 - uTime * 1.9 + p.x * 0.7);
        float ripple = (w1 + w2) * 0.5;
        vec3 deepDay = vec3(0.06, 0.38, 0.58);
        vec3 crestDay = vec3(0.32, 0.72, 0.88);
        vec3 deepNight = vec3(0.03, 0.10, 0.22);
        vec3 crestNight = vec3(0.14, 0.28, 0.48);
        vec3 base = mix(deepDay, deepNight, uNight);
        vec3 crest = mix(crestDay, crestNight, uNight);
        vec3 col = mix(base, crest, smoothstep(-0.4, 0.85, ripple));
        float spec = pow(max(0.0, ripple), 5.0) * mix(0.45, 0.22, uNight);
        col += vec3(spec);
        gl_FragColor = vec4(col, 0.9);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(520, 3500), waterMat);
  waterMesh.rotation.x = -Math.PI / 2;
  waterMesh.position.set(0, -11.5, -1500);
  group.add(waterMesh);

  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.78, metalness: 0.12 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.36, metalness: 0.74 });
  const cableMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.8 });
  for (const bridgeStart of [440, 1910]) {
    const bridgeEnd = bridgeStart + 125;
    for (const towerS of [bridgeStart + 35, bridgeStart + 90]) {
      const tf = road.getFrame(towerS);
      for (const side of [-1, 1] as const) {
        const towerLat = side * (ROAD_HALF_WIDTH + 1.4);
        const tower = new THREE.Mesh(new THREE.BoxGeometry(1.1, 18.5, 1.3), steelMat);
        tower.position.copy(tf.pos).addScaledVector(tf.right, towerLat);
        tower.position.y += 4.6;
        group.add(tower);
        addCollider(towerS, towerLat, 0.9, 0.9, 'barrier', 'Bridge Tower');

        for (const spanOff of [-28, -16, 16, 28]) {
          const anchorF = road.getFrame(towerS + spanOff);
          const topPt = tf.pos.clone().addScaledVector(tf.right, towerLat);
          topPt.y += 12.8;
          const botPt = anchorF.pos.clone().addScaledVector(anchorF.right, towerLat);
          botPt.y += 1.0;
          const diff = botPt.clone().sub(topPt);
          const cableLen = diff.length();
          const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, cableLen, 5), cableMat);
          cable.position.copy(topPt).addScaledVector(diff, 0.5);
          cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
          group.add(cable);
        }
      }
      const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 3.6, 1.1, 1.1), steelMat);
      crossBeam.position.copy(tf.pos);
      crossBeam.position.y += 12.8;
      crossBeam.lookAt(crossBeam.position.clone().add(tf.tangent));
      group.add(crossBeam);
    }

    for (let bs = bridgeStart; bs <= bridgeEnd; bs += 14) {
      const f = road.getFrame(bs);
      for (const side of [-1, 1] as const) {
        const pillarLat = side * (ROAD_HALF_WIDTH + 1.4);
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 16, 1.8), stoneMat);
        pillar.position.copy(f.pos).addScaledVector(f.right, pillarLat);
        pillar.position.y -= 7.5;
        group.add(pillar);

        const railLat = side * (ROAD_HALF_WIDTH + 0.95);
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1.15, 14.4), steelMat);
        rail.position.copy(f.pos).addScaledVector(f.right, railLat);
        rail.position.y += 0.75;
        rail.lookAt(rail.position.clone().add(f.tangent));
        group.add(rail);
      }
    }
  }

  // 4. CURVE WARNING SIGNS ON SHARP CORNERS (with solid pole colliders!)
  const signTex = makeCurveSignTexture();
  const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45, metalness: 0.2 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6b7280, metalness: 0.55, roughness: 0.38 });
  const dummy = new THREE.Object3D();

  for (let s = 48; s < TOTAL_ROAD_METERS - 24; s += 24) {
    if (road.isBridge(s) || road.isCityZone(s)) continue;
    const curv = road.getCurvature(s);
    if (Math.abs(curv) > 0.015) {
      const outerSide = curv > 0 ? -1 : 1;
      const f = road.getFrame(s);
      const lat = outerSide * (ROAD_HALF_WIDTH + 3.4);
      const signPost = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.3, 6), poleMat);
      signPost.position.copy(f.pos).addScaledVector(f.right, lat);
      signPost.position.y = road.getTerrainHeight(s, lat) + 1.15;
      group.add(signPost);

      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.85, 0.08), signMat);
      plate.position.copy(signPost.position);
      plate.position.y += 0.85;
      plate.lookAt(plate.position.clone().sub(f.tangent));
      group.add(plate);

      addCollider(s, lat, 0.45, 0.45, 'pole', 'Road Sign');
    }
  }

  // 5. CRYSTAL LAND SIGNATURE BLUE CRYSTALS (with solid colliders!)
  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0x25a8ff,
    emissive: 0x0b66d4,
    emissiveIntensity: 0.65,
    roughness: 0.14,
    metalness: 0.35,
  });
  nightGlowMaterials.push(crystalMat);
  const crystalGeo = new THREE.OctahedronGeometry(1.0, 0);
  const crystalSpots = [-18, -8, 22, 48, 1465, 2970, 2995];
  for (const cs of crystalSpots) {
    const f = road.getFrame(cs);
    for (const side of [-1, 1] as const) {
      const lat = side * (ROAD_HALF_WIDTH + 7.2);
      const cluster = new THREE.Group();
      for (let k = 0; k < 3; k++) {
        const c = new THREE.Mesh(crystalGeo, crystalMat);
        const h = 3.0 + k * 1.6;
        c.scale.set(0.85 + k * 0.22, h, 0.85 + k * 0.18);
        c.position.set((k - 1) * 1.0, h * 0.52, (k % 2) * 0.7);
        c.rotation.z = (k - 1) * 0.18;
        cluster.add(c);
      }
      cluster.position.copy(f.pos).addScaledVector(f.right, lat);
      cluster.position.y = road.getTerrainHeight(cs, lat);
      group.add(cluster);
      addCollider(cs, lat, 2.0, 2.0, 'crystal', 'Crystal Pillar');
    }
  }

  // 6. LUSH MULTI-TIER INSTANCED HIMALAYAN PINE & RHODODENDRON FOREST (with solid trunk colliders!)
  const treeCount = 520;
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 3.8, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x543822, roughness: 0.92 });
  const lowerCrownGeo = new THREE.ConeGeometry(2.6, 5.2, 8);
  const upperCrownGeo = new THREE.ConeGeometry(1.8, 4.4, 8);
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82 });

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const lowerInst = new THREE.InstancedMesh(lowerCrownGeo, crownMat, treeCount);
  const upperInst = new THREE.InstancedMesh(upperCrownGeo, crownMat, treeCount);
  const colorTmp = new THREE.Color();

  for (let i = 0; i < treeCount; i++) {
    const s = ((i * 5.8) % (TOTAL_ROAD_METERS + 40)) - 20;
    const f = road.getFrame(s);
    const side: 1 | -1 = i % 2 === 0 ? -1 : 1;
    const inCity = road.isCityZone(s);
    // Keep city sidewalks and buildings clear; place city trees behind buildings/parks
    let rawLat = inCity
      ? ROAD_HALF_WIDTH + 22 + ((i * 23) % 40)
      : ROAD_HALF_WIDTH + 9.5 + ((i * 23) % 48);
    if (!inCity) {
      const trailC = Math.abs(road.getDirtTrailCenter(s, side));
      if (Math.abs(rawLat - trailC) < 4.8) {
        rawLat += 6.8;
      }
    }
    const lat = side * rawLat;
    const scale = 0.85 + ((i * 13) % 10) * 0.11;
    const pos = f.pos.clone().addScaledVector(f.right, lat);
    const groundY = road.getTerrainHeight(s, lat);

    dummy.position.set(pos.x, groundY + 1.8 * scale, pos.z);
    dummy.scale.set(scale, scale, scale);
    dummy.rotation.set(0, i * 1.1, 0);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(pos.x, groundY + 4.8 * scale, pos.z);
    dummy.updateMatrix();
    lowerInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(pos.x, groundY + 7.6 * scale, pos.z);
    dummy.updateMatrix();
    upperInst.setMatrixAt(i, dummy.matrix);

    if (i % 11 === 0) {
      colorTmp.setHex(0xc82848); // Nepalese crimson rhododendron
    } else if (i % 3 === 0) {
      colorTmp.setHex(0x1f7238);
    } else {
      colorTmp.setHex(0x145228);
    }
    lowerInst.setColorAt(i, colorTmp);
    upperInst.setColorAt(i, colorTmp.clone().offsetHSL(0, 0, 0.05));

    // Register solid tree trunk collider for any tree within drivable off-road reach
    if (!inCity && Math.abs(lat) <= OFFROAD_MAX_LAT + 3.0) {
      addCollider(s, lat, 0.72 * scale, 0.72 * scale, 'tree', 'Pine Tree');
    }
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  lowerInst.instanceMatrix.needsUpdate = true;
  upperInst.instanceMatrix.needsUpdate = true;
  if (lowerInst.instanceColor) lowerInst.instanceColor.needsUpdate = true;
  if (upperInst.instanceColor) upperInst.instanceColor.needsUpdate = true;
  group.add(trunkInst, lowerInst, upperInst);

  // 7. TRADITIONAL NEPALI VILLAGES, MARKET STALLS, PAGODAS & REALISTIC NEPALESE CITY/TOWN
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.88 });
  const canopyColors = [0xdc2626, 0x2563eb, 0xf59e0b, 0x16a34a, 0x9333ea];

  // Village/Rural zone (0 - 1,460 m): Nepalese village houses, market stalls & pagodas with SOLID colliders
  for (let s = 55; s < CITY_START_METERS - 25; s += 56) {
    if (road.isBridge(s) || road.isBridge(s - 15) || road.isBridge(s + 15)) continue;
    const f = road.getFrame(s);
    const side: 1 | -1 = Math.floor(s / 56) % 2 === 0 ? -1 : 1;
    const trailC = road.getDirtTrailCenter(s, side);
    const houseLat = trailC + side * 6.5;

    if (houseTemplate) {
      const house = houseTemplate.clone();
      house.position.copy(f.pos).addScaledVector(f.right, houseLat);
      house.position.y = road.getTerrainHeight(s, houseLat);
      house.lookAt(f.pos.clone().setY(house.position.y));
      house.scale.setScalar(1.08);
      group.add(house);
      addCollider(s, houseLat, 3.5, 3.5, 'building', 'Village House');
    }

    if (Math.floor(s / 56) % 2 === 0) {
      const stallLat = trailC - side * 4.4;
      const stall = buildMarketStall(canopyColors[Math.floor(s / 56) % canopyColors.length], woodMat);
      stall.position.copy(f.pos).addScaledVector(f.right, stallLat);
      stall.position.y = road.getTerrainHeight(s, stallLat);
      stall.lookAt(f.pos.clone().setY(stall.position.y));
      group.add(stall);
      addCollider(s, stallLat, 2.0, 1.8, 'building', 'Market Stall');
    }

    if (pagodaTemplate && Math.floor(s / 56) % 4 === 1) {
      const pagLat = -side * (ROAD_HALF_WIDTH + 19.5);
      const pagoda = pagodaTemplate.clone();
      pagoda.position.copy(f.pos).addScaledVector(f.right, pagLat);
      pagoda.position.y = road.getTerrainHeight(s, pagLat);
      pagoda.scale.setScalar(1.18);
      group.add(pagoda);
      addCollider(s, pagLat, 4.2, 4.2, 'building', 'Nepalese Pagoda');
    }
  }

  // Realistic Nepalese City & Town Zone (1,480 - 2,980 m): shops, houses, buildings, glowing windows!
  const facadePalette = [0xc26a4a, 0xd8c3a5, 0xb85c42, 0xc8a986, 0x8d5b4c, 0x4b5563];
  const facadeMats = facadePalette.map(
    (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.72, metalness: 0.08 })
  );
  const cityWinMat = new THREE.MeshStandardMaterial({
    color: 0xffe8a6,
    emissive: 0xffb838,
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });
  nightGlowMaterials.push(cityWinMat);

  const shopSignMats = SHOP_NAMES.map((name, idx) => {
    const bgs = ['#b91c1c', '#1d4ed8', '#b45309', '#15803d', '#6d28d9', '#0f766e'];
    const tex = makeCanvasLabelTexture(name, bgs[idx % bgs.length], '#fef08a');
    return new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 0.3,
      roughness: 0.35,
    });
  });
  for (const sm of shopSignMats) nightGlowMaterials.push(sm);

  const awningMats = canopyColors.map(
    (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.65 })
  );
  const balconyMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.4 });

  for (let s = CITY_START_METERS + 12; s < TOTAL_ROAD_METERS - 25; s += 26) {
    if (!road.isCityZone(s) || road.isBridge(s - 12) || road.isBridge(s + 12)) continue;
    const f = road.getFrame(s);
    for (const side of [-1, 1] as const) {
      const idx = Math.floor(s / 26) + (side > 0 ? 7 : 0);
      const bLat = side * (ROAD_HALF_WIDTH + 9.2);
      const groundY = road.getTerrainHeight(s, bLat);

      if (idx % 5 === 0 && houseTemplate) {
        const house = houseTemplate.clone();
        house.position.copy(f.pos).addScaledVector(f.right, bLat);
        house.position.y = groundY;
        house.lookAt(f.pos.clone().setY(house.position.y));
        house.scale.setScalar(1.15);
        group.add(house);
        addCollider(s, bLat, 3.8, 3.8, 'building', 'Town House');
      } else if (idx % 11 === 0 && pagodaTemplate) {
        const pag = pagodaTemplate.clone();
        pag.position.copy(f.pos).addScaledVector(f.right, bLat + side * 2.0);
        pag.position.y = groundY;
        pag.scale.setScalar(1.22);
        group.add(pag);
        addCollider(s, bLat + side * 2.0, 4.4, 4.4, 'building', 'City Temple');
      } else {
        // Multi-story Nepalese shop + apartment building right along the sidewalk!
        const h = 9.5 + (idx % 4) * 4.2;
        const w = 8.4 + (idx % 3) * 1.4;
        const d = 7.2;
        const bGroup = new THREE.Group();

        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), facadeMats[idx % facadeMats.length]);
        body.position.y = h * 0.5;
        bGroup.add(body);

        // Ground-floor shop window & colorful awning facing the street
        const shopWin = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, 2.3, 0.25), cityWinMat);
        shopWin.position.set(0, 1.6, d * 0.5 + 0.05);
        bGroup.add(shopWin);

        const awning = new THREE.Mesh(new THREE.BoxGeometry(w * 0.84, 0.22, 1.6), awningMats[idx % awningMats.length]);
        awning.position.set(0, 3.15, d * 0.5 + 0.75);
        awning.rotation.x = 0.2;
        bGroup.add(awning);

        // Shop signboard above awning
        const signBoard = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.35, 0.18), shopSignMats[idx % shopSignMats.length]);
        signBoard.position.set(0, 4.1, d * 0.5 + 0.14);
        bGroup.add(signBoard);

        // Upper-floor windows & balcony ledges
        const floors = Math.max(2, Math.floor(h / 3.8));
        for (let fl = 1; fl < floors; fl++) {
          const fy = 2.2 + fl * 3.4;
          const winBand = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 1.1, d + 0.16), cityWinMat);
          winBand.position.y = fy;
          bGroup.add(winBand);

          const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.24, 0.9), balconyMat);
          ledge.position.set(0, fy - 0.85, d * 0.5 + 0.35);
          bGroup.add(ledge);
        }

        bGroup.position.copy(f.pos).addScaledVector(f.right, bLat + side * 0.8);
        bGroup.position.y = groundY;
        bGroup.lookAt(f.pos.clone().setY(groundY));
        group.add(bGroup);

        addCollider(s, bLat + side * 0.8, w * 0.5, d * 0.5, 'building', 'City Building');
      }
    }
  }

  // 8. PRAYER FLAGS & NEPALI MILESTONE MARKERS (with solid pole colliders!)
  const flagColors = [0x2563eb, 0xf8fafc, 0xdc2626, 0x16a34a, 0xeab308];
  const flagMats = flagColors.map(
    (c) => new THREE.MeshStandardMaterial({ color: c, side: THREE.DoubleSide, roughness: 0.7 })
  );
  const nepalFlagMat = new THREE.MeshStandardMaterial({ color: 0xdc143c, side: THREE.DoubleSide, roughness: 0.6 });

  for (let s = 90; s < TOTAL_ROAD_METERS; s += 240) {
    if (road.isBridge(s)) continue;
    const f = road.getFrame(s);
    for (const side of [-1, 1] as const) {
      const poleLat = side * (ROAD_HALF_WIDTH + 3.2);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7.8, 6), poleMat);
      pole.position.copy(f.pos).addScaledVector(f.right, poleLat);
      pole.position.y = road.getTerrainHeight(s, poleLat) + 3.9;
      group.add(pole);
      addCollider(s, poleLat, 0.45, 0.45, 'pole', 'Flag Pole');
    }
    for (let k = 0; k < 10; k++) {
      const t = (k + 0.5) / 10;
      const lat = THREE.MathUtils.lerp(-ROAD_HALF_WIDTH - 2.8, ROAD_HALF_WIDTH + 2.8, t);
      const sag = Math.sin(t * Math.PI) * 1.15;
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.75), flagMats[k % flagMats.length]);
      flag.position.copy(f.pos).addScaledVector(f.right, lat);
      flag.position.y += 7.3 - sag;
      flag.lookAt(flag.position.clone().add(f.tangent));
      group.add(flag);
    }
  }

  for (let km500 = 500; km500 <= TOTAL_ROAD_METERS; km500 += 500) {
    const f = road.getFrame(km500);
    const labelText = `Nepal\n${(km500 / 1000).toFixed(1)} km`;
    const signTex2 = makeCanvasLabelTexture(labelText, '#f3f4f6', '#111827');
    const signMat2 = new THREE.MeshStandardMaterial({ map: signTex2, roughness: 0.7 });
    const mLat = -(ROAD_HALF_WIDTH + 3.8);
    const stone = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.8, 0.5), signMat2);
    stone.position.copy(f.pos).addScaledVector(f.right, mLat);
    stone.position.y = road.getTerrainHeight(km500, mLat) + 0.9;
    stone.lookAt(stone.position.clone().sub(f.tangent));
    group.add(stone);
    addCollider(km500, mLat, 0.9, 0.9, 'wall', 'Milestone Marker');

    const fPole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 6.2, 6), poleMat);
    fPole.position.copy(f.pos).addScaledVector(f.right, mLat - 1.2);
    fPole.position.y = road.getTerrainHeight(km500, mLat - 1.2) + 3.1;
    group.add(fPole);
    addCollider(km500, mLat - 1.2, 0.4, 0.4, 'pole', 'Flag Pole');

    const penShape = new THREE.Shape();
    penShape.moveTo(0, 0);
    penShape.lineTo(1.7, 0.55);
    penShape.lineTo(0.55, 0.95);
    penShape.lineTo(1.55, 1.55);
    penShape.lineTo(0, 2.1);
    penShape.closePath();
    const pennant = new THREE.Mesh(new THREE.ShapeGeometry(penShape), nepalFlagMat);
    pennant.position.copy(fPole.position);
    pennant.position.y += 1.0;
    group.add(pennant);
  }

  // 9. CITY STREET LIGHTS (both sides of city sidewalks, warm glow + ground light pool at night)
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff5d6,
    emissive: 0xffc864,
    emissiveIntensity: 0.25,
    roughness: 0.2,
  });
  nightGlowMaterials.push(lampBulbMat);

  const lampPostGeo = new THREE.CylinderGeometry(0.09, 0.14, 6.8, 6);
  const lampArmGeo = new THREE.BoxGeometry(1.5, 0.12, 0.12);
  const lampHeadGeo = new THREE.SphereGeometry(0.38, 8, 6);
  const lampPoolGeo = new THREE.CircleGeometry(3.6, 12);
  lampPoolGeo.rotateX(-Math.PI / 2);
  const lampPoolMat = new THREE.MeshStandardMaterial({
    color: 0xffe49a,
    emissive: 0xffb84d,
    emissiveIntensity: 0.15,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
  });
  nightGlowMaterials.push(lampPoolMat);

  for (let s = CITY_START_METERS - 40; s <= TOTAL_ROAD_METERS - 15; s += 32) {
    if (road.isBridge(s)) continue;
    const f = road.getFrame(s);
    const sides: Array<-1 | 1> = s >= CITY_START_METERS ? [-1, 1] : [Math.floor(s / 32) % 2 === 0 ? -1 : 1];
    for (const side of sides) {
      const lat = side * (ROAD_HALF_WIDTH + 1.05);
      const base = f.pos.clone().addScaledVector(f.right, lat);
      const baseY = road.getTerrainHeight(s, lat);

      const post = new THREE.Mesh(lampPostGeo, poleMat);
      post.position.set(base.x, baseY + 3.4, base.z);
      group.add(post);

      const arm = new THREE.Mesh(lampArmGeo, poleMat);
      arm.position.set(
        base.x - f.right.x * side * 0.72,
        baseY + 6.72,
        base.z - f.right.z * side * 0.72
      );
      arm.lookAt(arm.position.clone().add(f.tangent));
      group.add(arm);

      const bulb = new THREE.Mesh(lampHeadGeo, lampBulbMat);
      bulb.position.set(
        base.x - f.right.x * side * 1.4,
        baseY + 6.58,
        base.z - f.right.z * side * 1.4
      );
      group.add(bulb);

      const pool = new THREE.Mesh(lampPoolGeo, lampPoolMat);
      pool.position.set(
        base.x - f.right.x * side * 2.2,
        f.pos.y + 0.08,
        base.z - f.right.z * side * 2.2
      );
      group.add(pool);

      addCollider(s, lat, 0.42, 0.42, 'pole', 'Street Light');
    }
  }

  // 10. SHINING COLLECTIBLE 3D GOLD COINS ON PAVED ROADS & VILLAGE PATHS
  const coinGoldMat = new THREE.MeshStandardMaterial({
    color: 0xffd700,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.55,
    metalness: 0.92,
    roughness: 0.16,
  });
  const coinRimMat = new THREE.MeshStandardMaterial({
    color: 0xfff08a,
    emissive: 0xd97706,
    emissiveIntensity: 0.45,
    metalness: 0.96,
    roughness: 0.12,
  });
  const coinDiskGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.14, 18);
  coinDiskGeo.rotateX(Math.PI / 2);
  const coinRimGeo = new THREE.TorusGeometry(0.60, 0.085, 8, 20);
  const coinStarGeo = new THREE.OctahedronGeometry(0.24, 0);

  const addCoinAt = (s: number, lat: number, idx: number) => {
    const f = road.getFrame(s);
    const pt = f.pos.clone().addScaledVector(f.right, lat);
    const groundY = road.getTerrainHeight(s, lat);
    const baseY = groundY + 1.05;

    const cg = new THREE.Group();
    const disk = new THREE.Mesh(coinDiskGeo, coinGoldMat);
    const rim = new THREE.Mesh(coinRimGeo, coinRimMat);
    const emblem = new THREE.Mesh(coinStarGeo, coinRimMat);
    emblem.scale.set(1.0, 1.0, 0.5);
    cg.add(disk, rim, emblem);
    cg.position.set(pt.x, baseY, pt.z);
    group.add(cg);

    coins.push({
      mesh: cg,
      s,
      laneX: lat,
      worldX: pt.x,
      worldY: baseY,
      worldZ: pt.z,
      baseY,
      phase: idx * 0.55,
      collected: false,
    });
  };

  let coinIdx = 0;
  // Opening welcome line of shining gold coins right ahead of spawn on the paved road
  for (let k = 0; k < 5; k++) {
    addCoinAt(26 + k * 10, 1.4, coinIdx++);
  }
  // Paved road gold coin lines every ~85m across both village highway & city avenue
  for (let s = 105; s < TOTAL_ROAD_METERS - 40; s += 85) {
    const laneChoice = ((Math.floor(s / 85) % 3) - 1) * 2.1;
    for (let k = 0; k < 3; k++) {
      addCoinAt(s + k * 9, laneChoice, coinIdx++);
    }
  }
  // Off-road village dirt path gold coin clusters (ONLY in village/rural areas, never in city!)
  for (let s = 85; s < CITY_START_METERS - 65; s += 145) {
    if (road.isBridge(s) || road.isBridge(s + 24)) continue;
    const side: 1 | -1 = Math.floor(s / 145) % 2 === 0 ? 1 : -1;
    for (let k = 0; k < 3; k++) {
      const cs = s + k * 10;
      const trailLat = road.getDirtTrailCenter(cs, side);
      addCoinAt(cs, trailLat, coinIdx++);
    }
  }

  // 11. REALISTIC ARTICULATED 3D HUMAN CHARACTERS (walking naturally in villages & city sidewalks!)
  const shirtPalette = [0xdc2626, 0x2563eb, 0xf59e0b, 0x059669, 0x7c3aed, 0xe11d48, 0x0284c7, 0xd97706];
  const pantsPalette = [0x1e293b, 0x334155, 0x3f2e21, 0x1e3a5f];
  const skinPalette = [0xd9a07c, 0xc98f6b, 0xe2b08d, 0xb87e5c];

  const spawnPedestrian = (
    idx: number,
    baseS: number,
    side: 1 | -1,
    followTrail: boolean,
    isCitySidewalk: boolean,
    latOffset: number
  ) => {
    const ped = new THREE.Group();
    let pelvis: THREE.Object3D | null = null;
    let head: THREE.Object3D | null = null;
    let leftLeg: THREE.Object3D | null = null;
    let rightLeg: THREE.Object3D | null = null;
    let leftShin: THREE.Object3D | null = null;
    let rightShin: THREE.Object3D | null = null;
    let leftArm: THREE.Object3D | null = null;
    let rightArm: THREE.Object3D | null = null;
    let leftForearm: THREE.Object3D | null = null;
    let rightForearm: THREE.Object3D | null = null;

    if (pedestrianTemplate) {
      const clone = pedestrianTemplate.clone(true);
      const shirtHex = shirtPalette[idx % shirtPalette.length];
      const pantsHex = pantsPalette[idx % pantsPalette.length];
      const skinHex = skinPalette[idx % skinPalette.length];
      clone.traverse((obj) => {
        if (obj.name === 'Pelvis') pelvis = obj;
        else if (obj.name === 'HeadPivot') head = obj;
        else if (obj.name === 'LeftLeg') leftLeg = obj;
        else if (obj.name === 'RightLeg') rightLeg = obj;
        else if (obj.name === 'LeftShin') leftShin = obj;
        else if (obj.name === 'RightShin') rightShin = obj;
        else if (obj.name === 'LeftArm') leftArm = obj;
        else if (obj.name === 'RightArm') rightArm = obj;
        else if (obj.name === 'LeftForearm') leftForearm = obj;
        else if (obj.name === 'RightForearm') rightForearm = obj;

        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (m.material instanceof THREE.MeshStandardMaterial) {
            const mc = m.material.clone();
            if (mc.name === 'HumanShirt') mc.color.setHex(shirtHex);
            else if (mc.name === 'HumanPants') mc.color.setHex(pantsHex);
            else if (mc.name === 'HumanSkin') mc.color.setHex(skinHex);
            m.material = mc;
          }
        }
      });
      const hScale = 0.94 + (idx % 5) * 0.035;
      clone.scale.setScalar(hScale);
      ped.add(clone);
    }

    const f = road.getFrame(baseS);
    const lat = isCitySidewalk
      ? side * (ROAD_HALF_WIDTH + 2.4 + (idx % 2) * 0.7)
      : followTrail
        ? road.getDirtTrailCenter(baseS, side) + latOffset
        : side * (ROAD_HALF_WIDTH + 2.3);
    ped.position.copy(f.pos).addScaledVector(f.right, lat);
    ped.position.y = road.getTerrainHeight(baseS, lat);
    group.add(ped);

    pedestrians.push({
      mesh: ped,
      pelvis,
      head,
      leftLeg,
      rightLeg,
      leftShin,
      rightShin,
      leftArm,
      rightArm,
      leftForearm,
      rightForearm,
      baseS,
      latOffset,
      followTrail,
      isCitySidewalk,
      side,
      phase: idx * 1.45,
      walkRange: isCitySidewalk ? 18 : followTrail ? 15 : 14,
      speed: 1.15 + (idx % 4) * 0.22,
      worldX: ped.position.x,
      worldZ: ped.position.z,
      dodgeOffset: 0,
      dodgeTimer: 0,
    });
  };

  let pedIdx = 0;
  // Village roadside & dirt path walkers (0 - 1,450 m) — kept on outer edge of dirt trail away from coin lines
  for (let s = 42; s < CITY_START_METERS - 40; s += 105) {
    if (road.isBridge(s) || road.isBridge(s - 18) || road.isBridge(s + 18)) continue;
    const side: 1 | -1 = pedIdx % 2 === 0 ? -1 : 1;
    spawnPedestrian(pedIdx++, s, side, false, false, 0);
  }
  for (let s = 68; s < CITY_START_METERS - 55; s += 110) {
    if (road.isBridge(s) || road.isBridge(s - 18) || road.isBridge(s + 18)) continue;
    const side: 1 | -1 = pedIdx % 2 === 0 ? 1 : -1;
    spawnPedestrian(pedIdx++, s, side, true, false, side * 3.1);
  }
  // City & town sidewalk pedestrians (1,495 - 2,955 m) walking safely along both raised sidewalks
  for (let s = CITY_START_METERS + 20; s < TOTAL_ROAD_METERS - 40; s += 68) {
    if (!road.isCityZone(s) || road.isBridge(s - 18) || road.isBridge(s + 18)) continue;
    const side: 1 | -1 = pedIdx % 2 === 0 ? -1 : 1;
    spawnPedestrian(pedIdx++, s, side, false, true, 0);
  }

  // 12. DRIFTING HIMALAYAN ALPINE CLOUDS + HOT AIR BALLOONS
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    transparent: true,
    opacity: 0.72,
  });
  const cloudGeo = new THREE.SphereGeometry(1, 9, 7);
  for (let i = 0; i < 16; i++) {
    const f = road.getFrame(80 + i * 190);
    const side = i % 2 === 0 ? 1 : -1;
    const cm = new THREE.Mesh(cloudGeo, cloudMat);
    const baseX = f.pos.x + side * (55 + (i % 3) * 45);
    cm.position.set(baseX, f.pos.y + 62 + (i % 4) * 16, f.pos.z);
    cm.scale.set(22 + (i % 3) * 10, 6.5 + (i % 2) * 3, 14 + (i % 3) * 6);
    group.add(cm);
    clouds.push({ mesh: cm, baseX, phase: i * 1.3, speed: 0.15 + (i % 3) * 0.06 });
  }

  const balloonColors = [0xf97316, 0x3b82f6, 0xeab308, 0xec4899];
  for (let i = 0; i < 6; i++) {
    const bGroup = new THREE.Group();
    const env = new THREE.Mesh(
      new THREE.SphereGeometry(4.2, 12, 10),
      new THREE.MeshStandardMaterial({ color: balloonColors[i % balloonColors.length], roughness: 0.55 })
    );
    env.scale.set(1, 1.28, 1);
    const basket = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 1.3, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 })
    );
    basket.position.y = -6.2;
    bGroup.add(env, basket);
    const f = road.getFrame(140 + i * 480);
    const side = i % 2 === 0 ? 1 : -1;
    const baseY = f.pos.y + 40 + (i % 3) * 14;
    bGroup.position.copy(f.pos).addScaledVector(f.right, side * (54 + (i % 2) * 35));
    bGroup.position.y = baseY;
    group.add(bGroup);
    balloons.push({ mesh: bGroup, baseY, phase: i * 1.4 });
  }

  // 13. FINISH LINE CHECKERED ARCH AT 3,000 M (with solid pillar colliders)
  const finishFrame = road.getFrame(TOTAL_ROAD_METERS);
  const archGroup = new THREE.Group();
  const pillarGeo = new THREE.BoxGeometry(1.4, 8.8, 1.4);
  const archPillarMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.45,
    metalness: 0.5,
    roughness: 0.25,
  });
  const pL = new THREE.Mesh(pillarGeo, archPillarMat);
  pL.position.set(-(ROAD_HALF_WIDTH + 1.2), 4.4, 0);
  const pR = new THREE.Mesh(pillarGeo, archPillarMat);
  pR.position.set(ROAD_HALF_WIDTH + 1.2, 4.4, 0);
  addCollider(TOTAL_ROAD_METERS, -(ROAD_HALF_WIDTH + 1.2), 0.9, 0.9, 'wall', 'Finish Pillar');
  addCollider(TOTAL_ROAD_METERS, ROAD_HALF_WIDTH + 1.2, 0.9, 0.9, 'wall', 'Finish Pillar');

  const bannerTex = makeCanvasLabelTexture('CRYSTAL LAND 3D\nFINISH 3.0 KM', '#0f172a', '#fde047');
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 3.8, 2.4, 0.9),
    new THREE.MeshStandardMaterial({
      map: bannerTex,
      emissive: 0xffffff,
      emissiveMap: bannerTex,
      emissiveIntensity: 0.45,
    })
  );
  banner.position.set(0, 8.4, 0);
  archGroup.add(pL, pR, banner);
  archGroup.position.copy(finishFrame.pos);
  archGroup.lookAt(finishFrame.pos.clone().add(finishFrame.tangent));
  group.add(archGroup);

  // 14. GLOWING BLUE ROAD NAVIGATION CHEVRONS
  const chevMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  const chevShape = new THREE.Shape();
  chevShape.moveTo(0, 0.9);
  chevShape.lineTo(1.1, -0.35);
  chevShape.lineTo(0.75, -0.65);
  chevShape.lineTo(0, 0.2);
  chevShape.lineTo(-0.75, -0.65);
  chevShape.lineTo(-1.1, -0.35);
  chevShape.closePath();
  const chevGeo = new THREE.ShapeGeometry(chevShape);
  chevGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < 3; i++) {
    const ch = new THREE.Mesh(chevGeo, chevMat);
    group.add(ch);
    chevrons.push(ch);
  }

  return {
    group,
    nightGlowMaterials,
    pedestrians,
    coins,
    colliders,
    colliderBins,
    balloons,
    clouds,
    waterUniforms,
    chevrons,
  };
}
