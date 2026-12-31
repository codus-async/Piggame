import { DurableObject } from 'cloudflare:workers';
import {
  GameRuleError,
  applyConfig,
  createMatch,
  createRematch,
  diceCount,
  resolveHold,
  resolveRoll,
  resolveTimeout,
  rollDice,
  sanitizeName,
  setPlayerName,
} from '../shared/engine';
import {
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  normalizeRoomCode,
  parseClientMessage,
  parseCreateRoomRequest,
  parseJsonMessage,
  type ClientMessage,
  type ErrorCode,
  type RoomSnapshot,
  type RoomStatus,
  type ServerMessage,
} from '../shared/protocol';
import type { GameConfig, MatchState, Seat } from '../shared/types';

export const WAITING_TTL_MS = 30 * 60 * 1000;
export const EMPTY_TTL_MS = 10 * 60 * 1000;
export const HARD_TTL_MS = 24 * 60 * 60 * 1000;

const ROOM_ROW_ID = 1;
const OPEN_SOCKET = 1;
const SOCKET_TAG = 'room';

export interface Env {
  ROOMS: DurableObjectNamespace<RoomDurableObject>;
}

interface SeatBinding {
  guestId: string;
}

interface PersistedRoom {
  code: string;
  createdAt: number;
  expiresAt: number;
  round: number;
  revision: number;
  status: RoomStatus;
  match: MatchState;
  seats: [SeatBinding | null, SeatBinding | null];
  rematchVotes: [boolean, boolean];
  turnEndsAt: number | null;
  emptySince: number | null;
  /**
   * Last successfully applied roll/hold requestId per seat. A retried or
   * duplicated action message with the same requestId is answered with the
   * current state instead of being applied a second time.
   */
  lastActionRequestIds: [string | null, string | null];
}

interface SocketAttachment {
  guestId: string;
  seat: Seat | null;
  replaced: boolean;
}

