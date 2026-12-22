import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Users,
  Play,
  Volume2,
  VolumeX,
  Pause,
  RotateCcw,
  Video,
  Flag,
  ChevronLeft,
  ChevronRight,
  Zap,
} from 'lucide-react';
import { GameEngine, type HudSnapshot } from './game/engine';
import {
  CAR_COLORS,
  TOTAL_LAPS,
  formatRaceTime,
  sanitizePlayerName,
  type RoomStatePayload,
} from './game/protocol';
import { MultiplayerClient, type ConnectionStatus } from './game/multiplayer';
import { Minimap } from './components/Minimap';
import { MultiplayerModal } from './components/MultiplayerModal';

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  countdownValue: -1,
  speedKmh: 0,
  gear: 'N',
  nitro: 65,
  boosting: false,
  drifting: false,
  rank: 1,
  totalRacers: 4,
  lap: 1,
  totalLaps: TOTAL_LAPS,
  elapsedMs: 0,
  bestLapMs: null,
  cameraMode: 'chase',
  muted: false,
  offTrack: false,
  dots: [],
  labels: [],
  leaderboard: [],
  playerFinished: false,
  playerFinishTimeMs: null,
  lapFlash: false,
};

function readStoredName(): string {
  try {
    return localStorage.getItem('apex_player_name') || 'Racer';
  } catch {
    return 'Racer';
  }
}

