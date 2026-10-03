import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Course from './models/courseModel.js';
import Faculty from './models/facultyModel.js';
import Major from './models/majorModel.js';

// Development catalogue approved from the MET/DMET curriculum. Columns are
// semester, code, name, lecture/tutorial/lab hours, majors, prerequisites, type.
// DMET502 uses DMET semester 5 and CSEN semester 7.
export const courseRows = `
1|CSEN102|Introduction to Computer Science|2,2,2|BOTH||CORE
1|MATH103|Maths|4,4,0|BOTH||CORE
1|CHEMP102|Chemistry|0,0,2|BOTH||CORE
1|CHEMT102|Chemistry|2,2,0|BOTH||CORE
1|PHYS101|Physics|3,2,0|BOTH||CORE
1|EDPT201|Production Technology|1,2,0|BOTH||CORE
2|MATH203|Mathematics I|4,4,0|BOTH|MATH103|CORE
2|PHYS202|Physics II|3,2,0|BOTH|PHYS101|CORE
2|CSEN202|Introduction to Computer Programming|2,2,2|BOTH|CSEN102|CORE
2|ENGD301|Engineering Drawing & Design|1,2,0|BOTH||CORE
2|ELCT201|Digital Logic Design|2,2,0|BOTH||CORE
3|MATH301|Mathematics III|4,4,0|BOTH|MATH103,MATH203|CORE
3|PHYSP301|Physics III (p)|0,0,2|BOTH||CORE
3|PHYST301|Physics III (t)|3,2,0|BOTH|PHYS101,PHYS202|CORE
3|ELCT301|Electric Circuits I|2,2,2|BOTH||CORE
3|CSEN301|Data Structures and Algorithms|2,2,2|BOTH|CSEN102,CSEN202|CORE
4|MATH401|Mathematics IV Probability and Statistics|2,2,0|BOTH|MATH103,MATH203,MATH301|CORE
4|CSEN403|Concepts of Programming Languages|2,2,0|BOTH|CSEN202|CORE
4|CSIS402|Computer Organization and System Programming|2,2,0|BOTH|ELCT201|CORE
4|CSEN401|Computer Programming Lab|2,0,2|BOTH|CSEN202,CSEN301|CORE
4|ELCT401|Electric Circuits II|2,2,2|BOTH|ELCT301|CORE
4|COMM401|Signal and System Theory|2,2,2|BOTH|MATH103|CORE
5|MATH501|Mathematics V (Discrete Math)|2,2,0|BOTH||CORE
5|DMET501|Introduction to Media Engineering|2,2,0|BOTH|CSEN202|CORE
5|CSEN501|Data Base I|2,2,2|BOTH||CORE
5|CSEN503|Introduction to Communication Networks|2,2,0|BOTH|CSEN301|CORE
5|CSEN605|Digital System Design|2,2,0|BOTH||CORE
5|CSEN502|Theory of Computation|4,2,0|CSEN|CSEN202|CORE
5/7|DMET502|Computer Graphics|2,2,2|BOTH|CSEN202,CSEN301|CORE
6|CSEN601|Computer System Architecture|2,2,2|BOTH|ELCT201,CSIS402|CORE
6|CSEN602|Operating Systems|2,2,0|BOTH|CSEN301|CORE
6|MNGT601|Introduction to Management|2,0,0|BOTH||CORE
6|DMET602|Network and Media lab|2,0,2|BOTH|CSEN503|CORE
6|CSEN603|Software Engineering|2,0,2|CSEN||CORE
6|CSEN604|Data Bases II|2,0,2|CSEN|CSEN501|CORE
6|DMET601|Web Technologies and Usability|2,0,2|DMET|CSEN202|CORE
6|DMET603|Digital Signal Processing|2,2,0|DMET|COMM401|CORE
7|CSEN701|Embedded System Architecture|3,2,0|BOTH||CORE
7|CSEN703|Analysis and Design of Algorithms|2,2,0|CSEN||CORE
7|CSEN702|Microprocessors|3,2,0|CSEN|CSEN601|CORE
7|CSEN704|Advanced Computer Lab|0,0,4|CSEN||CORE
7|DMET702|Visualization and Animation|3,2,2|DMET|CSEN202,CSEN301,DMET502|CORE
7|DMET703|Video and Audio Technology|2,2,0|DMET|DMET603|CORE
7|DMET704|Multimedia & Networking|2,2,0|DMET|CSEN503|CORE
7|DMET706|Advanced Media Lab|0,0,4|DMET||CORE
9|DMET901|Computer Vision|2,2,0|BOTH|DMET502|CORE
9|CSEN901|Artificial Intelligence|2,2,0|CSEN|CSEN301|CORE
9|CSEN903|Advanced Computer Lab|0,0,4|CSEN||CORE
9|DMET902|Advanced Video Processing|2,2,0|DMET|DMET603,DMET703|CORE
9|DMET904|Advanced Media Lab|0,0,4|DMET||CORE
10|HUMA1001|Project Management|2,2,0|BOTH||HUMA
10|CSEN1001|Computer and Network Security|2,2,0|CSEN||CORE
10|CSEN1002|Advanced Computer Lab|0,0,4|CSEN||CORE
10|CSEN1003|Compiler|2,2,0|CSEN|CSEN502|CORE
10|DMET1001|Image Processing|2,2,0|DMET|DMET603|CORE
10|DMET1002|Advanced Media Lab|0,0,4|DMET||CORE
10|DMET1003|Audio and Acoustics|2,2,0|DMET|DMET603,COMM401|CORE
1|AS102|English for Academic Pruposes|2,0,0|BOTH||HUMA
2|SM101|Scientific Methods|2,0,0|BOTH||HUMA
3|CPS402|Communication and Presentation Skills|2,0,0|BOTH||HUMA
4|RPW401|Research Paper Writing|2,0,0|BOTH||HUMA
1|DE101|German 1|4,0,0|BOTH||HUMA
2|DE202|German 2|4,0,0|BOTH||HUMA
3|DE303|German 3|4,0,0|BOTH||HUMA
4|DE404|German 4|4,0,0|BOTH||HUMA
`.trim().split('\n').map((line) => {
  const [semester, code, name, hours, majors, prerequisites, courseType] = line.split('|');
  const [lectureHours, tutorialHours, labHours] = hours.split(',').map(Number);
  return {
    semester, code, name, lectureHours, tutorialHours, labHours, majors,
    prerequisites: prerequisites ? prerequisites.split(',') : [], courseType,
  };
});

