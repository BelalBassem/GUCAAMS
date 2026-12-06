import { STUDENT_ROLES } from '../models/userModel.js';
import { LOST_FOUND_BUILDINGS, RETENTION_YEARS, assignedBuildingOf, categoryOptions, viewableBuildings } from '../config/lostFound.js';

// GET /api/lost-found/me (requireAuth): what the signed-in user may do in the Lost & Found Hub.
// An inactive account gets no permissions, whatever its role (requireAuth already refuses it; this does not rely on that).
export function getLostFoundAccess(req, res) {
  const user = req.user;
  const active = Boolean(user) && user.isActive !== false;
  const isStudent = active && STUDENT_ROLES.includes(user.role);
  const building = active ? assignedBuildingOf(user) : null;
  return res.json({
    staffAssignment: building ? { building } : null,
    permissions: {
      canBrowse: isStudent,
      canClaim: isStudent && /^\d{2}-\d{4,5}$/.test(user.studentId ?? ''),
      canRegister: Boolean(building),
      canDecide: Boolean(building),
      inventoryBuildings: active ? viewableBuildings(user) : [],
    },
    buildings: [...LOST_FOUND_BUILDINGS],
    categories: categoryOptions(),
    retentionYears: RETENTION_YEARS,
  });
}
