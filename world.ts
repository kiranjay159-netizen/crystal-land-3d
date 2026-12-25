import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  CAR_OPTIONS,
  HALF_ROAD_METERS,
  HOME_BG_OPTIONS,
  LOCATION_OPTIONS,
  TOTAL_ROAD_METERS,
  type CameraMode,
  type CarOption,
  type FriendOption,
  type FriendRuntimeState,
  type GearMode,
  type HomeBgOption,
  type LocationOption,
  type SurfaceType,
  type VehicleModelType,
  type ZoneType,
} from './types';
import {
  buildNepaleseWorld,
  getColliderBinIndex,
  ROAD_HALF_WIDTH,
  RoadPath,
  type SolidColliderKind,
  type WorldSceneryRefs,
} from './road';

interface WheelRig {
  name: 'Wheel_FL' | 'Wheel_FR' | 'Wheel_RL' | 'Wheel_RR';
  isFront: boolean;
  isLeft: boolean;
  hubGroup: THREE.Group;
  spinGroup: THREE.Group;
  basePos: THREE.Vector3;
  radius: number;
  /** Offset in car root space: negative = left, positive = right */
  localRight: number;
  /** Offset in car root space: positive = front, negative = rear */
  localForward: number;
  spinAngle: number;
  angularVel: number;
  suspOffset: number;
  suspVel: number;
  steerAngle: number;
}

interface CarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: WheelRig[];
  frontWheels: WheelRig[];
  paintMaterials: THREE.MeshStandardMaterial[];
  tailMaterials: THREE.MeshStandardMaterial[];
  headlightCones: THREE.Mesh[];
  contactShadow: THREE.Mesh;
  halfLength: number;
  halfWidth: number;
  wheelbase: number;
  trackWidth: number;
}

interface TrafficAgent {
  rig: CarRig;
  model: VehicleModelType;
  distanceM: number;
  laneX: number;
  direction: 1 | -1;
  speedMs: number;
  wheelRadius: number;
}

interface DustPuff {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  active: boolean;
}

interface CoinBurst {
  group: THREE.Group;
  ring: THREE.Mesh;
  sparks: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }>;
  age: number;
  maxAge: number;
  active: boolean;
}

export interface WorldInput {
  throttle: boolean;
  brake: boolean;
  steer: number;
  controlsOn: boolean;
  gear: GearMode;
  cameraMode: CameraMode;
  isPlaying: boolean;
}

const TRAFFIC_SPECS: Array<{
  model: VehicleModelType;
  colorHex: number;
  direction: 1 | -1;
  speedMs: number;
  initDist: number;
}> = [
  { model: 'sedan', colorHex: 0xdbe4ee, direction: 1, speedMs: 16.5, initDist: 78 },
  { model: 'bus', colorHex: 0xe68a14, direction: 1, speedMs: 12.2, initDist: 145 },
  { model: 'suv', colorHex: 0x254b7c, direction: -1, speedMs: 15.0, initDist: 195 },
  { model: 'sedan', colorHex: 0x991b1b, direction: 1, speedMs: 17.8, initDist: 255 },
  { model: 'sedan', colorHex: 0x334155, direction: -1, speedMs: 16.0, initDist: 310 },
  { model: 'bus', colorHex: 0x166534, direction: -1, speedMs: 11.8, initDist: 385 },
  { model: 'suv', colorHex: 0xd4d4d8, direction: 1, speedMs: 15.5, initDist: 440 },
  { model: 'sedan', colorHex: 0x0284c7, direction: -1, speedMs: 16.5, initDist: 520 },
  { model: 'sedan', colorHex: 0xd97706, direction: 1, speedMs: 17.0, initDist: 590 },
  { model: 'bus', colorHex: 0xb91c1c, direction: 1, speedMs: 12.6, initDist: 675 },
];

export class GameWorld {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly road: RoadPath;

  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private headLightSpot: THREE.SpotLight;
  private headLightTarget: THREE.Object3D;

  private skyUniforms: {
    uSkyMap: { value: THREE.Texture };
    uZenith: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uGround: { value: THREE.Color };
    uNightMix: { value: number };
    uHasMap: { value: number };
  };
  private skyMesh: THREE.Mesh;
  private starsPoints: THREE.Points;
  private moonMesh: THREE.Mesh;
  private weatherPoints: THREE.Points;

  private roadTex!: THREE.Texture;
  private grassTex!: THREE.Texture;
  private templates: {
    supercar: THREE.Object3D | null;
    suv: THREE.Object3D | null;
    sedan: THREE.Object3D | null;
    bus: THREE.Object3D | null;
    house: THREE.Object3D | null;
    pagoda: THREE.Object3D | null;
    helicopter: THREE.Object3D | null;
    pedestrian: THREE.Object3D | null;
  } = {
    supercar: null,
    suv: null,
    sedan: null,
    bus: null,
    house: null,
    pagoda: null,
    helicopter: null,
    pedestrian: null,
  };

  private scenery: WorldSceneryRefs | null = null;
  private helicopterObj: THREE.Object3D | null = null;
  private heliRotor: THREE.Object3D | null = null;

  private playerRig: CarRig | null = null;
  private friendRigs: Array<{
    opt: FriendOption;
    rig: CarRig;
    distanceM: number;
    laneX: number;
    speedMs: number;
    targetLaneX: number;
  }> = [];
  private trafficAgents: TrafficAgent[] = [];

  // Pooled off-road dust puffs & coin pickup sparkle bursts (zero GC allocations)
  private dustPool: DustPuff[] = [];
  private dustCursor = 0;
  private dustEmitTimer = 0;
  private coinBursts: CoinBurst[] = [];
  private coinBurstCursor = 0;

  // Player vehicle physics & spring-damper suspension state
  public distanceM = 0;
  public laneX = 1.4;
  public speedMs = 0;
  public headingOffset = 0;
  public fuelPct = 100;
  public consumptionLph = 0;
  public nightFactor = 0;
  public surfaceType: SurfaceType = 'asphalt';
  public zoneType: ZoneType = 'village';
  public homeBg: HomeBgOption = HOME_BG_OPTIONS[0];
  public currentCar: CarOption = CAR_OPTIONS[0];
  public currentLocation: LocationOption = LOCATION_OPTIONS[0];

  // Interactive 3D Car Showroom state
  public showroomActive = false;
  private showroomAngle = 0.58;
  private carThumbCache: Record<string, string> = {};
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();

  private smoothCamPos = new THREE.Vector3(0, 4, 10);
  private smoothCamLook = new THREE.Vector3(0, 1.5, -10);
  private animTime = 0;
  private carPitch = 0;
  private carRoll = 0;
  private smoothTerrainPitch = 0;
  private smoothTerrainRoll = 0;
  private smoothGroundY = 0;
  private hasSmoothGround = false;
  private suspY = 0;
  private suspVelY = 0;
  private lateralVel = 0;
  private cameraShake = 0;
  private hitCooldown = 0;
  private curbToastCooldown = 0;
  private pedCooldown = 0;
  private isCoarseMobile = false;

  // Scratch vectors/colors to avoid per-frame GC allocations
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpColA = new THREE.Color();
  private readonly tmpColB = new THREE.Color();
  private readonly tmpColC = new THREE.Color();
  private readonly nightZenithCol = new THREE.Color('#050a1e');
  private readonly nightHorizonCol = new THREE.Color('#192c54');
  private readonly nightGroundCol = new THREE.Color('#0c1220');
  private readonly dayHemiSky = new THREE.Color(0xbbe4ff);
  private readonly nightHemiSky = new THREE.Color(0x6b8cd8);
  private readonly dayHemiGround = new THREE.Color(0x3b5c34);
  private readonly nightHemiGround = new THREE.Color(0x1f283b);
  private readonly daySunCol = new THREE.Color(0xfff6e5);
  private readonly nightSunCol = new THREE.Color(0x9bb8ff);

