import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { readFile } from 'node:fs/promises';
import roomRoutes from '../routes/roomRoutes.js';
import User, { ROLES } from '../models/userModel.js';
import Room, { ROOM_TYPES } from '../models/roomModel.js';
import { ROOM_SEED, seedRooms } from '../seeds/seedRooms.js';

test('room catalog contains the 237 distinct GUC schedule location codes', async () => {
  const byType = Object.groupBy(ROOM_SEED, (room) => room.roomType);
  assert.deepEqual(ROOM_TYPES, ['LECTURE', 'TUTORIAL', 'LAB']);
  assert.equal(byType.LECTURE.length, 20);
  assert.equal(byType.TUTORIAL.length, 126);
  assert.equal(byType.LAB.length, 91);
  assert.equal(ROOM_SEED.length, 237);
  assert.equal(new Set(ROOM_SEED.map((room) => room.roomLocation)).size, 237);
  for (const location of ['C7.119', 'C7.220', 'D2.102-MD', 'B6.0X1']) {
    assert.ok(ROOM_SEED.some((room) => room.roomType === 'LAB' && room.roomLocation === location));
  }
  assert.equal(ROOM_SEED[0].roomLocation, 'H1');
  assert.equal(ROOM_SEED[19].roomLocation, 'H21');

  await assert.doesNotReject(new Room({ roomType: 'LECTURE', roomLocation: 'H5' }).validate());
  await assert.rejects(new Room({ roomType: 'OFFICE', roomLocation: 'A1' }).validate());
});

test('room seed renames by ID, inserts missing codes, and can be rerun', async (t) => {
  const legacy = { _id: new mongoose.Types.ObjectId(), roomType: 'TUTORIAL', roomLocation: 'C4.102' };
  const exact = { _id: new mongoose.Types.ObjectId(), roomType: 'LECTURE', roomLocation: 'H5' };
  const rooms = [legacy, exact];
  const session = {};
  t.mock.method(Room.db, 'transaction', async (callback) => callback(session));
  t.mock.method(Room, 'find', () => ({ session: () => ({ lean: async () => rooms }) }));
  const write = t.mock.method(Room, 'bulkWrite', async (operations, options) => {
    assert.equal(options.session, session);
    assert.equal(options.ordered, true);
    assert.equal(operations.length, 236);
    const [{ updateOne: rename }, ...inserts] = operations;
    assert.deepEqual(rename.filter, { _id: legacy._id, roomLocation: 'C4.102', roomType: 'TUTORIAL' });
    assert.deepEqual(rename.update, { $set: { roomLocation: 'C2.102' } });
    legacy.roomLocation = rename.update.$set.roomLocation;
    for (const { updateOne } of inserts) {
      assert.equal(updateOne.upsert, true);
      assert.equal(updateOne.filter.roomLocation, updateOne.update.$setOnInsert.roomLocation);
      rooms.push({ _id: new mongoose.Types.ObjectId(), ...updateOne.update.$setOnInsert });
    }
    return { modifiedCount: 1, upsertedCount: inserts.length };
  });
  assert.deepEqual(await seedRooms({ preview: true }), { renamedCount: 1, insertedCount: 235 });
  assert.equal(write.mock.callCount(), 0);
  assert.deepEqual(await seedRooms(), { renamedCount: 1, insertedCount: 235 });
  assert.deepEqual(await seedRooms(), { renamedCount: 0, insertedCount: 0 });
  assert.equal(write.mock.callCount(), 1);
  assert.equal(new Set(rooms.map((room) => room.roomLocation)).size, 237);

  rooms.push({ _id: new mongoose.Types.ObjectId(), roomType: 'TUTORIAL', roomLocation: 'C4.102' });
  await assert.rejects(seedRooms(), /C4\.102 cannot be renamed to C2\.102/);
  assert.equal(write.mock.callCount(), 1);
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

  const listRoute = roomRoutes.stack.find((layer) => layer.route?.path === '/');
  assert.deepEqual(Object.keys(listRoute.route.methods), ['get']);
  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(server, /app\.use\('\/api\/rooms', roomRoutes\)/);
});