export function validateRows() {
  assert.equal(courseRows.length, 65);
  assert.equal(new Set(courseRows.map((row) => row.code)).size, 65);
  assert.equal(courseRows.filter((row) => row.courseType === 'CORE').length, 56);
  assert.equal(courseRows.filter((row) => row.courseType === 'HUMA').length, 9);
  const codes = new Set(courseRows.map((row) => row.code));
  for (const row of courseRows) {
    assert.match(row.code, /^[A-Z]+\d+$/);
    assert.ok(['BOTH', 'CSEN', 'DMET'].includes(row.majors));
    assert.ok(row.lectureHours + row.tutorialHours + row.labHours > 0);
    for (const prerequisite of row.prerequisites) assert.ok(codes.has(prerequisite));
  }
}

async function upsertMajor(faculty, name) {
  return Major.findOneAndUpdate(
    { faculty: faculty._id, name },
    { $setOnInsert: { faculty: faculty._id, name } },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );
}

export async function seed() {
  validateRows();
  dotenv.config({ quiet: true });
  await mongoose.connect(process.env.MONGO_URL);
  try {
    const faculty = await Faculty.findOneAndUpdate(
      { name: 'MET' },
      { $setOnInsert: { name: 'MET' } },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );
    const majors = {
      CSEN: await upsertMajor(faculty, 'Computer Science and Engineering'),
      DMET: await upsertMajor(faculty, 'Digital Media Engineering and Technology'),
    };
    const courseIds = new Map();

    for (const row of courseRows) {
      const majorKeys = row.majors === 'BOTH' ? ['CSEN', 'DMET'] : [row.majors];
      const semesters = row.semester.split('/').map(Number);
      const recommendedSemesters = majorKeys.map((key) => ({
        major: majors[key]._id,
        semester: row.code === 'DMET502' ? (key === 'DMET' ? semesters[0] : semesters[1]) : semesters[0],
      }));
      const fields = {
        code: row.code,
        name: row.name,
        lectureHours: row.lectureHours,
        tutorialHours: row.tutorialHours,
        labHours: row.labHours,
        courseType: row.courseType,
        majors: majorKeys.map((key) => majors[key]._id),
        recommendedSemesters,
        prerequisites: [],
        offeringSeasons: undefined,
      };
      const course = (await Course.findOne({ code: row.code })) ?? new Course();
      course.set(fields);
      await course.save();
      courseIds.set(row.code, course._id);
    }

    for (const row of courseRows.filter((item) => item.prerequisites.length > 0)) {
      const course = await Course.findById(courseIds.get(row.code));
      course.prerequisites = row.prerequisites.map((code) => courseIds.get(code));
      await course.save();
    }

    console.log(`Seeded ${courseRows.length} MET courses in ${mongoose.connection.name}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  seed().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
