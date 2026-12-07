import { UNIVERSITY_TIME_ZONE, cairoDay } from './calendarEvents.js';

// Lost & Found Hub (Sprint 3): shared rules for buildings, item categories, five-year
// retention, Cairo date-only values and building access. It imports no models, so
// userModel.js can use the building list without a circular import.

export { UNIVERSITY_TIME_ZONE, cairoDay };

// ---- Buildings and the four fixed Lost & Found workers
export const LOST_FOUND_BUILDINGS = Object.freeze(['A', 'B', 'C', 'D']);
// Only ordinary university Staff accounts can be Lost & Found workers; never advisors,
// coordinators, administrators or students
export const LOST_FOUND_STAFF_ROLE = 'staff';
export const isLostFoundBuilding = (value) => LOST_FOUND_BUILDINGS.includes(value);

// One existing Staff account per building, identified by its unique account email (never by display name).
// Changing a worker is a deliberate code change; there is no assignment management.
export const LOST_FOUND_WORKERS = Object.freeze({
  A: 'hisham.fouad@guc.edu.eg',
  B: 'walid.saber@guc.edu.eg',
  C: 'ashraf.lotfy@guc.edu.eg',
  D: 'sameh.naguib@guc.edu.eg',
});

// Checked when the module loads: every building has exactly one worker and nobody holds two buildings
export function assertWorkerConfiguration(workers = LOST_FOUND_WORKERS) {
  const buildings = Object.keys(workers);
  const emails = Object.values(workers);
  if (buildings.length !== LOST_FOUND_BUILDINGS.length || !LOST_FOUND_BUILDINGS.every((building) => buildings.includes(building))) {
    throw new Error('Lost & Found workers must cover exactly buildings A, B, C and D');
  }
  if (emails.some((email) => typeof email !== 'string' || !/^[a-z0-9][a-z0-9._%+-]*@guc\.edu\.eg$/.test(email))) {
    throw new Error('Lost & Found workers must be lowercase @guc.edu.eg account emails');
  }
  if (new Set(emails).size !== emails.length) throw new Error('A Lost & Found worker cannot hold two buildings');
}
assertWorkerConfiguration();

const BUILDING_BY_EMAIL = new Map(Object.entries(LOST_FOUND_WORKERS).map(([building, email]) => [email, building]));

// ---- Categories: stable enum values with frontend labels
export const LOST_ITEM_CATEGORIES = Object.freeze({
  ELECTRONICS: 'Electronics',
  BAGS: 'Bags',
  CLOTHING: 'Clothing',
  ID_DOCUMENTS: 'ID cards & documents',
  KEYS: 'Keys',
  BOOKS_STATIONERY: 'Books & stationery',
  ACCESSORIES: 'Accessories',
  BOTTLES_CONTAINERS: 'Bottles & containers',
  OTHER: 'Other',
});
export const LOST_ITEM_CATEGORY_VALUES = Object.freeze(Object.keys(LOST_ITEM_CATEGORIES));
export const categoryLabel = (value) => LOST_ITEM_CATEGORIES[value] ?? null;
export const categoryOptions = () => LOST_ITEM_CATEGORY_VALUES.map((value) => ({ value, label: LOST_ITEM_CATEGORIES[value] }));

// ---- Statuses (no EXPIRED: records are hidden and deleted after retention instead)
export const LOST_ITEM_STATUSES = Object.freeze(['FOUND', 'CLAIMED']);
export const LOST_ITEM_CLAIM_STATUSES = Object.freeze(['PENDING', 'ACCEPTED', 'REJECTED']);
export const LOST_ITEM_CLAIM_RESOLUTIONS = Object.freeze(['STAFF_DECISION', 'ITEM_CLAIMED_BY_ANOTHER']);

// ---- Five-year retention
export const RETENTION_YEARS = 5;

// Five calendar years after dateReceived. A 29 February receipt rolls over to 1 March,
// because that date does not exist five years later.
export function retentionDeadline(dateReceived) {
  const received = new Date(dateReceived);
  if (!Number.isFinite(received.getTime())) throw new TypeError('dateReceived must be a valid date');
  const deadline = new Date(received.getTime());
  deadline.setUTCFullYear(received.getUTCFullYear() + RETENTION_YEARS);
  return deadline;
}

// A missing or invalid deadline counts as expired (fails closed)
export function isWithinRetention(retainUntil, now = new Date()) {
  const deadline = retainUntil ? new Date(retainUntil).getTime() : NaN;
  return Number.isFinite(deadline) && deadline > new Date(now).getTime();
}

// Added to every item and claim query, so records past their deadline are unreadable
// and unusable before MongoDB's TTL monitor physically deletes them
export const retainedFilter = (now = new Date()) => ({ retainUntil: { $gt: new Date(now) } });

// ---- Date-only values (dateFound, dateLost)
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export function isDateOnly(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// ---- Building access (the user is req.user, reloaded by requireAuth on every request)
// The building an account may manage: one of the four listed accounts, active, whose current role is exactly
// 'staff'. A worker whose role changes (e.g. to advisor) or who is deactivated loses access on the next request.
export function assignedBuildingOf(user) {
  if (!user || user.isActive === false || user.role !== LOST_FOUND_STAFF_ROLE || typeof user.email !== 'string') return null;
  return BUILDING_BY_EMAIL.get(user.email.trim().toLowerCase()) ?? null;
}

// Register items and decide claims: only the Staff worker of that building
export const canManageBuilding = (user, building) => isLostFoundBuilding(building) && assignedBuildingOf(user) === building;

// Read inventory and claims: all four buildings for a Coordinator (read-only, never manage),
// otherwise only the worker's own building; nothing for anyone else
export function viewableBuildings(user) {
  if (!user || user.isActive === false) return [];
  if (user.role === 'coordinator') return [...LOST_FOUND_BUILDINGS];
  const own = assignedBuildingOf(user);
  return own ? [own] : [];
}
export const canViewBuilding = (user, building) => viewableBuildings(user).includes(building);
