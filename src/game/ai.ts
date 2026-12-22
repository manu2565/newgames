import type { CarInput, CarState } from './physics';
import { sampleTrackAtT, type TrackData } from './track';

export type BotPersonality = 'apex' | 'drifter' | 'charger';

export interface BotConfig {
  personality: BotPersonality;
  preferredLane: number;
  basePace: number; // 0.85..1.02
}

export const BOT_ROSTER: Array<{
  id: string;
  name: string;
  color: string;
  config: BotConfig;
}> = [
  {
    id: 'bot-vesper',
    name: 'K. Vance',
    color: '#dc2626',
    config: { personality: 'apex', preferredLane: -1.8, basePace: 0.94 },
  },
  {
    id: 'bot-sora',
    name: 'S. Takahashi',
    color: '#0284c7',
    config: { personality: 'drifter', preferredLane: 2.1, basePace: 0.91 },
  },
  {
    id: 'bot-mira',
    name: 'M. Rossi',
    color: '#059669',
    config: { personality: 'charger', preferredLane: 0.4, basePace: 0.89 },
  },
];

export function computeBotInput(
  bot: CarState,
  config: BotConfig,
  playerProgress: number,
  track: TrackData
): CarInput {
  if (bot.finished) {
    return {
      throttle: false,
      brake: true,
      left: false,
      right: false,
      boost: false,
      drift: false,
    };
  }

  const lookaheadDist = config.personality === 'charger' ? 24 : 20;
  const lookaheadT = (bot.trackT + lookaheadDist / track.totalLength) % 1;
  const targetSample = sampleTrackAtT(track.samples, lookaheadT);
  const farSample = sampleTrackAtT(track.samples, (bot.trackT + 38 / track.totalLength) % 1);

  // Aim toward preferred lane, gently shifting inside on sharp turns
  let lane = config.preferredLane;
  if (Math.abs(targetSample.curvature) > 0.03) {
    lane += Math.sign(targetSample.curvature) * 2.2;
  }
  lane = Math.max(-5.2, Math.min(5.2, lane));

  const tx = targetSample.pos.x + targetSample.right.x * lane;
  const tz = targetSample.pos.z + targetSample.right.z * lane;

  const dx = tx - bot.x;
  const dz = tz - bot.z;
  const desiredHeading = Math.atan2(-dx, -dz);

  let angleDiff = desiredHeading - bot.heading;
  while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
  while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

  // Fair gentle rubber-banding so races stay exciting without feeling rigged
  const progressGap = playerProgress - bot.progress;
  const speedBias = Math.max(-0.08, Math.min(0.1, progressGap * 0.25));
  const paceFactor = config.basePace + speedBias;

  const upcomingSharpness = Math.max(Math.abs(targetSample.curvature), Math.abs(farSample.curvature));
  const brakingForTurn = upcomingSharpness > 0.065 && bot.speed > 44 * paceFactor;

  const shouldDrift =
    config.personality === 'drifter' && Math.abs(angleDiff) > 0.34 && bot.speed > 26;

  const shouldBoost =
    bot.nitro > 45 &&
    Math.abs(angleDiff) < 0.16 &&
    upcomingSharpness < 0.03 &&
    (config.personality === 'charger' || bot.progress < playerProgress + 0.04);

  return {
    throttle: !brakingForTurn,
    brake: brakingForTurn,
    left: angleDiff > 0.055,
    right: angleDiff < -0.055,
    boost: shouldBoost,
    drift: shouldDrift,
  };
}
