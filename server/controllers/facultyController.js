import Faculty from '../models/facultyModel.js';

export async function listFaculties(req, res, next) {
  try {
    const faculties = await Faculty.find().sort({ name: 1 });
    return res.json({ faculties });
  } catch (error) {
    return next(error);
  }
}
