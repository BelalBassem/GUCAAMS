import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { readFile } from 'node:fs/promises';
import roomRoutes from '../routes/roomRoutes.js';
import User, { ROLES } from '../models/userModel.js';
import Room, { ROOM_TYPES } from '../models/roomModel.js';
import { ROOM_SEED, seedRooms } from '../seedRooms.js';

test('room catalog has the requested types and a unique 179-location seed', async (t) => {
  const byType = Object.groupBy(ROOM_SEED, (room) => room.roomType);
  assert.deepEqual(ROOM_TYPES, ['LECTURE', 'TUTORIAL', 'LAB']);
  assert.equal(byType.LECTURE.length, 11);
  assert.equal(byType.TUTORIAL.length, 108);
  assert.equal(byType.LAB.length, 60);
  assert.equal(ROOM_SEED.length, 179);
  assert.equal(new Set(ROOM_SEED.map((room) => room.roomLocation)).size, 179);
  for (const location of ['C7.218', 'C7.220', 'C7.320']) {
    assert.ok(ROOM_SEED.some((room) => room.roomType === 'LAB' && room.roomLocation === location));
  }
  assert.equal(ROOM_SEED[0].roomLocation, 'H5');
  assert.equal(ROOM_SEED[10].roomLocation, 'H15');

  await assert.doesNotReject(new Room({ roomType: 'LECTURE', roomLocation: 'H5' }).validate());
  await assert.rejects(new Room({ roomType: 'OFFICE', roomLocation: 'A1' }).validate());

  const calls = [];
  t.mock.method(Room, 'bulkWrite', async (operations, options) => {
    calls.push({ operations, options });
    return { upsertedCount: 0 };
  });
  await seedRooms();
  await seedRooms();
  assert.equal(calls.length, 2);
  for (const { operations } of calls) {
    assert.equal(operations.length, 179);
    assert.ok(operations.every(({ updateOne }) => updateOne.upsert === true));
    assert.equal(new Set(operations.map(({ updateOne }) => updateOne.filter.roomLocation)).size, 179);
  }
  assert.deepEqual(calls[0].operations, calls[1].operations);
});

test('GET /api/rooms requires authentication but allows every authenticated role', async (t) => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'room-route-test-secret';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });

  const userId = String(new mongoose.Types.ObjectId());
  const rooms = [{ roomType: 'LECTURE', roomLocation: 'H5' }];
  let user;
  t.mock.method(User, 'findById', () => ({ select: async () => user }));
  t.mock.method(Room, 'find', () => ({ sort: async () => rooms }));
  const token = jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET);

  function request(role, authorization = `Bearer ${token}`) {
    user = role ? { _id: userId, role, isActive: true, tokenVersion: 0 } : undefined;
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; resolve(this); return this; },
      };
      const req = { method: 'GET', url: '/', get: () => authorization };
      Promise.resolve(roomRoutes.handle(req, res, (error) => {
        reject(error ?? new Error('Route did not handle request'));
      })).catch(reject);
    });
  }

  for (const role of ROLES) {
    const response = await request(role);
    assert.equal(response.statusCode, 200, role);
    assert.deepEqual(response.body, { rooms });
  }
  assert.equal((await request(undefined, '')).statusCode, 401);
  assert.equal((await request(undefined, 'Bearer invalid')).statusCode, 401);

  const routes = roomRoutes.stack.filter((layer) => layer.route);
  assert.equal(routes.length, 1);
  assert.deepEqual(Object.keys(routes[0].route.methods), ['get']);
  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /app\.use\('\/api\/rooms', roomRoutes\)/);
});
