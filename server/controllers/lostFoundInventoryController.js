import Joi from 'joi';
import LostItem from '../models/lostItemModel.js';
import LostItemClaim from '../models/lostItemClaimModel.js';
import { staffItem } from './lostItemController.js';
import { populated, staffClaim } from './lostItemClaimController.js';
import {
  LOST_FOUND_BUILDINGS, LOST_ITEM_CATEGORY_VALUES, LOST_ITEM_STATUSES, UNIVERSITY_TIME_ZONE, isDateOnly, retainedFilter,
} from '../config/lostFound.js';

// Lost & Found Hub (Sprint 3): staff inventory and claimed-item history. A worker reads their own building and a
// Coordinator all four (read-only; requireLostFoundViewer sets req.lostFoundBuildings). Building access is also
// enforced in these queries, and every query is limited to records within their five-year retention.

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const dateOnly = Joi.string().custom((value, helpers) => (isDateOnly(value) ? value : helpers.error('any.invalid')), 'YYYY-MM-DD date');
const listSchema = Joi.object({
  status: Joi.string().valid(...LOST_ITEM_STATUSES),
  search: Joi.string().trim().max(100).allow(''),
  category: Joi.string().valid(...LOST_ITEM_CATEGORY_VALUES),
  academicTermId: Joi.string().pattern(OBJECT_ID),
  academicYear: Joi.string().pattern(/^\d{4}\/\d{4}$/),
  fromDate: dateOnly,
  toDate: dateOnly,
  building: Joi.string().valid(...LOST_FOUND_BUILDINGS),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const messageOf = (error) => error.details.map((detail) => detail.message).join('; ');
const receivedDay = { $dateToString: { format: '%Y-%m-%d', date: '$dateReceived', timezone: UNIVERSITY_TIME_ZONE } };
const withPeople = (query) => query.populate('registeredBy', 'fullName').populate('claimedBy', 'fullName')
  .populate('handedOverBy', 'fullName').lean();

// Retained PENDING claims per item
async function pendingCounts(itemIds) {
  if (!itemIds.length) return new Map();
  const rows = await LostItemClaim.aggregate([
    { $match: { item: { $in: itemIds }, status: 'PENDING', ...retainedFilter() } },
    { $group: { _id: '$item', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

// ---- GET /api/lost-found/staff/items
export async function listStaffItems(req, res) {
  const { error, value } = listSchema.validate(req.query ?? {});
  if (error) return res.status(400).json({ error: messageOf(error), code: 'INVALID_QUERY' });
  if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
    return res.status(400).json({ error: 'fromDate must be on or before toDate', code: 'INVALID_QUERY' });
  }
  if (value.building && !req.lostFoundBuildings.includes(value.building)) {
    return res.status(403).json({ error: 'You cannot view inventory for that building', code: 'WRONG_BUILDING' });
  }
  const base = { roomBuilding: { $in: value.building ? [value.building] : req.lostFoundBuildings }, ...retainedFilter() };
  const filter = { ...base };
  if (value.status) filter.status = value.status;
  if (value.category) filter.category = value.category;
  if (value.academicTermId) filter.academicTerm = value.academicTermId;
  if (value.academicYear) filter.academicYear = value.academicYear;
  if (value.search) {
    const pattern = new RegExp(escapeRegex(value.search), 'i');
    filter.$or = [{ name: pattern }, { description: pattern }, { inventoryReference: pattern }];
  }
  // Received day in Cairo, inclusive on both ends
  const dayRange = [
    ...(value.fromDate ? [{ $gte: [receivedDay, value.fromDate] }] : []),
    ...(value.toDate ? [{ $lte: [receivedDay, value.toDate] }] : []),
  ];
  if (dayRange.length) filter.$expr = { $and: dayRange };

  const [items, total, terms, academicYears] = await Promise.all([
    withPeople(LostItem.find(filter).sort({ dateReceived: -1, _id: -1 }).skip((value.page - 1) * value.limit).limit(value.limit)),
    LostItem.countDocuments(filter),
    LostItem.aggregate([
      { $match: { ...base, academicTerm: { $ne: null } } },
      { $group: { _id: '$academicTerm', name: { $first: '$termName' } } },
      { $sort: { name: 1 } },
    ]),
    LostItem.distinct('academicYear', base),
  ]);
  const counts = await pendingCounts(items.map((item) => item._id));
  return res.json({
    items: items.map((item) => staffItem(item, counts.get(String(item._id)) ?? 0)),
    page: value.page, limit: value.limit, total,
    filterOptions: {
      terms: terms.map((term) => ({ id: String(term._id), name: term.name })),
      academicYears: academicYears.filter(Boolean).sort().reverse(),
    },
  });
}

// ---- GET /api/lost-found/staff/items/:id: the item with every retained claim on it.
// Items in buildings the user may not view are never read, and answer 404 like missing ones.
export async function getStaffItem(req, res) {
  if (!OBJECT_ID.test(req.params.id ?? '')) return res.status(400).json({ error: 'Invalid item id', code: 'INVALID_ID' });
  const item = await withPeople(LostItem.findOne({
    _id: req.params.id,
    roomBuilding: { $in: req.lostFoundBuildings },
    ...retainedFilter(),
  }));
  if (!item) return res.status(404).json({ error: 'Item not found', code: 'ITEM_NOT_FOUND' });
  const claims = await populated(LostItemClaim.find({ item: item._id, ...retainedFilter() }).sort({ createdAt: -1, _id: -1 }));
  const pendingClaimCount = claims.filter((claim) => claim.status === 'PENDING').length;
  return res.json({ item: staffItem(item, pendingClaimCount), claims: claims.map(staffClaim) });
}
