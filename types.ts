export type GameScreen = 'title' | 'playing' | 'paused' | 'finished' | 'showroom';
export type CameraMode = 'third' | 'first' | 'front';
export type GearMode = 'D' | 'R';
export type VehicleModelType = 'supercar' | 'suv' | 'sedan' | 'bus';
export type SurfaceType = 'asphalt' | 'dirt' | 'grass' | 'bridge';
export type ZoneType = 'village' | 'city' | 'bridge';

export const COINS_PER_STAR = 10;
export const STARS_PER_LEVEL = 5;
export const BREAK_REMINDER_SECONDS = 900; // 15 minutes

export interface CarOption {
  id: string;
  name: string;
  model: 'supercar' | 'suv' | 'sedan';
  colorHex: number;
  swatch: string;
  colorName: string;
  topSpeedKmh: number;
  accel: number;
  offroadRating: number;
  cost: number;
}

export interface LocationOption {
  id: string;
  name: string;
  region: string;
  description: string;
  image: string;
  seed: number;
  curveAmp: number;
  hillAmp: number;
  dayZenith: string;
  dayHorizon: string;
  dayGround: string;
  sunIntensity: number;
}

export interface HomeBgOption {
  id: string;
  name: string;
  zenith: string;
  horizon: string;
  ground: string;
  sunIntensity: number;
  nightMix: number;
}

export interface FriendOption {
  id: string;
  name: string;
  carModel: 'supercar' | 'suv';
  colorHex: number;
  connected: boolean;
  pingMs: number;
  laneOffset: number;
  baseSpeed: number;
  isLeader?: boolean;
}

export interface PlayerProfile {
  name: string;
  level: number;
  coins: number;
  stars: number;
  selectedCarId: string;
  selectedLocationId: string;
  selectedBgId: string;
  ownedCarIds: string[];
  sfxEnabled: boolean;
  musicEnabled: boolean;
  quality: 'high' | 'medium';
}

export interface DriveTelemetry {
  screen: GameScreen;
  controlsOn: boolean;
  gear: GearMode;
  cameraMode: CameraMode;
  micOn: boolean;
  speedKmh: number;
  distanceM: number;
  laneX: number;
  totalDistanceM: number;
  remainingM: number;
  fuelPct: number;
  consumptionLph: number;
  elapsedSec: number;
  steerAngle: number; // -1 to 1
  nightFactor: number; // 0 = day, 1 = night
  surfaceType: SurfaceType;
  zoneType: ZoneType;
  connectedCount: number;
  totalSlots: number;
  pingMs: number;
  isBraking: boolean;
  isAccelerating: boolean;
  level: number;
  stars: number;
  runStars: number;
  coinsCollectedRun: number;
}

export interface FriendRuntimeState {
  id: string;
  name: string;
  isLeader: boolean;
  distanceM: number;
  laneX: number;
  speedMs: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  screenX: number;
  screenY: number;
  visible: boolean;
}

export interface GameHandle {
  state: {
    screen: string;
    score: number;
    lives: number;
    level: number;
    player: {
      x: number;
      y: number;
      z: number;
      distanceM: number;
      laneX: number;
      speedKmh: number;
      fuelPct: number;
      surfaceType: SurfaceType;
      zoneType: ZoneType;
      controlsOn: boolean;
      gear: GearMode;
      cameraMode: CameraMode;
      micOn: boolean;
    };
    coins: number;
    coinsCollectedRun: number;
    stars: number;
    friendsConnected: number;
    nightFactor: number;
    trafficCount: number;
    playTimeSec: number;
    breakReminderVisible: boolean;
    selectedCarId: string;
    selectedLocationId: string;
  };
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  startDriving(): void;
  setDistance(meters: number): void;
  setLaneX(laneX: number): void;
  toggleControls(force?: boolean): void;
  setCamera(mode: CameraMode): void;
  triggerBreakReminder(): void;
  openShowroom(): void;
  selectLocation(locationId: string): void;
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}

export const TOTAL_ROAD_METERS = 3000;
export const HALF_ROAD_METERS = 1500;
export const CITY_START_METERS = 1480;

export const CAR_OPTIONS: CarOption[] = [
  {
    id: 'crystal_gt_red',
    name: 'Crystal GT Crimson',
    model: 'supercar',
    colorHex: 0xdc141c,
    swatch: '#dc141c',
    colorName: 'Crimson Red',
    topSpeedKmh: 165,
    accel: 18,
    offroadRating: 72,
    cost: 0,
  },
  {
    id: 'everest_gt_blue',
    name: 'Everest GT Cobalt',
    model: 'supercar',
    colorHex: 0x1664e8,
    swatch: '#1664e8',
    colorName: 'Cobalt Blue',
    topSpeedKmh: 175,
    accel: 19.5,
    offroadRating: 74,
    cost: 0,
  },
  {
    id: 'mustang_gold',
    name: 'Mustang Solar GT',
    model: 'supercar',
    colorHex: 0xf0a818,
    swatch: '#f0a818',
    colorName: 'Solar Gold',
    topSpeedKmh: 182,
    accel: 20.5,
    offroadRating: 76,
    cost: 0,
  },
  {
    id: 'himalayan_suv',
    name: 'Sherpa 4x4 SUV',
    model: 'suv',
    colorHex: 0x158852,
    swatch: '#158852',
    colorName: 'Forest Emerald',
    topSpeedKmh: 148,
    accel: 16,
    offroadRating: 96,
    cost: 0,
  },
  {
    id: 'nepal_sedan_pearl',
    name: 'Valley Touring Sedan',
    model: 'sedan',
    colorHex: 0xe2e8f0,
    swatch: '#e2e8f0',
    colorName: 'Himalayan Pearl',
    topSpeedKmh: 158,
    accel: 17.5,
    offroadRating: 82,
    cost: 0,
  },
];