  constructor(canvas: HTMLCanvasElement) {
    this.isCoarseMobile = Boolean(window.matchMedia?.('(pointer: coarse)').matches);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    const dprCap = this.isCoarseMobile ? 1.5 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x9acdf0, 0.0018);

    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / Math.max(window.innerHeight, 1), 0.2, 950);

    // Balanced 3-point world lighting + 1 pooled headlight spotlight (constant light count -> zero recompiles)
    this.hemiLight = new THREE.HemisphereLight(0xc2e8ff, 0x3b5c34, 1.42);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff6e5, 2.75);
    this.sunLight.position.set(45, 72, 30);
    this.sunLight.castShadow = true;
    const shadowRes = this.isCoarseMobile ? 1024 : 2048;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 175;
    const d = 30;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.035;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(0x93c5fd, 0.72);
    this.rimLight.position.set(-42, 30, -32);
    this.scene.add(this.rimLight);

    this.headLightSpot = new THREE.SpotLight(0xfff4d6, 0, 105, Math.PI / 4.0, 0.48, 1.25);
    this.headLightTarget = new THREE.Object3D();
    this.scene.add(this.headLightSpot);
    this.scene.add(this.headLightTarget);
    this.headLightSpot.target = this.headLightTarget;

    // Panoramic equirectangular Himalayan sky dome
    const dummyTex = new THREE.DataTexture(new Uint8Array([120, 180, 240, 255]), 1, 1);
    dummyTex.needsUpdate = true;
    this.skyUniforms = {
      uSkyMap: { value: dummyTex },
      uZenith: { value: new THREE.Color('#0f56c6') },
      uHorizon: { value: new THREE.Color('#8ad4ff') },
      uGround: { value: new THREE.Color('#2b5836') },
      uNightMix: { value: 0.0 },
      uHasMap: { value: 0.0 },
    };
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform sampler2D uSkyMap;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform float uNightMix;
        uniform float uHasMap;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, -1.0, 1.0);
          vec3 gradCol = h >= 0.0
            ? mix(uHorizon, uZenith, pow(max(h, 1e-4), 0.55))
            : mix(uHorizon, uGround, pow(max(-h, 1e-4), 0.45));

          vec3 col = gradCol;
          if (uHasMap > 0.5 && h > -0.12) {
            float u = atan(dir.x, -dir.z) / 6.2831853 + 0.5;
            float v = clamp(h * 1.15 + 0.08, 0.02, 0.98);
            vec3 texCol = texture2D(uSkyMap, vec2(u, v)).rgb;
            float dayBlend = (1.0 - smoothstep(0.15, 0.85, uNightMix)) * smoothstep(-0.12, 0.06, h);
            col = mix(gradCol, texCol, dayBlend * 0.85);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(680, 28, 18), skyMat);
    this.scene.add(this.skyMesh);

    // Night Starfield
    const starCount = 650;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.44;
      const r = 540;
      starPos[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      starPos[i * 3 + 1] = Math.cos(phi) * r;
      starPos[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 2.8,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    this.starsPoints = new THREE.Points(starGeo, starMat);
    this.scene.add(this.starsPoints);

    // Full Moon
    const moonMat = new THREE.MeshBasicMaterial({
      color: 0xfef9d7,
      transparent: true,
      opacity: 0.0,
      fog: false,
    });
    this.moonMesh = new THREE.Mesh(new THREE.SphereGeometry(18, 16, 12), moonMat);
    this.scene.add(this.moonMesh);

    // Lightweight atmospheric Himalayan mountain mist particles
    const wCount = 200;
    const wPos = new Float32Array(wCount * 3);
    for (let i = 0; i < wCount; i++) {
      wPos[i * 3] = (Math.random() - 0.5) * 90;
      wPos[i * 3 + 1] = Math.random() * 26 + 1;
      wPos[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3));
    const wMat = new THREE.PointsMaterial({
      color: 0xe6f4ff,
      size: 0.28,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this.weatherPoints = new THREE.Points(wGeo, wMat);
    this.scene.add(this.weatherPoints);

    this.initVfxPools();
    this.road = new RoadPath(this.currentLocation);
    this.resize(window.innerWidth, window.innerHeight);
  }

  private initVfxPools(): void {
    // 1. Off-road tire dust puffs (36 pooled meshes)
    const dustGeo = new THREE.DodecahedronGeometry(0.32, 0);
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xc2a378,
        roughness: 0.95,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(dustGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.dustPool.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.65,
        active: false,
      });
    }

    // 2. Gold coin collection pop/sparkle bursts (6 pooled bursts)
    const ringGeo = new THREE.TorusGeometry(0.65, 0.08, 8, 20);
    const sparkGeo = new THREE.OctahedronGeometry(0.16, 0);
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group();
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      g.add(ring);

      const sparks: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3 }> = [];
      for (let k = 0; k < 7; k++) {
        const sm = new THREE.MeshBasicMaterial({
          color: k % 2 === 0 ? 0xfef08a : 0xf59e0b,
          transparent: true,
          opacity: 1,
          depthWrite: false,
        });
        const sp = new THREE.Mesh(sparkGeo, sm);
        g.add(sp);
        sparks.push({ mesh: sp, vel: new THREE.Vector3() });
      }
      g.visible = false;
      this.scene.add(g);
      this.coinBursts.push({ group: g, ring, sparks, age: 0, maxAge: 0.55, active: false });
    }
  }

  private spawnDustPuff(pos: THREE.Vector3, surface: SurfaceType): void {
    const p = this.dustPool[this.dustCursor];
    this.dustCursor = (this.dustCursor + 1) % this.dustPool.length;
    p.active = true;
    p.age = 0;
    p.maxAge = 0.55 + Math.random() * 0.25;
    p.mesh.position.copy(pos);
    p.mesh.position.y += 0.25;
    p.mesh.scale.setScalar(0.55);
    p.mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    const mat = p.mesh.material as THREE.MeshStandardMaterial;
    mat.color.setHex(surface === 'grass' ? 0x8ea062 : 0xb89668);
    mat.opacity = 0.58;
    p.mesh.visible = true;
    p.vel.set((Math.random() - 0.5) * 1.4, 1.2 + Math.random() * 1.1, (Math.random() - 0.5) * 1.4);
  }

  private spawnCoinBurst(x: number, y: number, z: number): void {
    const b = this.coinBursts[this.coinBurstCursor];
    this.coinBurstCursor = (this.coinBurstCursor + 1) % this.coinBursts.length;
    b.active = true;
    b.age = 0;
    b.group.position.set(x, y, z);
    b.group.visible = true;
    b.ring.scale.setScalar(0.7);
    (b.ring.material as THREE.MeshBasicMaterial).opacity = 1.0;

    b.sparks.forEach((sp, idx) => {
      const ang = (idx / b.sparks.length) * Math.PI * 2;
      sp.mesh.position.set(0, 0, 0);
      sp.mesh.scale.setScalar(1.0);
      (sp.mesh.material as THREE.MeshBasicMaterial).opacity = 1.0;
      sp.vel.set(Math.cos(ang) * 3.8, 3.6 + (idx % 3) * 1.1, Math.sin(ang) * 3.8);
    });
  }

  public async initAssets(
    friends: FriendOption[],
    car: CarOption,
    loc: LocationOption,
    bg: HomeBgOption
  ): Promise<void> {
    this.currentCar = car;
    this.currentLocation = loc;
    this.homeBg = bg;
    this.road.setLocation(loc);

    const texLoader = new THREE.TextureLoader();
    const gltfLoader = new GLTFLoader();

    const loadTex = (url: string, repeatX: number, repeatY: number, isEquirect = false) =>
      new Promise<THREE.Texture | null>((resolve) => {
        texLoader.load(
          url,
          (t) => {
            t.colorSpace = THREE.SRGBColorSpace;
            if (isEquirect) {
              t.mapping = THREE.EquirectangularReflectionMapping;
              t.wrapS = THREE.RepeatWrapping;
              t.wrapT = THREE.ClampToEdgeWrapping;
            } else {
              t.wrapS = THREE.RepeatWrapping;
              t.wrapT = THREE.RepeatWrapping;
              t.repeat.set(repeatX, repeatY);
              t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
            }
            resolve(t);
          },
          undefined,
          () => resolve(null)
        );
      });

    const loadGlb = (url: string) =>
      new Promise<THREE.Object3D | null>((resolve) => {
        gltfLoader.load(
          url,
          (gltf) => {
            const root = gltf.scene;
            const box = new THREE.Box3().setFromObject(root);
            root.position.y -= box.min.y;
            root.traverse((obj) => {
              if ((obj as THREE.Mesh).isMesh) {
                const m = obj as THREE.Mesh;
                m.castShadow = true;
                m.receiveShadow = true;
              }
            });
            const wrapper = new THREE.Group();
            wrapper.add(root);
            resolve(wrapper);
          },
          undefined,
          () => resolve(null)
        );
      });

    const [skyTex, roadTex, grassTex, supercar, suv, sedan, bus, house, pagoda, helicopter, pedestrian] =
      await Promise.all([
        loadTex('assets/textures/sky_himalaya_day.png', 1, 1, true),
        loadTex('assets/textures/road_asphalt.png', 1, 1),
        loadTex('assets/textures/himalayan_grass.png', 1, 1),
        loadGlb('assets/models/supercar.glb'),
        loadGlb('assets/models/suv.glb'),
        loadGlb('assets/models/sedan.glb'),
        loadGlb('assets/models/bus.glb'),
        loadGlb('assets/models/nepali_house.glb'),
        loadGlb('assets/models/pagoda.glb'),
        loadGlb('assets/models/helicopter.glb'),
        loadGlb('assets/models/pedestrian.glb'),
      ]);

    const fallbackTex = new THREE.DataTexture(new Uint8Array([80, 84, 92, 255]), 1, 1);
    fallbackTex.needsUpdate = true;

    this.roadTex = roadTex ?? fallbackTex;
    this.grassTex = grassTex ?? fallbackTex;
    this.templates = { supercar, suv, sedan, bus, house, pagoda, helicopter, pedestrian };

    if (skyTex) {
      this.skyUniforms.uSkyMap.value = skyTex;
      this.skyUniforms.uHasMap.value = 1.0;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      this.scene.environment = pmrem.fromEquirectangular(skyTex).texture;
      this.scene.environmentIntensity = 0.72;
      pmrem.dispose();
    }

    this.rebuildWorld();
    this.buildPlayerCar(car);
    this.syncFriends(friends);
    this.initTrafficPool();

    if (this.templates.helicopter) {
      this.helicopterObj = this.templates.helicopter.clone();
      this.helicopterObj.scale.setScalar(1.35);
      this.heliRotor = this.helicopterObj.getObjectByName('MainRotor') ?? null;
      this.scene.add(this.helicopterObj);
    }

    this.resetDriveState(false);

    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } catch {
      // Fallback if driver doesn't support parallel compile
    }
    this.renderer.render(this.scene, this.camera);
  }

  public setQuality(q: 'high' | 'medium'): void {
    const cap = q === 'high' ? (this.isCoarseMobile ? 1.5 : 2) : 1.15;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.sunLight.castShadow = q === 'high';
  }

  public setHomeBackground(bg: HomeBgOption): void {
    this.homeBg = bg;
  }

  public setLocation(loc: LocationOption): void {
    if (this.currentLocation.id === loc.id) return;
    this.currentLocation = loc;
    this.road.setLocation(loc);
    this.rebuildWorld();
  }

  public buildPlayerCar(car: CarOption): void {
    this.currentCar = car;
    if (this.playerRig) {
      this.scene.remove(this.playerRig.root);
    }
    this.playerRig = this.createCarRig(car.model, car.colorHex);
    this.scene.add(this.playerRig.root);
  }

  public enterShowroom(car: CarOption): void {
    this.showroomActive = true;
    this.showroomAngle = 0.58;
    this.buildPlayerCar(car);
    this.placeCarOnTerrain(this.playerRig, 0, 0, this.showroomAngle, 0, 0, 0);
  }

  public previewShowroomCar(car: CarOption): void {
    if (this.currentCar.id !== car.id) {
      this.buildPlayerCar(car);
    }
    this.placeCarOnTerrain(this.playerRig, 0, 0, this.showroomAngle, 0, 0, 0);
  }

  public exitShowroom(selectedCar: CarOption): void {
    this.showroomActive = false;
    if (this.currentCar.id !== selectedCar.id) {
      this.buildPlayerCar(selectedCar);
    }
    this.placeCarOnTerrain(this.playerRig, 0, 0, 0.22, 0, 0, 0);
  }

  /** Raycast canvas click against the 3D showcase car so players can select by clicking the car itself! */
  public raycastPlayerCar(clientX: number, clientY: number): boolean {
    if (!this.playerRig) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.playerRig.bodyGroup, true);
    return hits.length > 0;
  }

  /**
   * Render crisp, consistent 3D thumbnails of each car in its exact original color (cached once).
   * Never randomly changes car colors.
   */
  public captureCarThumbnails(cars: CarOption[]): Record<string, string> {
    if (Object.keys(this.carThumbCache).length === cars.length) {
      return this.carThumbCache;
    }

    const thumbW = 300;
    const thumbH = 168;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = thumbW;
    outCanvas.height = thumbH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return this.carThumbCache;

    const thumbScene = new THREE.Scene();
    thumbScene.background = new THREE.Color(0x0f2447);
    if (this.scene.environment) {
      thumbScene.environment = this.scene.environment;
      thumbScene.environmentIntensity = 0.85;
    }
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.5);
    const key = new THREE.DirectionalLight(0xffffff, 2.8);
    key.position.set(6, 9, 7);
    const fill = new THREE.DirectionalLight(0x93c5fd, 0.9);
    fill.position.set(-7, 5, -5);
    thumbScene.add(hemi, key, fill);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(4.4, 28),
      new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.35, metalness: 0.45 })
    );
    floor.rotation.x = -Math.PI / 2;
    thumbScene.add(floor);

    const thumbCam = new THREE.PerspectiveCamera(42, thumbW / thumbH, 0.2, 40);
    thumbCam.position.set(3.8, 1.85, 4.4);
    thumbCam.lookAt(0, 0.72, 0);

    const prevW = this.renderer.domElement.width;
    const prevH = this.renderer.domElement.height;
    const prevPr = this.renderer.getPixelRatio();

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(thumbW, thumbH, false);

    for (const car of cars) {
      if (this.carThumbCache[car.id]) continue;
      const rig = this.createCarRig(car.model, car.colorHex);
      rig.root.rotation.y = 0.42;
      thumbScene.add(rig.root);
      this.renderer.render(thumbScene, thumbCam);
      outCtx.clearRect(0, 0, thumbW, thumbH);
      outCtx.drawImage(this.renderer.domElement, 0, 0, thumbW, thumbH);
      try {
        this.carThumbCache[car.id] = outCanvas.toDataURL('image/jpeg', 0.84);
      } catch {
        // Ignore if tainted
      }
      thumbScene.remove(rig.root);
    }

    this.renderer.setPixelRatio(prevPr);
    this.renderer.setSize(Math.max(1, Math.round(prevW / prevPr)), Math.max(1, Math.round(prevH / prevPr)), false);
    this.renderer.render(this.scene, this.camera);
    return this.carThumbCache;
  }

  public syncFriends(friends: FriendOption[]): void {
    for (const f of this.friendRigs) {
      this.scene.remove(f.rig.root);
    }
    this.friendRigs = [];
    const connected = friends.filter((f) => f.connected);
    connected.forEach((opt, idx) => {
      const rig = this.createCarRig(opt.carModel, opt.colorHex);
      this.scene.add(rig.root);
      this.friendRigs.push({
        opt,
        rig,
        distanceM: 22 + idx * 18,
        laneX: opt.laneOffset,
        speedMs: opt.baseSpeed,
        targetLaneX: opt.laneOffset,
      });
    });
  }

  private initTrafficPool(): void {
    for (const t of this.trafficAgents) {
      this.scene.remove(t.rig.root);
    }
    this.trafficAgents = [];
    for (const spec of TRAFFIC_SPECS) {
      const rig = this.createCarRig(spec.model, spec.colorHex);
      this.scene.add(rig.root);
      this.trafficAgents.push({
        rig,
        model: spec.model,
        distanceM: spec.initDist,
        laneX: spec.direction === 1 ? 2.95 : -2.95,
        direction: spec.direction,
        speedMs: spec.speedMs,
        wheelRadius: spec.model === 'bus' ? 0.5 : spec.model === 'suv' ? 0.43 : 0.36,
      });
    }
  }

  public getTrafficCount(): number {
    return this.trafficAgents.length;
  }

  private rebuildWorld(): void {
    if (this.scenery) {
      this.scene.remove(this.scenery.group);
    }
    this.scenery = buildNepaleseWorld(
      this.road,
      this.roadTex,
      this.grassTex,
      this.templates.house,
      this.templates.pagoda,
      this.templates.pedestrian
    );
    this.scene.add(this.scenery.group);
  }

  private createCarRig(model: VehicleModelType, colorHex: number): CarRig {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const template =
      model === 'bus'
        ? this.templates.bus
        : model === 'sedan'
          ? this.templates.sedan
          : model === 'suv'
            ? this.templates.suv
            : this.templates.supercar;

    const wheels: WheelRig[] = [];
    const frontWheels: WheelRig[] = [];
    const paintMaterials: THREE.MeshStandardMaterial[] = [];
    const tailMaterials: THREE.MeshStandardMaterial[] = [];

    if (template) {
      const clone = template.clone(true);
      clone.rotation.y = Math.PI;

      const rawWheels: Array<{
        obj: THREE.Object3D;
        name: 'Wheel_FL' | 'Wheel_FR' | 'Wheel_RL' | 'Wheel_RR';
      }> = [];

      clone.traverse((obj) => {
        if (
          obj.name === 'Wheel_FL' ||
          obj.name === 'Wheel_FR' ||
          obj.name === 'Wheel_RL' ||
          obj.name === 'Wheel_RR'
        ) {
          rawWheels.push({ obj, name: obj.name });
        }
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.material instanceof THREE.MeshStandardMaterial) {
            const matClone = mesh.material.clone();
            mesh.material = matClone;
            if (matClone.name === 'CarPaint' || matClone.name === 'SuvPaint') {
              matClone.color.setHex(colorHex);
              matClone.metalness = Math.max(matClone.metalness, 0.56);
              matClone.roughness = Math.min(matClone.roughness, 0.22);
              matClone.envMapIntensity = 1.65;
              paintMaterials.push(matClone);
            }
            if (matClone.name.includes('Glass')) {
              matClone.envMapIntensity = 2.0;
            }
            if (matClone.name === 'TaillightLED' || matClone.name === 'SuvTail') {
              tailMaterials.push(matClone);
            }
          }
        }
      });

      const defaultRadius = model === 'bus' ? 0.5 : model === 'suv' ? 0.43 : model === 'sedan' ? 0.35 : 0.37;
      for (const rw of rawWheels) {
        const wheelObj = rw.obj;
        const parent = wheelObj.parent;
        if (!parent) continue;

        wheelObj.updateMatrixWorld(true);
        const wBox = new THREE.Box3().setFromObject(wheelObj);
        const measuredR = (wBox.max.y - wBox.min.y) * 0.5;
        const radius =
          Number.isFinite(measuredR) && measuredR > 0.2 && measuredR < 0.75 ? measuredR : defaultRadius;

        // Separate steering/suspension knuckle (hubGroup) from pure axle roll (spinGroup)
        // so front-wheel steering never causes Euler gimbal wobble when wheels spin.
        const hubGroup = new THREE.Group();
        hubGroup.name = `${rw.name}_Hub`;
        hubGroup.position.copy(wheelObj.position);
        hubGroup.quaternion.copy(wheelObj.quaternion);
        hubGroup.scale.copy(wheelObj.scale);

        const spinGroup = new THREE.Group();
        spinGroup.name = `${rw.name}_Spin`;
        hubGroup.add(spinGroup);

        const children = [...wheelObj.children];
        for (const child of children) {
          if (child.name.toLowerCase().includes('caliper')) {
            // Brake caliper stays attached to the steering knuckle & suspension hub, never spinning with the tire
            hubGroup.add(child);
          } else {
            spinGroup.add(child);
          }
        }

        parent.add(hubGroup);
        parent.remove(wheelObj);

        const isFront = rw.name === 'Wheel_FL' || rw.name === 'Wheel_FR';
        const isLeft = rw.name === 'Wheel_FL' || rw.name === 'Wheel_RL';
        const rigEntry: WheelRig = {
          name: rw.name,
          isFront,
          isLeft,
          hubGroup,
          spinGroup,
          basePos: hubGroup.position.clone(),
          radius,
          // In clone (rotated PI around Y), glTF +X = car right, glTF -Z = car forward
          localRight: hubGroup.position.x,
          localForward: -hubGroup.position.z,
          spinAngle: 0,
          angularVel: 0,
          suspOffset: 0,
          suspVel: 0,
          steerAngle: 0,
        };
        wheels.push(rigEntry);
        if (isFront) frontWheels.push(rigEntry);
      }

      bodyGroup.add(clone);
    }

    const isBus = model === 'bus';
    const shadowW = isBus ? 3.5 : 3.1;
    const shadowL = isBus ? 9.8 : 5.5;

    const shadowGeo = new THREE.PlaneGeometry(shadowW, shadowL);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      uniforms: { uOpacity: { value: 0.58 } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float d = length((vUv - 0.5) * vec2(2.0, 2.0));
          float alpha = (1.0 - smoothstep(0.22, 1.0, d)) * uOpacity;
          gl_FragColor = vec4(0.02, 0.03, 0.06, alpha);
        }
      `,
    });
    const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    contactShadow.position.y = 0.06;
    root.add(contactShadow);

    const coneGeo = new THREE.ConeGeometry(2.3, 15, 10, 1, true);
    coneGeo.rotateX(-Math.PI / 2);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xfff5d4,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const headlightCones: THREE.Mesh[] = [];
    const coneZ = isBus ? 11.8 : 9.8;
    const coneX = isBus ? 0.85 : 0.65;
    for (const sx of [-coneX, coneX]) {
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(sx, isBus ? 0.9 : 0.68, coneZ);
      bodyGroup.add(cone);
      headlightCones.push(cone);
    }

    let frontZ = 1.35;
    let rearZ = -1.35;
    let rightX = 0.95;
    let leftX = -0.95;
    if (wheels.length >= 4) {
      const fWheels = wheels.filter((w) => w.isFront);
      const rWheels = wheels.filter((w) => !w.isFront);
      const lWheels = wheels.filter((w) => w.isLeft);
      const rtWheels = wheels.filter((w) => !w.isLeft);
      if (fWheels.length) frontZ = fWheels.reduce((a, w) => a + w.localForward, 0) / fWheels.length;
      if (rWheels.length) rearZ = rWheels.reduce((a, w) => a + w.localForward, 0) / rWheels.length;
      if (rtWheels.length) rightX = rtWheels.reduce((a, w) => a + w.localRight, 0) / rtWheels.length;
      if (lWheels.length) leftX = lWheels.reduce((a, w) => a + w.localRight, 0) / lWheels.length;
    }

    return {
      root,
      bodyGroup,
      wheels,
      frontWheels,
      paintMaterials,
      tailMaterials,
      headlightCones,
      contactShadow,
      halfLength: isBus ? 4.4 : 2.35,
      halfWidth: isBus ? 1.25 : 1.02,
      wheelbase: Math.max(1.5, Math.abs(frontZ - rearZ)),
      trackWidth: Math.max(1.2, Math.abs(rightX - leftX)),
    };
  }

  public resetDriveState(isPlaying: boolean): void {
    this.distanceM = 0;
    this.laneX = isPlaying ? 1.4 : 0;
    this.speedMs = 0;
    this.headingOffset = 0;
    this.fuelPct = 100;
    this.consumptionLph = 0;
    this.surfaceType = 'asphalt';
    this.carPitch = 0;
    this.carRoll = 0;
    this.smoothTerrainPitch = 0;
    this.smoothTerrainRoll = 0;
    this.hasSmoothGround = false;
    this.suspY = 0;
    this.suspVelY = 0;
    this.lateralVel = 0;
    this.cameraShake = 0;
    this.hitCooldown = 0;

    if (this.playerRig) {
      for (const w of this.playerRig.wheels) {
        w.angularVel = 0;
        w.suspOffset = 0;
        w.suspVel = 0;
        w.steerAngle = 0;
        w.hubGroup.position.copy(w.basePos);
        w.hubGroup.rotation.y = 0;
        w.spinGroup.rotation.x = -w.spinAngle;
      }
    }

    // Reset all collectible gold coins for the new drive
    if (this.scenery) {
      for (const c of this.scenery.coins) {
        c.collected = false;
        c.mesh.visible = true;
      }
    }
    for (const p of this.dustPool) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const b of this.coinBursts) {
      b.active = false;
      b.group.visible = false;
    }

    this.friendRigs.forEach((f, idx) => {
      f.distanceM = isPlaying ? 24 + idx * 18 : 28 + idx * 24;
      f.laneX = f.opt.laneOffset;
      f.speedMs = f.opt.baseSpeed;
    });

    this.trafficAgents.forEach((t, idx) => {
      const spec = TRAFFIC_SPECS[idx % TRAFFIC_SPECS.length];
      t.distanceM = spec.initDist;
      t.laneX = spec.direction === 1 ? 2.95 : -2.95;
      t.speedMs = spec.speedMs;
      this.placeCarOnTerrain(t.rig, t.distanceM, t.laneX, t.direction === 1 ? 0 : Math.PI, 0, 0, 0);
    });

    this.placeCarOnTerrain(this.playerRig, this.distanceM, this.laneX, 0, 0, 0, 0);
    const f = this.road.getFrame(0);
    if (!isPlaying) {
      this.smoothCamPos.copy(f.pos).add(new THREE.Vector3(3.0, 1.55, -6.0));
      this.smoothCamLook.copy(f.pos).add(new THREE.Vector3(0, 0.95, 0.4));
    } else {
      this.smoothCamPos
        .copy(f.pos)
        .addScaledVector(f.right, this.laneX)
        .addScaledVector(f.tangent, -7.8)
        .add(new THREE.Vector3(0, 2.95, 0));
      this.smoothCamLook
        .copy(f.pos)
        .addScaledVector(f.right, this.laneX)
        .addScaledVector(f.tangent, 18)
        .add(new THREE.Vector3(0, 1.25, 0));
    }
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothCamLook);
  }

  public setDistance(meters: number): void {
    this.distanceM = THREE.MathUtils.clamp(meters, 0, TOTAL_ROAD_METERS);
    const limit = this.road.getOffRoadLimit(this.distanceM);
    this.laneX = THREE.MathUtils.clamp(this.laneX, -limit, limit);
    this.surfaceType = this.road.getSurfaceType(this.distanceM, this.laneX);
    this.zoneType = this.road.getZoneType(this.distanceM);
    this.hasSmoothGround = false;
    this.placeCarOnTerrain(this.playerRig, this.distanceM, this.laneX, 0, 0, 0, 0);
    if (this.playerRig) {
      const f = this.road.getFrame(this.distanceM);
      const carPos = this.playerRig.root.position;
      this.smoothCamPos.copy(carPos).addScaledVector(f.tangent, -7.8).add(new THREE.Vector3(0, 2.9, 0));
      this.smoothCamLook.copy(carPos).addScaledVector(f.tangent, 20).add(new THREE.Vector3(0, 1.25, 0));
    }
  }

  public setLaneX(laneX: number): void {
    const limit = this.road.getOffRoadLimit(this.distanceM);
    this.laneX = THREE.MathUtils.clamp(laneX, -limit, limit);
    this.surfaceType = this.road.getSurfaceType(this.distanceM, this.laneX);
    this.hasSmoothGround = false;
    this.placeCarOnTerrain(this.playerRig, this.distanceM, this.laneX, 0, 0, 0, 0);
  }

  private placeCarOnTerrain(
    rig: CarRig | null,
    s: number,
    laneX: number,
    yawExtra: number,
    pitchExtra: number,
    rollExtra: number,
    suspHeave: number,
    overrideTerrain?: { groundY: number; terrainPitch: number; terrainRoll: number }
  ): void {
    if (!rig) return;
    const f = this.road.getFrame(s);
    const groundY = overrideTerrain ? overrideTerrain.groundY : this.road.getTerrainHeight(s, laneX);
    rig.root.position.copy(f.pos).addScaledVector(f.right, laneX);
    rig.root.position.y = groundY;

    let terrainPitch: number;
    let terrainRoll: number;
    if (overrideTerrain) {
      terrainPitch = overrideTerrain.terrainPitch;
      terrainRoll = overrideTerrain.terrainRoll;
    } else {
      const hFront = this.road.getTerrainHeight(s + 2.0, laneX);
      const hBack = this.road.getTerrainHeight(s - 2.0, laneX);
      const hLeft = this.road.getTerrainHeight(s, laneX - 1.0);
      const hRight = this.road.getTerrainHeight(s, laneX + 1.0);
      terrainPitch = Math.atan2(hFront - hBack, 4.0) - Math.asin(THREE.MathUtils.clamp(f.slope, -0.8, 0.8));
      terrainRoll = Math.atan2(hLeft - hRight, 2.0);
    }

    this.tmpVecA.copy(rig.root.position).add(f.tangent);
    rig.root.lookAt(this.tmpVecA);
    rig.root.rotateY(yawExtra);

    rig.bodyGroup.position.y = suspHeave;
    rig.bodyGroup.rotation.x = pitchExtra - terrainPitch * 0.78;
    rig.bodyGroup.rotation.z = rollExtra + terrainRoll * 0.78;
  }

  public step(
    dt: number,
    input: WorldInput
  ): {
    finishedNow: boolean;
    fuelEmpty: boolean;
    trafficHitNow: boolean;
    solidHitLabel: string | null;
    cityCurbBlocked: boolean;
    pedestrianSafetyNow: boolean;
    coinsCollectedNow: number;
    surfaceType: SurfaceType;
    zoneType: ZoneType;
  } {
    this.animTime += dt;
    let finishedNow = false;
    let trafficHitNow = false;
    let solidHitLabel: string | null = null;
    let cityCurbBlocked = false;
    let pedestrianSafetyNow = false;
    let coinsCollectedNow = 0;

    if (this.hitCooldown > 0) this.hitCooldown = Math.max(0, this.hitCooldown - dt);
    if (this.curbToastCooldown > 0) this.curbToastCooldown = Math.max(0, this.curbToastCooldown - dt);
    if (this.pedCooldown > 0) this.pedCooldown = Math.max(0, this.pedCooldown - dt);
    if (this.cameraShake > 0) this.cameraShake = Math.max(0, this.cameraShake - dt * 3.5);

    const isSuv = this.currentCar.model === 'suv';
    this.surfaceType = this.road.getSurfaceType(this.distanceM, this.laneX);
    this.zoneType = this.road.getZoneType(this.distanceM);
    const isOffRoad = this.surfaceType === 'dirt' || this.surfaceType === 'grass';

    const surfaceSpeedMult =
      this.surfaceType === 'dirt'
        ? isSuv
          ? 0.94
          : 0.86
        : this.surfaceType === 'grass'
          ? isSuv
            ? 0.9
            : 0.76
          : 1.0;
    const maxSpeedMs = (this.currentCar.topSpeedKmh / 3.6) * surfaceSpeedMult;
    const maxReverseMs = -14;
    const canDrive = input.isPlaying && input.controlsOn && this.fuelPct > 0.05;

    if (input.isPlaying) {
      const f = this.road.getFrame(this.distanceM);
      const gradeForce = -f.slope * 9.8;
      const rollingDrag = this.surfaceType === 'grass' ? 5.2 : this.surfaceType === 'dirt' ? 3.5 : 2.1;

      if (canDrive && input.throttle) {
        if (input.gear === 'D') {
          const speedRatio = Math.max(0, this.speedMs / Math.max(1, maxSpeedMs));
          const torqueCurve = Math.max(0.22, 1.0 - speedRatio * 0.78);
          const surfaceAccelMult = this.surfaceType === 'grass' ? (isSuv ? 0.92 : 0.82) : 1.0;
          this.speedMs += (this.currentCar.accel * surfaceAccelMult * torqueCurve + gradeForce * 0.45) * dt;
        } else {
          this.speedMs -= (14.5 - gradeForce * 0.35) * dt;
          if (this.speedMs < maxReverseMs) this.speedMs = maxReverseMs;
        }
      } else if (!input.controlsOn || input.brake) {
        const brakeDecel = !input.controlsOn ? 22 : isOffRoad ? 26 : 31;
        if (Math.abs(this.speedMs) <= brakeDecel * dt) {
          this.speedMs = 0;
        } else {
          this.speedMs -= Math.sign(this.speedMs) * brakeDecel * dt;
        }
      } else {
        const totalDrag = rollingDrag + Math.abs(this.speedMs) * 0.052;
        this.speedMs += gradeForce * 0.72 * dt;
        if (Math.abs(this.speedMs) <= totalDrag * dt) {
          this.speedMs = 0;
        } else {
          this.speedMs -= Math.sign(this.speedMs) * totalDrag * dt;
        }
      }

      this.speedMs = THREE.MathUtils.clamp(this.speedMs, maxReverseMs, maxSpeedMs);

      const effectiveSteer = canDrive ? input.steer : 0;
      const absSpeed = Math.abs(this.speedMs);
      const speedFactor = THREE.MathUtils.clamp(absSpeed / 6.0, 0, 1);
      const highSpeedStability = THREE.MathUtils.lerp(1.0, 0.74, THREE.MathUtils.clamp(absSpeed / 45, 0, 1));
      const steerDir = this.speedMs >= -0.1 ? 1 : -1;
      const steerAuthority = isOffRoad ? 12.8 : 11.8;
      const targetLatVel = effectiveSteer * steerDir * steerAuthority * speedFactor * highSpeedStability;
      const gripLerp = isOffRoad ? 5.6 : 8.5;
      this.lateralVel = THREE.MathUtils.lerp(this.lateralVel, targetLatVel, Math.min(1, dt * gripLerp));

      // Advance proposed position
      const prevDist = this.distanceM;
      this.distanceM = THREE.MathUtils.clamp(this.distanceM + this.speedMs * dt, 0, TOTAL_ROAD_METERS);

      // Enforce off-road ONLY in village areas; block off-road in City/Town & Bridge barriers!
      const maxLat = this.road.getOffRoadLimit(this.distanceM);
      const proposedLat = this.laneX + this.lateralVel * dt;
      if (Math.abs(proposedLat) > maxLat) {
        const hitSide = Math.sign(proposedLat);
        this.laneX = hitSide * maxLat;
        const impactLat = Math.abs(this.lateralVel);
        this.lateralVel = -hitSide * Math.min(3.5, impactLat * 0.35);
        if (Math.abs(this.speedMs) > 4.5 && impactLat > 1.2) {
          this.speedMs *= 0.86;
          this.cameraShake = Math.max(this.cameraShake, 0.28);
          if (this.road.isCityZone(this.distanceM) && this.curbToastCooldown <= 0) {
            cityCurbBlocked = true;
            this.curbToastCooldown = 2.6;
          } else if (this.road.isBridge(this.distanceM) && this.hitCooldown <= 0) {
            solidHitLabel = 'Bridge Barrier';
            this.hitCooldown = 0.55;
          }
        }
      } else {
        this.laneX = proposedLat;
      }

      // SOLID STATIC WORLD COLLIDER PHYSICS (buildings, trees, poles, walls, signs, crystals)
      if (this.scenery && this.playerRig) {
        const carHalfS = this.playerRig.halfLength;
        const carHalfLat = this.playerRig.halfWidth;
        const centerBin = getColliderBinIndex(this.distanceM);

        for (let b = centerBin - 1; b <= centerBin + 1; b++) {
          const list = this.scenery.colliderBins.get(b);
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const col = list[i];
            const dS = this.distanceM - col.s;
            const dLat = this.laneX - col.lat;
            const minS = carHalfS + col.halfS;
            const minLat = carHalfLat + col.halfLat;

            if (Math.abs(dS) < minS && Math.abs(dLat) < minLat) {
              const penS = minS - Math.abs(dS);
              const penLat = minLat - Math.abs(dLat);

              if (penS < penLat) {
                // Head-on or rear impact: push cleanly outside & stop/rebound realistically
                const pushS = dS >= 0 ? 1 : -1;
                this.distanceM = THREE.MathUtils.clamp(col.s + pushS * (minS + 0.04), 0, TOTAL_ROAD_METERS);
                const impactSpeed = Math.abs(this.speedMs);
                if (impactSpeed > 5.5) {
                  this.speedMs = pushS * Math.min(3.8, impactSpeed * 0.22);
                  this.suspVelY += 1.35;
                  this.cameraShake = Math.max(this.cameraShake, Math.min(0.65, impactSpeed / 28));
                  if (this.hitCooldown <= 0) {
                    solidHitLabel = col.label;
                    this.hitCooldown = 0.55;
                  }
                } else {
                  this.speedMs = 0;
                }
              } else {
                // Side impact: push cleanly out laterally & scrub speed
                const pushLat = dLat >= 0 ? 1 : -1;
                this.laneX = THREE.MathUtils.clamp(col.lat + pushLat * (minLat + 0.04), -maxLat, maxLat);
                this.lateralVel = pushLat * Math.min(2.8, Math.abs(this.lateralVel) * 0.35);
                if (Math.abs(this.speedMs) > 3.5) {
                  this.speedMs *= 0.68;
                  this.cameraShake = Math.max(this.cameraShake, 0.34);
                  if (this.hitCooldown <= 0) {
                    solidHitLabel = col.label;
                    this.hitCooldown = 0.55;
                  }
                }
              }
            }
          }
        }
      }

      if (prevDist < TOTAL_ROAD_METERS && this.distanceM >= TOTAL_ROAD_METERS) {
        finishedNow = true;
      }

      const targetHeading = -effectiveSteer * (isOffRoad ? 0.24 : 0.17) * speedFactor;
      this.headingOffset = THREE.MathUtils.lerp(this.headingOffset, targetHeading, Math.min(1, dt * 8));

      // Realistic fuel consumption (slightly higher off-road)
      const speedKmh = absSpeed * 3.6;
      const offRoadFuelMult = isOffRoad ? 1.15 : 1.0;
      if (canDrive && input.throttle) {
        this.consumptionLph = THREE.MathUtils.lerp(
          this.consumptionLph,
          (7.5 + (speedKmh / 160) * 10.5) * offRoadFuelMult,
          dt * 4
        );
        const pctDrop = ((absSpeed * dt) / 48 + 0.075 * dt) * offRoadFuelMult;
        this.fuelPct = Math.max(0, this.fuelPct - pctDrop);
      } else if (input.controlsOn) {
        this.consumptionLph = THREE.MathUtils.lerp(this.consumptionLph, 0.8 + speedKmh * 0.015, dt * 4);
        this.fuelPct = Math.max(0, this.fuelPct - 0.01 * dt);
      } else {
        this.consumptionLph = THREE.MathUtils.lerp(this.consumptionLph, 0, dt * 6);
      }

      // True forward ground speed (prevents fake wheel spin when blocked against walls/obstacles)
      const dispSpeed = dt > 1e-4 ? (this.distanceM - prevDist) / dt : 0;
      const actualForwardSpeed = THREE.MathUtils.clamp(
        dispSpeed,
        -Math.abs(this.speedMs) - 0.25,
        Math.abs(this.speedMs) + 0.25
      );

      // 4-corner terrain sampling + independent wheel suspension & speed-locked wheel rotation
      const maxDroop = isSuv ? 0.105 : 0.075;
      const maxCompression = isSuv ? 0.13 : 0.095;
      const cosH = Math.cos(this.headingOffset);
      const sinH = Math.sin(this.headingOffset);
      const roadSlopeAngle = Math.asin(THREE.MathUtils.clamp(f.slope, -0.8, 0.8));

      let avgGroundY = this.road.getTerrainHeight(this.distanceM, this.laneX);
      let avgBump = this.road.getSurfaceBump(this.distanceM, this.laneX) * Math.min(1, absSpeed / 6.0);
      let rawTerrainPitch = 0;
      let rawTerrainRoll = 0;
      const wheelGroundSamples: number[] = [];

      if (this.playerRig && this.playerRig.wheels.length >= 4) {
        let sumGround = 0;
        let sumBump = 0;
        let frontSum = 0;
        let frontCnt = 0;
        let rearSum = 0;
        let rearCnt = 0;
        let leftSum = 0;
        let leftCnt = 0;
        let rightSum = 0;
        let rightCnt = 0;

        for (let i = 0; i < this.playerRig.wheels.length; i++) {
          const w = this.playerRig.wheels[i];
          const wS = this.distanceM + w.localForward * cosH + w.localRight * sinH;
          const wLat = this.laneX + w.localRight * cosH - w.localForward * sinH;
          const wH = this.road.getTerrainHeight(wS, wLat);
          const wBump = this.road.getSurfaceBump(wS, wLat) * Math.min(1, absSpeed / 6.0);
          const wTotal = wH + wBump;
          wheelGroundSamples.push(wTotal);
          sumGround += wH;
          sumBump += wBump;
          if (w.isFront) {
            frontSum += wTotal;
            frontCnt++;
          } else {
            rearSum += wTotal;
            rearCnt++;
          }
          if (w.isLeft) {
            leftSum += wTotal;
            leftCnt++;
          } else {
            rightSum += wTotal;
            rightCnt++;
          }
        }

        const nW = this.playerRig.wheels.length;
        avgGroundY = sumGround / nW;
        avgBump = sumBump / nW;
        if (frontCnt > 0 && rearCnt > 0) {
          rawTerrainPitch = Math.atan2(frontSum / frontCnt - rearSum / rearCnt, this.playerRig.wheelbase) - roadSlopeAngle;
        }
        if (leftCnt > 0 && rightCnt > 0) {
          rawTerrainRoll = Math.atan2(leftSum / leftCnt - rightSum / rightCnt, this.playerRig.trackWidth);
        }
      }

      if (!this.hasSmoothGround) {
        this.smoothGroundY = avgGroundY;
        this.smoothTerrainPitch = rawTerrainPitch;
        this.smoothTerrainRoll = rawTerrainRoll;
        this.hasSmoothGround = true;
      } else {
        this.smoothGroundY = THREE.MathUtils.lerp(this.smoothGroundY, avgGroundY, Math.min(1, dt * 14));
        this.smoothTerrainPitch = THREE.MathUtils.lerp(
          this.smoothTerrainPitch,
          THREE.MathUtils.clamp(rawTerrainPitch, -0.32, 0.32),
          Math.min(1, dt * 10)
        );
        this.smoothTerrainRoll = THREE.MathUtils.lerp(
          this.smoothTerrainRoll,
          THREE.MathUtils.clamp(rawTerrainRoll, -0.28, 0.28),
          Math.min(1, dt * 10)
        );
      }

      // Spring-damper chassis suspension physics
      const springK = isOffRoad ? (isSuv ? 38 : 44) : 56;
      const damperC = isOffRoad ? (isSuv ? 7.2 : 8.2) : 10.2;
      const suspAccel = (avgBump - this.suspY) * springK - this.suspVelY * damperC;
      this.suspVelY += suspAccel * dt;
      this.suspY = THREE.MathUtils.clamp(this.suspY + this.suspVelY * dt, -0.11, 0.12);

      const targetPitch =
        (canDrive && input.throttle ? (input.gear === 'D' ? 0.028 : -0.022) : input.brake ? -0.038 : 0) +
        this.suspVelY * 0.045;
      const targetRoll = effectiveSteer * (isOffRoad ? 0.072 : 0.052) * speedFactor;
      this.carPitch = THREE.MathUtils.lerp(this.carPitch, targetPitch, Math.min(1, dt * 8));
      this.carRoll = THREE.MathUtils.lerp(this.carRoll, targetRoll, Math.min(1, dt * 8));

      // Per-wheel realistic rotation (omega = v / r), Ackermann steering, and independent suspension travel
      if (this.playerRig) {
        const maxSteerRad = THREE.MathUtils.lerp(0.42, 0.24, THREE.MathUtils.clamp(absSpeed / 44, 0, 1));
        const wheelK = isOffRoad ? 115 : 155;
        const wheelC = isOffRoad ? 15.5 : 19.5;
        const spinDamp = isOffRoad ? 12.0 : 20.0;

        for (let i = 0; i < this.playerRig.wheels.length; i++) {
          const w = this.playerRig.wheels[i];

          // 1. Speed-locked angular velocity (v / r) with subtle turn differential & damped off-road traction
          let targetOmega = Math.abs(actualForwardSpeed) < 0.06 ? 0 : actualForwardSpeed / w.radius;
          if (Math.abs(targetOmega) > 0.01) {
            // Subtle outer/inner differential in corners
            const diffFactor = 1.0 + (w.isLeft ? 1 : -1) * effectiveSteer * 0.055 * speedFactor;
            targetOmega *= diffFactor;

            // Natural, restrained traction slip on dirt/mud/grass under low-speed acceleration
            if (isOffRoad && canDrive && input.throttle && Math.abs(actualForwardSpeed) > 0.35) {
              const lowSpeedSlip = (1.0 - Math.min(1, absSpeed / 22)) * (isSuv ? 0.06 : 0.10);
              targetOmega *= 1.0 + lowSpeedSlip;
            } else if ((!input.controlsOn || input.brake) && absSpeed > 0.4) {
              // Controlled ABS-style braking damping
              targetOmega *= 0.88;
            }
          }

          w.angularVel = THREE.MathUtils.lerp(w.angularVel, targetOmega, Math.min(1, dt * spinDamp));
          if (Math.abs(w.angularVel) < 0.02 && Math.abs(targetOmega) < 0.02) {
            w.angularVel = 0;
          }
          w.spinAngle += w.angularVel * dt;
          w.spinGroup.rotation.x = -w.spinAngle;

          // 2. Front wheel Ackermann steering applied strictly to hubGroup Y (zero gimbal wobble!)
          if (w.isFront) {
            const isInner =
              (effectiveSteer > 0 && !w.isLeft) || (effectiveSteer < 0 && w.isLeft);
            const ackermannScale = Math.abs(effectiveSteer) > 0.05 ? (isInner ? 1.08 : 0.92) : 1.0;
            const targetSteer = -effectiveSteer * maxSteerRad * ackermannScale;
            w.steerAngle = THREE.MathUtils.lerp(w.steerAngle, targetSteer, Math.min(1, dt * 13));
            w.hubGroup.rotation.y = w.steerAngle;
          }

          // 3. Independent vertical suspension travel keeping tire planted on uneven terrain & connected to arch
          if (i < wheelGroundSamples.length) {
            const groundDelta = wheelGroundSamples[i] - (this.smoothGroundY + avgBump);
            const chassisCornerOffset =
              this.suspY -
              w.localForward * Math.sin(this.carPitch) +
              w.localRight * Math.sin(this.carRoll);
            const targetOffset = THREE.MathUtils.clamp(
              groundDelta - chassisCornerOffset,
              -maxDroop,
              maxCompression
            );
            const wAccel = (targetOffset - w.suspOffset) * wheelK - w.suspVel * wheelC;
            w.suspVel += wAccel * dt;
            w.suspOffset = THREE.MathUtils.clamp(
              w.suspOffset + w.suspVel * dt,
              -maxDroop,
              maxCompression
            );
            w.hubGroup.position.set(w.basePos.x, w.basePos.y + w.suspOffset, w.basePos.z);
          }
        }

        const brakingGlow = !input.controlsOn || input.brake ? 5.2 : 2.2;
        for (const tm of this.playerRig.tailMaterials) {
          tm.emissiveIntensity = brakingGlow;
        }
      }

      this.placeCarOnTerrain(
        this.playerRig,
        this.distanceM,
        this.laneX,
        this.headingOffset,
        this.carPitch,
        this.carRoll,
        this.suspY,
        {
          groundY: this.smoothGroundY,
          terrainPitch: this.smoothTerrainPitch,
          terrainRoll: this.smoothTerrainRoll,
        }
      );

      // Emit rear-tire dust clouds ONLY when driving off-road in village areas
      if (isOffRoad && absSpeed > 3.2 && this.playerRig) {
        this.dustEmitTimer += dt;
        const emitInterval = Math.max(0.035, 0.12 - absSpeed * 0.0025);
        if (this.dustEmitTimer >= emitInterval) {
          this.dustEmitTimer = 0;
          const carPos = this.playerRig.root.position;
          for (const side of [-0.92, 0.92]) {
            this.tmpVecC
              .copy(carPos)
              .addScaledVector(f.tangent, -1.55)
              .addScaledVector(f.right, side);
            this.spawnDustPuff(this.tmpVecC, this.surfaceType);
          }
        }
      }

      // PEDESTRIAN SAFETY & COLLISION DETECTION (cars NEVER clip through people or collect coins from them!)
      if (this.scenery && this.playerRig) {
        const px = this.playerRig.root.position.x;
        const pz = this.playerRig.root.position.z;
        for (const p of this.scenery.pedestrians) {
          if (Math.abs(p.baseS - this.distanceM) > 36) continue;
          const dx = px - p.worldX;
          const dz = pz - p.worldZ;
          const distSq = dx * dx + dz * dz;
          if (distSq < 6.0) {
            // Emergency pedestrian safety brake + push car safely away + pedestrian steps aside
            p.dodgeOffset = p.side * 1.8;
            p.dodgeTimer = 2.2;
            this.speedMs *= 0.22;
            if (Math.abs(this.speedMs) < 1.5) this.speedMs = 0;
            this.laneX = THREE.MathUtils.clamp(this.laneX - p.side * 0.65, -maxLat, maxLat);
            this.lateralVel = -p.side * 2.2;
            this.cameraShake = Math.max(this.cameraShake, 0.35);
            if (this.pedCooldown <= 0) {
              pedestrianSafetyNow = true;
              this.pedCooldown = 1.4;
            }
          }
        }

        // Gold Coin Collection Check (strictly from golden coin pickups only — never from pedestrians!)
        for (const c of this.scenery.coins) {
          if (c.collected) continue;
          const dx = c.worldX - px;
          const dz = c.worldZ - pz;
          if (dx * dx + dz * dz <= 7.2) {
            c.collected = true;
            c.mesh.visible = false;
            coinsCollectedNow++;
            this.spawnCoinBurst(c.worldX, c.worldY, c.worldZ);
          }
        }
      }

      // Update multiplayer friends driving together
      for (let i = 0; i < this.friendRigs.length; i++) {
        const fr = this.friendRigs[i];
        const delta = this.distanceM - fr.distanceM;
        const desiredSpeed = THREE.MathUtils.clamp(
          fr.opt.baseSpeed + delta * 0.25 + Math.sin(this.animTime * 0.7 + i * 2.1) * 3.5,
          12,
          44
        );
        fr.speedMs = THREE.MathUtils.lerp(fr.speedMs, desiredSpeed, dt * 1.8);
        fr.distanceM = Math.min(TOTAL_ROAD_METERS - 4, fr.distanceM + fr.speedMs * dt);

        if (Math.abs(fr.distanceM - this.distanceM) < 9 && Math.abs(fr.laneX - this.laneX) < 2.6) {
          fr.targetLaneX = this.laneX >= 0 ? -2.8 : 2.8;
        } else {
          fr.targetLaneX = fr.opt.laneOffset + Math.sin(this.animTime * 0.35 + i) * 0.55;
        }
        fr.laneX = THREE.MathUtils.lerp(fr.laneX, fr.targetLaneX, dt * 2.5);
        for (const w of fr.rig.wheels) {
          w.spinAngle += (fr.speedMs / w.radius) * dt;
          w.spinGroup.rotation.x = -w.spinAngle;
        }
        this.placeCarOnTerrain(fr.rig, fr.distanceM, fr.laneX, 0, 0, 0, 0);
      }

      // Update civilian highway traffic (sedans, SUVs & buses) with SOLID non-penetrating collisions!
      for (let i = 0; i < this.trafficAgents.length; i++) {
        const tr = this.trafficAgents[i];
        let effSpeed = tr.speedMs;

        for (let j = 0; j < this.trafficAgents.length; j++) {
          if (i === j) continue;
          const other = this.trafficAgents[j];
          if (other.direction !== tr.direction) continue;
          const ahead = (other.distanceM - tr.distanceM) * tr.direction;
          if (ahead > 0 && ahead < 16) {
            effSpeed = Math.min(effSpeed, other.speedMs * 0.92);
          }
        }
        for (const fr of this.friendRigs) {
          if (Math.abs(fr.laneX - tr.laneX) < 2.2) {
            const ahead = (fr.distanceM - tr.distanceM) * tr.direction;
            if (ahead > -8 && ahead < 14) {
              effSpeed = Math.min(effSpeed, Math.max(4, fr.speedMs * 0.65));
            }
          }
        }

        tr.distanceM += tr.direction * effSpeed * dt;

        if (tr.distanceM < this.distanceM - 85 || tr.distanceM < 15) {
          tr.distanceM = Math.min(TOTAL_ROAD_METERS - 35, this.distanceM + 260 + (i % 4) * 48);
        } else if (tr.distanceM > this.distanceM + 400 || tr.distanceM > TOTAL_ROAD_METERS - 20) {
          if (tr.direction === -1) {
            tr.distanceM = Math.min(TOTAL_ROAD_METERS - 35, this.distanceM + 290 + (i % 3) * 55);
          } else {
            tr.distanceM = Math.max(30, this.distanceM - 55);
          }
        }

        for (const w of tr.rig.wheels) {
          w.spinAngle += (effSpeed / w.radius) * dt;
          w.spinGroup.rotation.x = -w.spinAngle;
        }
        this.placeCarOnTerrain(
          tr.rig,
          tr.distanceM,
          tr.laneX,
          tr.direction === 1 ? 0 : Math.PI,
          0,
          0,
          0
        );

        // SOLID player-traffic collision resolution (runs EVERY tick so car never clips through traffic!)
        if (this.playerRig) {
          const dS = this.distanceM - tr.distanceM;
          const dX = this.laneX - tr.laneX;
          const minS = tr.rig.halfLength + this.playerRig.halfLength - 0.1;
          const minX = tr.rig.halfWidth + this.playerRig.halfWidth - 0.05;
          if (Math.abs(dS) < minS && Math.abs(dX) < minX) {
            const penS = minS - Math.abs(dS);
            const penX = minX - Math.abs(dX);
            if (penS < penX) {
              const pushS = dS >= 0 ? 1 : -1;
              this.distanceM = THREE.MathUtils.clamp(tr.distanceM + pushS * (minS + 0.08), 0, TOTAL_ROAD_METERS);
              const trafficSignedSpeed = tr.direction * effSpeed;
              this.speedMs = pushS < 0 ? Math.min(this.speedMs * 0.4, trafficSignedSpeed - 2.5) : Math.max(this.speedMs * 0.5, trafficSignedSpeed + 2.5);
            } else {
              const pushX = dX >= 0 ? 1 : -1;
              this.laneX = THREE.MathUtils.clamp(tr.laneX + pushX * (minX + 0.08), -maxLat, maxLat);
              this.lateralVel = pushX * 3.5;
              this.speedMs *= 0.72;
            }
            this.placeCarOnTerrain(
              this.playerRig,
              this.distanceM,
              this.laneX,
              this.headingOffset,
              this.carPitch,
              this.carRoll,
              this.suspY
            );
            if (this.hitCooldown <= 0) {
              this.cameraShake = Math.max(this.cameraShake, 0.48);
              this.hitCooldown = 0.65;
              trafficHitNow = true;
            }
          }
        }
      }

      // Position glowing blue road navigation chevrons ahead of player on the paved highway
      if (this.scenery) {
        const pulse = (this.animTime * 3.0) % 1;
        this.scenery.chevrons.forEach((ch, idx) => {
          const cs = Math.min(TOTAL_ROAD_METERS - 2, this.distanceM + 10 + idx * 5.2 + pulse * 3.5);
          const cf = this.road.getFrame(cs);
          const chevLat = THREE.MathUtils.clamp(this.laneX * 0.35, -ROAD_HALF_WIDTH + 1.5, ROAD_HALF_WIDTH - 1.5);
          ch.position.copy(cf.pos).addScaledVector(cf.right, chevLat);
          ch.position.y += 0.14;
          ch.lookAt(ch.position.clone().add(cf.tangent));
          ch.visible = this.distanceM < TOTAL_ROAD_METERS - 15;
        });
      }
    } else if (this.showroomActive) {
      // Interactive 3D Car Showroom gentle turntable presentation
      this.showroomAngle += dt * 0.42;
      this.placeCarOnTerrain(this.playerRig, 0, 0, this.showroomAngle, 0, 0, 0);
      if (this.scenery) {
        for (const ch of this.scenery.chevrons) ch.visible = false;
      }
    } else {
      // Home Screen showcase idle animation
      this.placeCarOnTerrain(this.playerRig, 0, 0, 0.22, 0, 0, 0);
      for (const fr of this.friendRigs) {
        this.placeCarOnTerrain(fr.rig, fr.distanceM, fr.laneX, 0, 0, 0, 0);
      }
      for (const tr of this.trafficAgents) {
        this.placeCarOnTerrain(tr.rig, tr.distanceM, tr.laneX, tr.direction === 1 ? 0 : Math.PI, 0, 0, 0);
      }
      if (this.scenery) {
        for (const ch of this.scenery.chevrons) ch.visible = false;
      }
    }

    this.updateVfx(dt);
    this.updateAtmosphere(dt, input.isPlaying);
    this.updateAmbientLife(dt, input.isPlaying);
    this.updateCamera(dt, input);

    return {
      finishedNow,
      fuelEmpty: this.fuelPct <= 0.05,
      trafficHitNow,
      solidHitLabel,
      cityCurbBlocked,
      pedestrianSafetyNow,
      coinsCollectedNow,
      surfaceType: this.surfaceType,
      zoneType: this.zoneType,
    };
  }

  private updateVfx(dt: number): void {
    for (const p of this.dustPool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(0.95);
      p.mesh.scale.setScalar(0.55 + t * 1.9);
      (p.mesh.material as THREE.MeshStandardMaterial).opacity = (1 - t) * 0.55;
    }

    for (const b of this.coinBursts) {
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.maxAge) {
        b.active = false;
        b.group.visible = false;
        continue;
      }
      const t = b.age / b.maxAge;
      b.ring.scale.setScalar(0.7 + t * 2.4);
      b.ring.rotation.y += dt * 7;
      (b.ring.material as THREE.MeshBasicMaterial).opacity = 1 - t;
      for (const sp of b.sparks) {
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.vel.y -= 9.5 * dt;
        sp.mesh.scale.setScalar(1 - t * 0.8);
        (sp.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
      }
    }
  }

  private updateAtmosphere(dt: number, isPlaying: boolean): void {
    // Deterministic, consistent brightness per selected location / background (never random!)
    const targetNight = this.showroomActive
      ? 0.0
      : isPlaying
        ? THREE.MathUtils.smoothstep(this.distanceM, HALF_ROAD_METERS - 140, HALF_ROAD_METERS + 200)
        : this.homeBg.nightMix;

    this.nightFactor = targetNight;

    const loc = this.currentLocation;
    this.tmpColA.set(isPlaying || this.showroomActive ? loc.dayZenith : this.homeBg.zenith);
    this.tmpColB.set(isPlaying || this.showroomActive ? loc.dayHorizon : this.homeBg.horizon);
    this.tmpColC.set(isPlaying || this.showroomActive ? loc.dayGround : this.homeBg.ground);

    this.skyUniforms.uZenith.value.copy(this.tmpColA).lerp(this.nightZenithCol, targetNight);
    this.skyUniforms.uHorizon.value.copy(this.tmpColB).lerp(this.nightHorizonCol, targetNight);
    this.skyUniforms.uGround.value.copy(this.tmpColC).lerp(this.nightGroundCol, targetNight);
    this.skyUniforms.uNightMix.value = targetNight;

    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.86, 0.34, targetNight);

    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(this.skyUniforms.uHorizon.value);
    fog.density = THREE.MathUtils.lerp(0.0017, 0.0031, targetNight);

    this.hemiLight.intensity = THREE.MathUtils.lerp(1.44, 0.94, targetNight);
    this.hemiLight.color.copy(this.dayHemiSky).lerp(this.nightHemiSky, targetNight);
    this.hemiLight.groundColor.copy(this.dayHemiGround).lerp(this.nightHemiGround, targetNight);

    const baseSun = this.showroomActive ? 2.85 : isPlaying ? loc.sunIntensity + 0.15 : this.homeBg.sunIntensity + 0.15;
    this.sunLight.intensity = THREE.MathUtils.lerp(baseSun, 0.78, targetNight);
    this.sunLight.color.copy(this.daySunCol).lerp(this.nightSunCol, targetNight);

    const carPos = this.playerRig ? this.playerRig.root.position : this.tmpVecC.set(0, 0, 0);
    this.sunLight.position.set(carPos.x + 42, carPos.y + 68, carPos.z + 28);
    this.sunLight.target.position.copy(carPos);

    this.skyMesh.position.copy(this.camera.position);
    this.starsPoints.position.copy(this.camera.position);
    (this.starsPoints.material as THREE.PointsMaterial).opacity = THREE.MathUtils.smoothstep(
      targetNight,
      0.22,
      0.88
    );

    this.moonMesh.position.set(
      this.camera.position.x + 95,
      this.camera.position.y + 135,
      this.camera.position.z - 390
    );
    (this.moonMesh.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.smoothstep(
      targetNight,
      0.2,
      0.85
    );

    this.weatherPoints.position.set(
      this.camera.position.x,
      this.camera.position.y - 8 + Math.sin(this.animTime * 0.5) * 0.4,
      this.camera.position.z - 22
    );
    this.weatherPoints.rotation.y += dt * 0.04;

    if (this.scenery) {
      this.scenery.waterUniforms.uTime.value = this.animTime;
      this.scenery.waterUniforms.uNight.value = targetNight;
      for (const m of this.scenery.nightGlowMaterials) {
        m.emissiveIntensity = THREE.MathUtils.lerp(0.32, 2.5, targetNight);
      }
    }

    const coneOpacity = THREE.MathUtils.lerp(0.0, 0.16, targetNight);
    if (this.playerRig) {
      const f = this.road.getFrame(this.distanceM);
      this.headLightSpot.position
        .copy(this.playerRig.root.position)
        .addScaledVector(f.tangent, 2.2);
      this.headLightSpot.position.y += 1.1;
      this.headLightTarget.position
        .copy(this.playerRig.root.position)
        .addScaledVector(f.tangent, 34);
      this.headLightTarget.position.y += 0.2;
      this.headLightSpot.intensity = THREE.MathUtils.lerp(0, 125, targetNight);

      for (const c of this.playerRig.headlightCones) {
        (c.material as THREE.MeshBasicMaterial).opacity = coneOpacity;
      }
    }
    for (const fr of this.friendRigs) {
      for (const c of fr.rig.headlightCones) {
        (c.material as THREE.MeshBasicMaterial).opacity = coneOpacity * 0.85;
      }
    }
    for (const tr of this.trafficAgents) {
      for (const c of tr.rig.headlightCones) {
        (c.material as THREE.MeshBasicMaterial).opacity = coneOpacity * 0.78;
      }
    }
  }

  private updateAmbientLife(dt: number, isPlaying: boolean): void {
    if (this.helicopterObj) {
      const f = this.road.getFrame(isPlaying ? Math.min(TOTAL_ROAD_METERS, this.distanceM + 58) : 58);
      const orbitX = Math.sin(this.animTime * 0.42) * 26 + 14;
      const orbitZ = Math.cos(this.animTime * 0.42) * 18;
      this.helicopterObj.position.set(
        f.pos.x + orbitX,
        f.pos.y + 22 + Math.sin(this.animTime * 1.1) * 1.5,
        f.pos.z + orbitZ
      );
      this.helicopterObj.rotation.y = this.animTime * 0.42 + Math.PI / 2;
      if (this.heliRotor) {
        this.heliRotor.rotation.y += dt * 18;
      }
    }

    if (!this.scenery) return;
    for (const b of this.scenery.balloons) {
      b.mesh.position.y = b.baseY + Math.sin(this.animTime * 0.65 + b.phase) * 2.4;
      b.mesh.rotation.y += dt * 0.15;
    }

    for (const cl of this.scenery.clouds) {
      cl.mesh.position.x = cl.baseX + Math.sin(this.animTime * cl.speed + cl.phase) * 18;
    }

    for (const c of this.scenery.coins) {
      if (c.collected) continue;
      c.mesh.rotation.y = this.animTime * 2.6 + c.phase;
      c.mesh.position.y = c.baseY + Math.sin(this.animTime * 3.0 + c.phase) * 0.16;
    }

    // Natural articulated 3D human walking animations on city sidewalks & village paths
    for (const p of this.scenery.pedestrians) {
      if (Math.abs(p.baseS - this.distanceM) > 190) continue;

      if (p.dodgeTimer > 0) {
        p.dodgeTimer = Math.max(0, p.dodgeTimer - dt);
        if (p.dodgeTimer <= 0) p.dodgeOffset = 0;
      }

      const walkAngle = this.animTime * 0.24 * p.speed + p.phase;
      const walkOffset = Math.sin(walkAngle) * p.walkRange;
      const walkDir = Math.cos(walkAngle) >= 0 ? 1 : -1;
      const ps = THREE.MathUtils.clamp(p.baseS + walkOffset, 10, TOTAL_ROAD_METERS - 20);
      const pf = this.road.getFrame(ps);
      const baseLat = p.isCitySidewalk
        ? p.side * (ROAD_HALF_WIDTH + 2.55)
        : p.followTrail
          ? this.road.getDirtTrailCenter(ps, p.side) + p.latOffset
          : p.side * (ROAD_HALF_WIDTH + 2.3);
      const lat = baseLat + p.dodgeOffset;

      const cycle = this.animTime * 5.0 * p.speed + p.phase;
      const groundY = this.road.getTerrainHeight(ps, lat);
      p.mesh.position.copy(pf.pos).addScaledVector(pf.right, lat);
      p.mesh.position.y = groundY + Math.abs(Math.sin(cycle)) * 0.045;
      p.worldX = p.mesh.position.x;
      p.worldZ = p.mesh.position.z;

      this.tmpVecA.copy(p.mesh.position).addScaledVector(pf.tangent, walkDir);
      p.mesh.lookAt(this.tmpVecA);

      const stride = Math.sin(cycle) * 0.52;
      const kneeL = Math.max(0, -Math.sin(cycle - 0.5)) * 0.58;
      const kneeR = Math.max(0, Math.sin(cycle - 0.5)) * 0.58;

      if (p.pelvis) p.pelvis.rotation.z = Math.sin(cycle) * 0.04;
      if (p.head) p.head.rotation.y = Math.sin(cycle * 0.5) * 0.12;
      if (p.leftLeg) p.leftLeg.rotation.x = stride;
      if (p.rightLeg) p.rightLeg.rotation.x = -stride;
      if (p.leftShin) p.leftShin.rotation.x = -kneeL;
      if (p.rightShin) p.rightShin.rotation.x = -kneeR;
      if (p.leftArm) p.leftArm.rotation.x = -stride * 0.65;
      if (p.rightArm) p.rightArm.rotation.x = stride * 0.65;
      if (p.leftForearm) p.leftForearm.rotation.x = 0.22 + Math.max(0, -stride) * 0.35;
      if (p.rightForearm) p.rightForearm.rotation.x = 0.22 + Math.max(0, stride) * 0.35;
    }
  }

  private updateCamera(dt: number, input: WorldInput): void {
    if (!this.playerRig) return;
    const carPos = this.playerRig.root.position;
    const f = this.road.getFrame(this.distanceM);

    const desiredPos = this.tmpVecA;
    const desiredLook = this.tmpVecB;
    let targetFov = 60;

    if (this.showroomActive) {
      // Dedicated low-angle 3D Car Showroom showcase camera
      desiredPos.set(carPos.x + 3.6, carPos.y + 1.65, carPos.z - 5.2);
      desiredLook.set(carPos.x, carPos.y + 0.72, carPos.z);
      targetFov = 48;
    } else if (!input.isPlaying) {
      const sway = Math.sin(this.animTime * 0.42) * 0.55;
      desiredPos.set(carPos.x + 2.45 + sway, carPos.y + 1.48, carPos.z - 6.1);
      desiredLook.set(carPos.x - 0.1, carPos.y + 1.05, carPos.z + 2.6);
      targetFov = 51;
    } else if (input.cameraMode === 'third') {
      const absSpeed = Math.abs(this.speedMs);
      const speedKick = Math.min(absSpeed * 0.045, 1.85);
      const lateralLag = -this.headingOffset * 3.8;
      desiredPos
        .copy(carPos)
        .addScaledVector(f.tangent, -(7.2 + speedKick))
        .addScaledVector(f.right, lateralLag);
      desiredPos.y += 2.85 + Math.max(0, -f.slope * 2.5);

      desiredLook
        .copy(carPos)
        .addScaledVector(f.tangent, 22)
        .addScaledVector(f.right, -this.headingOffset * 4.5);
      desiredLook.y += 1.25;

      targetFov = THREE.MathUtils.lerp(58, 67, THREE.MathUtils.clamp(absSpeed / 46, 0, 1));
    } else if (input.cameraMode === 'first') {
      desiredPos.copy(carPos).addScaledVector(f.tangent, 1.35);
      desiredPos.y += 1.62 + this.suspY * 0.5;
      desiredLook.copy(carPos).addScaledVector(f.tangent, 32);
      desiredLook.y += 1.35;
      targetFov = 64;
    } else {
      desiredPos.copy(carPos).addScaledVector(f.tangent, 7.6);
      desiredPos.y += 2.05;
      desiredLook.copy(carPos);
      desiredLook.y += 0.95;
      targetFov = 56;
    }

    const lerpRate = input.cameraMode === 'first' ? 18 : 8.2;
    this.smoothCamPos.lerp(desiredPos, Math.min(1, dt * lerpRate));
    this.smoothCamLook.lerp(desiredLook, Math.min(1, dt * (lerpRate + 2.5)));

    if (this.cameraShake > 0.01) {
      const shakeAmt = this.cameraShake * 0.22;
      this.camera.position.set(
        this.smoothCamPos.x + (Math.random() - 0.5) * shakeAmt,
        this.smoothCamPos.y + (Math.random() - 0.5) * shakeAmt,
        this.smoothCamPos.z
      );
    } else {
      this.camera.position.copy(this.smoothCamPos);
    }

    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 5));
      this.camera.updateProjectionMatrix();
    }
    this.camera.lookAt(this.smoothCamLook);
  }

  public getFriendRuntimeStates(): FriendRuntimeState[] {
    const w = this.renderer.domElement.clientWidth || window.innerWidth;
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    const proj = this.tmpVecC;

    return this.friendRigs.map((fr) => {
      const pos = fr.rig.root.position;
      proj.set(pos.x, pos.y + 2.35, pos.z).project(this.camera);
      const inFront = proj.z >= -1 && proj.z <= 1;
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;
      const distToPlayer = Math.abs(fr.distanceM - this.distanceM);
      return {
        id: fr.opt.id,
        name: fr.opt.name,
        isLeader: Boolean(fr.opt.isLeader),
        distanceM: fr.distanceM,
        laneX: fr.laneX,
        speedMs: fr.speedMs,
        worldX: pos.x,
        worldY: pos.y,
        worldZ: pos.z,
        screenX: sx,
        screenY: sy,
        visible: inFront && distToPlayer < 130 && sx > 30 && sx < w - 30 && sy > 40 && sy < h - 80,
      };
    });
  }

  public getPlayerPosition(): { x: number; y: number; z: number } {
    const p = this.playerRig?.root.position;
    return p ? { x: p.x, y: p.y, z: p.z } : { x: 0, y: 0, z: 0 };
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
