export type GamePhase = 'title' | 'countdown' | 'playing' | 'paused' | 'gameover';

export type CameraMode = 'chase' | 'hood' | 'orbit';

export interface CarColorOption {
  id: string;
  label: string;
  hex: string;
  accentHex: string;
}

export const CAR_COLORS: CarColorOption[] = [
  { id: 'solar', label: 'Solar Amber', hex: '#f59e0b', accentHex: '#fef3c7' },
  { id: 'crimson', label: 'Corsa Red', hex: '#dc2626', accentHex: '#fee2e2' },
  { id: 'sapphire', label: 'Coastal Blue', hex: '#0284c7', accentHex: '#e0f2fe' },
  { id: 'emerald', label: 'British Green', hex: '#059669', accentHex: '#d1fae5' },
  { id: 'pearl', label: 'Titanium Pearl', hex: '#e2e8f0', accentHex: '#f59e0b' },
  { id: 'obsidian', label: 'Stealth Carbon', hex: '#1e293b', accentHex: '#38bdf8' },
];

export const TOTAL_LAPS = 3;
export const MAX_ROOM_PLAYERS = 8;

export interface CarTelemetry {
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  speed: number;
  steerAngle: number;
  boosting: boolean;
  braking: boolean;
  drifting: boolean;
  lap: number;
  progress: number;
  finished: boolean;
  finishTimeMs: number | null;
  bestLapMs: number | null;
}

export interface RoomPlayer {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  isBot?: boolean;
  ready: boolean;
  telemetry: CarTelemetry;
}

export interface RoomStatePayload {
  roomCode: string;
  phase: 'lobby' | 'racing' | 'finished';
  raceStartAt: number | null;
  hostId: string | null;
  players: RoomPlayer[];
}

export type ClientToServerMessage =
  | { type: 'join'; roomCode: string; name: string; color: string }
  | { type: 'updateProfile'; name: string; color: string }
  | { type: 'setReady'; ready: boolean }
  | { type: 'startRace' }
  | { type: 'resetRoom' }
  | { type: 'state'; telemetry: CarTelemetry }
  | { type: 'leave' };

export type ServerToClientMessage =
  | { type: 'welcome'; playerId: string; room: RoomStatePayload }
  | { type: 'roomState'; room: RoomStatePayload }
  | { type: 'playerJoined'; player: RoomPlayer }
  | { type: 'playerLeft'; playerId: string }
  | { type: 'playerState'; playerId: string; telemetry: CarTelemetry }
  | { type: 'raceStarted'; raceStartAt: number; room: RoomStatePayload }
  | { type: 'error'; message: string };

export function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return 'HORIZON';
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10);
  return cleaned.length >= 2 ? cleaned : 'HORIZON';
}

export function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Driver';
  const cleaned = raw.trim().replace(/\s+/g, ' ').replace(/[<>]/g, '').slice(0, 16);
  return cleaned.length > 0 ? cleaned : 'Driver';
}

export function sanitizeCarColor(raw: unknown): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) {
    return raw.toLowerCase();
  }
  return CAR_COLORS[0].hex;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'APX-';
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function sanitizeTelemetry(raw: unknown, fallback: CarTelemetry): CarTelemetry {
  if (!raw || typeof raw !== 'object') return fallback;
  const t = raw as Record<string, unknown>;
  return {
    x: clampNumber(t.x, -500, 500, fallback.x),
    y: clampNumber(t.y, -40, 120, fallback.y),
    z: clampNumber(t.z, -500, 500, fallback.z),
    heading: clampNumber(t.heading, -Math.PI * 100, Math.PI * 100, fallback.heading),
    pitch: clampNumber(t.pitch, -0.8, 0.8, fallback.pitch),
    roll: clampNumber(t.roll, -0.8, 0.8, fallback.roll),
    speed: clampNumber(t.speed, -60, 160, fallback.speed),
    steerAngle: clampNumber(t.steerAngle, -1, 1, fallback.steerAngle),
    boosting: Boolean(t.boosting),
    braking: Boolean(t.braking),
    drifting: Boolean(t.drifting),
    lap: Math.floor(clampNumber(t.lap, 1, TOTAL_LAPS + 1, fallback.lap)),
    progress: clampNumber(t.progress, 0, TOTAL_LAPS + 1.5, fallback.progress),
    finished: Boolean(t.finished),
    finishTimeMs:
      typeof t.finishTimeMs === 'number' && Number.isFinite(t.finishTimeMs) && t.finishTimeMs >= 0
        ? t.finishTimeMs
        : null,
    bestLapMs:
      typeof t.bestLapMs === 'number' && Number.isFinite(t.bestLapMs) && t.bestLapMs >= 0
        ? t.bestLapMs
        : null,
  };
}

export function createDefaultTelemetry(x = 0, y = 0, z = 0, heading = 0): CarTelemetry {
  return {
    x,
    y,
    z,
    heading,
    pitch: 0,
    roll: 0,
    speed: 0,
    steerAngle: 0,
    boosting: false,
    braking: false,
    drifting: false,
    lap: 1,
    progress: 0,
    finished: false,
    finishTimeMs: null,
    bestLapMs: null,
  };
}

export function formatRaceTime(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safe % 1000) / 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}