export const LOCATION_OPTIONS: LocationOption[] = [
  {
    id: 'himalayan_pass',
    name: 'Himalayan Pass',
    region: 'Annapurna Highway',
    description: 'Snow-capped peaks, village trails, river bridges & Nepalese town.',
    image: 'assets/textures/loc_himalayan_pass.png',
    seed: 1,
    curveAmp: 1.0,
    hillAmp: 1.0,
    dayZenith: '#0f56c6',
    dayHorizon: '#8ad4ff',
    dayGround: '#2b5836',
    sunIntensity: 2.55,
  },
  {
    id: 'kathmandu_valley',
    name: 'Kathmandu Valley',
    region: 'Bagmati Route',
    description: 'Ancient pagodas, terraced hills, bustling shops & glowing city streets.',
    image: 'assets/textures/loc_kathmandu_valley.png',
    seed: 2,
    curveAmp: 0.88,
    hillAmp: 0.82,
    dayZenith: '#1458b8',
    dayHorizon: '#9ad0f5',
    dayGround: '#325a36',
    sunIntensity: 2.5,
  },
  {
    id: 'pokhara_lakeside',
    name: 'Pokhara Lakeside',
    region: 'Phewa Vista',
    description: 'Scenic lakeside curves, Machhapuchhre ridges & serene river bridges.',
    image: 'assets/textures/loc_pokhara_lakeside.png',
    seed: 3,
    curveAmp: 1.15,
    hillAmp: 0.9,
    dayZenith: '#0c60c4',
    dayHorizon: '#8ee0fa',
    dayGround: '#245c42',
    sunIntensity: 2.6,
  },
  {
    id: 'mustang_trail',
    name: 'Mustang Trail',
    region: 'Upper Kali Gandaki',
    description: 'Dramatic mountain climbs, village dirt paths & crisp alpine skies.',
    image: 'assets/textures/loc_mustang_trail.png',
    seed: 4,
    curveAmp: 1.25,
    hillAmp: 1.25,
    dayZenith: '#134eb8',
    dayHorizon: '#a8d4f2',
    dayGround: '#4a5436',
    sunIntensity: 2.6,
  },
  {
    id: 'chitwan_bridge',
    name: 'Chitwan Bridge',
    region: 'Narayani Crossing',
    description: 'Lush green forests, sweeping river bridges & fast open straightaways.',
    image: 'assets/textures/loc_chitwan_bridge.png',
    seed: 5,
    curveAmp: 0.78,
    hillAmp: 0.62,
    dayZenith: '#1864bd',
    dayHorizon: '#98daf2',
    dayGround: '#265c30',
    sunIntensity: 2.5,
  },
  {
    id: 'nagarkot_ridge',
    name: 'Nagarkot Ridge',
    region: 'Sunrise Summit',
    description: 'High-altitude switchbacks overlooking panoramic snow-capped peaks.',
    image: 'assets/textures/loc_nagarkot_ridge.png',
    seed: 6,
    curveAmp: 1.22,
    hillAmp: 1.18,
    dayZenith: '#1a56b4',
    dayHorizon: '#b4d8f8',
    dayGround: '#2f5838',
    sunIntensity: 2.55,
  },
];

export const HOME_BG_OPTIONS: HomeBgOption[] = [
  {
    id: 'crystal_day',
    name: 'Crystal Alpine Day',
    zenith: '#0f56c6',
    horizon: '#8ad4ff',
    ground: '#2b5836',
    sunIntensity: 2.6,
    nightMix: 0.0,
  },
  {
    id: 'himalayan_sunset',
    name: 'Himalayan Golden Sunset',
    zenith: '#2c2564',
    horizon: '#f59256',
    ground: '#2a2224',
    sunIntensity: 2.1,
    nightMix: 0.35,
  },
  {
    id: 'kathmandu_night',
    name: 'Kathmandu City Night',
    zenith: '#070f28',
    horizon: '#1e3564',
    ground: '#0f1622',
    sunIntensity: 0.75,
    nightMix: 0.92,
  },
  {
    id: 'pokhara_dawn',
    name: 'Pokhara Misty Dawn',
    zenith: '#2160a8',
    horizon: '#ffd2a6',
    ground: '#2d523a',
    sunIntensity: 2.3,
    nightMix: 0.12,
  },
];

export const DEFAULT_FRIENDS: FriendOption[] = [
  {
    id: 'rohan_yt',
    name: 'RohanYT',
    carModel: 'suv',
    colorHex: 0x1e4096,
    connected: true,
    pingMs: 48,
    laneOffset: 2.5,
    baseSpeed: 24,
    isLeader: true,
  },
  {
    id: 'aarav_np',
    name: 'AaravNP',
    carModel: 'supercar',
    colorHex: 0x16a34a,
    connected: true,
    pingMs: 56,
    laneOffset: -2.6,
    baseSpeed: 21.5,
  },
  {
    id: 'kiran_3d',
    name: 'Kiran3D',
    carModel: 'suv',
    colorHex: 0xeab308,
    connected: false,
    pingMs: 62,
    laneOffset: 2.8,
    baseSpeed: 26,
  },
];

export const DEFAULT_PROFILE: PlayerProfile = {
  name: 'JayaYT',
  level: 1,
  coins: 5,
  stars: 0,
  selectedCarId: 'crystal_gt_red',
  selectedLocationId: 'himalayan_pass',
  selectedBgId: 'crystal_day',
  ownedCarIds: ['crystal_gt_red', 'everest_gt_blue', 'mustang_gold', 'himalayan_suv', 'nepal_sedan_pearl'],
  sfxEnabled: true,
  musicEnabled: true,
  quality: 'high',
};
