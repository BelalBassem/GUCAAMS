import mongoose from 'mongoose';
import Joi from 'joi';
import LostItem from '../models/lostItemModel.js';
import LostItemClaim from '../models/lostItemClaimModel.js';
import User from '../models/userModel.js';
import { staffItem } from './lostItemController.js';
import { LOST_FOUND_BUILDINGS, LOST_ITEM_CLAIM_STATUSES, categoryLabel, retainedFilter } from '../config/lostFound.js';

// Lost & Found Hub (Sprint 3): student claims and the building worker's decisions. Building, student ID and staff
// identity always come from the stored item/claim and req.user, never from the request. Every query is limited to
// records within their five-year retention.

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const STUDENT_ID = /^\d{2}-\d{4,5}$/;
const page = { page: Joi.number().integer().min(1).default(1), limit: Joi.number().integer().min(1).max(100).default(20) };
const status = Joi.string().valid(...LOST_ITEM_CLAIM_STATUSES);
const myClaimsSchema = Joi.object({ status, ...page });
const staffClaimsSchema = Joi.object({
  status: status.default('PENDING'),
  itemId: Joi.string().pattern(OBJECT_ID),
  search: Joi.string().trim().max(100).allow(''),
  building: Joi.string().valid(...LOST_FOUND_BUILDINGS),
  ...page,
});
const emptyBody = Joi.object({});
const decisionBody = Joi.object({ note: Joi.string().trim().max(500).allow('', null) });

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const idOf = (value) => (value == null ? null : String(value._id ?? value));
const person = (value) => (value == null ? null : { id: idOf(value), fullName: value.fullName ?? null });
const messageOf = (error) => error.details.map((detail) => detail.message).join('; ');

// Thrown inside a transaction to abort it and answer with this status and code
class ClaimError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}
const send = (res, { status, code, message }) => res.status(status).json({ error: message, code });
const RETENTION_ENDED = new ClaimError(409, 'ITEM_RETENTION_ENDED', 'This item is past its retention period');
const NOT_PENDING = new ClaimError(409, 'CLAIM_NOT_PENDING', 'This claim has already been decided');

// ---- Response shapes (agreed contract)
function myClaim(claim, item = claim.item) {
  return {
    id: idOf(claim), status: claim.status, requestedAt: claim.createdAt,
    decidedAt: claim.decidedAt ?? null, decisionNote: claim.decisionNote ?? null,
    resolution: claim.resolution ?? null,
    item: item?._id
      ? { id: idOf(item), name: item.name, category: item.category, categoryLabel: categoryLabel(item.category), roomBuilding: item.roomBuilding }
      : null,
  };
}
export function staffClaim(claim) {
  const { student, item } = claim;
  return {
    id: idOf(claim), status: claim.status, building: claim.building, requestedAt: claim.createdAt,
    student: { id: idOf(student), fullName: student?.fullName ?? null, email: student?.email ?? null, studentId: claim.studentId },
    item: item?._id ? { id: idOf(item), name: item.name, category: item.category, inventoryReference: item.inventoryReference, status: item.status } : null,
    decidedBy: person(claim.decidedBy), decidedAt: claim.decidedAt ?? null,
    decisionNote: claim.decisionNote ?? null, resolution: claim.resolution ?? null,
  };
}
export const populated = (query) => query.populate('student', 'fullName email').populate('item', 'name category inventoryReference status')
  .populate('decidedBy', 'fullName').lean();
const loadStaffClaim = async (id) => staffClaim(await populated(LostItemClaim.findOne({ _id: id })));

