import mongoose from 'mongoose';
import Joi from 'joi';
import LostItem from '../models/lostItemModel.js';
import LostItemClaim from '../models/lostItemClaimModel.js';
import LostFoundCounter from '../models/lostFoundCounterModel.js';
import AcademicTerm from '../models/termModel.js';
import { deriveTermDetails } from '../config/termDetails.js';
import {
  LOST_FOUND_BUILDINGS, LOST_ITEM_CATEGORY_VALUES, UNIVERSITY_TIME_ZONE,
  cairoDay, categoryLabel, isDateOnly, retainedFilter,
} from '../config/lostFound.js';

// Lost & Found Hub (Sprint 3): staff item registration and student discovery of available items.
// Every read filters on retainUntil > now, so items past their five-year deadline are hidden before the TTL deletes them.

const dateOnly = Joi.string().custom((value, helpers) => (isDateOnly(value) ? value : helpers.error('any.invalid')), 'YYYY-MM-DD date');
const building = Joi.string().valid(...LOST_FOUND_BUILDINGS);

// Only these fields; dateReceived, retainUntil, status, reference, term, claimant or anything else is a 400
const registerSchema = Joi.object({
  name: Joi.string().trim().min(1).max(100).required(),
  category: Joi.string().valid(...LOST_ITEM_CATEGORY_VALUES).required(),
  description: Joi.string().trim().min(1).max(1000).required(),
  roomBuilding: building.required(),
  foundBuilding: building.allow(null),
  locationDetails: Joi.string().trim().max(300).allow('', null),
  dateFound: dateOnly.allow(null),
}).options({ abortEarly: false });

const listSchema = Joi.object({
  search: Joi.string().trim().max(100).allow(''),
  category: Joi.string().valid(...LOST_ITEM_CATEGORY_VALUES),
  building,
  foundBuilding: building,
  dateLost: dateOnly,
  sort: Joi.string().valid('newest', 'oldest').default('newest'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const idOf = (value) => (value == null ? null : String(value._id ?? value));
const person = (value) => (value == null ? null : { id: idOf(value), fullName: value.fullName ?? null });
const messageOf = (error) => error.details.map((detail) => detail.message).join('; ');

// ---- Response shapes (agreed contract)
function itemFields(item) {
  return {
    id: idOf(item), name: item.name, category: item.category, categoryLabel: categoryLabel(item.category),
    description: item.description, roomBuilding: item.roomBuilding, foundBuilding: item.foundBuilding ?? null,
    locationDetails: item.locationDetails ?? null, dateFound: item.dateFound ?? null, dateReceived: item.dateReceived,
  };
}
// Never the inventory reference, registering staff or claimant
function studentItem(item, { pending, mine }) {
  const claim = mine.get(idOf(item));
  return {
    ...itemFields(item),
    hasPendingClaims: pending.has(idOf(item)),
    myClaim: claim ? { id: idOf(claim), status: claim.status, requestedAt: claim.createdAt } : null,
  };
}
export function staffItem(item, pendingClaimCount = 0) {
  return {
    ...itemFields(item),
    hasPendingClaims: pendingClaimCount > 0,
    inventoryReference: item.inventoryReference, status: item.status, retainUntil: item.retainUntil,
    academicTerm: item.academicTerm ? { id: idOf(item.academicTerm), name: item.termName ?? null } : null,
    academicYear: item.academicYear ?? null,
    registeredBy: person(item.registeredBy),
    claimedBy: item.claimedBy ? { ...person(item.claimedBy), studentId: item.claimedStudentId ?? null } : null,
    collectedAt: item.collectedAt ?? null,
    handedOverBy: person(item.handedOverBy),
    pendingClaimCount,
  };
}

// Pending claims on these items (any student) and this student's latest claim per item, within retention
async function claimContext(items, studentId) {
  const pending = new Set();
  const mine = new Map();
  if (!items.length) return { pending, mine };
  const claims = await LostItemClaim.find({
    item: { $in: items.map((item) => item._id) }, ...retainedFilter(),
    $or: [{ status: 'PENDING' }, { student: studentId }],
  }).select('item student status createdAt').sort({ createdAt: -1 }).lean();
  for (const claim of claims) {
    const itemId = idOf(claim.item);
    if (claim.status === 'PENDING') pending.add(itemId);
    if (idOf(claim.student) === idOf(studentId) && !mine.has(itemId)) mine.set(itemId, claim);
  }
  return { pending, mine };
}

// ---- POST /api/lost-found/items (the building's Lost & Found staff member)
export async function registerItem(req, res) {
  const { error, value } = registerSchema.validate(req.body ?? {});
  if (error) return res.status(400).json({ error: messageOf(error), code: 'INVALID_REQUEST' });
  if (value.roomBuilding !== req.lostFoundBuilding) {
    return res.status(403).json({ error: `You manage the Lost & Found room of building ${req.lostFoundBuilding} only`, code: 'WRONG_BUILDING' });
  }
  const dateReceived = new Date(); // server time only; fixed before the transaction so a retry keeps it
  if (value.dateFound && value.dateFound > cairoDay(dateReceived)) {
    return res.status(400).json({ error: 'dateFound cannot be in the future', code: 'INVALID_REQUEST' });
  }
  // Optional metadata: registration also works between terms
  const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).select('name').lean();
  const fields = {
    name: value.name, category: value.category, description: value.description, roomBuilding: value.roomBuilding,
    foundBuilding: value.foundBuilding ?? null, locationDetails: value.locationDetails || null, dateFound: value.dateFound ?? null,
    dateReceived, registeredBy: req.user._id,
    academicTerm: term?._id ?? null, termName: term?.name ?? null,
    academicYear: term ? deriveTermDetails(term.name)?.academicYear ?? null : null,
  };

  // The counter is created outside the transaction (a concurrent first registration's duplicate key is ignored);
  // the reference is taken and the item saved together, so a failed save never consumes a reference
  await LostFoundCounter.ensureCounter(value.roomBuilding);
  let item;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const inventoryReference = await LostFoundCounter.nextInventoryReference(value.roomBuilding, session);
      [item] = await LostItem.create([{ ...fields, inventoryReference }], { session });
    });
  } finally {
    await session.endSession();
  }
  return res.status(201).json({ item: staffItem({ ...item.toObject(), registeredBy: req.user }) });
}

