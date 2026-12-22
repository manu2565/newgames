import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getTrackData, type TrackData } from './track';
import { createProceduralTextures, type ProceduralTextures } from './textures';
import { buildCoastalCircuitScene, type SceneEnvironment } from './sceneBuilder';
import { createCarVisual, type CarVisual } from './carMesh';
import {
  createCarState,
  stepCarPhysics,
  resolveCarCollisions,
  computeRaceRanks,
  toDisplayKmh,
  toGearLabel,
  type CarInput,
  type CarState,
} from './physics';
import { BOT_ROSTER, computeBotInput } from './ai';
import { RaceAudio } from './audio';
import {
  TOTAL_LAPS,
  type CameraMode,
  type CarTelemetry,
  type GamePhase,
  type RoomPlayer,
} from './protocol';

export interface HudCarDot {
  id: string;
  x: number;
  z: number;
  color: string;
  isPlayer: boolean;
  isBot: boolean;
}

export interface ScreenLabel {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  screenX: number;
  screenY: number;
  visible: boolean;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  color: string;
  rank: number;
  isPlayer: boolean;
  isBot: boolean;
  lap: number;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export interface HudSnapshot {
  phase: GamePhase;
  countdownValue: number; // 3, 2, 1, 0 (GO), -1 (hidden)
  speedKmh: number;
  gear: string;
  nitro: number;
  boosting: boolean;
  drifting: boolean;
  rank: number;
  totalRacers: number;
  lap: number;
  totalLaps: number;
  elapsedMs: number;
  bestLapMs: number | null;
  cameraMode: CameraMode;
  muted: boolean;
  offTrack: boolean;
  dots: HudCarDot[];
  labels: ScreenLabel[];
  leaderboard: LeaderboardEntry[];
  playerFinished: boolean;
  playerFinishTimeMs: number | null;
  lapFlash: boolean;
}

interface RemoteCarVisual {
  id: string;
  name: string;
  color: string;
  visual: CarVisual;
  target: CarTelemetry;
  currX: number;
  currY: number;
  currZ: number;
  currHeading: number;
  wheelSpin: number;
  lap: number;
  progress: number;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

interface ParticleSlot {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  color: THREE.Color;
}

const PARTICLE_COUNT = 120;

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onTelemetryEmit: (telemetry: CarTelemetry) => void;
  onRequestTogglePause: () => void;
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class GameEngine {
  public readonly track: TrackData;
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: ProceduralTextures;
  private env: SceneEnvironment;
  private audio: RaceAudio;
  private isSoftwareGl: boolean;

  private playerCar: CarState;
  private playerVisual: CarVisual;
  private botCars: Array<{ state: CarState; visual: CarVisual; configIndex: number }> = [];
  private remoteCars = new Map<string, RemoteCarVisual>();

  private includeBots = true;
  private playerName = 'Driver';
  private playerColor = '#f59e0b';
  private phase: GamePhase = 'title';
  private cameraMode: CameraMode = 'chase';
  private countdownTimer = 0;
  private lastCountdownShown = -1;
  private raceElapsedMs = 0;
  private simTime = 0;
  private lapFlashTimer = 0;
  private trauma = 0;

  private keys = new Set<string>();
  private touchInput: Partial<CarInput> = {};

  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camInitialized = false;

  // Zero-GC reusable math objects
  private _vecA = new THREE.Vector3();
  private _vecB = new THREE.Vector3();
  private _dummy = new THREE.Object3D();

  // Zero-GC pooled particle system
  private particleMesh: THREE.InstancedMesh;
  private particles: ParticleSlot[] = [];
  private particleCursor = 0;

  private frameId = 0;
  private lastFrameMs = 0;
  private hudEmitAccum = 0;
  private netEmitAccum = 0;
  private disposed = false;

  private resizeObserver: ResizeObserver;
  private viewportW = 1280;
  private viewportH = 720;

  constructor(container: HTMLElement, callbacks: EngineCallbacks, initialColor: string, initialName: string) {
    this.container = container;
    this.callbacks = callbacks;
    this.playerColor = initialColor;
    this.playerName = initialName;
    this.track = getTrackData();
    this.audio = new RaceAudio();
    this.isSoftwareGl = detectSoftwareGl();

    const width = Math.max(320, container.clientWidth || window.innerWidth);
    const height = Math.max(240, container.clientHeight || window.innerHeight);
    this.viewportW = width;
    this.viewportH = height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.5, 2200);

    // Studio PBR environment reflection for clearcoat & metallic surfaces on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.62;
    pmrem.dispose();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.env = buildCoastalCircuitScene(this.scene, this.track, this.textures, this.isSoftwareGl);

    // Pooled instanced particle mesh
    const pGeo = new THREE.SphereGeometry(0.28, 6, 5);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, PARTICLE_COUNT);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particles.push({
        active: false,
        age: 0,
        maxAge: 0.6,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 0,
        color: new THREE.Color(0xffffff),
      });
      this._dummy.position.set(0, -100, 0);
      this._dummy.scale.setScalar(0.001);
      this._dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this._dummy.matrix);
      this.particleMesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.particleMesh);

    // Create Player & AI Bots on the starting grid
    this.playerCar = createCarState(this.track, {
      id: 'local-player',
      name: this.playerName,
      color: this.playerColor,
      slotIndex: 0,
      isPlayer: true,
      isBot: false,
    });
    this.playerVisual = createCarVisual(this.playerColor, this.textures.contactShadow);
    this.scene.add(this.playerVisual.root);

    this.rebuildBots(true);
    this.syncVisualsFromState();

    // Pre-warm shaders on real GPUs
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind input & resize listeners
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.lastFrameMs = performance.now();
    this.emitHud();
    this.scheduleNextFrame();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.clearInputs);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) this.clearInputs();
  };

  private clearInputs = (): void => {
    this.keys.clear();
    this.touchInput = {};
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }

    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }

    this.audio.unlock();

    if (code === 'KeyM' && !e.repeat) {
      this.toggleMute();
      return;
    }
    if (code === 'KeyC' && !e.repeat && (this.phase === 'playing' || this.phase === 'countdown')) {
      this.cycleCamera();
      return;
    }
    if ((code === 'KeyP' || code === 'Escape') && !e.repeat) {
      if (this.phase === 'playing' || this.phase === 'countdown' || this.phase === 'paused') {
        this.callbacks.onRequestTogglePause();
      }
      return;
    }
    this.keys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleResize(): void {
    const w = Math.max(320, this.container.clientWidth || window.innerWidth);
    const h = Math.max(240, this.container.clientHeight || window.innerHeight);
    if (w === this.viewportW && h === this.viewportH) return;
    this.viewportW = w;
    this.viewportH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private rebuildBots(show: boolean): void {
    for (const bot of this.botCars) {
      this.scene.remove(bot.visual.root);
    }
    this.botCars = [];
    this.includeBots = show;
    if (!show) return;

    BOT_ROSTER.forEach((entry, idx) => {
      const state = createCarState(this.track, {
        id: entry.id,
        name: entry.name,
        color: entry.color,
        slotIndex: idx + 1,
        isPlayer: false,
        isBot: true,
      });
      const visual = createCarVisual(entry.color, this.textures.contactShadow);
      this.scene.add(visual.root);
      this.botCars.push({ state, visual, configIndex: idx });
    });
  }

  public setProfile(name: string, color: string): void {
    this.playerName = name;
    this.playerColor = color;
    this.playerCar.name = name;
    this.playerCar.color = color;
    this.playerVisual.setColor(color);
  }

  public setTouchInput(partial: Partial<CarInput>): void {
    this.audio.unlock();
    this.touchInput = { ...this.touchInput, ...partial };
  }

  public toggleMute(): boolean {
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    this.emitHud();
    return next;
  }

  public cycleCamera(): CameraMode {
    const order: CameraMode[] = ['chase', 'hood', 'orbit'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    this.emitHud();
    return this.cameraMode;
  }

  public setPhase(phase: GamePhase): void {
    this.phase = phase;
    document.body.dataset.state = phase === 'countdown' ? 'playing' : phase;
    if (phase === 'paused' || phase === 'title' || phase === 'gameover') {
      this.clearInputs();
    }
    this.emitHud();
  }

  public startRace(options: { includeBots: boolean; skipCountdown?: boolean; slotIndex?: number }): void {
    this.audio.unlock();
    this.clearInputs();
    this.raceElapsedMs = 0;
    this.lapFlashTimer = 0;
    this.trauma = 0;

    const slot = options.slotIndex ?? 0;
    this.playerCar = createCarState(this.track, {
      id: 'local-player',
      name: this.playerName,
      color: this.playerColor,
      slotIndex: slot,
      isPlayer: true,
      isBot: false,
    });
    this.rebuildBots(options.includeBots);
    this.camInitialized = false;

    if (options.skipCountdown) {
      this.countdownTimer = 0;
      this.lastCountdownShown = -1;
      this.phase = 'playing';
      document.body.dataset.state = 'playing';
    } else {
      this.countdownTimer = 3.2;
      this.lastCountdownShown = 4;
      this.phase = 'countdown';
      document.body.dataset.state = 'playing';
    }
    this.syncVisualsFromState();
    this.emitHud();
  }

  public syncRoomPlayers(players: RoomPlayer[], myPlayerId: string | null): void {
    const activeIds = new Set<string>();
    for (const p of players) {
      if (p.id === myPlayerId) continue;
      activeIds.add(p.id);
      let remote = this.remoteCars.get(p.id);
      if (!remote) {
        const visual = createCarVisual(p.color, this.textures.contactShadow);
        this.scene.add(visual.root);
        remote = {
          id: p.id,
          name: p.name,
          color: p.color,
          visual,
          target: { ...p.telemetry },
          currX: p.telemetry.x,
          currY: p.telemetry.y,
          currZ: p.telemetry.z,
          currHeading: p.telemetry.heading,
          wheelSpin: 0,
          lap: p.telemetry.lap,
          progress: p.telemetry.progress,
          finished: p.telemetry.finished,
          finishTimeMs: p.telemetry.finishTimeMs,
          bestLapMs: p.telemetry.bestLapMs,
        };
        this.remoteCars.set(p.id, remote);
      } else {
        remote.name = p.name;
        remote.color = p.color;
        remote.visual.setColor(p.color);
      }
    }

    for (const [id, remote] of this.remoteCars) {
      if (!activeIds.has(id)) {
        this.scene.remove(remote.visual.root);
        this.remoteCars.delete(id);
      }
    }
  }

  public updateRemoteTelemetry(playerId: string, telemetry: CarTelemetry): void {
    const remote = this.remoteCars.get(playerId);
    if (!remote) return;
    remote.target = telemetry;
    remote.lap = telemetry.lap;
    remote.progress = telemetry.progress;
    remote.finished = telemetry.finished;
    remote.finishTimeMs = telemetry.finishTimeMs;
    remote.bestLapMs = telemetry.bestLapMs;
  }

  public clearRemotePlayers(): void {
    for (const remote of this.remoteCars.values()) {
      this.scene.remove(remote.visual.root);
    }
    this.remoteCars.clear();
  }

  public getPlayerTelemetry(): CarTelemetry {
    const c = this.playerCar;
    return {
      x: c.x,
      y: c.y,
      z: c.z,
      heading: c.heading,
      pitch: c.pitch,
      roll: c.roll,
      speed: c.speed,
      steerAngle: c.steerAngle,
      boosting: c.boosting,
      braking: c.braking,
      drifting: c.drifting,
      lap: c.lap,
      progress: c.progress,
      finished: c.finished,
      finishTimeMs: c.finishTimeMs,
      bestLapMs: c.bestLapMs,
    };
  }

  private readPlayerInput(): CarInput {
    return {
      throttle:
        this.keys.has('KeyW') || this.keys.has('ArrowUp') || Boolean(this.touchInput.throttle),
      brake:
        this.keys.has('KeyS') || this.keys.has('ArrowDown') || Boolean(this.touchInput.brake),
      left:
        this.keys.has('KeyA') || this.keys.has('ArrowLeft') || Boolean(this.touchInput.left),
      right:
        this.keys.has('KeyD') || this.keys.has('ArrowRight') || Boolean(this.touchInput.right),
      boost:
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        this.keys.has('KeyB') ||
        Boolean(this.touchInput.boost),
      drift: this.keys.has('Space') || Boolean(this.touchInput.drift),
    };
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    maxAge: number,
    colorHex: number
  ): void {
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_COUNT;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.scale = scale;
    slot.color.setHex(colorHex);
    this.particleMesh.setColorAt(this.particleCursor === 0 ? PARTICLE_COUNT - 1 : this.particleCursor - 1, slot.color);
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    if (this.phase !== 'paused') {
      this.simTime += dt;
    }

    let countdownState = -1;
    if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      const ceilVal = Math.max(0, Math.ceil(this.countdownTimer));
      if (ceilVal !== this.lastCountdownShown && ceilVal <= 3) {
        this.lastCountdownShown = ceilVal;
        if (ceilVal > 0) this.audio.playCountdownBeep(false);
      }
      countdownState = Math.max(1, ceilVal);
      if (this.countdownTimer <= 0) {
        this.phase = 'playing';
        this.audio.playCountdownBeep(true);
        countdownState = 0;
        this.emitHud();
      }
    } else if (this.phase === 'playing') {
      if (this.raceElapsedMs < 1400) countdownState = 0;
      this.raceElapsedMs += dt * 1000;
      if (this.lapFlashTimer > 0) this.lapFlashTimer = Math.max(0, this.lapFlashTimer - dt);

      const input = this.readPlayerInput();
      stepCarPhysics(this.playerCar, input, this.track, dt, this.raceElapsedMs);

      if (this.playerCar.justHitPad) {
        this.audio.playBoostPad();
        this.trauma = Math.min(1, this.trauma + 0.25);
      }
      if (this.playerCar.justHitWall) {
        this.audio.playCollision(this.playerCar.wallImpactStrength);
        this.trauma = Math.min(1, this.trauma + this.playerCar.wallImpactStrength * 0.55);
        for (let i = 0; i < 6; i++) {
          this.spawnParticle(
            this.playerCar.x,
            this.playerCar.y + 0.7,
            this.playerCar.z,
            (Math.random() - 0.5) * 14,
            3 + Math.random() * 6,
            (Math.random() - 0.5) * 14,
            0.55,
            0.38,
            0xfbbf24
          );
        }
      }
      if (this.playerCar.justFinishedLap && !this.playerCar.justFinishedRace) {
        this.lapFlashTimer = 1.6;
        this.audio.playLapChime();
      }
      if (this.playerCar.justFinishedRace) {
        this.audio.playFinishFanfare();
        this.phase = 'gameover';
        document.body.dataset.state = 'gameover';
        this.emitHud();
      }

      // Emit drift tire smoke & boost spark particles
      if (this.playerCar.drifting && Math.abs(this.playerCar.speed) > 12) {
        const backX = this.playerCar.x + Math.sin(this.playerCar.heading) * 1.9;
        const backZ = this.playerCar.z + Math.cos(this.playerCar.heading) * 1.9;
        this.spawnParticle(
          backX + (Math.random() - 0.5) * 1.4,
          this.playerCar.y + 0.25,
          backZ + (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.5) * 2.5,
          1.2 + Math.random() * 1.4,
          (Math.random() - 0.5) * 2.5,
          1.05,
          0.55,
          0xe2e8f0
        );
      }
      if (this.playerCar.boosting) {
        const backX = this.playerCar.x + Math.sin(this.playerCar.heading) * 2.4;
        const backZ = this.playerCar.z + Math.cos(this.playerCar.heading) * 2.4;
        this.spawnParticle(
          backX + (Math.random() - 0.5) * 0.6,
          this.playerCar.y + 0.45,
          backZ + (Math.random() - 0.5) * 0.6,
          (Math.random() - 0.5) * 3.0,
          0.6 + Math.random() * 1.2,
          (Math.random() - 0.5) * 3.0,
          0.5,
          0.26,
          0x38bdf8
        );
      }

      // Step AI bots
      for (const bot of this.botCars) {
        const cfg = BOT_ROSTER[bot.configIndex].config;
        const botInput = computeBotInput(bot.state, cfg, this.playerCar.progress, this.track);
        stepCarPhysics(bot.state, botInput, this.track, dt, this.raceElapsedMs);
      }

      const allLocalCars = [this.playerCar, ...this.botCars.map((b) => b.state)];
      const bump = resolveCarCollisions(allLocalCars);
      if (bump > 0.22) {
        this.audio.playCollision(bump * 0.8);
        this.trauma = Math.min(1, this.trauma + bump * 0.4);
      }
      computeRaceRanks(allLocalCars);

      this.audio.updateContinuous({
        active: true,
        speed: this.playerCar.speed,
        throttle: input.throttle,
        drifting: this.playerCar.drifting,
        boosting: this.playerCar.boosting,
      });

      // Emit telemetry to WebSocket server at ~20 Hz
      this.netEmitAccum += dt;
      if (this.netEmitAccum >= 0.05) {
        this.netEmitAccum = 0;
        this.callbacks.onTelemetryEmit(this.getPlayerTelemetry());
      }
    } else {
      this.audio.updateContinuous({
        active: false,
        speed: 0,
        throttle: false,
        drifting: false,
        boosting: false,
      });
    }

    // Smoothly interpolate remote multiplayer cars
    const lerpK = 1 - Math.exp(-12 * dt);
    for (const remote of this.remoteCars.values()) {
      remote.currX += (remote.target.x - remote.currX) * lerpK;
      remote.currY += (remote.target.y - remote.currY) * lerpK;
      remote.currZ += (remote.target.z - remote.currZ) * lerpK;
      let dH = remote.target.heading - remote.currHeading;
      while (dH > Math.PI) dH -= Math.PI * 2;
      while (dH < -Math.PI) dH += Math.PI * 2;
      remote.currHeading += dH * lerpK;
      remote.wheelSpin += (remote.target.speed * dt) / 0.36;

      remote.visual.root.position.set(remote.currX, remote.currY, remote.currZ);
      remote.visual.root.rotation.y = remote.currHeading;
      remote.visual.setState({
        wheelSpin: remote.wheelSpin,
        steerAngle: remote.target.steerAngle,
        boosting: remote.target.boosting,
        braking: remote.target.braking,
        pitch: remote.target.pitch,
        roll: remote.target.roll,
        time: this.simTime,
      });
    }

    // Update particles
    let dirtyParticles = false;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirtyParticles = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this._dummy.position.set(0, -100, 0);
        this._dummy.scale.setScalar(0.001);
        this._dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const lifeRatio = 1 - p.age / p.maxAge;
      this._dummy.position.set(p.x, p.y, p.z);
      this._dummy.scale.setScalar(p.scale * (0.4 + lifeRatio * 0.9));
      this._dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this._dummy.matrix);
    }
    if (dirtyParticles) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }

    this.syncVisualsFromState();
    this.env.updateDynamic(this.simTime, countdownState);
    this.updateCamera(dt);
    this.renderer.render(this.scene, this.camera);

    // Throttled HUD updates (~12 Hz)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.08) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }

    this.scheduleNextFrame();
  };

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync?.(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync?.(sync);
          this.frameId = window.setTimeout(this.tick, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private syncVisualsFromState(): void {
    const c = this.playerCar;
    this.playerVisual.root.position.set(c.x, c.y, c.z);
    this.playerVisual.root.rotation.y = c.heading;
    this.playerVisual.setState({
      wheelSpin: c.wheelSpin,
      steerAngle: c.steerAngle,
      boosting: c.boosting,
      braking: c.braking,
      pitch: c.pitch,
      roll: c.roll,
      time: this.simTime,
    });

    for (const bot of this.botCars) {
      const b = bot.state;
      bot.visual.root.position.set(b.x, b.y, b.z);
      bot.visual.root.rotation.y = b.heading;
      bot.visual.setState({
        wheelSpin: b.wheelSpin,
        steerAngle: b.steerAngle,
        boosting: b.boosting,
        braking: b.braking,
        pitch: b.pitch,
        roll: b.roll,
        time: this.simTime,
      });
    }
  }

  private updateCamera(dt: number): void {
    const c = this.playerCar;
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);

    if (this.phase === 'title') {
      // Cinematic low heroic orbit framing the grid supercars + full sunlit Start/Finish Gantry
      const angle = 0.28 + Math.sin(this.simTime * 0.28) * 0.22;
      const dist = 16.5;
      this._vecA.set(
        c.x + Math.sin(angle) * dist + 2.4,
        c.y + 4.4 + Math.sin(this.simTime * 0.4) * 0.28,
        c.z + Math.cos(angle) * dist
      );
      this._vecB.set(c.x + 1.8, c.y + 3.2, c.z - 6.0);
      if (!this.camInitialized) {
        this.camPos.copy(this._vecA);
        this.camLook.copy(this._vecB);
        this.camInitialized = true;
      } else {
        const k = 1 - Math.exp(-3.5 * dt);
        this.camPos.lerp(this._vecA, k);
        this.camLook.lerp(this._vecB, k);
      }
      this.camera.fov += (58 - this.camera.fov) * Math.min(1, dt * 4);
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      return;
    }

    if (this.cameraMode === 'hood') {
      this._vecA.set(c.x + fx * 0.55, c.y + 1.48, c.z + fz * 0.55);
      this._vecB.set(c.x + fx * 28, c.y + 1.2, c.z + fz * 28);
      this.camPos.copy(this._vecA);
      this.camLook.copy(this._vecB);
    } else if (this.cameraMode === 'orbit') {
      this._vecA.set(c.x - fx * 15.5, c.y + 9.2, c.z - fz * 15.5);
      this._vecB.set(c.x + fx * 10, c.y + 1.2, c.z + fz * 10);
      const k = 1 - Math.exp(-7 * dt);
      this.camPos.lerp(this._vecA, k);
      this.camLook.lerp(this._vecB, k);
    } else {
      // Dynamic chase camera with speed setback
      const speedRatio = Math.min(1, Math.abs(c.speed) / 56);
      const backDist = 8.4 + speedRatio * 1.4 + (c.boosting ? 1.1 : 0);
      const height = 3.55 + speedRatio * 0.35;
      this._vecA.set(c.x - fx * backDist, c.y + height, c.z - fz * backDist);
      this._vecB.set(c.x + fx * 12, c.y + 1.25, c.z + fz * 12);
      if (!this.camInitialized) {
        this.camPos.copy(this._vecA);
        this.camLook.copy(this._vecB);
        this.camInitialized = true;
      } else {
        const k = 1 - Math.exp(-9.5 * dt);
        this.camPos.lerp(this._vecA, k);
        this.camLook.lerp(this._vecB, k);
      }
    }

    // Decaying trauma shake
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const shake = this.trauma * this.trauma * 0.45;
    const sx = (Math.random() - 0.5) * shake;
    const sy = (Math.random() - 0.5) * shake;

    const targetFov = this.cameraMode === 'hood' ? 72 : 60 + Math.min(14, (Math.abs(c.speed) / 62) * 14) + (c.boosting ? 6 : 0);
    if (Math.abs(targetFov - this.camera.fov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z);
    this.camera.lookAt(this.camLook);
  }

  private emitHud(): void {
    const dots: HudCarDot[] = [
      {
        id: this.playerCar.id,
        x: this.playerCar.x,
        z: this.playerCar.z,
        color: this.playerColor,
        isPlayer: true,
        isBot: false,
      },
    ];

    const labels: ScreenLabel[] = [];
    const projectLabel = (id: string, name: string, color: string, isBot: boolean, x: number, y: number, z: number) => {
      const dist = Math.hypot(x - this.playerCar.x, z - this.playerCar.z);
      if (dist > 85) return;
      this._vecA.set(x, y + 2.55, z);
      this._vecA.project(this.camera);
      if (this._vecA.z >= -1 && this._vecA.z <= 1) {
        const sx = (this._vecA.x * 0.5 + 0.5) * this.viewportW;
        const sy = (-this._vecA.y * 0.5 + 0.5) * this.viewportH;
        if (sx >= 20 && sx <= this.viewportW - 20 && sy >= 20 && sy <= this.viewportH - 20) {
          labels.push({ id, name, color, isBot, screenX: sx, screenY: sy, visible: true });
        }
      }
    };

    const rawBoard: Array<Omit<LeaderboardEntry, 'rank'> & { progress: number }> = [
      {
        id: this.playerCar.id,
        name: this.playerName,
        color: this.playerColor,
        isPlayer: true,
        isBot: false,
        lap: this.playerCar.lap,
        finished: this.playerCar.finished,
        finishTimeMs: this.playerCar.finishTimeMs,
        bestLapMs: this.playerCar.bestLapMs,
        progress: this.playerCar.progress,
      },
    ];

    for (const bot of this.botCars) {
      const b = bot.state;
      dots.push({ id: b.id, x: b.x, z: b.z, color: b.color, isPlayer: false, isBot: true });
      if (this.phase === 'playing' || this.phase === 'countdown') {
        projectLabel(b.id, b.name, b.color, true, b.x, b.y, b.z);
      }
      rawBoard.push({
        id: b.id,
        name: b.name,
        color: b.color,
        isPlayer: false,
        isBot: true,
        lap: b.lap,
        finished: b.finished,
        finishTimeMs: b.finishTimeMs,
        bestLapMs: b.bestLapMs,
        progress: b.progress,
      });
    }

    for (const remote of this.remoteCars.values()) {
      dots.push({
        id: remote.id,
        x: remote.currX,
        z: remote.currZ,
        color: remote.color,
        isPlayer: false,
        isBot: false,
      });
      if (this.phase === 'playing' || this.phase === 'countdown') {
        projectLabel(remote.id, remote.name, remote.color, false, remote.currX, remote.currY, remote.currZ);
      }
      rawBoard.push({
        id: remote.id,
        name: remote.name,
        color: remote.color,
        isPlayer: false,
        isBot: false,
        lap: remote.lap,
        finished: remote.finished,
        finishTimeMs: remote.finishTimeMs,
        bestLapMs: remote.bestLapMs,
        progress: remote.progress,
      });
    }

    rawBoard.sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTimeMs ?? Infinity) - (b.finishTimeMs ?? Infinity);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });

    const leaderboard: LeaderboardEntry[] = rawBoard.map((item, idx) => ({
      id: item.id,
      name: item.name,
      color: item.color,
      rank: idx + 1,
      isPlayer: item.isPlayer,
      isBot: item.isBot,
      lap: item.lap,
      finished: item.finished,
      finishTimeMs: item.finishTimeMs,
      bestLapMs: item.bestLapMs,
    }));

    const playerRank = leaderboard.find((e) => e.isPlayer)?.rank ?? 1;

    this.callbacks.onHudUpdate({
      phase: this.phase,
      countdownValue:
        this.phase === 'countdown'
          ? Math.max(1, Math.ceil(this.countdownTimer))
          : this.phase === 'playing' && this.raceElapsedMs < 1100
            ? 0
            : -1,
      speedKmh: toDisplayKmh(this.playerCar.speed),
      gear: toGearLabel(this.playerCar.speed),
      nitro: Math.round(this.playerCar.nitro),
      boosting: this.playerCar.boosting,
      drifting: this.playerCar.drifting,
      rank: playerRank,
      totalRacers: leaderboard.length,
      lap: Math.min(TOTAL_LAPS, this.playerCar.lap),
      totalLaps: TOTAL_LAPS,
      elapsedMs: this.raceElapsedMs,
      bestLapMs: this.playerCar.bestLapMs,
      cameraMode: this.cameraMode,
      muted: this.audio.isMuted(),
      offTrack: this.playerCar.offTrack,
      dots,
      labels,
      leaderboard,
      playerFinished: this.playerCar.finished,
      playerFinishTimeMs: this.playerCar.finishTimeMs,
      lapFlash: this.lapFlashTimer > 0,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clearInputs);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.resizeObserver.disconnect();
    this.audio.dispose();
    this.env.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
