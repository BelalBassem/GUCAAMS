import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Room from '../models/roomModel.js';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true });

const lectureRooms = Array.from({ length: 11 }, (_, index) => ({
  roomType: 'LECTURE',
  roomLocation: `H${index + 5}`,
}));

const tutorialRooms = ['C4', 'C5', 'C7'].flatMap((building) =>
  [1, 2, 3].flatMap((floor) =>
    Array.from({ length: 12 }, (_, index) => ({
      roomType: 'TUTORIAL',
      roomLocation: `${building}.${floor}${String(index + 1).padStart(2, '0')}`,
    }))
  )
);

const labRooms = ['C4', 'C5', 'C6', 'C7'].flatMap((building) =>
  [1, 2, 3].flatMap((floor) =>
    [18, 20, 21, 22, 23].map((suffix) => ({
      roomType: 'LAB',
      roomLocation: `${building}.${floor}${suffix}`,
    }))
  )
);

export const ROOM_SEED = Object.freeze([
  ...lectureRooms,
  ...tutorialRooms,
  ...labRooms,
].map((room) => Object.freeze(room)));

export async function seedRooms() {
  const operations = ROOM_SEED.map(({ roomType, roomLocation }) => ({
    updateOne: {
      filter: { roomLocation },
      update: { $setOnInsert: { roomType, roomLocation } },
      upsert: true,
    },
  }));

  return Room.bulkWrite(operations, { ordered: true });
}

async function main() {
  const uri = process.env.MONGO_URL;
  if (!uri) throw new Error('MONGO_URL is not set');

  await mongoose.connect(uri);
  try {
    const result = await seedRooms();
    console.log(`Room seed complete: ${ROOM_SEED.length} locations available.`);
    console.log(`Inserted ${result.upsertedCount ?? 0} new rooms; existing rooms were left unchanged.`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
