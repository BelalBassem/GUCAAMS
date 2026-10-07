import Room from '../models/roomModel.js';

export async function listRooms(req, res, next) {
  try {
    const rooms = await Room.find().sort({ roomType: 1, roomLocation: 1 });
    return res.json({ rooms });
  } catch (error) {
    return next(error);
  }
}