// ---- POST /api/lost-found/items/:id/claims (students; empty body)
export async function submitClaim(req, res) {
  if (!OBJECT_ID.test(req.params.id ?? '')) return send(res, { status: 400, code: 'INVALID_ID', message: 'Invalid item id' });
  const { error } = emptyBody.validate(req.body ?? {});
  if (error) return send(res, { status: 400, code: 'INVALID_REQUEST', message: messageOf(error) });
  const studentId = req.user.studentId?.trim();
  if (!STUDENT_ID.test(studentId ?? '')) {
    return send(res, { status: 409, code: 'STUDENT_ID_MISSING', message: 'Your account needs a valid student ID before you can claim an item' });
  }
  const item = await LostItem.findOne({ _id: req.params.id, ...retainedFilter() }).lean();
  if (!item) return send(res, { status: 404, code: 'ITEM_NOT_FOUND', message: 'Item not found' });
  if (item.status !== 'FOUND') return send(res, { status: 409, code: 'ITEM_NOT_AVAILABLE', message: 'This item has already been claimed' });

  let claim;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // Writing to the item makes this transaction conflict with a concurrent acceptance, so a claim can never be
      // left PENDING on an item that has just been claimed
      const now = new Date();
      const touched = await LostItem.updateOne({ _id: item._id, status: 'FOUND', ...retainedFilter(now) }, { $set: { updatedAt: now } }, { session });
      if (touched.matchedCount !== 1) throw new ClaimError(409, 'ITEM_NOT_AVAILABLE', 'This item is no longer available');
      [claim] = await LostItemClaim.create([{
        item: item._id, student: req.user._id, studentId, building: item.roomBuilding, retainUntil: item.retainUntil,
      }], { session });
    });
  } catch (caught) {
    if (caught instanceof ClaimError) return send(res, caught);
    if (caught?.code === 11000) return send(res, { status: 409, code: 'CLAIM_ALREADY_PENDING', message: 'You already have a pending claim for this item' });
    throw caught;
  } finally {
    await session.endSession();
  }
  return res.status(201).json({ claim: myClaim(claim.toObject(), item) });
}

// ---- GET /api/lost-found/claims/me (students): only my own claims
export async function listMyClaims(req, res) {
  const { error, value } = myClaimsSchema.validate(req.query ?? {});
  if (error) return send(res, { status: 400, code: 'INVALID_QUERY', message: messageOf(error) });
  const filter = { student: req.user._id, ...retainedFilter(), ...(value.status ? { status: value.status } : {}) };
  const [claims, total] = await Promise.all([
    LostItemClaim.find(filter).sort({ createdAt: -1, _id: -1 }).skip((value.page - 1) * value.limit).limit(value.limit)
      .populate('item', 'name category roomBuilding').lean(),
    LostItemClaim.countDocuments(filter),
  ]);
  return res.json({ claims: claims.map((claim) => myClaim(claim)), page: value.page, limit: value.limit, total });
}

// ---- GET /api/lost-found/staff/claims (worker: own building; Coordinator: all four, read-only)
export async function listStaffClaims(req, res) {
  const { error, value } = staffClaimsSchema.validate(req.query ?? {});
  if (error) return send(res, { status: 400, code: 'INVALID_QUERY', message: messageOf(error) });
  if (value.building && !req.lostFoundBuildings.includes(value.building)) {
    return send(res, { status: 403, code: 'WRONG_BUILDING', message: 'You cannot view claims for that building' });
  }
  const buildings = value.building ? [value.building] : req.lostFoundBuildings;
  const filter = { building: { $in: buildings }, status: value.status, ...retainedFilter() };
  if (value.itemId) filter.item = value.itemId;
  if (value.search) {
    // Student ID, student name, item name or inventory reference
    const pattern = new RegExp(escapeRegex(value.search), 'i');
    const [students, items] = await Promise.all([
      User.find({ fullName: pattern }).select('_id').lean(),
      LostItem.find({ roomBuilding: { $in: buildings }, ...retainedFilter(), $or: [{ name: pattern }, { inventoryReference: pattern }] })
        .select('_id').lean(),
    ]);
    filter.$or = [{ studentId: pattern }, { student: { $in: students.map((s) => s._id) } }, { item: { $in: items.map((i) => i._id) } }];
  }
  const [claims, total] = await Promise.all([
    populated(LostItemClaim.find(filter).sort({ createdAt: -1, _id: -1 }).skip((value.page - 1) * value.limit).limit(value.limit)),
    LostItemClaim.countDocuments(filter),
  ]);
  return res.json({ claims: claims.map(staffClaim), page: value.page, limit: value.limit, total });
}

// Shared checks for accept and reject: a retained claim in the worker's own building that is still PENDING.
// Sends the error response and returns null when the claim cannot be decided.
async function decidableClaim(req, res) {
  if (!OBJECT_ID.test(req.params.id ?? '')) {
    send(res, { status: 400, code: 'INVALID_ID', message: 'Invalid claim id' });
    return null;
  }
  const { error, value } = decisionBody.validate(req.body ?? {});
  if (error) {
    send(res, { status: 400, code: 'INVALID_REQUEST', message: messageOf(error) });
    return null;
  }
  const claim = await LostItemClaim.findOne({ _id: req.params.id, ...retainedFilter() }).lean();
  if (!claim) {
    send(res, { status: 404, code: 'CLAIM_NOT_FOUND', message: 'Claim not found' });
    return null;
  }
  if (claim.building !== req.lostFoundBuilding) {
    send(res, { status: 403, code: 'WRONG_BUILDING', message: `You decide claims for building ${req.lostFoundBuilding} only` });
    return null;
  }
  if (claim.status !== 'PENDING') {
    send(res, NOT_PENDING);
    return null;
  }
  return { claim, note: value.note || null };
}

