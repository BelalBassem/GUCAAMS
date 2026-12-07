import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Room from '../models/roomModel.js';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// GUC General Group Schedules, December 2026. Existing matching codes retain
// their types. New codes use the observed component, with lab usage taking
// priority in shared rooms and numbered halls classified as lecture rooms.
const locationsByType = {
  LECTURE: `
    H1 H2 H3 H4 H5 H6 H7 H8 H9 H10 H11 H12 H13 H14 H15 H16 H17 H18 H19 H21
  `,
  TUTORIAL: `
    A6.106 A6.206 A6.301 A6.302 A6.305 B2.101 B2.102 B2.107 B2.108 B2.109 B2.110 B2.111 B2.112
    B2.201 B2.202 B2.207 B2.208 B2.209 B2.210 B2.211 B2.301 B2.302 B2.307 B2.308 B2.309 B2.310
    B2.311 B2.312 B3.102 B3.103 B3.105 B3.106 B3.107 B3.108 B3.202 B3.203 B3.205 B3.206 B3.207
    B3.208 B4.101 B4.102 B4.106 B4.107 B4.108 B4.109 B4.201 B4.206 B4.207 B4.208 B4.209 B4.210
    B4.211 B4.212 B4.301 B4.302 B7.02 C2.101 C2.102 C2.105 C2.107 C2.108 C2.112 C2.201 C2.202
    C2.205 C2.207 C2.208 C2.209 C2.211 C2.212 C2.301 C2.302 C2.305 C2.306 C2.308 C2.309 C2.311
    C2.312 C4.101 C4.103 C4.206 C5.101 C5.102 C5.104 C5.105 C5.106 C5.108 C5.112 C5.201 C5.202
    C5.204 C5.205 C5.206 C5.208 C5.211 C5.212 C5.301 C5.302 C5.304 C5.305 C5.306 C5.308 C5.311
    C5.312 C6.204 C7.101 C7.201 C7.203 C7.303 C7.305 D2.201-GD D2.305-PD D4.01 D4.108 D4.208
    D4.210 D4.305 D4.309 D5.101-MD G.103 G.105 G.203 G.206 G.208 G.213
  `,
  LAB: `
    A2.101 A2.103 A2.105 A2.201 A2.203 A2.205 A2.301 A2.305 A6.107 A6.304 A6.306 A6.307 B1.01
    B2.212 B3.302 B3.305 B4.202 B4.213 B4.307 B4.308 B5.231 B6.0X1 B6.101 B6.105 B6.106 B6.201
    B6.206 B6.209 B6.301 B6.311 B7.102 B7.104 B7.110 B7.111 B7.201 B7.301 B7.303 B7.308 C3.101
    C3.110 C3.201 C3.309 C4.123 C4.220 C4.221 C4.321 C6.105 C6.203 C6.205 C6.209 C7.119 C7.217
    C7.220 D2.101 D2.102-MD D2.105-MD D2.202-GD D2.205-GD D2.301-PD D2.302-PD D3.103 D3.104 D3.105
    D3.201 D3.203 D3.204 D3.205 D3.301 D3.303 D3.304 D3.305 D3.306 D4.101 D4.105 D4.106 D4.110
    D4.205 D4.206 D4.301 D4.306 D4.308 D5.001 D5.105-MD D5.201-GD D5.202-GD D5.205-GD D5.301-PD
    D5.302-PD D5.305-PD G.202 G.205
  `,
};

export const ROOM_SEED = Object.freeze(Object.entries(locationsByType).flatMap(([roomType, locations]) =>
  locations.trim().split(/\s+/).map((roomLocation) => Object.freeze({ roomType, roomLocation }))
));