// ---- GET /api/lost-found/items (students): available items only
export async function listAvailableItems(req, res) {
  const { error, value } = listSchema.validate(req.query ?? {});
  if (error) return res.status(400).json({ error: messageOf(error), code: 'INVALID_QUERY' });

  const filter = { status: 'FOUND', ...retainedFilter() };
  if (value.category) filter.category = value.category;
  if (value.building) filter.roomBuilding = value.building;
  if (value.foundBuilding) filter.foundBuilding = value.foundBuilding;
  if (value.search) {
    const pattern = new RegExp(escapeRegex(value.search), 'i');
    // Categories are stored as enum values; search matches their human-readable labels
    const categories = LOST_ITEM_CATEGORY_VALUES.filter((category) => pattern.test(categoryLabel(category)));
    filter.$or = [{ name: pattern }, { description: pattern }, ...(categories.length ? [{ category: { $in: categories } }] : [])];
  }
  // Found on or after the day it was lost: dateFound, else the Cairo day it was received
  if (value.dateLost) {
    filter.$expr = { $gte: [{ $ifNull: ['$dateFound',
      { $dateToString: { format: '%Y-%m-%d', date: '$dateReceived', timezone: UNIVERSITY_TIME_ZONE } }] }, value.dateLost] };
  }
  const direction = value.sort === 'oldest' ? 1 : -1;
  const [items, total] = await Promise.all([
    LostItem.find(filter).sort({ dateReceived: direction, _id: direction })
      .skip((value.page - 1) * value.limit).limit(value.limit).lean(),
    LostItem.countDocuments(filter),
  ]);
  const context = await claimContext(items, req.user._id);
  return res.json({ items: items.map((item) => studentItem(item, context)), page: value.page, limit: value.limit, total });
}

// ---- GET /api/lost-found/items/:id (students): claimed or expired items are 404 too
export async function getAvailableItem(req, res) {
  if (!OBJECT_ID.test(req.params.id ?? '')) return res.status(400).json({ error: 'Invalid item id', code: 'INVALID_ID' });
  const item = await LostItem.findOne({ _id: req.params.id, status: 'FOUND', ...retainedFilter() }).lean();
  if (!item) return res.status(404).json({ error: 'Item not found', code: 'ITEM_NOT_FOUND' });
  return res.json({ item: studentItem(item, await claimContext([item], req.user._id)) });
}