// ---- POST /api/lost-found/staff/claims/:id/accept (the building's worker, after verifying ownership and handing the item over)
export async function acceptClaim(req, res) {
  const decidable = await decidableClaim(req, res);
  if (!decidable) return undefined;
  const { claim, note } = decidable;

  let item;
  let resolvedIds = [];
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const decision = { decidedBy: req.user._id, decidedAt: now };
      // 1. The item: only if still FOUND, in this worker's room and within retention
      item = await LostItem.findOneAndUpdate(
        { _id: claim.item, status: 'FOUND', roomBuilding: req.lostFoundBuilding, ...retainedFilter(now) },
        { $set: { status: 'CLAIMED', claimedBy: claim.student, claimedStudentId: claim.studentId, collectedAt: now,
          handedOverBy: req.user._id, acceptedClaim: claim._id } },
        { returnDocument: 'after', session },
      );
      if (!item) {
        const current = await LostItem.findOne({ _id: claim.item }).session(session).lean();
        if (!current || current.retainUntil <= now) throw RETENTION_ENDED;
        throw new ClaimError(409, 'ITEM_NOT_AVAILABLE', 'This item has already been claimed');
      }
      // 2. This claim, rechecked inside the transaction: still PENDING, in this building and within retention
      //    (throwing aborts the transaction and undoes step 1)
      const accepted = await LostItemClaim.updateOne(
        { _id: claim._id, status: 'PENDING', building: req.lostFoundBuilding, ...retainedFilter(now) },
        { $set: { status: 'ACCEPTED', resolution: 'STAFF_DECISION', ...decision, decisionNote: note } },
        { session },
      );
      if (accepted.modifiedCount !== 1) {
        const current = await LostItemClaim.findOne({ _id: claim._id }).session(session).lean();
        throw (!current || current.retainUntil <= now) ? RETENTION_ENDED : NOT_PENDING;
      }
      // 3. Every other pending claim on the item
      const others = { item: claim.item, status: 'PENDING', _id: { $ne: claim._id } };
      resolvedIds = (await LostItemClaim.find(others).select('_id').session(session).lean()).map((other) => other._id);
      await LostItemClaim.updateMany(others, { $set: { status: 'REJECTED', resolution: 'ITEM_CLAIMED_BY_ANOTHER', ...decision } }, { session });
    });
  } catch (caught) {
    if (caught instanceof ClaimError) return send(res, caught);
    throw caught;
  } finally {
    await session.endSession();
  }
  // After commit: load display names for the response (read-only)
  await item.populate([{ path: 'registeredBy', select: 'fullName' }, { path: 'claimedBy', select: 'fullName' }, { path: 'handedOverBy', select: 'fullName' }]);
  return res.json({
    claim: await loadStaffClaim(claim._id),
    item: staffItem(item.toObject()),
    resolvedClaims: resolvedIds.map((id) => ({ id: idOf(id), status: 'REJECTED', resolution: 'ITEM_CLAIMED_BY_ANOTHER' })),
  });
}

// ---- POST /api/lost-found/staff/claims/:id/reject (the building's worker; optional note <= 500)
export async function rejectClaim(req, res) {
  const decidable = await decidableClaim(req, res);
  if (!decidable) return undefined;
  const { claim, note } = decidable;
  const now = new Date();
  const rejected = await LostItemClaim.updateOne(
    { _id: claim._id, status: 'PENDING', building: req.lostFoundBuilding, ...retainedFilter(now) },
    { $set: { status: 'REJECTED', resolution: 'STAFF_DECISION', decidedBy: req.user._id, decidedAt: now, decisionNote: note } },
  );
  if (rejected.modifiedCount !== 1) {
    const current = await LostItemClaim.findOne({ _id: claim._id }).lean();
    return send(res, (!current || current.retainUntil <= new Date())
      ? RETENTION_ENDED
      : NOT_PENDING);
  }
  return res.json({ claim: await loadStaffClaim(claim._id) });
}