// The legacy seed generated placeholder codes. Reuse their IDs for same-type
// rooms, preferring the same building and nearby floors where the catalog allows.
const legacyRenames = {
  'C4.102': 'C2.102',
  'C4.104': 'C2.101',
  'C4.105': 'C2.105',
  'C4.106': 'B2.107',
  'C4.107': 'C2.107',
  'C4.108': 'C2.108',
  'C4.109': 'B4.109',
  'C4.110': 'B4.108',
  'C4.111': 'D4.108',
  'C4.112': 'C2.112',
  'C4.118': 'C3.110',
  'C4.120': 'D4.101',
  'C4.121': 'C3.101',
  'C4.122': 'D4.110',
  'C4.201': 'C2.201',
  'C4.202': 'C2.202',
  'C4.203': 'C2.212',
  'C4.204': 'C2.205',
  'C4.205': 'B3.205',
  'C4.207': 'C2.207',
  'C4.208': 'C2.208',
  'C4.209': 'C2.209',
  'C4.210': 'C2.211',
  'C4.211': 'B3.208',
  'C4.212': 'B3.207',
  'C4.218': 'C3.201',
  'C4.222': 'B4.213',
  'C4.223': 'D4.206',
  'C4.301': 'C2.301',
  'C4.302': 'C2.302',
  'C4.303': 'B4.302',
  'C4.304': 'D4.305',
  'C4.305': 'C2.305',
  'C4.306': 'B2.301',
  'C4.307': 'C2.306',
  'C4.308': 'C2.308',
  'C4.309': 'C2.309',
  'C4.310': 'D4.309',
  'C4.311': 'C2.311',
  'C4.312': 'C2.312',
  'C4.318': 'C3.309',
  'C4.320': 'B4.308',
  'C4.322': 'B4.307',
  'C4.323': 'D4.308',
  'C5.103': 'D5.101-MD',
  'C5.107': 'B4.107',
  'C5.109': 'B4.106',
  'C5.110': 'B4.102',
  'C5.111': 'B4.101',
  'C5.118': 'D5.105-MD',
  'C5.120': 'D3.105',
  'C5.121': 'D4.106',
  'C5.122': 'D4.105',
  'C5.123': 'B6.101',
  'C5.203': 'B4.201',
  'C5.207': 'B4.207',
  'C5.209': 'B4.209',
  'C5.210': 'B4.210',
  'C5.218': 'D5.205-GD',
  'C5.220': 'D5.202-GD',
  'C5.221': 'D5.201-GD',
  'C5.222': 'D4.205',
  'C5.223': 'B5.231',
  'C5.303': 'B4.301',
  'C5.307': 'B3.203',
  'C5.309': 'B2.309',
  'C5.310': 'B2.310',
  'C5.318': 'D4.306',
  'C5.320': 'D4.301',
  'C5.321': 'D5.305-PD',
  'C5.322': 'D5.302-PD',
  'C5.323': 'D5.301-PD',
  'C6.118': 'C6.105',
  'C6.120': 'A6.107',
  'C6.121': 'B6.106',
  'C6.122': 'D3.104',
  'C6.123': 'B6.105',
  'C6.218': 'B6.206',
  'C6.220': 'C6.209',
  'C6.221': 'C6.205',
  'C6.222': 'B6.201',
  'C6.223': 'C6.203',
  'C6.318': 'B6.301',
  'C6.320': 'D3.306',
  'C6.321': 'B6.311',
  'C6.322': 'A6.307',
  'C6.323': 'A6.306',
  'C7.102': 'B3.102',
  'C7.103': 'B2.102',
  'C7.104': 'B3.103',
  'C7.105': 'B3.105',
  'C7.106': 'A6.106',
  'C7.107': 'B3.107',
  'C7.108': 'B3.108',
  'C7.109': 'B3.106',
  'C7.110': 'B2.110',
  'C7.111': 'B2.111',
  'C7.112': 'B2.112',
  'C7.118': 'C7.119',
  'C7.120': 'B7.111',
  'C7.121': 'B7.104',
  'C7.122': 'B7.110',
  'C7.123': 'B7.102',
  'C7.202': 'B3.202',
  'C7.204': 'C6.204',
  'C7.205': 'B4.206',
  'C7.206': 'A6.206',
  'C7.207': 'D4.208',
  'C7.208': 'B4.208',
  'C7.209': 'B3.206',
  'C7.210': 'D4.210',
  'C7.211': 'B4.211',
  'C7.212': 'B4.212',
  'C7.218': 'B4.202',
  'C7.221': 'C7.217',
  'C7.222': 'B7.201',
  'C7.223': 'B6.209',
  'C7.301': 'A6.301',
  'C7.302': 'A6.302',
  'C7.304': 'A6.305',
  'C7.306': 'D2.305-PD',
  'C7.307': 'B2.307',
  'C7.308': 'B2.308',
  'C7.309': 'B2.211',
  'C7.310': 'B2.302',
  'C7.311': 'B2.311',
  'C7.312': 'B2.312',
  'C7.318': 'B7.308',
  'C7.320': 'B7.303',
  'C7.321': 'B3.305',
  'C7.322': 'B7.301',
  'C7.323': 'A6.304',
};

