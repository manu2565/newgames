export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TrackSample {
  s: number; // distance along track [0, totalLength)
  t: number; // normalized [0, 1)
  pos: Vec3;
  tangent: Vec3;
  right: Vec3;
  up: Vec3;
  curvature: number;
  width: number;
  isBridge: boolean;
}

export interface BoostPad {
  id: number;
  t: number;
  lateralOffset: number;
  length: number;
  width: number;
  pos: Vec3;
  tangent: Vec3;
  right: Vec3;
  heading: number;
}

export interface TrackData {
  samples: TrackSample[];
  sampleCount: number;
  totalLength: number;
  roadWidth: number;
  guardrailOffset: number;
  checkpoints: number[]; // normalized t values
  boostPads: BoostPad[];
}

export interface TrackProjection {
  sampleIndex: number;
  sample: TrackSample;
  lateral: number; // signed distance along right vector (+ right, - left)
  distanceSq: number;
  t: number;
  s: number;
}

const ROAD_WIDTH = 17.5;
const GUARDRAIL_OFFSET = 12.2;
const SAMPLE_COUNT = 320;

// Sweeping Mediterranean coastal canyon circuit (~1.25 km loop)
// Starts at (0, 2.2, 0) heading toward -Z with a tall sunlit gantry & sweeping coastal curve in view
const CONTROL_POINTS: Vec3[] = [
  { x: 0, y: 2.2, z: 24 },  // Start/Finish Gantry (dead straight facing -Z)
  { x: 0, y: 2.2, z: -38 }, // Long sunlit launch straight
  { x: 24, y: 3.8, z: -98 }, // Sweeping right entry
  { x: 76, y: 6.4, z: -126 }, // Climbing canyon crest
  { x: 132, y: 8.8, z: -110 }, // High cliffside vista
  { x: 166, y: 5.8, z: -58 }, // Fast downhill coastal curve
  { x: 170, y: 2.8, z: 12 }, // Oceanfront straight (bridge viaduct)
  { x: 146, y: 2.2, z: 78 }, // Wide sweeping hairpin entry
  { x: 96, y: 1.8, z: 118 }, // Coastal bay apex
  { x: 42, y: 3.8, z: 122 }, // Chicane exit climbing inland
  { x: 6, y: 4.8, z: 104 }, // Smooth sweep into final straight
  { x: 0, y: 2.2, z: 68 },  // Starting grid zone behind gantry (dead straight facing -Z)
];

function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, u: number): Vec3 {
  const u2 = u * u;
  const u3 = u2 * u;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * u +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * u +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * u +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * u2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * u3),
  };
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function evalRawCurve(uGlobal: number): Vec3 {
  const n = CONTROL_POINTS.length;
  const wrapped = ((uGlobal % 1) + 1) % 1;
  const scaled = wrapped * n;
  const i = Math.floor(scaled) % n;
  const u = scaled - Math.floor(scaled);
  const p0 = CONTROL_POINTS[(i - 1 + n) % n];
  const p1 = CONTROL_POINTS[i];
  const p2 = CONTROL_POINTS[(i + 1) % n];
  const p3 = CONTROL_POINTS[(i + 2) % n];
  return catmullRom(p0, p1, p2, p3, u);
}

let cachedTrack: TrackData | null = null;

