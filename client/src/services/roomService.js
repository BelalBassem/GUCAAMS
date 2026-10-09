import apiClient from './apiClient.js'

// GET /rooms (every authenticated role), from server/controllers/roomController.js.
// Server: { rooms: [{ _id, roomType, roomLocation }] }
// Returns: [{ id, type, location }]. Always calls the server.
export async function getRooms() {
  const { data } = await apiClient.get('/rooms')
  return data.rooms.map((room) => ({ id: String(room._id), type: room.roomType, location: room.roomLocation }))
}

// Resolve a room reference while retaining legacy responses that sent its location.
export function roomLocation(room, rooms = []) {
  if (room?.roomLocation) return room.roomLocation
  const id = String(room?._id ?? room?.id ?? room ?? '')
  const location = rooms.find((entry) => entry.id === id)?.location
  return location ?? (/^[a-f\d]{24}$/i.test(id) || typeof room === 'object' ? 'Location unavailable' : id || 'Location unavailable')
}
