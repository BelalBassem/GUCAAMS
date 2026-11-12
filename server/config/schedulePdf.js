import PDFDocument from 'pdfkit';
import { TEACHING_DAYS, TEACHING_SLOTS } from './teachingTimetable.js';

const meetingText = (session) => [
  session.courseName, `${session.courseCode} - ${session.type}`,
  `Location: ${session.room?.roomLocation ?? 'Unavailable'}`,
  session.type === 'LECTURE' ? `Group ${session.groupNumber}`
    : `Group ${session.groupNumber} / ${session.type === 'LAB' ? 'Lab' : 'Tutorial'} ${session.tutorialNumber}`,
  `Instructor: ${session.instructors.map((entry) => entry.name).filter(Boolean).join(', ') || 'Not announced'}`,
  session.weekPattern === 'EVERY_WEEK' ? null : session.weekPattern === 'ODD_WEEKS' ? 'Odd weeks' : 'Even weeks',
].filter(Boolean).join('\n');

// Buffer first, so generation errors can still return JSON rather than a partial PDF.
export function createSchedulePdf(student, { term, assignment, sessions }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 24,
      info: { Title: `${student.studentId} - ${term.name} schedule` } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const left = 24; const timeWidth = 58;
      const width = doc.page.width - 48; const dayWidth = (width - timeWidth) / TEACHING_DAYS.length;
      const bottom = doc.page.height - 24;
      let y;
      const header = () => {
        doc.font('Helvetica-Bold').fontSize(13).text(`${student.fullName} (${student.studentId})`, left, 24, { width });
        // An advising schedule (#81) has no single group assignment.
        const placement = assignment ? `Group ${assignment.groupNumber} / Tutorial ${assignment.tutorialNumber}` : 'Advising schedule';
        doc.font('Helvetica').fontSize(9).text(`${term.name} - ${placement}`, left, doc.y + 4, { width });
        y = doc.y + 12;
        doc.font('Helvetica-Bold').fontSize(8).text('Time', left + 5, y + 7, { width: timeWidth - 10 });
        TEACHING_DAYS.forEach((day, index) => doc.text(day, left + timeWidth + index * dayWidth + 5, y + 7, { width: dayWidth - 10 }));
        doc.rect(left, y, width, 25).stroke(); y += 25;
      };
      header();
      for (const slot of TEACHING_SLOTS) {
        const cells = TEACHING_DAYS.map((day) => sessions.filter((entry) => entry.day === day.toLowerCase() && entry.slot === slot.slot));
        const texts = cells.map((list) => list.length ? list.map(meetingText).join('\n\n') : 'No class');
        doc.font('Helvetica').fontSize(7);
        const height = Math.max(52, ...texts.map((text) => doc.heightOfString(text, { width: dayWidth - 10 }) + 14));
        if (y + height > bottom) { doc.addPage(); header(); }
        doc.font('Helvetica').fontSize(7);
        doc.rect(left, y, timeWidth, height).stroke();
        doc.text(`Slot ${slot.slot}\n${slot.startTime}\n${slot.endTime}`, left + 5, y + 7, { width: timeWidth - 10 });
        texts.forEach((text, index) => {
          const x = left + timeWidth + index * dayWidth;
          doc.rect(x, y, dayWidth, height).stroke();
          doc.text(text, x + 5, y + 7, { width: dayWidth - 10 });
        });
        y += height;
      }
      doc.end();
    } catch (error) { doc.destroy(); reject(error); }
  });
}