export function getTrackData(): TrackData {
  if (cachedTrack) return cachedTrack;

  // Dense initial pass to arc-length parameterize the loop
  const denseCount = 1280;
  const densePoints: Vec3[] = [];
  const cumLen: number[] = [0];
  let totalLength = 0;

  for (let i = 0; i < denseCount; i++) {
    const p = evalRawCurve(i / denseCount);
    densePoints.push(p);
    if (i > 0) {
      const prev = densePoints[i - 1];
      totalLength += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      cumLen.push(totalLength);
    }
  }
  const last = densePoints[denseCount - 1];
  const first = densePoints[0];
  totalLength += Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z);

  const rawPositions: Vec3[] = [];
  let cursor = 0;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const targetS = (i / SAMPLE_COUNT) * totalLength;
    while (cursor < denseCount - 1 && cumLen[cursor + 1] < targetS) {
      cursor++;
    }
    const s0 = cumLen[cursor];
    const s1 = cursor < denseCount - 1 ? cumLen[cursor + 1] : totalLength;
    const p0 = densePoints[cursor];
    const p1 = densePoints[(cursor + 1) % denseCount];
    const alpha = s1 > s0 ? (targetS - s0) / (s1 - s0) : 0;
    rawPositions.push({
      x: p0.x + (p1.x - p0.x) * alpha,
      y: p0.y + (p1.y - p0.y) * alpha,
      z: p0.z + (p1.z - p0.z) * alpha,
    });
  }

  const worldUp: Vec3 = { x: 0, y: 1, z: 0 };
  const samples: TrackSample[] = [];

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const prev = rawPositions[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    const curr = rawPositions[i];
    const next = rawPositions[(i + 1) % SAMPLE_COUNT];

    const tangent = normalize3({
      x: next.x - prev.x,
      y: next.y - prev.y,
      z: next.z - prev.z,
    });
    const right = normalize3(cross3(tangent, worldUp));
    const up = normalize3(cross3(right, tangent));

    // Signed horizontal curvature for AI braking & chevron sign placement
    const d1x = curr.x - prev.x;
    const d1z = curr.z - prev.z;
    const d2x = next.x - curr.x;
    const d2z = next.z - curr.z;
    const len1 = Math.hypot(d1x, d1z) || 1;
    const len2 = Math.hypot(d2x, d2z) || 1;
    const crossY = (d1x * d2z - d1z * d2x) / (len1 * len2);
    const curvature = crossY;

    const t = i / SAMPLE_COUNT;
    const isBridge = t > 0.43 && t < 0.62;

    samples.push({
      s: t * totalLength,
      t,
      pos: curr,
      tangent,
      right,
      up,
      curvature,
      width: ROAD_WIDTH,
      isBridge,
    });
  }

  const boostDefs: Array<{ t: number; lateral: number }> = [
    { t: 0.11, lateral: 0 },
    { t: 0.28, lateral: -3.2 },
    { t: 0.47, lateral: 2.5 },
    { t: 0.56, lateral: -2.2 },
    { t: 0.77, lateral: 3.0 },
    { t: 0.94, lateral: 0 },
  ];

  const boostPads: BoostPad[] = boostDefs.map((def, idx) => {
    const sample = sampleTrackAtT(samples, def.t);
    const pos: Vec3 = {
      x: sample.pos.x + sample.right.x * def.lateral,
      y: sample.pos.y + 0.045,
      z: sample.pos.z + sample.right.z * def.lateral,
    };
    const heading = Math.atan2(-sample.tangent.x, -sample.tangent.z);
    return {
      id: idx,
      t: def.t,
      lateralOffset: def.lateral,
      length: 9.5,
      width: 4.2,
      pos,
      tangent: sample.tangent,
      right: sample.right,
      heading,
    };
  });

  cachedTrack = {
    samples,
    sampleCount: SAMPLE_COUNT,
    totalLength,
    roadWidth: ROAD_WIDTH,
    guardrailOffset: GUARDRAIL_OFFSET,
    checkpoints: [0.25, 0.5, 0.75],
    boostPads,
  };
  return cachedTrack;
}

export function sampleTrackAtT(samples: TrackSample[], t: number): TrackSample {
  const n = samples.length;
  const wrapped = ((t % 1) + 1) % 1;
  const idx = Math.floor(wrapped * n) % n;
  const nextIdx = (idx + 1) % n;
  const frac = wrapped * n - Math.floor(wrapped * n);
  const a = samples[idx];
  const b = samples[nextIdx];
  return {
    s: wrapped * (a.s / Math.max(a.t, 0.0001) || 0),
    t: wrapped,
    pos: {
      x: a.pos.x + (b.pos.x - a.pos.x) * frac,
      y: a.pos.y + (b.pos.y - a.pos.y) * frac,
      z: a.pos.z + (b.pos.z - a.pos.z) * frac,
    },
    tangent: normalize3({
      x: a.tangent.x + (b.tangent.x - a.tangent.x) * frac,
      y: a.tangent.y + (b.tangent.y - a.tangent.y) * frac,
      z: a.tangent.z + (b.tangent.z - a.tangent.z) * frac,
    }),
    right: normalize3({
      x: a.right.x + (b.right.x - a.right.x) * frac,
      y: a.right.y + (b.right.y - a.right.y) * frac,
      z: a.right.z + (b.right.z - a.right.z) * frac,
    }),
    up: normalize3({
      x: a.up.x + (b.up.x - a.up.x) * frac,
      y: a.up.y + (b.up.y - a.up.y) * frac,
      z: a.up.z + (b.up.z - a.up.z) * frac,
    }),
    curvature: a.curvature + (b.curvature - a.curvature) * frac,
    width: a.width,
    isBridge: a.isBridge,
  };
}