const seedByLocation = new Map(ROOM_SEED.map((room) => [room.roomLocation, room]));

async function planRoomSeed(session) {
  const rooms = await Room.find({}, '_id roomType roomLocation').session(session).lean();
  const existing = new Map(rooms.map((room) => [room.roomLocation, room]));
  const renames = [];
  const inserts = [];

  for (const [oldLocation, roomLocation] of Object.entries(legacyRenames)) {
    const room = existing.get(oldLocation);
    if (!room) continue;
    const expected = seedByLocation.get(roomLocation);
    if (room.roomType !== expected.roomType || existing.has(roomLocation)) {
      throw new Error(`Room ${oldLocation} cannot be renamed to ${roomLocation}: conflicting room type or location`);
    }
    renames.push({
      updateOne: {
        filter: { _id: room._id, roomLocation: oldLocation, roomType: room.roomType },
        update: { $set: { roomLocation } },
      },
    });
    existing.set(roomLocation, room);
  }

  for (const room of ROOM_SEED) {
    if (existing.has(room.roomLocation)) continue;
    inserts.push({
      updateOne: {
        filter: { roomLocation: room.roomLocation },
        update: { $setOnInsert: room },
        upsert: true,
      },
    });
  }

  return { renames, inserts };
}

export async function seedRooms({ preview = false } = {}) {
  if (preview) {
    const { renames, inserts } = await planRoomSeed(null);
    return { renamedCount: renames.length, insertedCount: inserts.length };
  }

  return Room.db.transaction(async (session) => {
    const { renames, inserts } = await planRoomSeed(session);
    const operations = [...renames, ...inserts];
    if (!operations.length) return { renamedCount: 0, insertedCount: 0 };

    const result = await Room.bulkWrite(operations, { ordered: true, session });
    if (result.modifiedCount !== renames.length) {
      throw new Error('Room catalog changed while it was being seeded. Retry the seed.');
    }
    return { renamedCount: result.modifiedCount, insertedCount: result.upsertedCount };
  });
}

async function main() {
  dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true });
  const uri = process.env.MONGO_URL;
  if (!uri) throw new Error('MONGO_URL is not set');
  const preview = process.argv.includes('--preview');

  await mongoose.connect(uri, { autoCreate: !preview, autoIndex: !preview });
  try {
    if (!preview) await Room.init();
    const { renamedCount, insertedCount } = await seedRooms({ preview });
    const renamed = preview ? 'would rename' : 'renamed';
    const inserted = preview ? 'would insert' : 'inserted';
    console.log(`GUC room catalog (${ROOM_SEED.length} locations): ${renamed} ${renamedCount}, ${inserted} ${insertedCount}.`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const uri = process.env.MONGO_URL;
    console.error(uri ? error.message.replaceAll(uri, '[MongoDB connection URI]') : error.message);
    process.exitCode = 1;
  });
}
