import { Hono } from 'hono';
import { AppError } from './errors.js';
import { corsMiddleware } from './middleware/cors.js';
import { securityHeaders } from './middleware/security_headers.js';
import { courseRoutes } from './routes/courses.js';
import { health } from './routes/health.js';
import { limitBody } from './lib/http.js';
import { DECK_BODY_ROUTE, deckAssetRoutes, teacherDeckRoutes } from './routes/decks.js';
import { teacherPresentationRoutes } from './routes/presentations.js';
import { publicDeckRoutes } from './routes/public_decks.js';
import { reviewRoutes, teacherReviewCodeRoutes } from './routes/review.js';
import { studentRoutes } from './routes/student.js';
import { studentCourseRoutes } from './routes/student_courses.js';
import { teacherAuthRoutes } from './routes/teacher_auth.js';

export const app = new Hono();

app.use('*', securityHeaders);
app.use('/api/*', corsMiddleware);
// Everything is small JSON except the deck routes, which set their own larger limits after deckAuth.
const smallBody = limitBody(64 * 1024);
app.use('/api/*', (c, next) => (DECK_BODY_ROUTE.test(c.req.path) ? next() : smallBody(c, next)));

app.route('/api/health', health);
app.route('/api/teacher', teacherAuthRoutes);
app.route('/api/teacher/decks', teacherDeckRoutes);
app.route('/api/teacher/presentations', teacherPresentationRoutes);
app.route('/api/teacher/review-codes', teacherReviewCodeRoutes);
app.route('/api/courses', courseRoutes);
app.route('/api/student', studentRoutes);
app.route('/api/student', studentCourseRoutes);
app.route('/api/review', reviewRoutes);
app.route('/api/public/decks', publicDeckRoutes);
app.route('/api/decks', deckAssetRoutes);

app.notFound((c) => c.json({ error: 'NOT_FOUND', message: 'No such route.' }, 404));

app.onError((err, c) => {
  if (err instanceof AppError) {
    return c.json({ error: err.code, message: err.message, ...err.extra }, err.status);
  }
  console.error(`${c.req.method} ${c.req.path}`, err);
  return c.json({ error: 'INTERNAL', message: 'Something went wrong.' }, 500);
});
