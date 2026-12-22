import type {
  CarTelemetry,
  ClientToServerMessage,
  RoomStatePayload,
  ServerToClientMessage,
} from './protocol';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface MultiplayerCallbacks {
  onStatus: (status: ConnectionStatus) => void;
  onWelcome: (playerId: string, room: RoomStatePayload) => void;
  onRoomState: (room: RoomStatePayload) => void;
  onPlayerState: (playerId: string, telemetry: CarTelemetry) => void;
  onRaceStarted: (raceStartAt: number, room: RoomStatePayload) => void;
  onError: (message: string) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = 'disconnected';
  private callbacks: MultiplayerCallbacks;
  private lastJoin: { roomCode: string; name: string; color: string } | null = null;
  private reconnectTimer: number | null = null;
  private manualClose = false;

  constructor(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
  }

  public getStatus(): ConnectionStatus {
    return this.status;
  }

  public connectAndJoin(roomCode: string, name: string, color: string): void {
    this.manualClose = false;
    this.lastJoin = { roomCode, name, color };
    this.clearReconnect();

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'join', roomCode, name, color });
      return;
    }

    this.closeSocketOnly();
    this.setStatus('connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.setStatus('connected');
        if (this.lastJoin) {
          this.send({ type: 'join', ...this.lastJoin });
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        } catch {
          return;
        }
        if (msg.type === 'welcome') {
          this.callbacks.onWelcome(msg.playerId, msg.room);
        } else if (msg.type === 'roomState') {
          this.callbacks.onRoomState(msg.room);
        } else if (msg.type === 'playerState') {
          this.callbacks.onPlayerState(msg.playerId, msg.telemetry);
        } else if (msg.type === 'raceStarted') {
          this.callbacks.onRaceStarted(msg.raceStartAt, msg.room);
        } else if (msg.type === 'error') {
          this.callbacks.onError(msg.message);
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        this.setStatus('error');
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.setStatus('disconnected');
        if (!this.manualClose && this.lastJoin) {
          this.reconnectTimer = window.setTimeout(() => {
            if (this.lastJoin && !this.manualClose) {
              this.connectAndJoin(this.lastJoin.roomCode, this.lastJoin.name, this.lastJoin.color);
            }
          }, 2500);
        }
      };
    } catch {
      this.setStatus('error');
    }
  }

  public updateProfile(name: string, color: string): void {
    if (this.lastJoin) {
      this.lastJoin.name = name;
      this.lastJoin.color = color;
    }
    this.send({ type: 'updateProfile', name, color });
  }

  public startRace(): void {
    this.send({ type: 'startRace' });
  }

  public resetRoom(): void {
    this.send({ type: 'resetRoom' });
  }

  public sendTelemetry(telemetry: CarTelemetry): void {
    this.send({ type: 'state', telemetry });
  }

  public leave(): void {
    this.manualClose = true;
    this.lastJoin = null;
    this.clearReconnect();
    this.send({ type: 'leave' });
    this.closeSocketOnly();
    this.setStatus('disconnected');
  }

  public dispose(): void {
    this.leave();
  }

  private send(msg: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private closeSocketOnly(): void {
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      old.close();
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setStatus(status: ConnectionStatus): void {
    this.status = status;
    this.callbacks.onStatus(status);
  }
}

export async function fetchActiveRooms(): Promise<
  Array<{ code: string; phase: string; playerCount: number; maxPlayers: number; hostName: string }>
> {
  try {
    const res = await fetch('/api/rooms');
    if (!res.ok) return [];
    const data = (await res.json()) as {
      rooms?: Array<{ code: string; phase: string; playerCount: number; maxPlayers: number; hostName: string }>;
    };
    return Array.isArray(data.rooms) ? data.rooms : [];
  } catch {
    return [];
  }
}