function readAttachment(ws: WebSocket): SocketAttachment | null {
  try {
    const raw = ws.deserializeAttachment() as Partial<SocketAttachment> | null;
    if (!raw || typeof raw.guestId !== 'string') return null;
    return {
      guestId: raw.guestId,
      seat: raw.seat === 0 || raw.seat === 1 ? raw.seat : null,
      replaced: Boolean(raw.replaced),
    };
  } catch {
    return null;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function errorMessage(code: ErrorCode): string {
  switch (code) {
    case 'NOT_YOUR_TURN':
      return 'It is not your turn.';
    case 'NOTHING_TO_HOLD':
      return 'There are no unbanked points to hold.';
    case 'NOT_HOST':
      return 'Only the host can change game settings.';
    case 'SETTINGS_LOCKED':
      return 'Settings are locked after the first roll.';
    case 'GAME_FINISHED':
      return 'The game is already finished.';
    case 'GAME_NOT_ACTIVE':
      return 'The game is not active right now.';
    case 'ROOM_FULL':
      return 'That room is already full.';
    case 'ROOM_NOT_FOUND':
      return 'That room no longer exists.';
    case 'ROOM_EXPIRED':
      return 'That room has expired.';
    case 'BAD_PROTOCOL':
      return 'This game client is out of date. Refresh the page to update.';
    case 'UNDO_DISABLED':
      return 'Undo is not available in online rooms.';
    default:
      return 'The request could not be completed.';
  }
}

function protocolCodeForRuleError(code: GameRuleError['code']): ErrorCode {
  switch (code) {
    case 'NOT_YOUR_TURN':
      return 'NOT_YOUR_TURN';
    case 'NOTHING_TO_HOLD':
      return 'NOTHING_TO_HOLD';
    case 'GAME_OVER':
      return 'GAME_FINISHED';
    default:
      return 'GAME_NOT_ACTIVE';
  }
}

/**
 * One SQLite-backed Durable Object per room. The full room snapshot lives in a
 * single SQLite row; WebSocket attachments bind anonymous guest IDs to seats.
 * Hibernation-safe presence is derived from the live sockets returned by
 * ctx.getWebSockets(), and an alarm owns turn deadlines and room expiry.
 */
export class RoomDurableObject extends DurableObject<Env> {
  private room: PersistedRoom | null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS room_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data TEXT NOT NULL
      )`,
    );
    this.room = this.loadRoom();
  }

  private loadRoom(): PersistedRoom | null {
    const rows = this.ctx.storage.sql
      .exec<{ data: string }>('SELECT data FROM room_state WHERE id = ?', ROOM_ROW_ID)
      .toArray();
    const raw = rows[0]?.data;
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as PersistedRoom;
      if (!parsed || typeof parsed.code !== 'string' || !parsed.match) return null;
      // Rooms persisted before idempotency tracking have no such field.
      const lastIds = parsed.lastActionRequestIds;
      parsed.lastActionRequestIds = [
        typeof lastIds?.[0] === 'string' ? lastIds[0] : null,
        typeof lastIds?.[1] === 'string' ? lastIds[1] : null,
      ];
      return parsed;
    } catch {
      return null;
    }
  }

  private saveRoom(room: PersistedRoom): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO room_state (id, data) VALUES (?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
      ROOM_ROW_ID,
      JSON.stringify(room),
    );
  }

  private computePresence(exclude?: WebSocket): [boolean, boolean] {
    const presence: [boolean, boolean] = [false, false];
    for (const socket of this.ctx.getWebSockets(SOCKET_TAG)) {
      if (socket === exclude) continue;
      if (socket.readyState !== OPEN_SOCKET) continue;
      const attachment = readAttachment(socket);
      if (!attachment || attachment.replaced || attachment.seat === null) continue;
      presence[attachment.seat] = true;
    }
    return presence;
  }

  private snapshot(room: PersistedRoom): RoomSnapshot {
    return {
      protocol: PROTOCOL_VERSION,
      code: room.code,
      revision: room.revision,
      serverNow: Date.now(),
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      round: room.round,
      status: room.status,
      match: room.match,
      presence: this.computePresence(),
      rematchVotes: room.rematchVotes,
      turnEndsAt: room.turnEndsAt,
    };
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    if (ws.readyState !== OPEN_SOCKET) return;
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // A socket that cannot be written to is treated as gone by its close event.
    }
  }

  private sendError(
    ws: WebSocket,
    code: ErrorCode,
    options: { message?: string; requestId?: string; fatal?: boolean } = {},
  ): void {
    this.send(ws, {
      type: 'error',
      code,
      message: options.message ?? errorMessage(code),
      ...(options.requestId ? { requestId: options.requestId } : {}),
      ...(options.fatal ? { fatal: true } : {}),
    });
  }

  private sendFatal(ws: WebSocket, code: ErrorCode, message: string, closeCode: number): void {
    this.send(ws, { type: 'error', code, message, fatal: true });
    try {
      ws.close(closeCode, code.toLowerCase().slice(0, 60));
    } catch {
      // The socket may already be closing.
    }
  }

  private broadcast(room: PersistedRoom, except?: WebSocket): void {
    const payload = JSON.stringify({
      type: 'state',
      snapshot: this.snapshot(room),
    } satisfies ServerMessage);
    for (const socket of this.ctx.getWebSockets(SOCKET_TAG)) {
      if (socket === except) continue;
      const attachment = readAttachment(socket);
      if (!attachment || attachment.replaced || attachment.seat === null) continue;
      if (socket.readyState !== OPEN_SOCKET) continue;
      try {
        socket.send(payload);
      } catch {
        // Ignore sockets that closed between the readiness check and send().
      }
    }
  }

  private nextDeadline(room: PersistedRoom): number {
    let deadline = room.expiresAt;
    if (room.status === 'waiting') {
      deadline = Math.min(deadline, room.createdAt + WAITING_TTL_MS);
    }
    if (room.emptySince !== null) {
      deadline = Math.min(deadline, room.emptySince + EMPTY_TTL_MS);
    }
    if (
      room.status === 'playing' &&
      room.match.config.timerEnabled &&
      room.turnEndsAt !== null
    ) {
      deadline = Math.min(deadline, room.turnEndsAt);
    }
    return deadline;
  }

  private async scheduleAlarm(room: PersistedRoom): Promise<void> {
    try {
      await this.ctx.storage.setAlarm(this.nextDeadline(room));
    } catch {
      // Alarm scheduling failure must not break the live in-memory room.
    }
  }

  private isExpired(room: PersistedRoom, now: number): boolean {
    if (now >= room.expiresAt) return true;
    if (room.status === 'waiting' && now >= room.createdAt + WAITING_TTL_MS) return true;
    if (room.emptySince !== null && now >= room.emptySince + EMPTY_TTL_MS) return true;
    return false;
  }

  private syncEmptySince(room: PersistedRoom, presence: [boolean, boolean], now: number): boolean {
    if (presence[0] || presence[1]) {
      if (room.emptySince === null) return false;
      room.emptySince = null;
      return true;
    }
    if (room.emptySince === null) {
      room.emptySince = now;
      return true;
    }
    return false;
  }

  private resetTurnTimer(room: PersistedRoom, now: number): void {
    if (room.status === 'playing' && room.match.config.timerEnabled) {
      room.turnEndsAt = now + room.match.config.timerDuration * 1000;
    } else {
      room.turnEndsAt = null;
    }
  }

  private finishAction(room: PersistedRoom, now: number): void {
    if (room.match.phase === 'finished') {
      room.status = 'finished';
      room.turnEndsAt = null;
      room.rematchVotes = [false, false];
    } else {
      room.status = 'playing';
      this.resetTurnTimer(room, now);
    }
  }

  private async expireRoom(): Promise<void> {
    const sockets = this.ctx.getWebSockets(SOCKET_TAG);
    this.room = null;
    for (const socket of sockets) {
      const attachment = readAttachment(socket);
      if (attachment) {
        try {
          socket.serializeAttachment({ ...attachment, seat: null, replaced: true });
        } catch {
          // The socket may already be closed.
        }
      }
      this.sendFatal(socket, 'ROOM_EXPIRED', errorMessage('ROOM_EXPIRED'), 4004);
    }
    this.ctx.storage.sql.exec('DELETE FROM room_state WHERE id = ?', ROOM_ROW_ID);
    try {
      await this.ctx.storage.deleteAlarm();
    } catch {
      // Nothing left to cancel.
    }
  }

  private async handleInit(request: Request): Promise<Response> {
    let body: unknown = null;
    try {
      body = (await request.json()) as unknown;
    } catch {
      return jsonResponse({ error: 'Invalid room payload.' }, 400);
    }
    const parsed = parseCreateRoomRequest(body);
    const rawCode =
      body && typeof body === 'object' && 'code' in body
        ? (body as { code?: unknown }).code
        : null;
    const code = normalizeRoomCode(rawCode);
    if (!parsed || !code) return jsonResponse({ error: 'Invalid room payload.' }, 400);

    const now = Date.now();
    if (this.room) {
      if (!this.isExpired(this.room, now)) {
        return jsonResponse({ error: 'Room code already in use.' }, 409);
      }
      await this.expireRoom();
    }

    const match = createMatch(parsed.config, [parsed.name, 'Player 2'], now);
    const room: PersistedRoom = {
      code,
      createdAt: now,
      expiresAt: now + HARD_TTL_MS,
      round: 1,
      revision: 1,
      status: 'waiting',
      match,
      seats: [{ guestId: parsed.guestId }, null],
      rematchVotes: [false, false],
      turnEndsAt: null,
      emptySince: now,
      lastActionRequestIds: [null, null],
    };
    this.room = room;
    this.saveRoom(room);
    await this.scheduleAlarm(room);
    return jsonResponse({ code }, 201);
  }

  private async handleHello(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: 'hello' }>,
  ): Promise<void> {
    const now = Date.now();
    const room = this.room;
    if (!room) {
      this.sendFatal(ws, 'ROOM_NOT_FOUND', errorMessage('ROOM_NOT_FOUND'), 4002);
      return;
    }
    if (this.isExpired(room, now)) {
      await this.expireRoom();
      return;
    }
    if (message.protocol !== PROTOCOL_VERSION) {
      this.sendFatal(ws, 'BAD_PROTOCOL', errorMessage('BAD_PROTOCOL'), 1008);
      return;
    }

    let seat: Seat | null = null;
    if (room.seats[0]?.guestId === message.guestId) seat = 0;
    else if (room.seats[1]?.guestId === message.guestId) seat = 1;

    if (seat === null) {
      if (room.seats[1] === null && room.status === 'waiting') {
        seat = 1;
        room.seats[1] = { guestId: message.guestId };
        const hostName = room.match.players[0].name;
        const requestedName = sanitizeName(message.name, 'Player 2');
        // Two tabs in the same browser share localStorage, so a guest opening
        // an invite link often sends the host's display name. Keep the seats
        // distinguishable until someone renames inline.
        const guestName =
          requestedName.toLocaleLowerCase() === hostName.toLocaleLowerCase()
            ? 'Player 2'
            : requestedName;
        room.match = createMatch(room.match.config, [hostName, guestName], now, {
          emitStart: 'matchStart',
        });
        room.status = 'playing';
        room.rematchVotes = [false, false];
        this.resetTurnTimer(room, now);
      } else {
        this.sendFatal(ws, 'ROOM_FULL', errorMessage('ROOM_FULL'), 4003);
        return;
      }
    }

    // A seat has one live connection. Reconnecting or copying a guest ID
    // replaces the previous socket; the old tab receives close code 4001.
    for (const other of this.ctx.getWebSockets(SOCKET_TAG)) {
      if (other === ws) continue;
      const attachment = readAttachment(other);
      if (attachment && attachment.seat === seat && !attachment.replaced) {
        try {
          other.serializeAttachment({ ...attachment, replaced: true });
          other.close(4001, 'replaced');
        } catch {
          // Ignore an already-closed duplicate.
        }
      }
    }

    ws.serializeAttachment({
      guestId: message.guestId,
      seat,
      replaced: false,
    } satisfies SocketAttachment);

    room.emptySince = null;
    room.revision += 1;
    this.saveRoom(room);

    this.send(ws, { type: 'welcome', seat, snapshot: this.snapshot(room) });
    // Whether the game just started or this is a reconnect, the other seat
    // needs the refreshed presence/state.
    this.broadcast(room, ws);
    await this.scheduleAlarm(room);
  }

  private async applyGameAction(
    ws: WebSocket,
    room: PersistedRoom,
    seat: Seat,
    action: 'roll' | 'hold',
    requestId: string,
  ): Promise<void> {
    // Idempotency: a duplicated/retried message for an action that was
    // already applied gets the current state back, never a second roll/hold.
    if (room.lastActionRequestIds[seat] === requestId) {
      this.send(ws, { type: 'state', snapshot: this.snapshot(room) });
      return;
    }
    if (room.status === 'finished' || room.match.phase === 'finished') {
      this.sendError(ws, 'GAME_FINISHED', { requestId });
      return;
    }
    if (room.status !== 'playing') {
      this.sendError(ws, 'GAME_NOT_ACTIVE', { requestId });
      return;
    }
    if (room.match.activeSeat !== seat) {
      this.sendError(ws, 'NOT_YOUR_TURN', { requestId });
      return;
    }

    const now = Date.now();
    try {
      if (action === 'roll') {
        const values = rollDice(diceCount(room.match.config));
        room.match = resolveRoll(room.match, seat, values, now);
      } else {
        if (room.match.players[seat].current <= 0) {
          this.sendError(ws, 'NOTHING_TO_HOLD', { requestId });
          return;
        }
        room.match = resolveHold(room.match, seat, now);
      }
    } catch (error) {
      if (error instanceof GameRuleError) {
        this.sendError(ws, protocolCodeForRuleError(error.code), {
          requestId,
          message: error.message,
        });
      } else {
        this.sendError(ws, 'INTERNAL', { requestId });
      }
      return;
    }

    this.finishAction(room, now);
    room.lastActionRequestIds[seat] = requestId;
    room.revision += 1;
    this.saveRoom(room);
    // Broadcast before awaiting alarm storage so players do not wait on an
    // extra storage round trip after every roll or hold.
    this.broadcast(room);
    // With no timer, the next deadline (expiry/empty TTL) is unchanged, so
    // skipping the redundant alarm write keeps the next action snappy.
    if (room.match.config.timerEnabled) {
      await this.scheduleAlarm(room);
    }
  }

  private async handleRematchVote(ws: WebSocket, room: PersistedRoom, seat: Seat): Promise<void> {
    if (room.status !== 'finished') {
      this.sendError(ws, 'GAME_NOT_ACTIVE', { message: 'A rematch can only be voted for after a game.' });
      return;
    }
    if (room.rematchVotes[seat]) return;

    const now = Date.now();
    room.rematchVotes[seat] = true;
    if (room.rematchVotes[0] && room.rematchVotes[1]) {
      room.round += 1;
      room.match = createRematch(room.match, now);
      room.status = 'playing';
      room.rematchVotes = [false, false];
      room.lastActionRequestIds = [null, null];
      this.resetTurnTimer(room, now);
    }
    room.revision += 1;
    this.saveRoom(room);
    this.broadcast(room);
    if (room.match.config.timerEnabled) {
      await this.scheduleAlarm(room);
    }
  }

  private async handleUpdateSettings(
    ws: WebSocket,
    room: PersistedRoom,
    seat: Seat,
    config: GameConfig,
  ): Promise<void> {
    if (seat !== 0) {
      this.sendError(ws, 'NOT_HOST');
      return;
    }
    if (room.match.settingsLocked || room.status === 'finished') {
      this.sendError(ws, 'SETTINGS_LOCKED');
      return;
    }
    try {
      room.match = applyConfig(room.match, config);
    } catch {
      this.sendError(ws, 'BAD_MESSAGE', { message: 'The game settings are invalid.' });
      return;
    }
    this.resetTurnTimer(room, Date.now());
    room.revision += 1;
    this.saveRoom(room);
    this.broadcast(room);
    await this.scheduleAlarm(room);
  }

  private async handleRename(ws: WebSocket, room: PersistedRoom, seat: Seat, name: string): Promise<void> {
    const clean = sanitizeName(name, `Player ${seat + 1}`);
    if (clean === room.match.players[seat].name) {
      this.send(ws, { type: 'state', snapshot: this.snapshot(room) });
      return;
    }
    room.match = setPlayerName(room.match, seat, clean);
    room.revision += 1;
    this.saveRoom(room);
    this.broadcast(room);
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/init') {
      return this.handleInit(request);
    }

    if (request.method === 'GET' && url.pathname.endsWith('/socket')) {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return jsonResponse({ error: 'WebSocket upgrade required.' }, 426);
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server, [SOCKET_TAG]);
      return new Response(null, { status: 101, webSocket: client });
    }

    return jsonResponse({ error: 'Not found.' }, 404);
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') {
      this.sendError(ws, 'BAD_MESSAGE', { message: 'Messages must be JSON text.' });
      return;
    }
    if (new TextEncoder().encode(message).length > MAX_MESSAGE_BYTES) {
      this.sendError(ws, 'BAD_MESSAGE', { message: 'Message is too large.' });
      return;
    }
    const parsed = parseJsonMessage(message);
    const clientMessage = parseClientMessage(parsed);
    if (!clientMessage) {
      this.sendError(ws, 'BAD_MESSAGE', { message: 'Malformed client message.' });
      return;
    }

    if (clientMessage.type === 'ping') {
      this.send(ws, { type: 'pong', serverNow: Date.now() });
      return;
    }
    if (clientMessage.type === 'hello') {
      await this.handleHello(ws, clientMessage);
      return;
    }

    const room = this.room;
    if (!room) {
      this.sendFatal(ws, 'ROOM_NOT_FOUND', errorMessage('ROOM_NOT_FOUND'), 4002);
      return;
    }
    if (this.isExpired(room, Date.now())) {
      await this.expireRoom();
      return;
    }

    const attachment = readAttachment(ws);
    if (!attachment || attachment.seat === null || attachment.replaced) {
      this.sendFatal(ws, 'NOT_SEATED', 'Join a seat before sending game actions.', 1008);
      return;
    }
    const seat = attachment.seat;

    switch (clientMessage.type) {
      case 'roll':
      case 'hold':
        await this.applyGameAction(ws, room, seat, clientMessage.type, clientMessage.requestId);
        return;
      case 'rematchVote':
        await this.handleRematchVote(ws, room, seat);
        return;
      case 'rename':
        await this.handleRename(ws, room, seat, clientMessage.name);
        return;
      case 'updateSettings':
        await this.handleUpdateSettings(ws, room, seat, clientMessage.config);
        return;
      case 'leave':
        try {
          ws.close(1000, 'leave');
        } catch {
          // Already closing.
        }
        return;
      default:
        this.sendError(ws, 'BAD_MESSAGE');
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // The peer may already have completed the close handshake.
    }

    const room = this.room;
    if (!room) return;
    const attachment = readAttachment(ws);
    if (!attachment || attachment.seat === null || attachment.replaced) return;

    const now = Date.now();
    const presence = this.computePresence(ws);
    if (!presence[0] && !presence[1]) {
      room.emptySince = now;
    }
    room.revision += 1;
    this.saveRoom(room);
    this.broadcast(room, ws);
    await this.scheduleAlarm(room);
  }

  override async alarm(): Promise<void> {
    const room = this.room;
    if (!room) return;

    const now = Date.now();
    const presence = this.computePresence();
    const emptyChanged = this.syncEmptySince(room, presence, now);
    if (emptyChanged) this.saveRoom(room);

    if (this.isExpired(room, now)) {
      await this.expireRoom();
      return;
    }

    if (
      room.status === 'playing' &&
      room.match.config.timerEnabled &&
      room.turnEndsAt !== null &&
      now >= room.turnEndsAt
    ) {
      room.match = resolveTimeout(room.match, now);
      this.finishAction(room, now);
      room.revision += 1;
      this.saveRoom(room);
      this.broadcast(room);
    }

    await this.scheduleAlarm(room);
  }
}
