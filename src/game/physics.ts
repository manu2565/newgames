import { TOTAL_LAPS } from './protocol';
import { getGridSpawn, projectOntoTrack, type TrackData } from './track';

export interface CarInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  boost: boolean;
  drift: boolean;
}

export interface CarState {
  id: string;
  name: string;
  color: string;
  isPlayer: boolean;
  isBot: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  heading: number; // 0 = facing -Z
  pitch: number;
  roll: number;
  speed: number; // forward signed speed (m/s)
  steerAngle: number;
  nitro: number; // 0..100
  boosting: boolean;
  braking: boolean;
  drifting: boolean;
  offTrack: boolean;
  wheelSpin: number;
  hitCooldown: number;
  padBoostTimer: number;
  // Progression
  sampleIndex: number;
  trackT: number;
  prevTrackT: number;
  lap: number; // 1..TOTAL_LAPS
  checkpointMask: number; // bitmask of checkpoints hit this lap
  progress: number; // lap - 1 + trackT (with wrap-safe guard)
  lapStartMs: number;
  bestLapMs: number | null;
  finished: boolean;
  finishTimeMs: number | null;
  rank: number;
  // Events emitted during tick for audio / particles
  justHitWall: boolean;
  justHitPad: boolean;
  justFinishedLap: boolean;
  justFinishedRace: boolean;
  wallImpactStrength: number;
}

export const CAR_RADIUS = 1.65;
export const BASE_MAX_SPEED = 56; // ~202 km/h displayed scaled cleanly to 285 km/h
export const BOOST_MAX_SPEED = 78;
export const SPEED_DISPLAY_FACTOR = 4.1; // converts internal m/s to arcade km/h readout

export function createCarState(
  track: TrackData,
  opts: {
    id: string;
    name: string;
    color: string;
    slotIndex: number;
    isPlayer: boolean;
    isBot: boolean;
  }
): CarState {
  const spawn = getGridSpawn(track, opts.slotIndex);
  const proj = projectOntoTrack(track, spawn.x, spawn.z);
  return {
    id: opts.id,
    name: opts.name,
    color: opts.color,
    isPlayer: opts.isPlayer,
    isBot: opts.isBot,
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    vx: 0,
    vz: 0,
    heading: spawn.heading,
    pitch: 0,
    roll: 0,
    speed: 0,
    steerAngle: 0,
    nitro: 65,
    boosting: false,
    braking: false,
    drifting: false,
    offTrack: false,
    wheelSpin: 0,
    hitCooldown: 0,
    padBoostTimer: 0,
    sampleIndex: proj.sampleIndex,
    trackT: proj.t,
    prevTrackT: proj.t,
    lap: 1,
    checkpointMask: 0,
    progress: 0,
    lapStartMs: 0,
    bestLapMs: null,
    finished: false,
    finishTimeMs: null,
    rank: opts.slotIndex + 1,
    justHitWall: false,
    justHitPad: false,
    justFinishedLap: false,
    justFinishedRace: false,
    wallImpactStrength: 0,
  };
}

