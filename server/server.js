import electiveScheduleRoutes from './routes/electiveScheduleRoutes.js';
import electiveDeclarationRoutes from './routes/electiveDeclarationRoutes.js';
import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import cors from 'cors';
import { connectDB } from './config/db.js';
import { authenticate, requireAdmin } from './config/authMiddleware.js';
import authRoutes from './routes/authRoutes.js';
import termRoutes from './routes/termRoutes.js';
import courseRoutes from './routes/courseRoutes.js';
import facultyRoutes from './routes/facultyRoutes.js';
import majorRoutes from './routes/majorRoutes.js';
import userRoutes from './routes/userRoutes.js';
import academicRecordRoutes from './routes/academicRecordRoutes.js';
import academicRecordGradeRoutes from './routes/academicRecordGradeRoutes.js';
import prerequisiteApprovalRoutes from './routes/prerequisiteApprovalRoutes.js';
import { startStudentStandingJob } from './config/studentStandingJob.js';
import walletRoutes from './routes/walletRoutes.js';
import courseOfferingRoutes from './routes/courseOfferingRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import standardScheduleTemplateRoutes from './routes/standardScheduleTemplateRoutes.js';
import standardScheduleAssignmentRoutes from './routes/standardScheduleAssignmentRoutes.js';
import Schedule from './models/scheduleModel.js';
import StandardScheduleTemplate from './models/standardScheduleTemplateModel.js';
import { registerOfferingReferenceModels } from './config/offeringReferences.js';

registerOfferingReferenceModels({ scheduleModel: Schedule, templateModel: StandardScheduleTemplate });
import preferencesRoutes from './routes/preferencesRoutes.js';
import studentDataRoutes from './routes/studentDataRoutes.js';
import scheduleRoutes from './routes/scheduleRoutes.js';
import advisorRoutes from './routes/advisorRoutes.js';
import advisingStudentRoutes from './routes/advisingStudentRoutes.js';
import draftScheduleRoutes from './routes/draftScheduleRoutes.js';
import mandatoryCourseRemovalRequestRoutes from './routes/mandatoryCourseRemovalRequestRoutes.js';
import extraHoursPaymentRoutes from './routes/extraHoursPaymentRoutes.js';
import financialRecordRoutes from './routes/financialRecordRoutes.js';
import extraHoursRequestRoutes from './routes/extraHoursRequestRoutes.js';
import exitExamRoutes from './routes/exitExamRoutes.js';
import graduationPlanRoutes from './routes/graduationPlanRoutes.js';
import calendarRoutes from './routes/calendarRoutes.js';
import roomRoutes from './routes/roomRoutes.js';
import roomBookingRoutes from './routes/roomBookingRoutes.js';
import campusDirectionsRoutes from './routes/campusDirectionsRoutes.js';
import { generatedTemplateRoutes } from './routes/generatedScheduleTemplateRoutes.js';
import swapRequestRoutes from './routes/swapRequestRoutes.js';
import slotChangeRequestRoutes from './routes/slotChangeRequestRoutes.js';
import scheduleActivityRoutes from './routes/scheduleActivityRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import advisorAssistantRoutes from './routes/advisorAssistantRoutes.js';
import lostFoundRoutes from './routes/lostFoundRoutes.js';
import teamFinderRoutes from './routes/teamFinderRoutes.js';
import './models/studentScheduleModel.js';

//Initialize app

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

//Reference model registration for scheduling
registerOfferingReferenceModels({ scheduleModel: Schedule, templateModel: StandardScheduleTemplate });

//Routes
app.use('/api/auth', authRoutes);
app.use('/api/terms', authenticate, termRoutes);
app.use('/api/courses', authenticate, requireAdmin, courseRoutes);
app.use('/api/faculties', authenticate, requireAdmin, facultyRoutes);
app.use('/api/majors', majorRoutes);
app.use('/api/elective-schedules', electiveScheduleRoutes);
app.use('/api/elective-declarations', electiveDeclarationRoutes);
app.use('/api/users', userRoutes);
app.use('/api/academic-history', academicRecordRoutes);
app.use('/api/academic-records', academicRecordGradeRoutes);
app.use('/api/prerequisite-approvals', prerequisiteApprovalRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/offerings', courseOfferingRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/schedule-templates', standardScheduleTemplateRoutes);
app.use('/api/schedule-assignments', standardScheduleAssignmentRoutes);
app.use('/api/preferences', authenticate, preferencesRoutes);
app.use('/api/students', authenticate, studentDataRoutes);
app.use('/api/schedule', scheduleRoutes);
app.use('/api/advisors', advisorRoutes);
app.use('/api/advising-students', advisingStudentRoutes);
app.use('/api/advising-schedules', draftScheduleRoutes);
app.use('/api/mandatory-removal-requests', mandatoryCourseRemovalRequestRoutes);
app.use('/api/extra-hours-requests', extraHoursRequestRoutes);
app.use('/api/extra-hours', extraHoursPaymentRoutes);
app.use('/api/financial-records', financialRecordRoutes);
app.use('/api/exit-exam-requests', exitExamRoutes);
app.use('/api/graduation-plans', graduationPlanRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/room-bookings', roomBookingRoutes);
app.use('/api/campus-directions', campusDirectionsRoutes);
app.use('/api/lecture-schedule-templates', generatedTemplateRoutes('LECTURE'));
app.use('/api/tutorial-schedule-templates', generatedTemplateRoutes('TUTORIAL'));
app.use('/api/swap-requests', swapRequestRoutes);
app.use('/api/slot-change-requests', slotChangeRequestRoutes);
app.use('/api/schedule-activity', scheduleActivityRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/advisor-assistant', advisorAssistantRoutes);

app.use('/api/lost-found', lostFoundRoutes);
app.use('/api/teams', teamFinderRoutes); // Team Finder (Sprint 3)


//Error handling
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode;
  const responseStatus = status >= 400 && status < 600 ? status : 500;
  if (responseStatus >= 500) {
    console.error(err);
  }
  res.status(responseStatus).json({
    error: responseStatus >= 500 ? 'Internal Server Error' : err.message,
  });
});

//START SERVER
const PORT = process.env.PORT || 4000;
async function bootstrap() {
  await connectDB();
  startStudentStandingJob();
  app.listen(PORT, () => {
    console.log(`API listening on http://localhost:${PORT}`);
  });
}
bootstrap();
