// Course profiles for the AI Advisor Assistant's elective ranking (Omar, Sprint 3 extra feature).
// Preview by default; `npm run seed:course-profiles -- --apply` writes. Profiles are keyed by the
// elective's catalogue code (ELCT901–ELCT910 from seed:electives); related core courses are matched by
// code and any that are missing are reported, never invented. Reruns update the same profiles.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Course from '../models/courseModel.js';
import CourseProfile from '../models/courseProfileModel.js';

export const COURSE_PROFILES = Object.freeze([
  { code: 'ELCT901', track: 'Artificial Intelligence', description: 'Search, knowledge representation, planning and reasoning under uncertainty.',
    topics: ['search', 'logic', 'planning', 'agents', 'reasoning', 'ai', 'artificial intelligence'], skills: ['problem solving', 'python'], related: ['CSEN301', 'CSEN901', 'MATH501'] },
  { code: 'ELCT902', track: 'Artificial Intelligence', description: 'Supervised and unsupervised learning, model evaluation and neural networks.',
    topics: ['machine learning', 'neural networks', 'deep learning', 'classification', 'regression', 'ml', 'ai', 'data'], skills: ['python', 'statistics'], related: ['MATH401', 'MATH301', 'CSEN301'] },
  { code: 'ELCT903', track: 'Artificial Intelligence', description: 'Text processing, language models, parsing and machine translation.',
    topics: ['nlp', 'language', 'text', 'linguistics', 'language models', 'chatbots', 'ai'], skills: ['python', 'machine learning'], related: ['CSEN502', 'MATH401', 'CSEN403'] },
  { code: 'ELCT904', track: 'Data', description: 'Statistical analysis, visualisation and the full data pipeline from cleaning to insight.',
    topics: ['data science', 'statistics', 'visualization', 'analytics', 'data', 'pandas'], skills: ['python', 'sql'], related: ['MATH401', 'CSEN501', 'CSEN604'] },
  { code: 'ELCT905', track: 'Media and Vision', description: 'Image formation, features, object detection and recognition.',
    topics: ['computer vision', 'vision', 'images', 'image processing', 'detection', 'graphics', 'ai'], skills: ['linear algebra', 'python'], related: ['DMET502', 'DMET603', 'MATH301'] },
  { code: 'ELCT906', track: 'Data', description: 'Pattern discovery in large datasets: clustering, association rules and anomaly detection.',
    topics: ['data mining', 'clustering', 'patterns', 'databases', 'data', 'analytics'], skills: ['sql', 'statistics'], related: ['CSEN501', 'CSEN604', 'MATH401'] },
  { code: 'ELCT907', track: 'Systems and Security', description: 'Threats, cryptography, secure protocols and defending networked systems.',
    topics: ['security', 'cybersecurity', 'cryptography', 'networks', 'hacking', 'privacy'], skills: ['networking', 'systems'], related: ['CSEN503', 'CSEN602', 'MATH501'] },
  { code: 'ELCT908', track: 'Systems and Security', description: 'Virtualisation, containers, scalable services and cloud deployment.',
    topics: ['cloud', 'cloud computing', 'devops', 'containers', 'web', 'backend', 'deployment'], skills: ['linux', 'networking'], related: ['CSEN602', 'CSEN503', 'DMET601'] },
  { code: 'ELCT909', track: 'Systems and Security', description: 'Concurrency, consistency, fault tolerance and large-scale distributed design.',
    topics: ['distributed systems', 'concurrency', 'parallel', 'systems', 'backend', 'scalability'], skills: ['systems programming'], related: ['CSEN602', 'CSEN503', 'CSEN301'] },
  { code: 'ELCT910', track: 'Data', description: 'Collaborative filtering, content-based and hybrid recommendation methods.',
    topics: ['recommender systems', 'recommendation', 'personalization', 'machine learning', 'data', 'web'], skills: ['python', 'statistics'], related: ['MATH401', 'CSEN501', 'CSEN301'] },
]);

const key = (code) => String(code ?? '').replace(/\s+/g, '').toUpperCase();

export function planCourseProfiles(courses) {
  const byCode = new Map(courses.map((course) => [key(course.code), course]));
  const missingCourses = []; const missingRelated = new Set(); const profiles = [];
  for (const profile of COURSE_PROFILES) {
    const course = byCode.get(profile.code);
    if (!course) { missingCourses.push(profile.code); continue; }
    const relatedCourses = profile.related.map((code) => { const found = byCode.get(code); if (!found) missingRelated.add(code); return found?._id; }).filter(Boolean);
    profiles.push({ course: course._id, code: course.code, track: profile.track, description: profile.description,
      topics: profile.topics, skills: profile.skills, relatedCourses });
  }
  return { profiles, missingCourses, missingRelated: [...missingRelated].sort() };
}

export async function seedCourseProfiles({ apply = false } = {}) {
  const plan = planCourseProfiles(await Course.find({}).select('_id code').lean());
  const summary = { mode: apply ? 'apply' : 'preview', profiles: plan.profiles.map((row) => `${row.code} (${row.relatedCourses.length} related)`),
    missingElectives: plan.missingCourses, missingRelatedCourses: plan.missingRelated };
  if (!apply) return summary;
  for (const { code, ...profile } of plan.profiles) {
    await CourseProfile.updateOne({ course: profile.course }, { $set: profile }, { upsert: true, runValidators: true });
  }
  return { ...summary, written: plan.profiles.length };
}

async function main() {
  if (process.argv.slice(2).some((arg) => arg !== '--apply')) throw new Error('Usage: npm run seed:course-profiles [-- --apply]');
  dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });
  if (!process.env.MONGO_URL) throw new Error('MONGO_URL is not set');
  const apply = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGO_URL, { autoIndex: apply, autoCreate: apply });
  try { console.log(JSON.stringify(await seedCourseProfiles({ apply }), null, 2)); }
  finally { await mongoose.disconnect(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
  console.error(error.name === 'Error' ? error.message : `Course profile seed failed (${error.name})`); process.exitCode = 1;
});
