import express, { type Application } from 'express';
import morgan from 'morgan';
import cors from 'cors';

import { errorMiddleware } from './middlewares/error.middeware';
import { authMiddleware } from './middlewares/auth.middleware';
import { uploadClientAvatar } from './middlewares/upload.middleware';
import * as clientController from './controllers/client.controller';
import * as trainerController from './controllers/trainer.controller';
import * as programController from './controllers/program.controller';
import clientRoutes from './routes/client.routes';
import dailyStepsRoutes from './routes/dailySteps.routes';
import macrosRoutes from './routes/macros.routes';
import measurementRoutes from './routes/measurement.routes';
import measurementMasterRoutes from './routes/measurementMaster.routes';
import programRoutes from './routes/program.routes';
import routineDayRoutes from './routes/routineDay.routes';
import routineMasterRoutes from './routes/routineMaster.routes';
import shoppingListRoutes from './routes/shoppingList.routes';
import supplementsRoutes from './routes/supplements.routes';
import weightRoutes from './routes/weight.routes';
import wellnessRoutes from './routes/wellness.routes';
import wellnessMasterRoutes from './routes/wellnessMaster.routes';
import mealRoutes from './routes/meal.routes';
import mealMasterRoutes from './routes/mealMaster.routes';
import exerciseCategoryRoutes from './routes/exerciseCategory.routes';
import exerciseMasterRoutes from './routes/exerciseMaster.routes';
import workoutHistoryRoutes from './routes/workoutHistory.routes';
import socialFeedRoutes from './routes/socialFeed.routes';
import reviewRoutes from './routes/review.routes';
import progressImageRoutes from './routes/progressImage.routes';
import videoLibraryRoutes from './routes/videoLibrary.routes';
import trainerRoutes from './routes/trainer.routes';
import technicalSpecificationsRoutes from './routes/technicalSpecifications.routes';
import filesAttachmentRoutes from './routes/filesAttachment.routes';

const server: Application = express();

// Middlewares

server.use(morgan('dev'));
server.use(cors());

// No parsear multipart aquí: multer necesita el stream intacto
server.use((req, res, next) => {
  if (req.is('multipart/form-data')) return next();
  express.json({ limit: '10mb' })(req, res, next);
});
server.use((req, res, next) => {
  if (req.is('multipart/form-data')) return next();
  express.urlencoded({ extended: true, limit: '10mb' })(req, res, next);
});

server.use("/uploads", express.static("uploads"));

// Logins, registro y listado de programas públicos: no exigen JWT
server.post("/api/clients/login", clientController.loginClient);
server.post("/api/clients", uploadClientAvatar, clientController.createClient);
server.post("/api/trainers/login", trainerController.loginTrainer);
server.get("/api/programs", programController.listPrograms);

server.use("/api", authMiddleware);

// protected routes
server.use("/api/clients", clientRoutes);
server.use("/api/trainers", trainerRoutes);
server.use("/api/programs", programRoutes);
server.use("/api/measurement-masters", measurementMasterRoutes);
server.use("/api/measurements", measurementRoutes);
server.use("/api/weights", weightRoutes);
server.use("/api/wellness-masters", wellnessMasterRoutes);
server.use("/api/wellness", wellnessRoutes);
server.use("/api/daily-steps", dailyStepsRoutes);
server.use("/api/shopping-lists", shoppingListRoutes);
server.use("/api/macros", macrosRoutes);
server.use("/api/meal-masters", mealMasterRoutes);
server.use("/api/meals", mealRoutes);
server.use("/api/supplements", supplementsRoutes);
server.use("/api/exercise-categories", exerciseCategoryRoutes);
server.use("/api/exercise-masters", exerciseMasterRoutes);
server.use("/api/routine-masters", routineMasterRoutes);
server.use("/api/routine-days", routineDayRoutes);
server.use("/api/workout-history", workoutHistoryRoutes);
server.use("/api/social-feed", socialFeedRoutes);
server.use("/api/reviews", reviewRoutes);
server.use("/api/progress-images", progressImageRoutes);
server.use("/api/video-library", videoLibraryRoutes);
server.use("/api/technical-specifications", technicalSpecificationsRoutes);
server.use("/api/files-attachments", filesAttachmentRoutes);

server.use(errorMiddleware);

export default server;
