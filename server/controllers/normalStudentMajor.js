import mongoose from 'mongoose';
import Major from '../models/majorModel.js';

// User.major is now the Major document ID. Never infer a major from a label.
export async function resolveNormalStudentMajor(majorId, session) {
  if (!mongoose.isValidObjectId(majorId)) {
    throw Object.assign(new Error('Student major reference is missing or invalid'), { status: 409 });
  }

  const major = await Major.findById(majorId).select('_id name').session(session);
  if (!major) {
    throw Object.assign(new Error('Student major does not reference an existing major'), { status: 409 });
  }

  return major;
}