export function stepCarPhysics(
  car: CarState,
  input: CarInput,
  track: TrackData,
  dt: number,
  raceElapsedMs: number
): void {
  const safeDt = Math.min(Math.max(dt, 0), 0.05);
  car.justHitWall = false;
  car.justHitPad = false;
  car.justFinishedLap = false;
  car.justFinishedRace = false;
  car.wallImpactStrength = 0;

  if (car.hitCooldown > 0) car.hitCooldown = Math.max(0, car.hitCooldown - safeDt);
  if (car.padBoostTimer > 0) car.padBoostTimer = Math.max(0, car.padBoostTimer - safeDt);

  const forwardX = -Math.sin(car.heading);
  const forwardZ = -Math.cos(car.heading);
  const rightX = Math.cos(car.heading);
  const rightZ = -Math.sin(car.heading);

  // Decompose velocity into car-local forward and lateral components
  let vForward = car.vx * forwardX + car.vz * forwardZ;
  let vLateral = car.vx * rightX + car.vz * rightZ;

  // Determine off-track surface penalty
  const preProj = projectOntoTrack(track, car.x, car.z, car.sampleIndex);
  const halfRoad = track.roadWidth * 0.5 + 0.8;
  car.offTrack = Math.abs(preProj.lateral) > halfRoad;

  // Nitro boost logic
  const wantsBoost = (input.boost && car.nitro > 4) || car.padBoostTimer > 0;
  car.boosting = wantsBoost && !car.finished && (input.throttle || car.padBoostTimer > 0 || vForward > 8);
  if (input.boost && car.boosting && car.padBoostTimer <= 0) {
    car.nitro = Math.max(0, car.nitro - 28 * safeDt);
  } else if (!car.boosting) {
    const refillRate = car.drifting && Math.abs(vForward) > 12 ? 24 : 5.5;
    car.nitro = Math.min(100, car.nitro + refillRate * safeDt);
  }

  const maxSpeed = car.boosting
    ? BOOST_MAX_SPEED + (car.padBoostTimer > 0 ? 8 : 0)
    : car.offTrack
      ? BASE_MAX_SPEED * 0.72
      : BASE_MAX_SPEED;

  const accel = car.boosting ? 54 : 33;
  const brakeForce = 48;
  car.braking = false;

  if (input.throttle && !car.finished) {
    vForward += accel * safeDt;
  } else if (input.brake && !car.finished) {
    if (vForward > 2) {
      vForward -= brakeForce * safeDt;
      car.braking = true;
    } else {
      vForward -= 22 * safeDt;
    }
  } else {
    // Natural rolling drag + engine braking
    const drag = car.offTrack ? 2.4 : 0.75;
    vForward *= Math.exp(-drag * safeDt);
    if (Math.abs(vForward) < 0.08) vForward = 0;
  }

  // Clamp speed smoothly (don't hard-clip boost fadeout immediately)
  if (vForward > maxSpeed) {
    vForward += (maxSpeed - vForward) * Math.min(1, safeDt * 4.5);
  }
  if (vForward < -18) vForward = -18;

  // Steering & drift handling
  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  const steerTarget = steerInput * 0.55;
  car.steerAngle += (steerTarget - car.steerAngle) * Math.min(1, safeDt * 12);

  const speedFactor = Math.min(1, Math.abs(vForward) / 9);
  const reverseSign = vForward >= -0.5 ? 1 : -1;
  const canDrift = input.drift && Math.abs(vForward) > 15 && Math.abs(steerInput) > 0.1;
  car.drifting = canDrift || (Math.abs(vLateral) > 7.5 && Math.abs(vForward) > 14);

  const turnRate = (canDrift ? 2.55 : 2.05) * (1 - 0.24 * Math.min(1, Math.abs(vForward) / BASE_MAX_SPEED));
  car.heading += steerInput * turnRate * speedFactor * reverseSign * safeDt;

  // Recompute forward/right basis after turning
  const nForwardX = -Math.sin(car.heading);
  const nForwardZ = -Math.cos(car.heading);
  const nRightX = Math.cos(car.heading);
  const nRightZ = -Math.sin(car.heading);

  // Lateral grip: lower grip during handbrake drift lets the rear step out cinematically
  const lateralGrip = canDrift ? 2.1 : car.offTrack ? 5.2 : 8.5;
  vLateral *= Math.exp(-lateralGrip * safeDt);

  // Small drift energy nudge
  if (canDrift) {
    vLateral += steerInput * -6.5 * safeDt;
    vForward *= Math.exp(-0.22 * safeDt);
  }

  car.vx = nForwardX * vForward + nRightX * vLateral;
  car.vz = nForwardZ * vForward + nRightZ * vLateral;
  car.x += car.vx * safeDt;
  car.z += car.vz * safeDt;
  car.speed = vForward;
  car.wheelSpin += (vForward * safeDt) / 0.36;

  // Check boost pads
  for (const pad of track.boostPads) {
    const dx = car.x - pad.pos.x;
    const dz = car.z - pad.pos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq < 18 && car.padBoostTimer < 0.7) {
      car.padBoostTimer = 1.05;
      car.nitro = Math.min(100, car.nitro + 22);
      car.justHitPad = true;
    }
  }

  // Project back onto track for elevation, guardrail containment & lap checkpoints
  const proj = projectOntoTrack(track, car.x, car.z, car.sampleIndex);
  car.prevTrackT = car.trackT;
  car.sampleIndex = proj.sampleIndex;
  car.trackT = proj.t;

  // Smooth guardrail containment
  const maxLat = track.guardrailOffset - CAR_RADIUS;
  if (Math.abs(proj.lateral) > maxLat) {
    const sign = Math.sign(proj.lateral) || 1;
    const pushBack = Math.abs(proj.lateral) - maxLat;
    car.x -= proj.sample.right.x * sign * pushBack;
    car.z -= proj.sample.right.z * sign * pushBack;

    // Reflect outward normal velocity component softly
    const vn = car.vx * proj.sample.right.x * sign + car.vz * proj.sample.right.z * sign;
    if (vn > 0) {
      car.vx -= proj.sample.right.x * sign * vn * 1.28;
      car.vz -= proj.sample.right.z * sign * vn * 1.28;
      car.vx *= 0.86;
      car.vz *= 0.86;
      if (vn > 3.5 && car.hitCooldown <= 0) {
        car.justHitWall = true;
        car.wallImpactStrength = Math.min(1, vn / 22);
        car.hitCooldown = 0.25;
      }
    }
  }

  // Road elevation & chassis attitude (pitch follows slope, roll leans in turns)
  car.y += (proj.sample.pos.y - car.y) * Math.min(1, safeDt * 18);
  const slopeDot =
    proj.sample.tangent.y * (nForwardX * proj.sample.tangent.x + nForwardZ * proj.sample.tangent.z);
  const targetPitch = Math.asin(Math.max(-0.35, Math.min(0.35, slopeDot)));
  const targetRoll = -steerInput * Math.min(1, Math.abs(vForward) / 40) * (canDrift ? 0.085 : 0.045);
  car.pitch += (targetPitch - car.pitch) * Math.min(1, safeDt * 10);
  car.roll += (targetRoll - car.roll) * Math.min(1, safeDt * 10);

  // Checkpoint progression (anti-cheat: must pass 0.25 -> 0.50 -> 0.75 before start/finish counts)
  if (!car.finished) {
    track.checkpoints.forEach((cp, idx) => {
      if (crossedForward(car.prevTrackT, car.trackT, cp)) {
        car.checkpointMask |= 1 << idx;
      }
    });

    const allCheckpoints = (1 << track.checkpoints.length) - 1;
    // Detect start/finish crossing from high t (>0.82) to low t (<0.18)
    if (car.prevTrackT > 0.82 && car.trackT < 0.18 && (car.checkpointMask & allCheckpoints) === allCheckpoints) {
      const lapTime = Math.max(0, raceElapsedMs - car.lapStartMs);
      car.lapStartMs = raceElapsedMs;
      if (car.bestLapMs === null || lapTime < car.bestLapMs) {
        car.bestLapMs = lapTime;
      }
      car.checkpointMask = 0;
      car.justFinishedLap = true;

      if (car.lap >= TOTAL_LAPS) {
        car.finished = true;
        car.finishTimeMs = raceElapsedMs;
        car.justFinishedRace = true;
      } else {
        car.lap += 1;
      }
    }

    // Handle starting behind the finish line cleanly (t around 0.96..0.999 on lap 1 with 0 checkpoints)
    const adjustedT = car.checkpointMask === 0 && car.trackT > 0.85 ? car.trackT - 1 : car.trackT;
    car.progress = car.lap - 1 + adjustedT;
  } else {
    car.progress = TOTAL_LAPS + 0.5;
  }
}

