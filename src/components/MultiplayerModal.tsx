import { useState, useEffect } from 'react';
import { Users, Copy, Check, RefreshCw, X, Play } from 'lucide-react';
import {
  generateRoomCode,
  sanitizeRoomCode,
  type RoomStatePayload,
} from '../game/protocol';
import { fetchActiveRooms, type ConnectionStatus } from '../game/multiplayer';

interface MultiplayerModalProps {
  open: boolean;
  onClose: () => void;
  playerName: string;
  connectionStatus: ConnectionStatus;
  room: RoomStatePayload | null;
  myPlayerId: string | null;
  errorMsg: string | null;
  fillWithBots: boolean;
  onToggleFillBots: (next: boolean) => void;
  onJoinRoom: (roomCode: string) => void;
  onLeaveRoom: () => void;
  onStartMultiplayerRace: () => void;
}

export function MultiplayerModal({
  open,
  onClose,
  connectionStatus,
  room,
  myPlayerId,
  errorMsg,
  fillWithBots,
  onToggleFillBots,
  onJoinRoom,
  onLeaveRoom,
  onStartMultiplayerRace,
}: MultiplayerModalProps) {
  const [codeInput, setCodeInput] = useState('HORIZON');
  const [copied, setCopied] = useState(false);
  const [activeRooms, setActiveRooms] = useState<
    Array<{ code: string; phase: string; playerCount: number; maxPlayers: number; hostName: string }>
  >([]);

  const loadRooms = async () => {
    const list = await fetchActiveRooms();
    setActiveRooms(list);
  };

  useEffect(() => {
    if (!open) return;
    void loadRooms();
    const timer = window.setInterval(() => void loadRooms(), 5000);
    return () => clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const isHost = Boolean(room && myPlayerId && (room.hostId === myPlayerId || room.players.length <= 1));

  const copyRoomCode = () => {
    if (!room) return;
    void navigator.clipboard?.writeText(room.roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-auto"
      style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mp-lobby-title"
    >
      <div className="hud-surface-strong rounded-2xl w-full max-w-lg p-6 text-slate-100">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-amber-400" />
            <h2 id="mp-lobby-title" className="font-display text-xl font-bold tracking-wide">
              Multiplayer Lobby
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close multiplayer lobby"
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="mt-4 px-3 py-2 rounded-lg bg-red-500/15 border border-red-400/35 text-sm text-red-200">
            {errorMsg}
          </div>
        )}

        {!room ? (
          <div className="mt-5 space-y-5">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1">
                <label htmlFor="room-code-input" className="block text-xs text-slate-400 mb-1.5">
                  Room code
                </label>
                <input
                  id="room-code-input"
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(sanitizeRoomCode(e.target.value))}
                  maxLength={10}
                  placeholder="HORIZON"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950/80 border border-white/15 font-display text-base tracking-widest text-white uppercase focus:border-amber-400"
                />
              </div>
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => onJoinRoom(sanitizeRoomCode(codeInput))}
                  className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Join Room
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fresh = generateRoomCode();
                    setCodeInput(fresh);
                    onJoinRoom(fresh);
                  }}
                  className="px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-medium text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Create New
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-slate-400">Live public rooms</span>
                <button
                  type="button"
                  onClick={() => void loadRooms()}
                  className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-amber-400 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>
              {activeRooms.length === 0 ? (
                <div className="px-4 py-6 rounded-xl bg-slate-950/50 border border-white/10 text-center text-sm text-slate-400">
                  No active rooms yet. Join <span className="text-white font-display">HORIZON</span> or create a new code to race friends.
                </div>
              ) : (
                <div className="space-y-2 max-h-44 overflow-y-auto no-scrollbar">
                  {activeRooms.map((r) => (
                    <button
                      key={r.code}
                      type="button"
                      onClick={() => onJoinRoom(r.code)}
                      className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-800/80 border border-white/10 text-left transition-colors cursor-pointer"
                    >
                      <div>
                        <span className="font-display font-bold tracking-wider text-white">{r.code}</span>
                        <span className="mx-2 text-slate-500">·</span>
                        <span className="text-xs text-slate-400">Host {r.hostName}</span>
                      </div>
                      <span className="text-xs tabular-nums text-amber-300">
                        {r.playerCount}/{r.maxPlayers} · {r.phase}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 text-xs text-slate-400 border-t border-white/10">
              <span>Connection: {connectionStatus}</span>
              <span>Share the room code in another tab or device</span>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-slate-950/65 border border-white/12">
              <div>
                <div className="text-xs text-slate-400">Active room code</div>
                <div className="font-display text-2xl font-bold tracking-widest text-amber-400">
                  {room.roomCode}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={copyRoomCode}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'Copied' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="px-3 py-2 rounded-lg bg-white/5 hover:bg-red-500/20 text-xs font-medium text-slate-300 hover:text-red-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Leave
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                <span>Connected drivers ({room.players.length}/8)</span>
                <span>{connectionStatus}</span>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto no-scrollbar">
                {room.players.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-slate-950/55 border border-white/10"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/40"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="font-medium text-sm text-white truncate">{p.name}</span>
                    </div>
                    <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                      {p.id === myPlayerId ? 'You' : p.isHost ? 'Host' : 'Joined'}
                      {p.isHost && p.id === myPlayerId ? ' · Host' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-slate-950/40 border border-white/10 text-sm cursor-pointer">
              <span className="text-slate-200">Include AI rival cars on grid</span>
              <input
                type="checkbox"
                checked={fillWithBots}
                onChange={(e) => onToggleFillBots(e.target.checked)}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/10">
              {isHost ? (
                <button
                  type="button"
                  onClick={onStartMultiplayerRace}
                  data-start="true"
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Start Race Now
                </button>
              ) : (
                <div className="text-sm text-amber-300">
                  Waiting for host to start the race…
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