export function getGridSpawn(track: TrackData, slotIndex: number): {
  x: number;
  y: number;
  z: number;
  heading: number;
  t: number;
} {
  // Place cars staggered slightly behind the start/finish line (t = 0.992 .. 0.955)
  const row = Math.floor(slotIndex / 2);
  const side = slotIndex % 2 === 0 ? -1 : 1;
  const distBehind = 6 + row * 9.5;
  const t = (((-distBehind / track.totalLength) % 1) + 1) % 1;
  const sample = sampleTrackAtT(track.samples, t);
  const lateral = side * 3.2;
  return {
    x: sample.pos.x + sample.right.x * lateral,
    y: sample.pos.y,
    z: sample.pos.z + sample.right.z * lateral,
    heading: Math.atan2(-sample.tangent.x, -sample.tangent.z),
    t,
  };
}

export function projectOntoTrack(
  track: TrackData,
  x: number,
  z: number,
  hintIndex?: number
): TrackProjection {
  const samples = track.samples;
  const n = samples.length;
  let bestIdx = 0;
  let bestDistSq = Infinity;

  if (hintIndex !== undefined && hintIndex >= 0 && hintIndex < n) {
    const windowRadius = 22;
    for (let offset = -windowRadius; offset <= windowRadius; offset++) {
      const i = (hintIndex + offset + n) % n;
      const dx = x - samples[i].pos.x;
      const dz = z - samples[i].pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
  }

  // Full search fallback if far from hint
  if (bestDistSq > 45 * 45) {
    for (let i = 0; i < n; i++) {
      const dx = x - samples[i].pos.x;
      const dz = z - samples[i].pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
  }

  const sample = samples[bestIdx];
  const dx = x - sample.pos.x;
  const dz = z - sample.pos.z;
  const lateral = dx * sample.right.x + dz * sample.right.z;

  return {
    sampleIndex: bestIdx,
    sample,
    lateral,
    distanceSq: bestDistSq,
    t: sample.t,
    s: sample.s,
  };
}

export function getGroundHeightOutsideTrack(x: number, z: number): number {
  // Natural coastal island elevation around the circuit
  const distFromCenter = Math.hypot(x - 62, z - 4);
  const ridge = Math.sin(x * 0.025) * Math.cos(z * 0.022) * 3.8;
  const secondary = Math.sin((x + z) * 0.045) * 1.4;
  if (distFromCenter > 215) {
    const drop = Math.min(18, (distFromCenter - 215) * 0.24);
    return 0.6 + ridge * 0.5 - drop;
  }
  return 0.6 + ridge + secondary;
}

export function buildMinimapProjection(track: TrackData, size = 140, padding = 14) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const s of track.samples) {
    if (s.pos.x < minX) minX = s.pos.x;
    if (s.pos.x > maxX) maxX = s.pos.x;
    if (s.pos.z < minZ) minZ = s.pos.z;
    if (s.pos.z > maxZ) maxZ = s.pos.z;
  }
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const scale = (size - padding * 2) / Math.max(spanX, spanZ);
  const offsetX = (size - spanX * scale) * 0.5 - minX * scale;
  const offsetZ = (size - spanZ * scale) * 0.5 - minZ * scale;

  const project = (x: number, z: number) => ({
    x: x * scale + offsetX,
    y: z * scale + offsetZ,
  });

  const pathPoints: string[] = [];
  for (let i = 0; i < track.samples.length; i += 2) {
    const p = project(track.samples[i].pos.x, track.samples[i].pos.z);
    pathPoints.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
  }
  pathPoints.push('Z');

  return {
    size,
    svgPath: pathPoints.join(' '),
    project,
    startPoint: project(track.samples[0].pos.x, track.samples[0].pos.z),
  };
}