function readStoredColor(): string {
  try {
    return localStorage.getItem('apex_player_color') || CAR_COLORS[0].hex;
  } catch {
    return CAR_COLORS[0].hex;
  }
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const mpRef = useRef<MultiplayerClient | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [playerName, setPlayerName] = useState<string>(readStoredName);
  const [carColor, setCarColor] = useState<string>(readStoredColor);
  const [mpOpen, setMpOpen] = useState(false);
  const [mpStatus, setMpStatus] = useState<ConnectionStatus>('disconnected');
  const [room, setRoom] = useState<RoomStatePayload | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [mpError, setMpError] = useState<string | null>(null);
  const [fillWithBots, setFillWithBots] = useState(true);
  const [inMultiplayerRace, setInMultiplayerRace] = useState(false);

  const myIdRef = useRef<string | null>(null);
  const roomRef = useRef<RoomStatePayload | null>(null);
  const fillBotsRef = useRef(true);
  const phaseRef = useRef<HudSnapshot['phase']>('title');

  fillBotsRef.current = fillWithBots;
  myIdRef.current = myPlayerId;
  roomRef.current = room;
  phaseRef.current = hud.phase;

  const startSoloRace = useCallback((skipCountdown = false) => {
    const engine = engineRef.current;
    if (!engine) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    setMpOpen(false);
    setInMultiplayerRace(false);
    engine.startRace({ includeBots: true, skipCountdown, slotIndex: 0 });
  }, []);

  const togglePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (phaseRef.current === 'paused') {
      engine.setPhase('playing');
    } else if (phaseRef.current === 'playing' || phaseRef.current === 'countdown') {
      engine.setPhase('paused');
    }
  }, []);

  useEffect(() => {
    document.body.dataset.state = 'title';
    const mount = mountRef.current;
    if (!mount) return;

    const mp = new MultiplayerClient({
      onStatus: (status) => setMpStatus(status),
      onWelcome: (playerId, nextRoom) => {
        setMyPlayerId(playerId);
        setRoom(nextRoom);
        setMpError(null);
        engineRef.current?.syncRoomPlayers(nextRoom.players, playerId);
      },
      onRoomState: (nextRoom) => {
        setRoom(nextRoom);
        engineRef.current?.syncRoomPlayers(nextRoom.players, myIdRef.current);
      },
      onPlayerState: (playerId, telemetry) => {
        engineRef.current?.updateRemoteTelemetry(playerId, telemetry);
      },
      onRaceStarted: (_raceStartAt, nextRoom) => {
        setRoom(nextRoom);
        setMpOpen(false);
        setInMultiplayerRace(true);
        const engine = engineRef.current;
        if (!engine) return;
        const mySlot = Math.max(
          0,
          nextRoom.players.findIndex((p) => p.id === myIdRef.current)
        );
        engine.syncRoomPlayers(nextRoom.players, myIdRef.current);
        engine.startRace({
          includeBots: fillBotsRef.current && nextRoom.players.length < 4,
          slotIndex: mySlot,
        });
      },
      onError: (msg) => setMpError(msg),
    });
    mpRef.current = mp;

    const engine = new GameEngine(
      mount,
      {
        onHudUpdate: (snapshot) => setHud(snapshot),
        onTelemetryEmit: (telemetry) => {
          if (roomRef.current) {
            mp.sendTelemetry(telemetry);
          }
        },
        onRequestTogglePause: () => togglePause(),
      },
      readStoredColor(),
      readStoredName()
    );
    engineRef.current = engine;

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startRace({ includeBots: true, skipCountdown: true, slotIndex: 0 });
    }
    const roomParam = params.get('room');
    if (roomParam) {
      setMpOpen(true);
      mp.connectAndJoin(roomParam, readStoredName(), readStoredColor());
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
      mp.dispose();
      mpRef.current = null;
    };
  }, [togglePause]);

  // Enter / Space starts from Title when Lobby modal isn't open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hud.phase !== 'title' || mpOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT') return;
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        startSoloRace(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hud.phase, mpOpen, startSoloRace]);

  const handleNameChange = (value: string) => {
    setPlayerName(value);
    const clean = sanitizePlayerName(value);
    try {
      localStorage.setItem('apex_player_name', clean);
    } catch {
      // ignore
    }
    engineRef.current?.setProfile(clean, carColor);
    mpRef.current?.updateProfile(clean, carColor);
  };

  const handleColorChange = (hex: string) => {
    setCarColor(hex);
    try {
      localStorage.setItem('apex_player_color', hex);
    } catch {
      // ignore
    }
    const clean = sanitizePlayerName(playerName);
    engineRef.current?.setProfile(clean, hex);
    mpRef.current?.updateProfile(clean, hex);
  };

  const handleJoinRoom = (roomCode: string) => {
    setMpError(null);
    mpRef.current?.connectAndJoin(roomCode, sanitizePlayerName(playerName), carColor);
  };

  const handleLeaveRoom = () => {
    mpRef.current?.leave();
    setRoom(null);
    setMyPlayerId(null);
    setInMultiplayerRace(false);
    engineRef.current?.clearRemotePlayers();
  };

  const handleStartMultiplayerRace = () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (mpRef.current && room) {
      mpRef.current.startRace();
    }
  };

  const handleReturnToTitle = () => {
    setInMultiplayerRace(false);
    engineRef.current?.setPhase('title');
  };

  const handleRestartRace = () => {
    if (inMultiplayerRace && room) {
      handleStartMultiplayerRace();
    } else {
      startSoloRace(false);
    }
  };

  const speedPct = Math.min(100, Math.round((hud.speedKmh / 290) * 100));
  const arcRadius = 46;
  const arcCircumference = Math.PI * arcRadius;
  const arcOffset = arcCircumference * (1 - speedPct / 100);

  return (
    <div className="relative w-full h-full overflow-hidden select-none bg-[#0b1220]">
      {/* Isolated WebGL canvas mount */}
      <div
        ref={mountRef}
        data-testid="game-canvas"
        className="absolute inset-0 w-full h-full"
      />

      {/* World-space projected racer name labels */}
      {(hud.phase === 'playing' || hud.phase === 'countdown') && (
        <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
          {hud.labels.map((lbl) => (
            <div
              key={lbl.id}
              className="absolute -translate-x-1/2 -translate-y-full px-2 py-0.5 rounded text-[11px] font-semibold tracking-wide text-white whitespace-nowrap"
              style={{
                left: `${lbl.screenX}px`,
                top: `${lbl.screenY}px`,
                backgroundColor: 'rgba(10, 16, 28, 0.72)',
                borderBottom: `2px solid ${lbl.color}`,
              }}
            >
              {lbl.name}
            </div>
          ))}
        </div>
      )}

      {/* TITLE SCREEN OVERLAY */}
      {hud.phase === 'title' && (
        <div
          className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-6 md:p-10"
          style={{
            background:
              'radial-gradient(ellipse at 12% 16%, rgba(8, 14, 26, 0.48) 0%, rgba(8, 14, 26, 0) 48%)',
          }}
        >
          {/* Upper-left negative space lockup */}
          <div className="pointer-events-auto max-w-md space-y-6">
            <div>
              {/* Custom inline SVG brand emblem */}
              <svg
                viewBox="0 0 360 88"
                className="w-72 md:w-88 h-auto drop-shadow-[0_6px_24px_rgba(0,0,0,0.65)]"
                aria-label="Apex Horizon"
              >
                <defs>
                  <linearGradient id="apexAccent" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#fbbf24" />
                    <stop offset="100%" stopColor="#ea580c" />
                  </linearGradient>
                </defs>
                <polygon points="8,72 34,14 54,14 38,52 68,52 58,72" fill="url(#apexAccent)" />
                <polygon points="48,14 66,14 78,42 58,42" fill="#f8fafc" />
                <text
                  x="88"
                  y="49"
                  fill="#f8fafc"
                  fontFamily="Oxanium, sans-serif"
                  fontWeight="800"
                  fontSize="44"
                  letterSpacing="2"
                >
                  APEX
                </text>
                <text
                  x="90"
                  y="74"
                  fill="#fbbf24"
                  fontFamily="Oxanium, sans-serif"
                  fontWeight="700"
                  fontSize="20"
                  letterSpacing="7"
                >
                  HORIZON
                </text>
              </svg>
            </div>

            <div className="hud-surface rounded-2xl p-5 space-y-4">
              <div className="space-y-2">
                <label htmlFor="driver-name" className="block text-xs font-medium text-slate-300">
                  Driver name
                </label>
                <input
                  id="driver-name"
                  type="text"
                  value={playerName}
                  maxLength={16}
                  onChange={(e) => handleNameChange(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-slate-950/75 border border-white/15 text-sm font-medium text-white focus:border-amber-400"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-300">Car finish</span>
                <div className="flex items-center gap-2.5 flex-wrap">
                  {CAR_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleColorChange(c.hex)}
                      aria-label={`Select ${c.label} paint`}
                      title={c.label}
                      className={`w-8 h-8 rounded-full transition-transform cursor-pointer ${
                        carColor.toLowerCase() === c.hex.toLowerCase()
                          ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-slate-900'
                          : 'hover:scale-105 opacity-85'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  data-start="true"
                  onClick={() => startSoloRace(false)}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-sm tracking-wider uppercase transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Start Race
                </button>
                <button
                  type="button"
                  onClick={() => setMpOpen(true)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/12 hover:bg-white/20 text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Users className="w-4 h-4 text-amber-300" />
                  {room ? `${room.roomCode} (${room.players.length})` : 'Multiplayer'}
                </button>
              </div>
            </div>
          </div>

          {/* Flat bottom control hint line */}
          <div className="flex items-center justify-between text-xs font-medium text-white/90 hud-text-shadow">
            <span>WASD / Arrows Drive · Space Drift · Shift Nitro · C Camera · P Pause</span>
            <span className="hidden sm:inline text-amber-300">
              {room ? `Connected: ${room.roomCode} (${room.players.length}/8)` : 'Coastal Canyon Circuit · 3 Laps'}
            </span>
          </div>
        </div>
      )}

      {/* ACTIVE RACING HUD (3 compact perimeter clusters, >= 85% clear viewport) */}
      {(hud.phase === 'playing' || hud.phase === 'countdown') && (
        <div className="pointer-events-none fixed inset-0 z-20 p-4 md:p-5 flex flex-col justify-between">
          {/* Top Row */}
          <div className="flex items-start justify-between gap-4">
            {/* Top-Left: Position, Lap, Timer */}
            <div className="hud-surface rounded-xl px-4 py-2.5 flex items-center gap-5">
              <div>
                <div className="text-[10px] font-semibold tracking-widest text-amber-300 uppercase">
                  Pos
                </div>
                <div className="font-display text-3xl font-extrabold leading-none tabular-nums text-white">
                  {hud.rank}
                  <span className="text-base font-semibold text-slate-400">/{hud.totalRacers}</span>
                </div>
              </div>
              <div className="w-px h-8 bg-white/15" />
              <div>
                <div className="text-[10px] font-semibold tracking-widest text-slate-300 uppercase">
                  Lap
                </div>
                <div className="font-display text-3xl font-extrabold leading-none tabular-nums text-white">
                  {hud.lap}
                  <span className="text-base font-semibold text-slate-400">/{hud.totalLaps}</span>
                </div>
              </div>
              <div className="w-px h-8 bg-white/15" />
              <div>
                <div className="text-[10px] font-semibold tracking-widest text-slate-300 uppercase">
                  Time
                </div>
                <div
                  data-testid="hud-timer"
                  className="font-display text-2xl font-bold leading-none tabular-nums text-white"
                >
                  {formatRaceTime(hud.elapsedMs)}
                </div>
              </div>
            </div>

            {/* Top-Right: Utility Icon Buttons */}
            <div className="pointer-events-auto flex items-center gap-2">
              {room && (
                <div className="hud-surface rounded-lg px-3 py-2 text-xs font-display font-semibold tracking-wider text-amber-300 whitespace-nowrap">
                  {room.roomCode} · {room.players.length}P
                </div>
              )}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  engineRef.current?.cycleCamera();
                  e.currentTarget.blur();
                }}
                aria-label={`Switch camera (${hud.cameraMode})`}
                title="Switch camera (C)"
                className="hud-surface w-10 h-10 rounded-lg flex items-center justify-center text-white hover:bg-slate-800/90 transition-colors cursor-pointer"
              >
                <Video className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  engineRef.current?.toggleMute();
                  e.currentTarget.blur();
                }}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                title="Mute (M)"
                className="hud-surface w-10 h-10 rounded-lg flex items-center justify-center text-white hover:bg-slate-800/90 transition-colors cursor-pointer"
              >
                {hud.muted ? <VolumeX className="w-4 h-4 text-red-300" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  handleRestartRace();
                  e.currentTarget.blur();
                }}
                aria-label="Restart race"
                title="Restart race"
                className="hud-surface w-10 h-10 rounded-lg flex items-center justify-center text-white hover:bg-slate-800/90 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  togglePause();
                  e.currentTarget.blur();
                }}
                aria-label="Pause race"
                title="Pause (P)"
                className="hud-surface w-10 h-10 rounded-lg flex items-center justify-center text-white hover:bg-slate-800/90 transition-colors cursor-pointer"
              >
                <Pause className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Center Countdown / Lap Flash */}
          {hud.countdownValue >= 0 && (
            <div className="fixed left-1/2 top-1/3 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none">
              <div
                className={`font-display text-7xl md:text-8xl font-extrabold hud-text-shadow ${
                  hud.countdownValue === 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {hud.countdownValue === 0 ? 'GO!' : hud.countdownValue}
              </div>
            </div>
          )}

          {hud.lapFlash && hud.countdownValue < 0 && (
            <div className="fixed left-1/2 top-1/4 -translate-x-1/2 text-center pointer-events-none">
              <div className="font-display text-3xl font-extrabold tracking-widest text-amber-300 hud-text-shadow uppercase">
                Lap {hud.lap} / {hud.totalLaps}
              </div>
            </div>
          )}

          {/* Bottom Row */}
          <div className="flex items-end justify-between gap-4">
            {/* Bottom-Left: Track Minimap */}
            <Minimap dots={hud.dots} />

            {/* Mobile touch controls */}
            <div className="pointer-events-auto flex md:hidden items-center gap-2">
              <button
                type="button"
                aria-label="Steer left"
                onPointerDown={() => engineRef.current?.setTouchInput({ left: true })}
                onPointerUp={() => engineRef.current?.setTouchInput({ left: false })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ left: false })}
                className="hud-surface w-12 h-12 rounded-xl flex items-center justify-center text-white active:bg-amber-500/40"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                aria-label="Steer right"
                onPointerDown={() => engineRef.current?.setTouchInput({ right: true })}
                onPointerUp={() => engineRef.current?.setTouchInput({ right: false })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ right: false })}
                className="hud-surface w-12 h-12 rounded-xl flex items-center justify-center text-white active:bg-amber-500/40"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
              <button
                type="button"
                aria-label="Nitro boost"
                onPointerDown={() => engineRef.current?.setTouchInput({ boost: true, throttle: true })}
                onPointerUp={() => engineRef.current?.setTouchInput({ boost: false, throttle: false })}
                onPointerLeave={() => engineRef.current?.setTouchInput({ boost: false, throttle: false })}
                className="hud-surface w-12 h-12 rounded-xl flex items-center justify-center text-sky-300 active:bg-sky-500/40"
              >
                <Zap className="w-5 h-5" />
              </button>
            </div>

            {/* Bottom-Right: Speedometer Arc, Gear & Nitro Bar */}
            <div className="hud-surface rounded-2xl px-4 py-3 flex items-center gap-4 min-w-[196px]">
              <div className="relative w-24 h-16 flex flex-col items-center justify-end">
                <svg viewBox="0 0 112 64" className="absolute inset-0 w-full h-full">
                  <path
                    d="M 10 56 A 46 46 0 0 1 102 56"
                    fill="none"
                    stroke="rgba(255,255,255,0.14)"
                    strokeWidth="9"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 10 56 A 46 46 0 0 1 102 56"
                    fill="none"
                    stroke={hud.boosting ? '#38bdf8' : '#f59e0b'}
                    strokeWidth="9"
                    strokeLinecap="round"
                    strokeDasharray={arcCircumference}
                    strokeDashoffset={arcOffset}
                  />
                </svg>
                <div
                  data-testid="hud-speed"
                  className="font-display text-3xl font-extrabold leading-none tabular-nums text-white"
                >
                  {hud.speedKmh}
                </div>
                <div className="text-[10px] font-semibold tracking-widest text-slate-300 uppercase mt-0.5">
                  KM/H
                </div>
              </div>

              <div className="flex flex-col gap-2 flex-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-[10px] font-semibold tracking-widest text-slate-400 uppercase">
                    Gear
                  </span>
                  <span className="font-display text-2xl font-bold leading-none text-amber-400">
                    {hud.gear}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-semibold tracking-widest uppercase">
                    <span className="text-sky-300">Nitro</span>
                    <span className="tabular-nums text-slate-300">{hud.nitro}%</span>
                  </div>
                  <div className="w-16 h-2 rounded-full bg-slate-900 overflow-hidden border border-white/10">
                    <div
                      className="h-full transition-all duration-75"
                      style={{
                        width: `${hud.nitro}%`,
                        backgroundColor: hud.boosting ? '#7dd3fc' : '#0ea5e9',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PAUSE MODAL */}
      {hud.phase === 'paused' && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center p-4 pointer-events-auto"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
          role="dialog"
          aria-modal="true"
          aria-label="Race Paused"
        >
          <div className="hud-surface-strong rounded-2xl w-full max-w-sm p-6 space-y-5 text-center">
            <h2 className="font-display text-3xl font-extrabold tracking-wide text-white">Paused</h2>
            <div className="grid grid-cols-2 gap-3 text-left">
              <div className="rounded-xl bg-slate-950/60 border border-white/10 p-3">
                <div className="text-[10px] text-slate-400 uppercase tracking-wider">Position</div>
                <div className="font-display text-2xl font-bold tabular-nums text-amber-400">
                  {hud.rank}/{hud.totalRacers}
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/60 border border-white/10 p-3">
                <div className="text-[10px] text-slate-400 uppercase tracking-wider">Time</div>
                <div className="font-display text-2xl font-bold tabular-nums text-white">
                  {formatRaceTime(hud.elapsedMs)}
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={togglePause}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-sm uppercase tracking-wider cursor-pointer"
              >
                Resume Race
              </button>
              <button
                type="button"
                onClick={handleRestartRace}
                className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm cursor-pointer"
              >
                Restart
              </button>
              <button
                type="button"
                onClick={handleReturnToTitle}
                className="w-full py-2.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/5 text-sm cursor-pointer"
              >
                Back to Title
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FINISH / VICTORY MODAL */}
      {hud.phase === 'gameover' && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center p-4 pointer-events-auto"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.78)' }}
          role="dialog"
          aria-modal="true"
          aria-label="Race Results"
        >
          <div className="hud-surface-strong rounded-2xl w-full max-w-md p-6 space-y-5">
            <div className="text-center space-y-1">
              <div className="inline-flex items-center gap-2 text-amber-400 font-display text-xs font-bold tracking-widest uppercase">
                <Flag className="w-4 h-4" />
                Checkered Flag
              </div>
              <h2 className="font-display text-4xl font-extrabold text-white">
                {hud.rank === 1 ? 'Victory!' : `Finished P${hud.rank}`}
              </h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-950/60 border border-white/10 p-3">
                <div className="text-[10px] text-slate-400 uppercase tracking-wider">Total Time</div>
                <div className="font-display text-2xl font-bold tabular-nums text-white">
                  {formatRaceTime(hud.playerFinishTimeMs ?? hud.elapsedMs)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/60 border border-white/10 p-3">
                <div className="text-[10px] text-slate-400 uppercase tracking-wider">Best Lap</div>
                <div className="font-display text-2xl font-bold tabular-nums text-amber-300">
                  {hud.bestLapMs ? formatRaceTime(hud.bestLapMs) : '--:--.-'}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              {hud.leaderboard.map((entry) => (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between px-3.5 py-2 rounded-lg text-sm ${
                    entry.isPlayer
                      ? 'bg-amber-500/20 border border-amber-400/40'
                      : 'bg-slate-950/50 border border-white/10'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-display font-bold tabular-nums text-amber-300 w-5">
                      {entry.rank}.
                    </span>
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: entry.color }}
                    />
                    <span className="font-medium text-white truncate">{entry.name}</span>
                    {entry.isBot && <span className="text-[10px] text-slate-400">AI</span>}
                  </div>
                  <span className="font-display text-xs tabular-nums text-slate-300 whitespace-nowrap">
                    {entry.finished && entry.finishTimeMs !== null
                      ? formatRaceTime(entry.finishTimeMs)
                      : `Lap ${entry.lap}`}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                data-start="true"
                onClick={handleRestartRace}
                className="flex-1 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-sm uppercase tracking-wider cursor-pointer"
              >
                Race Again
              </button>
              <button
                type="button"
                onClick={handleReturnToTitle}
                className="px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm cursor-pointer"
              >
                Title
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MULTIPLAYER LOBBY MODAL */}
      <MultiplayerModal
        open={mpOpen}
        onClose={() => setMpOpen(false)}
        playerName={playerName}
        connectionStatus={mpStatus}
        room={room}
        myPlayerId={myPlayerId}
        errorMsg={mpError}
        fillWithBots={fillWithBots}
        onToggleFillBots={setFillWithBots}
        onJoinRoom={handleJoinRoom}
        onLeaveRoom={handleLeaveRoom}
        onStartMultiplayerRace={handleStartMultiplayerRace}
      />
    </div>
  );
}
