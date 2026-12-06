import { assignedBuildingOf, viewableBuildings } from '../config/lostFound.js';

// Lost & Found Hub route guards. Use after requireAuth, which reloads req.user on every request,
// so a role change or deactivation takes effect immediately.

// Registering items and deciding claims: one of the four fixed Staff workers. Controllers then check
// the specific item's or claim's building with canManageBuilding (403 WRONG_BUILDING).
export function requireLostFoundStaff(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  const building = assignedBuildingOf(req.user);
  if (!building) {
    return res.status(403).json({ error: 'Only a building\'s Lost & Found staff member can perform this action', code: 'NOT_LOST_FOUND_STAFF' });
  }
  req.lostFoundBuilding = building;
  return next();
}

// Staff inventory, history and claim queues: a worker for their own building, or a Coordinator
// for all four buildings (read-only). Everyone else is refused.
export function requireLostFoundViewer(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' });
  const buildings = viewableBuildings(req.user);
  if (!buildings.length) {
    return res.status(403).json({ error: 'You do not have access to Lost & Found records', code: 'FORBIDDEN' });
  }
  req.lostFoundBuildings = buildings;
  return next();
}
