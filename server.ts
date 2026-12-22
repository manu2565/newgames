import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  MAX_ROOM_PLAYERS,
  createDefaultTelemetry,
  sanitizeCarColor,
  sanitizePlayerName,
  sanitizeRoomCode,
  sanitizeTelemetry,
  type ClientToServerMessage,
  type RoomPlayer,
  type RoomStatePayload,
  type ServerToClientMessage,
} from './src/game/protocol.ts';
import { getGridSpawn, getTrackData } from './src/game/track.ts';

interface ServerClient {
  id: string;
  ws: WebSocket;
  roomCode: string | null;
  lastStateAt: number;
}

interface ServerRoom {
  code: string;
  phase: 'lobby' | 'racing' | 'finished';
  raceStartAt: number | null;
  hostId: string | null;
  players: Map<string, RoomPlayer>;
  clients: Map<string, ServerClient>;
  updatedAt: number;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const TRACK = getTrackData();

const rooms = new Map<string, ServerRoom>();

function getOrCreateRoom(code: string): ServerRoom {
  let room = rooms.get(code);
  if (!room) {
    room = {
      code,
      phase: 'lobby',
      raceStartAt: null,
      hostId: null,
      players: new Map(),
      clients: new Map(),
      updatedAt: Date.now(),
    };
    rooms.set(code, room);
  }
  return room;
}

function serializeRoom(room: ServerRoom): RoomStatePayload {
  return {
    roomCode: room.code,
    phase: room.phase,
    raceStartAt: room.raceStartAt,
    hostId: room.hostId,
    players: Array.from(room.players.values()),
  };
}

function sendJson(ws: WebSocket, msg: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcast(room: ServerRoom, msg: ServerToClientMessage, excludeId?: string): void {
  const encoded = JSON.stringify(msg);
  for (const [id, client] of room.clients) {
    if (id === excludeId) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(encoded);
    }
  }
}

function removeClientFromRoom(client: ServerClient): void {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;

  room.players.delete(client.id);
  room.clients.delete(client.id);
  room.updatedAt = Date.now();

  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === client.id) {
    const nextHost = room.players.keys().next().value as string | undefined;
    room.hostId = nextHost ?? null;
    for (const [pid, player] of room.players) {
      player.isHost = pid === room.hostId;
    }
  }

  broadcast(room, { type: 'playerLeft', playerId: client.id });
  broadcast(room, { type: 'roomState', room: serializeRoom(room) });
}

function resetRoomGrid(room: ServerRoom): void {
  let slot = 0;
  for (const player of room.players.values()) {
    const spawn = getGridSpawn(TRACK, slot++);
    player.telemetry = createDefaultTelemetry(spawn.x, spawn.y, spawn.z, spawn.heading);
    player.ready = true;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values())
      .filter((r) => r.players.size > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 12)
      .map((r) => ({
        code: r.code,
        phase: r.phase,
        playerCount: r.players.size,
        maxPlayers: MAX_ROOM_PLAYERS,
        hostName: r.hostId ? r.players.get(r.hostId)?.name ?? 'Host' : 'Host',
      }));
    res.json({ rooms: list });
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws) => {
    const client: ServerClient = {
      id: crypto.randomUUID().slice(0, 8),
      ws,
      roomCode: null,
      lastStateAt: 0,
    };

    ws.on('message', (rawData) => {
      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(String(rawData)) as ClientToServerMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

      if (msg.type === 'join') {
        removeClientFromRoom(client);
        const code = sanitizeRoomCode(msg.roomCode);
        const room = getOrCreateRoom(code);

        if (room.players.size >= MAX_ROOM_PLAYERS) {
          sendJson(ws, { type: 'error', message: `Room ${code} is full (${MAX_ROOM_PLAYERS} max).` });
          return;
        }

        const slotIndex = room.players.size;
        const spawn = getGridSpawn(TRACK, slotIndex);
        const isHost = room.players.size === 0 || !room.hostId;
        if (isHost) room.hostId = client.id;

        const player: RoomPlayer = {
          id: client.id,
          name: sanitizePlayerName(msg.name),
          color: sanitizeCarColor(msg.color),
          isHost,
          ready: true,
          telemetry: createDefaultTelemetry(spawn.x, spawn.y, spawn.z, spawn.heading),
        };

        room.players.set(client.id, player);
        room.clients.set(client.id, client);
        room.updatedAt = Date.now();
        client.roomCode = code;

        sendJson(ws, {
          type: 'welcome',
          playerId: client.id,
          room: serializeRoom(room),
        });
        broadcast(room, { type: 'playerJoined', player }, client.id);
        broadcast(room, { type: 'roomState', room: serializeRoom(room) });
        return;
      }

      if (msg.type === 'leave') {
        removeClientFromRoom(client);
        return;
      }

      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room) return;
      const player = room.players.get(client.id);
      if (!player) return;

      if (msg.type === 'updateProfile') {
        player.name = sanitizePlayerName(msg.name);
        player.color = sanitizeCarColor(msg.color);
        room.updatedAt = Date.now();
        broadcast(room, { type: 'roomState', room: serializeRoom(room) });
        return;
      }

      if (msg.type === 'setReady') {
        player.ready = Boolean(msg.ready);
        room.updatedAt = Date.now();
        broadcast(room, { type: 'roomState', room: serializeRoom(room) });
        return;
      }

      if (msg.type === 'startRace') {
        if (room.hostId !== client.id && room.players.size > 1) return;
        room.phase = 'racing';
        room.raceStartAt = Date.now() + 3400;
        room.updatedAt = Date.now();
        resetRoomGrid(room);
        broadcast(room, {
          type: 'raceStarted',
          raceStartAt: room.raceStartAt,
          room: serializeRoom(room),
        });
        return;
      }

      if (msg.type === 'resetRoom') {
        if (room.hostId !== client.id && room.players.size > 1) return;
        room.phase = 'lobby';
        room.raceStartAt = null;
        room.updatedAt = Date.now();
        resetRoomGrid(room);
        broadcast(room, { type: 'roomState', room: serializeRoom(room) });
        return;
      }

      if (msg.type === 'state') {
        const now = Date.now();
        if (now - client.lastStateAt < 25) return; // cap at ~40 Hz per client
        client.lastStateAt = now;
        player.telemetry = sanitizeTelemetry(msg.telemetry, player.telemetry);
        room.updatedAt = now;

        if (player.telemetry.finished && room.phase === 'racing') {
          const allFinished = Array.from(room.players.values()).every((p) => p.telemetry.finished);
          if (allFinished) room.phase = 'finished';
        }

        broadcast(
          room,
          { type: 'playerState', playerId: client.id, telemetry: player.telemetry },
          client.id
        );
      }
    });

    ws.on('close', () => {
      removeClientFromRoom(client);
    });

    ws.on('error', () => {
      removeClientFromRoom(client);
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Apex Horizon server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
