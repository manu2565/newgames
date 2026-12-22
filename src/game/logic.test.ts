import test from 'node:test';
import assert from 'node:assert/strict';
import { getTrackData, getGridSpawn, projectOntoTrack, buildMinimapProjection } from './track';
import {
  createCarState,
  stepCarPhysics,
  resolveCarCollisions,
  computeRaceRanks,
  toDisplayKmh,
  toGearLabel,
  type CarInput,
} from './physics';
import {
  sanitizeRoomCode,
  sanitizePlayerName,
  sanitizeCarColor,
  sanitizeTelemetry,
  createDefaultTelemetry,
  formatRaceTime,
  TOTAL_LAPS,
} from './protocol';

const IDLE_INPUT: CarInput = {
  throttle: false,
  brake: false,
  left: false,
  right: false,
  boost: false,
  drift: false,
};

test('track spline forms a valid closed coastal loop with boost pads', () => {
  const track = getTrackData();
  assert.ok(track.totalLength > 600, `Track should be over 600m long, got ${track.totalLength}`);
  assert.equal(track.samples.length, 320);
  assert.ok(track.boostPads.length >= 4);

  const first = track.samples[0].pos;
  const last = track.samples[track.samples.length - 1].pos;
  const gap = Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z);
  assert.ok(gap < 15, `Track loop should close tightly, gap=${gap}`);

  const spawn = getGridSpawn(track, 0);
  const proj = projectOntoTrack(track, spawn.x, spawn.z);
  assert.ok(Math.abs(proj.lateral) < track.roadWidth * 0.5, 'Spawn must be on road');

  const minimap = buildMinimapProjection(track, 140, 14);
  assert.ok(minimap.svgPath.startsWith('M '));
  assert.ok(minimap.svgPath.endsWith('Z'));
});

test('car accelerates, boosts, and stays contained inside guardrails', () => {
  const track = getTrackData();
  const car = createCarState(track, {
    id: 'p1',
    name: 'Driver',
    color: '#f59e0b',
    slotIndex: 0,
    isPlayer: true,
    isBot: false,
  });

  // Accelerate for 2 seconds down the straight launch zone
  for (let i = 0; i < 60; i++) {
    stepCarPhysics(car, { ...IDLE_INPUT, throttle: true }, track, 1 / 30, i * 33);
  }
  assert.ok(car.speed > 25, `Expected speed > 25 m/s after acceleration, got ${car.speed}`);
  assert.ok(toDisplayKmh(car.speed) > 100);
  assert.notEqual(toGearLabel(car.speed), 'N');

  // Nitro boost raises speed and drains nitro cleanly from unboosted cruise
  car.padBoostTimer = 0;
  car.nitro = 80;
  const nitroBefore = car.nitro;
  const speedBefore = 35;
  car.vx = -Math.sin(car.heading) * speedBefore;
  car.vz = -Math.cos(car.heading) * speedBefore;
  car.speed = speedBefore;
  for (let i = 0; i < 20; i++) {
    stepCarPhysics(
      car,
      { ...IDLE_INPUT, throttle: true, boost: true },
      track,
      1 / 30,
      2000 + i * 33
    );
  }
  assert.ok(car.nitro < nitroBefore, 'Boosting should drain nitro');
  assert.ok(car.speed > speedBefore + 15, `Boosting should increase speed substantially, got ${car.speed}`);

  // Steer hard into wall and confirm guardrail containment
  for (let i = 0; i < 120; i++) {
    stepCarPhysics(
      car,
      { ...IDLE_INPUT, throttle: true, right: true },
      track,
      1 / 30,
      4000 + i * 33
    );
  }
  const proj = projectOntoTrack(track, car.x, car.z);
  assert.ok(
    Math.abs(proj.lateral) <= track.guardrailOffset + 0.5,
    `Car escaped guardrail: lateral=${proj.lateral}`
  );
});

test('lap counter requires hitting all sequential checkpoints (anti-cheat)', () => {
  const track = getTrackData();
  const car = createCarState(track, {
    id: 'p1',
    name: 'Tester',
    color: '#0284c7',
    slotIndex: 0,
    isPlayer: true,
    isBot: false,
  });

  // Jump across finish line without checkpoints -> must NOT increment lap
  const startSample = track.samples[0];
  car.x = startSample.pos.x;
  car.z = startSample.pos.z;
  car.prevTrackT = 0.96;
  car.trackT = 0.96;
  stepCarPhysics(car, IDLE_INPUT, track, 1 / 60, 5000);
  assert.equal(car.lap, 1);

  // Hit all checkpoints in order, then cross start/finish line
  car.checkpointMask = (1 << track.checkpoints.length) - 1;
  car.trackT = 0.95;
  car.sampleIndex = Math.floor(0.95 * track.sampleCount);
  const finishSample = track.samples[2]; // t ~ 0.006
  car.x = finishSample.pos.x;
  car.z = finishSample.pos.z;
  stepCarPhysics(car, IDLE_INPUT, track, 1 / 60, 22000);
  assert.equal(car.lap, 2, 'Lap should advance to 2 after hitting all checkpoints');
  assert.equal(car.justFinishedLap, true);
  assert.equal(car.bestLapMs, 22000);

  // Finish final lap
  car.lap = TOTAL_LAPS;
  car.checkpointMask = (1 << track.checkpoints.length) - 1;
  car.trackT = 0.95;
  car.sampleIndex = Math.floor(0.95 * track.sampleCount);
  car.x = finishSample.pos.x;
  car.z = finishSample.pos.z;
  stepCarPhysics(car, IDLE_INPUT, track, 1 / 60, 65000);
  assert.equal(car.finished, true);
  assert.equal(car.justFinishedRace, true);
});

test('collisions push overlapping cars apart and rankings order finished first', () => {
  const track = getTrackData();
  const a = createCarState(track, { id: 'a', name: 'A', color: '#dc2626', slotIndex: 0, isPlayer: true, isBot: false });
  const b = createCarState(track, { id: 'b', name: 'B', color: '#059669', slotIndex: 1, isPlayer: false, isBot: true });
  b.x = a.x + 1.0;
  b.z = a.z;
  a.vx = 10;
  b.vx = -5;
  resolveCarCollisions([a, b]);
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) >= 2.0, 'Cars should separate after collision');

  a.progress = 1.8;
  b.finished = true;
  b.finishTimeMs = 58000;
  const ranked = computeRaceRanks([a, b]);
  assert.equal(ranked[0].id, 'b');
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].rank, 2);
});

test('protocol sanitizers clamp untrusted inputs safely', () => {
  assert.equal(sanitizeRoomCode(' apex 99! '), 'APEX99');
  assert.equal(sanitizeRoomCode(''), 'HORIZON');
  assert.equal(sanitizePlayerName('  <script>Racer</script>  '), 'scriptRacer/scri');
  assert.equal(sanitizeCarColor('#FFAA00'), '#ffaa00');
  assert.equal(sanitizeCarColor('not-a-color'), '#f59e0b');
  assert.equal(formatRaceTime(65432), '01:05.4');

  const fallback = createDefaultTelemetry(1, 2, 3, 0);
  const bad = sanitizeTelemetry({ x: 99999, speed: NaN, lap: 99 }, fallback);
  assert.equal(bad.x, 500);
  assert.equal(bad.speed, 0);
  assert.equal(bad.lap, TOTAL_LAPS + 1);
});
