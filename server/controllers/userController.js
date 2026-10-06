import { STUDENT_ROLES } from '../models/userModel.js';
import Major from '../models/majorModel.js';

// #4 - View my own profile (the user comes from the token, so no one can view another user's profile)
export async function getMyProfile(req, res) {
  const user = req.user;

  const profile = {
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
  };

  if (STUDENT_ROLES.includes(user.role)) {
    const majorId = user.major ? String(user.major) : null;
    const major = user.major ? await Major.findById(user.major).select('_id name') : null;
    profile.studentId = user.studentId ?? null;
    profile.studentType = user.role === 'advising_student' ? 'Advising Student' : 'Normal Student';
    profile.major = major?.name ?? null;
    profile.majorId = majorId;
    profile.currentSemester = user.currentSemester ?? null;
    profile.academicStanding = user.academicStanding ?? null;

    // Only advising students have an assigned Advisor
    if (user.role === 'advising_student') {
      await user.populate('assignedAdvisor', 'fullName email');
      profile.assignedAdvisor = user.assignedAdvisor
        ? { fullName: user.assignedAdvisor.fullName, email: user.assignedAdvisor.email }
        : null;
    }

    profile.scheduleStatus = user.scheduleStatus ?? null;
  }

  res.json(profile);
}