function crossedForward(prevT: number, currT: number, targetT: number): boolean {
  if (Math.abs(currT - prevT) > 0.5) return false;
  return prevT < targetT && currT >= targetT;
}

export function resolveCarCollisions(cars: CarState[]): number {
  const minDist = CAR_RADIUS * 2.05;
  let maxImpact = 0;

  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.001 && dist < minDist) {
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = (minDist - dist) * 0.52;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const sepVel = rvx * nx + rvz * nz;
        if (sepVel < 0) {
          const impulse = -sepVel * 0.65;
          a.vx -= nx * impulse;
          a.vz -= nz * impulse;
          b.vx += nx * impulse;
          b.vz += nz * impulse;
          maxImpact = Math.max(maxImpact, Math.min(1, Math.abs(sepVel) / 18));
        }
      }
    }
  }
  return maxImpact;
}

export function computeRaceRanks(cars: CarState[]): CarState[] {
  const sorted = [...cars].sort((a, b) => {
    if (a.finished && b.finished) {
      return (a.finishTimeMs ?? Infinity) - (b.finishTimeMs ?? Infinity);
    }
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
  sorted.forEach((car, idx) => {
    car.rank = idx + 1;
  });
  return sorted;
}

export function toDisplayKmh(internalSpeed: number): number {
  return Math.round(Math.abs(internalSpeed) * SPEED_DISPLAY_FACTOR);
}

export function toGearLabel(internalSpeed: number): string {
  if (internalSpeed < -1.5) return 'R';
  const kmh = Math.abs(internalSpeed) * SPEED_DISPLAY_FACTOR;
  if (kmh < 2) return 'N';
  if (kmh < 45) return '1';
  if (kmh < 90) return '2';
  if (kmh < 135) return '3';
  if (kmh < 180) return '4';
  if (kmh < 225) return '5';
  return '6';
}
