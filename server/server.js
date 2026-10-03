import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import cors from 'cors';
import { connectDB } from './config/db.js';
import exampleRoutes from './routes/exampleRoutes.js';
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';

//Initialize app
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

//Routes
app.use('/api/example', exampleRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);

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
  app.listen(PORT, () => {
    console.log(`API listening on http://localhost:${PORT}`);
  });
}
bootstrap();
