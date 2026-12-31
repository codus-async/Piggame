import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import {
  PROTOCOL_VERSION,
  isValidRoomCode,
  type ClientMessage,
  type RoomSnapshot,
  type ServerMessage,
} from '@shared/protocol';
import { DEFAULT_CONFIG, type GameConfig, type MatchState } from '@shared/types';
import type { Env } from '../../worker/room';
import {
  EMPTY_TTL_MS,
  WAITING_TTL_MS,
} from '../../worker/room';

const GUEST_A = 'guest_aaaaaaaaaaaaaaaa';
const GUEST_B = 'guest_bbbbbbbbbbbbbbbb';
const GUEST_C = 'guest_cccccccccccccccc';
const ORIGIN = 'https://pig-game.test';

const rooms = (): Env['ROOMS'] => (env as unknown as Env).ROOMS;

interface PendingWaiter {
  predicate: (message: ServerMessage) => boolean;
  resolve: (message: ServerMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ClosedInfo {
  code: number;
  reason: string;
}

class TestSocket {
  readonly ws: WebSocket;
  readonly closed: Promise<ClosedInfo>;
  private queue: ServerMessage[] = [];
  private waiters: PendingWaiter[] = [];
  private closeInfo: ClosedInfo | null = null;
  private closeResolvers: Array<(info: ClosedInfo) => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.closed = new Promise<ClosedInfo>(resolve => {
      this.closeResolvers.push(resolve);
      if (this.closeInfo) resolve(this.closeInfo);
    });
    ws.addEventListener('message', event => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      const index = this.waiters.findIndex(waiter => waiter.predicate(message));
      if (index >= 0) {
        const waiter = this.waiters.splice(index, 1)[0];
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else {
        this.queue.push(message);
      }
    });
    ws.addEventListener('close', event => {
      this.closeInfo = { code: event.code, reason: event.reason };
      for (const resolve of this.closeResolvers.splice(0)) resolve(this.closeInfo);
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`Socket closed (${event.code}) while waiting for a message`));
      }
    });
  }

  static async open(code: string): Promise<TestSocket> {
    const response = await SELF.fetch(`${ORIGIN}/api/rooms/${code}/socket`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(response.status).toBe(101);
    const ws = response.webSocket;
    if (!ws) throw new Error('Expected an upgraded WebSocket response');
    ws.accept();
    return new TestSocket(ws);
  }

  send(message: ClientMessage): void {
    this.ws.send(JSON.stringify(message));
  }

  hello(guestId: string, name: string): void {
    this.send({ type: 'hello', protocol: PROTOCOL_VERSION, guestId, name });
  }

  next(
    predicate: (message: ServerMessage) => boolean,
    timeoutMs = 4000,
  ): Promise<ServerMessage> {
    const index = this.queue.findIndex(predicate);
    if (index >= 0) {
      return Promise.resolve(this.queue.splice(index, 1)[0]);
    }
    return new Promise<ServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        const waiterIndex = this.waiters.findIndex(waiter => waiter.timer === timer);
        if (waiterIndex >= 0) this.waiters.splice(waiterIndex, 1);
        reject(
          new Error(
            `Timed out waiting for server message. Queued: ${JSON.stringify(this.queue)}`,
          ),
        );
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  async nextType<T extends ServerMessage['type']>(
    type: T,
    predicate: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const message = await this.next(
      candidate => candidate.type === type && predicate(candidate as Extract<ServerMessage, { type: T }>),
    );
    return message as Extract<ServerMessage, { type: T }>;
  }

  close(code = 1000, reason = 'bye'): void {
    try {
      this.ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }
}

async function createRoom(
  config: Partial<GameConfig> = {},
  guestId = GUEST_A,
  name = 'Ada',
): Promise<string> {
  const response = await SELF.fetch(`${ORIGIN}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      guestId,
      name,
      config: { ...DEFAULT_CONFIG, ...config },
    }),
  });
  expect(response.status).toBe(201);
  const payload = (await response.json()) as { code: string };
  expect(isValidRoomCode(payload.code)).toBe(true);
  return payload.code;
}

interface Joined {
  socket: TestSocket;
  seat: 0 | 1;
  snapshot: RoomSnapshot;
}

async function join(code: string, guestId: string, name: string): Promise<Joined> {
  const socket = await TestSocket.open(code);
  socket.hello(guestId, name);
  const welcome = await socket.nextType('welcome');
  return { socket, seat: welcome.seat, snapshot: welcome.snapshot };
}

async function createStartedRoom(
  config: Partial<GameConfig> = {},
): Promise<{ code: string; a: Joined; b: Joined; aStarted: RoomSnapshot }> {
  const code = await createRoom(config);
  const a = await join(code, GUEST_A, 'Ada');
  const b = await join(code, GUEST_B, 'Grace');
  const aState = await a.socket.nextType('state', message => message.snapshot.status === 'playing');
  return { code, a, b, aStarted: aState.snapshot };
}

interface InspectableRoom {
  room: {
    code: string;
    createdAt: number;
    expiresAt: number;
    round: number;
    revision: number;
    status: 'waiting' | 'playing' | 'finished';
    match: MatchState;
    seats: Array<{ guestId: string } | null>;
    rematchVotes: [boolean, boolean];
    turnEndsAt: number | null;
    emptySince: number | null;
  } | null;
  saveRoom(room: unknown): void;
}

async function inspectRoom(
  code: string,
  mutate: (room: NonNullable<InspectableRoom['room']>, state: DurableObjectState) => void | Promise<void>,
): Promise<void> {
  const stub = rooms().getByName(code);
  await runInDurableObject(stub as unknown as DurableObjectStub, async (instance, state) => {
    const target = instance as unknown as InspectableRoom;
    if (!target.room) throw new Error('Room state is missing');
    await mutate(target.room, state);
    target.saveRoom(target.room);
  });
}

describe('Worker API', () => {
  it('serves health, validates room creation and rejects non-upgrade socket requests', async () => {
    const health = await SELF.fetch(`${ORIGIN}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, service: 'pig-game' });

    const invalid = await SELF.fetch(`${ORIGIN}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guestId: 'bad', name: 'Ada', config: DEFAULT_CONFIG }),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: expect.any(String) });

    const malformed = await SELF.fetch(`${ORIGIN}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{nope',
    });
    expect(malformed.status).toBe(400);

    const code = await createRoom({ targetScore: 50, twoDice: true, doublesBonus: true });
    expect(code).toHaveLength(5);

    const noUpgrade = await SELF.fetch(`${ORIGIN}/api/rooms/${code}/socket`);
    expect(noUpgrade.status).toBe(426);

    const badCode = await SELF.fetch(`${ORIGIN}/api/rooms/abc/socket`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(badCode.status).toBe(400);

    const missingApi = await SELF.fetch(`${ORIGIN}/api/nope`);
    expect(missingApi.status).toBe(404);
  });

  it('allows the configured frontend origins through CORS and preflight', async () => {
    const allowedOrigin = 'https://piggame-bice.vercel.app';
    const preflight = await SELF.fetch(`${ORIGIN}/api/rooms`, {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(allowedOrigin);
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('content-type');
    expect(preflight.headers.get('vary')).toContain('Origin');

    const created = await SELF.fetch(`${ORIGIN}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Origin: allowedOrigin },
      body: JSON.stringify({
        guestId: GUEST_A,
        name: 'Ada',
        config: DEFAULT_CONFIG,
      }),
    });
    expect(created.status).toBe(201);
    expect(created.headers.get('access-control-allow-origin')).toBe(allowedOrigin);

    const blocked = await SELF.fetch(`${ORIGIN}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(blocked.status).toBe(200);
    expect(blocked.headers.get('access-control-allow-origin')).toBeNull();

    const blockedPreflight = await SELF.fetch(`${ORIGIN}/api/rooms`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    expect(blockedPreflight.status).toBe(204);
    expect(blockedPreflight.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('authoritative room flow', () => {
  it('creates, joins, enforces host settings, ownership and server-side dice', async () => {
    const code = await createRoom({
      targetScore: 150,
      twoDice: true,
      doublesBonus: true,
    });
    const a = await join(code, GUEST_A, 'Ada');
    expect(a.seat).toBe(0);
    expect(a.snapshot.status).toBe('waiting');
    expect(a.snapshot.presence).toEqual([true, false]);
    expect(a.snapshot.match.players[0].name).toBe('Ada');
    expect(a.snapshot.match.config).toMatchObject({
      targetScore: 150,
      twoDice: true,
      doublesBonus: true,
    });
    expect(a.snapshot.match.eventSeq).toBe(0);
    expect(a.snapshot.turnEndsAt).toBeNull();

    // Host may edit settings while waiting for an opponent.
    a.socket.send({
      type: 'updateSettings',
      config: { ...DEFAULT_CONFIG, targetScore: 100, twoDice: true, doublesBonus: true },
    });
    const waitingUpdate = await a.socket.nextType(
      'state',
      message => message.snapshot.status === 'waiting' && message.snapshot.match.config.targetScore === 100,
    );
    expect(waitingUpdate.snapshot.match.config.twoDice).toBe(true);

    const b = await join(code, GUEST_B, 'Grace');
    expect(b.seat).toBe(1);
    expect(b.snapshot.status).toBe('playing');
    expect(b.snapshot.presence).toEqual([true, true]);
    expect(b.snapshot.match.players.map(player => player.name)).toEqual(['Ada', 'Grace']);
    expect(b.snapshot.match.activeSeat).toBe(0);
    expect(b.snapshot.match.settingsLocked).toBe(false);
    expect(b.snapshot.match.eventSeq).toBe(1);
    expect(b.snapshot.match.config.targetScore).toBe(100);

    const started = await a.socket.nextType(
      'state',
      message => message.snapshot.status === 'playing' && message.snapshot.match.players[1].name === 'Grace',
    );
    expect(started.snapshot.presence).toEqual([true, true]);

    // Non-host settings are rejected without changing state.
    b.socket.send({ type: 'updateSettings', config: { ...DEFAULT_CONFIG, targetScore: 50 } });
    const notHost = await b.socket.nextType('error');
    expect(notHost).toMatchObject({ code: 'NOT_HOST' });
    expect(notHost.fatal).toBeUndefined();

    // Out-of-turn roll is rejected and correlated by requestId.
    b.socket.send({ type: 'roll', requestId: 'guest-roll' });
    const notYourTurn = await b.socket.nextType('error');
    expect(notYourTurn).toMatchObject({ code: 'NOT_YOUR_TURN', requestId: 'guest-roll' });

    // Host rolls: values come from the server, never from the client message.
    const beforeRoll = Date.now();
    a.socket.send({ type: 'roll', requestId: 'host-roll-1' });
    const rolled = await a.socket.nextType('state', message => message.snapshot.match.stats.rolls === 1);
    const bRolled = await b.socket.nextType('state', message => message.snapshot.match.stats.rolls === 1);
    expect(bRolled.snapshot.revision).toBe(rolled.snapshot.revision);
    expect(rolled.snapshot.serverNow).toBeGreaterThanOrEqual(beforeRoll);
    const lastRoll = rolled.snapshot.match.lastEvent;
    expect(lastRoll?.seat).toBe(0);
    expect(['roll', 'doubles', 'bust', 'snakeEyes']).toContain(lastRoll?.type);
    expect(lastRoll?.dice).toHaveLength(2);
    for (const value of lastRoll?.dice ?? []) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThanOrEqual(6);
    }
    expect(rolled.snapshot.match.settingsLocked).toBe(true);

    // Settings lock after the very first roll, even for the host.
    a.socket.send({ type: 'updateSettings', config: { ...DEFAULT_CONFIG, targetScore: 200 } });
    const locked = await a.socket.nextType('error');
    expect(locked).toMatchObject({ code: 'SETTINGS_LOCKED' });

    if (rolled.snapshot.match.activeSeat === 0) {
      // A safe roll keeps the turn: host can hold and hand over to guest.
      a.socket.send({ type: 'hold', requestId: 'host-hold-1' });
      const held = await a.socket.nextType(
        'state',
        message => message.snapshot.match.activeSeat === 1 && message.snapshot.match.stats.rolls === 1,
      );
      expect(['hold', 'win']).toContain(held.snapshot.match.lastEvent?.type);
      expect(held.snapshot.match.players[0].score).toBeGreaterThan(0);

      b.socket.send({ type: 'hold', requestId: 'guest-hold-empty' });
      const nothing = await b.socket.nextType('error');
      expect(nothing).toMatchObject({ code: 'NOTHING_TO_HOLD', requestId: 'guest-hold-empty' });

      b.socket.send({ type: 'roll', requestId: 'guest-roll-1' });
      const guestRolled = await b.socket.nextType(
        'state',
        message => message.snapshot.match.stats.rolls === 2,
      );
      expect(guestRolled.snapshot.match.lastEvent?.seat).toBe(1);
    } else {
      // A bust or snake eyes already handed the turn to the guest.
      expect(['bust', 'snakeEyes']).toContain(lastRoll?.type);
      b.socket.send({ type: 'hold', requestId: 'guest-hold-empty' });
      const nothing = await b.socket.nextType('error');
      expect(nothing).toMatchObject({ code: 'NOTHING_TO_HOLD', requestId: 'guest-hold-empty' });

      b.socket.send({ type: 'roll', requestId: 'guest-roll-1' });
      const guestRolled = await b.socket.nextType(
        'state',
        message => message.snapshot.match.stats.rolls === 2,
      );
      expect(guestRolled.snapshot.match.lastEvent?.seat).toBe(1);
    }

    // Unknown or malformed messages receive a non-fatal error.
    b.socket.ws.send('not-json');
    const badMessage = await b.socket.nextType('error');
    expect(badMessage).toMatchObject({ code: 'BAD_MESSAGE' });

    a.socket.close();
    b.socket.close();
  });

  it('applies a roll only once when the same requestId is sent twice', async () => {
    const { a, b } = await createStartedRoom();

    a.socket.send({ type: 'roll', requestId: 'dup-roll-1' });
    const rolled = await a.socket.nextType(
      'state',
      message => message.snapshot.match.stats.rolls === 1,
    );

    // A duplicated/retried message must not roll again; the server answers
    // with the current state at the same revision.
    a.socket.send({ type: 'roll', requestId: 'dup-roll-1' });
    const replayed = await a.socket.nextType('state');
    expect(replayed.snapshot.match.stats.rolls).toBe(1);
    expect(replayed.snapshot.revision).toBe(rolled.snapshot.revision);

    a.socket.close();
    b.socket.close();
  });

  it('keeps seats distinguishable when a guest joins with the host name', async () => {
    const code = await createRoom({ timerEnabled: false });
    const a = await join(code, GUEST_A, 'Ada');
    const b = await join(code, GUEST_B, 'Ada');

    expect(a.seat).toBe(0);
    expect(b.seat).toBe(1);
    expect(b.snapshot.status).toBe('playing');
    expect(b.snapshot.match.players.map(player => player.name)).toEqual(['Ada', 'Player 2']);

    const started = await a.socket.nextType(
      'state',
      message => message.snapshot.status === 'playing',
    );
    expect(started.snapshot.match.players.map(player => player.name)).toEqual(['Ada', 'Player 2']);

    // Reconnecting still keeps the assigned name; an explicit rename still works.
    b.socket.close();
    const b2 = await join(code, GUEST_B, 'Someone Else');
    expect(b2.seat).toBe(1);
    expect(b2.snapshot.match.players[1].name).toBe('Player 2');

    b2.socket.send({ type: 'rename', name: 'Grace' });
    const renamed = await a.socket.nextType(
      'state',
      message => message.snapshot.match.players[1].name === 'Grace',
    );
    expect(renamed.snapshot.match.players.map(player => player.name)).toEqual(['Ada', 'Grace']);

    a.socket.close();
    b2.socket.close();
  });

  it('renames players, tracks presence and reconnects by guest ID while replacing duplicates', async () => {
    const { code, a, b } = await createStartedRoom();

    a.socket.send({ type: 'rename', name: '  Ada   Lovelace ' });
    const renamed = await b.socket.nextType(
      'state',
      message => message.snapshot.match.players[0].name === 'Ada Lovelace',
    );
    expect(renamed.snapshot.match.players[0].name).toBe('Ada Lovelace');
    await a.socket.nextType('state', message => message.snapshot.match.players[0].name === 'Ada Lovelace');

    // Guest disconnects: the host sees presence drop while the seat stays bound.
    b.socket.close();
    const offline = await a.socket.nextType(
      'state',
      message => message.snapshot.presence[1] === false,
    );
    expect(offline.snapshot.presence).toEqual([true, false]);
    expect(offline.snapshot.match.players[1].name).toBe('Grace');
    expect(offline.snapshot.status).toBe('playing');

    // Refreshing with the same guest ID reconnects to the same seat and state.
    const b2 = await join(code, GUEST_B, 'Ignored On Reconnect');
    expect(b2.seat).toBe(1);
    expect(b2.snapshot.match.players[1].name).toBe('Grace');
    expect(b2.snapshot.match.players[0].name).toBe('Ada Lovelace');
    expect(b2.snapshot.presence).toEqual([true, true]);
    expect(b2.snapshot.revision).toBeGreaterThan(offline.snapshot.revision);
    const onlineAgain = await a.socket.nextType(
      'state',
      message => message.snapshot.presence[1] === true && message.snapshot.revision === b2.snapshot.revision,
    );
    expect(onlineAgain.snapshot.presence).toEqual([true, true]);

    // A second live connection for the same guest replaces the first with 4001.
    const a2 = await join(code, GUEST_A, 'Ada Lovelace');
    expect(a2.seat).toBe(0);
    const oldA = await a.socket.closed;
    expect(oldA.code).toBe(4001);
    const seenByB = await b2.socket.nextType(
      'state',
      message => message.snapshot.revision === a2.snapshot.revision,
    );
    expect(seenByB.snapshot.presence).toEqual([true, true]);

    // A third guest is refused because both seats are bound.
    const c = await TestSocket.open(code);
    c.hello(GUEST_C, 'Mallory');
    const full = await c.nextType('error');
    expect(full).toMatchObject({ code: 'ROOM_FULL', fatal: true });
    expect((await c.closed).code).toBe(4003);

    // Protocol mismatches are fatal and do not disturb the room.
    const stale = await TestSocket.open(code);
    stale.send({ type: 'hello', protocol: 999, guestId: GUEST_C, name: 'Old client' });
    const protocol = await stale.nextType('error');
    expect(protocol).toMatchObject({ code: 'BAD_PROTOCOL', fatal: true });
    await stale.closed;

    a2.socket.close();
    b2.socket.close();
  });
});

describe('server timers and rematches', () => {
  it('runs the DO alarm for timeout auto-hold/win and starts a rematch after both votes', async () => {
    const config: Partial<GameConfig> = {
      targetScore: 50,
      timerEnabled: true,
      timerDuration: 15,
    };
    const { code, a, b, aStarted } = await createStartedRoom(config);

    expect(aStarted.turnEndsAt).not.toBeNull();
    expect(aStarted.turnEndsAt!).toBeGreaterThan(aStarted.serverNow);
    expect(aStarted.turnEndsAt!).toBeLessThanOrEqual(aStarted.serverNow + 15_000 + 1000);

    // Before the game ends, rematch votes are rejected.
    a.socket.send({ type: 'rematchVote' });
    const tooEarly = await a.socket.nextType('error');
    expect(tooEarly).toMatchObject({ code: 'GAME_NOT_ACTIVE' });

    // Seed a winning timeout: host has 46 banked and 6 unbanked, so the alarm's
    // auto-hold reaches 52 and wins. Move the deadline into the past and run
    // the scheduled alarm directly so the test is deterministic and instant.
    const stub = rooms().getByName(code);
    await runInDurableObject(stub as unknown as DurableObjectStub, async (instance, state) => {
      const target = instance as unknown as InspectableRoom;
      if (!target.room) throw new Error('Room state is missing');
      target.room.match.players[0].score = 46;
      target.room.match.players[0].current = 6;
      target.room.turnEndsAt = Date.now() - 10;
      target.saveRoom(target.room);
      await state.storage.setAlarm(Date.now() + 60_000);
    });
    expect(await runDurableObjectAlarm(stub as unknown as DurableObjectStub)).toBe(true);

    const timedOut = await a.socket.nextType(
      'state',
      message => message.snapshot.status === 'finished',
    );
    const bTimedOut = await b.socket.nextType(
      'state',
      message => message.snapshot.status === 'finished',
    );
    expect(bTimedOut.snapshot.match.winner).toBe(0);
    expect(timedOut.snapshot.match.winner).toBe(0);
    expect(timedOut.snapshot.match.players[0].score).toBe(52);
    expect(timedOut.snapshot.match.players[0].current).toBe(0);
    expect(timedOut.snapshot.match.lastEvent).toMatchObject({
      type: 'win',
      seat: 0,
      reason: 'timeout',
    });
    expect(timedOut.snapshot.match.settingsLocked).toBe(true);
    expect(timedOut.snapshot.turnEndsAt).toBeNull();

    // After a finish, rematch votes need both seats.
    a.socket.send({ type: 'rematchVote' });
    const oneVote = await a.socket.nextType(
      'state',
      message => message.snapshot.rematchVotes[0] === true,
    );
    expect(oneVote.snapshot.status).toBe('finished');
    expect(oneVote.snapshot.rematchVotes).toEqual([true, false]);
    expect(oneVote.snapshot.round).toBe(1);

    b.socket.send({ type: 'rematchVote' });
    const rematchA = await a.socket.nextType(
      'state',
      message => message.snapshot.status === 'playing' && message.snapshot.round === 2,
    );
    const rematchB = await b.socket.nextType(
      'state',
      message => message.snapshot.status === 'playing' && message.snapshot.round === 2,
    );
    for (const snapshot of [rematchA.snapshot, rematchB.snapshot]) {
      expect(snapshot.match.players.map(player => player.name)).toEqual(['Ada', 'Grace']);
      expect(snapshot.match.players.map(player => player.score)).toEqual([0, 0]);
      expect(snapshot.match.players.map(player => player.current)).toEqual([0, 0]);
      expect(snapshot.match.phase).toBe('playing');
      expect(snapshot.match.winner).toBeNull();
      expect(snapshot.match.settingsLocked).toBe(true);
      expect(snapshot.match.config.targetScore).toBe(50);
      expect(snapshot.match.lastEvent?.type).toBe('rematch');
      expect(snapshot.rematchVotes).toEqual([false, false]);
      expect(snapshot.turnEndsAt).not.toBeNull();
    }
    expect(rematchA.snapshot.match.eventSeq).toBe(rematchB.snapshot.match.eventSeq);

    a.socket.close();
    b.socket.close();
  });

  it('auto-holds without winning on timeout and resets the deadline for the next turn', async () => {
    const { code, a, b } = await createStartedRoom({
      targetScore: 100,
      timerEnabled: true,
      timerDuration: 15,
    });
    const stub = rooms().getByName(code);
    await runInDurableObject(stub as unknown as DurableObjectStub, async (instance, state) => {
      const target = instance as unknown as InspectableRoom;
      if (!target.room) throw new Error('Room state is missing');
      target.room.match.players[0].current = 7;
      target.room.turnEndsAt = Date.now() - 10;
      target.saveRoom(target.room);
      await state.storage.setAlarm(Date.now() + 60_000);
    });
    await runDurableObjectAlarm(stub as unknown as DurableObjectStub);

    const afterTimeout = await a.socket.nextType(
      'state',
      message => message.snapshot.match.lastEvent?.reason === 'timeout',
    );
    expect(afterTimeout.snapshot.status).toBe('playing');
    expect(afterTimeout.snapshot.match.activeSeat).toBe(1);
    expect(afterTimeout.snapshot.match.players[0].score).toBe(7);
    expect(afterTimeout.snapshot.match.players[0].current).toBe(0);
    expect(afterTimeout.snapshot.match.lastEvent).toMatchObject({
      type: 'hold',
      seat: 0,
      reason: 'timeout',
    });
    expect(afterTimeout.snapshot.turnEndsAt).not.toBeNull();
    expect(afterTimeout.snapshot.turnEndsAt!).toBeGreaterThan(afterTimeout.snapshot.serverNow);

    // The next turn belongs to seat 1; seat 0 can no longer act.
    a.socket.send({ type: 'roll', requestId: 'late-host-roll' });
    const notYourTurn = await a.socket.nextType('error');
    expect(notYourTurn).toMatchObject({ code: 'NOT_YOUR_TURN', requestId: 'late-host-roll' });

    a.socket.close();
    b.socket.close();
  });
});

describe('room expiry', () => {
  it('expires an unjoined waiting room at 30 minutes and notifies connected guests', async () => {
    const code = await createRoom({ timerEnabled: false });
    const a = await join(code, GUEST_A, 'Ada');
    expect(a.snapshot.status).toBe('waiting');

    const stub = rooms().getByName(code);
    await inspectRoom(code, async (room, state) => {
      // Host is connected, so only the waiting-room limit applies.
      room.createdAt = Date.now() - WAITING_TTL_MS - 1000;
      await state.storage.setAlarm(Date.now() + 60_000);
    });
    expect(await runDurableObjectAlarm(stub as unknown as DurableObjectStub)).toBe(true);

    const expired = await a.socket.nextType('error');
    expect(expired).toMatchObject({ code: 'ROOM_EXPIRED', fatal: true });
    expect((await a.socket.closed).code).toBe(4004);

    // The room row is gone, so the same code now reports not found.
    const again = await TestSocket.open(code);
    again.hello(GUEST_A, 'Ada');
    const notFound = await again.nextType('error');
    expect(notFound).toMatchObject({ code: 'ROOM_NOT_FOUND', fatal: true });
    expect((await again.closed).code).toBe(4002);
  });

  it('expires a room with nobody connected after 10 minutes', async () => {
    const code = await createRoom({ timerEnabled: false });
    const a = await join(code, GUEST_A, 'Ada');
    a.socket.close();
    // Give the close handler a moment to persist emptySince, then age it.
    await new Promise(resolve => setTimeout(resolve, 50));

    const stub = rooms().getByName(code);
    await inspectRoom(code, async (room, state) => {
      expect(room.emptySince).not.toBeNull();
      room.emptySince = Date.now() - EMPTY_TTL_MS - 1000;
      await state.storage.setAlarm(Date.now() + 60_000);
    });
    expect(await runDurableObjectAlarm(stub as unknown as DurableObjectStub)).toBe(true);

    const again = await TestSocket.open(code);
    again.hello(GUEST_A, 'Ada');
    const notFound = await again.nextType('error');
    expect(notFound).toMatchObject({ code: 'ROOM_NOT_FOUND', fatal: true });
    expect((await again.closed).code).toBe(4002);
  });

  it('rejects an already-expired room at hello with 4004', async () => {
    const code = await createRoom({ timerEnabled: false });
    await inspectRoom(code, room => {
      room.expiresAt = Date.now() - 1;
    });
    const socket = await TestSocket.open(code);
    socket.hello(GUEST_A, 'Ada');
    const expired = await socket.nextType('error');
    expect(expired).toMatchObject({ code: 'ROOM_EXPIRED', fatal: true });
    expect((await socket.closed).code).toBe(4004);
  });
});
