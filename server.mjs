import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createAnnouncementDrafter, draftDetails } from './announcement-drafts.mjs';
import { hashPassword, openDatabase, transaction, verifyPassword } from './storage.mjs';
import {
  createAnnouncement, field, getAnnouncementDraft, id, listAnnouncementDrafts, publishAnnouncementDraft,
  RequestError, requireObject, saveAnnouncementDraft, saveAttendance, saveClass, saveFamily, saveStudent,
  updateClass, updateStudent, workspace,
} from './workspace-service.mjs';

const sessionName = 'little_grove_session';
const sessionLifetime = 8 * 60 * 60 * 1000;
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const index = resolve(dist, 'index.html');

function sessionToken(req) {
  const prefix = sessionName + '=';
  const value = req.get('cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(prefix))?.slice(prefix.length);
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function allowRoles(...roles) {
  return (req, _res, next) => {
    if (!req.user) throw new RequestError(401, 'Sign in to continue.');
    if (roles.length && !roles.includes(req.user.role)) {
      throw new RequestError(403, 'Your account does not have access to this action.');
    }
    next();
  };
}

function parseHostedOrigin(value) {
  if (!value) return null;
  const origin = new URL(value);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new Error('LITTLE_GROVE_ORIGIN must be an HTTPS origin without a path, query, or credentials.');
  }
  return origin;
}

export function createApp({ dataDir, draftProvider, origin = process.env.LITTLE_GROVE_ORIGIN } = {}) {
  const hosted = parseHostedOrigin(origin);
  if (hosted && !isAbsolute(dataDir ?? process.env.LITTLE_GROVE_DATA_DIR ?? '')) {
    throw new Error('Hosted Little Grove requires LITTLE_GROVE_DATA_DIR to be an absolute directory on persistent storage.');
  }
  if (hosted && !existsSync(index)) throw new Error('Build Little Grove before starting it behind HTTPS.');

  const db = openDatabase(dataDir, { seed: !hosted });
  if (hosted && !db.prepare("SELECT 1 FROM users WHERE role = 'admin' AND password_hash IS NOT NULL LIMIT 1").get()) {
    db.close();
    throw new Error('Initialize an administrator account before starting Little Grove behind HTTPS.');
  }
  const app = express();
  const draftAnnouncement = createAnnouncementDrafter(draftProvider);
  const fakeHash = hashPassword(randomBytes(32).toString('hex'));
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: Boolean(hosted), path: '/' };
  const loginAttempts = new Map();
  let nextLoginCleanup = 0;

  app.locals.closeDatabase = () => db.close();
  app.disable('x-powered-by');
  if (hosted) app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    const allowedHost = hosted ? req.get('host')?.toLowerCase() === hosted.host && req.secure : localHosts.has(req.hostname);
    if (!allowedHost) return res.status(403).json({ message: 'Open Little Grove from its configured address.' });
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    next();
  });
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    if (origin && !['GET', 'HEAD'].includes(req.method)) {
      const sameOrigin = origin === (hosted?.origin ?? 'http://' + req.get('host'));
      const viteOrigin = !hosted && (origin === 'http://127.0.0.1:5173' || origin === 'http://localhost:5173');
      if (!sameOrigin && !viteOrigin) throw new RequestError(403, 'Open Little Grove from its configured address.');
    }
    next();
  });
  app.use('/api', express.json({ limit: '64kb' }));
  app.use('/api', (req, _res, next) => {
    const token = sessionToken(req);
    if (token) {
      req.user = db.prepare(
        'SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id ' +
        'WHERE s.token_hash = ? AND s.expires_at > ?',
      ).get(tokenHash(token), Date.now());
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok' });
  });
  app.get('/api/session', (req, res) => res.json({ user: req.user ?? null }));
  app.post('/api/login', (req, res) => {
    const input = requireObject(req.body);
    const email = field(input.email, 'Email', 254);
    if (typeof input.password !== 'string' || input.password.length === 0 || input.password.length > 256) {
      throw new RequestError(400, 'Enter your password.');
    }
    const now = Date.now();
    if (now >= nextLoginCleanup) {
      for (const [address, entry] of loginAttempts) {
        if (entry.endsAt <= now) loginAttempts.delete(address);
      }
      nextLoginCleanup = now + 60_000;
    }

    const address = req.ip;
    const attempts = loginAttempts.get(address);
    if (attempts && attempts.endsAt > now && attempts.failures >= 15) {
      res.set('Retry-After', String(Math.ceil((attempts.endsAt - now) / 1000)));
      throw new RequestError(429, 'Too many sign-in attempts. Try again in a minute.');
    }

    const account = db.prepare('SELECT id, name, role, password_hash AS passwordHash FROM users WHERE email = ?').get(email);
    if (!verifyPassword(input.password, account?.passwordHash ?? fakeHash) || !account?.passwordHash) {
      if (attempts && attempts.endsAt > now) attempts.failures += 1;
      else loginAttempts.set(address, { failures: 1, endsAt: now + 60_000 });
      throw new RequestError(401, 'That email and password did not match.');
    }

    const token = randomBytes(32).toString('hex');
    transaction(db, () => {
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
      const previous = sessionToken(req);
      if (previous) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(previous));
      db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        .run(tokenHash(token), account.id, now + sessionLifetime);
    });
    res.cookie(sessionName, token, { ...cookieOptions, maxAge: sessionLifetime });
    res.json({ user: { id: account.id, name: account.name, role: account.role } });
  });
  app.post('/api/logout', (req, res) => {
    const token = sessionToken(req);
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
    res.clearCookie(sessionName, cookieOptions);
    res.json({ user: null });
  });
  app.get('/api/workspace', allowRoles(), (req, res) => {
    res.json(workspace(db, req.user));
  });
  app.post('/api/students', allowRoles('admin'), (req, res) => {
    res.status(201).json({ student: saveStudent(db, requireObject(req.body)) });
  });
  app.patch('/api/students/:id', allowRoles('admin'), (req, res) => {
    res.json({ student: updateStudent(db, req.params.id, req.body) });
  });
  app.post('/api/families', allowRoles('admin'), (req, res) => {
    res.status(201).json({ family: saveFamily(db, requireObject(req.body), null, hashPassword) });
  });
  app.patch('/api/families/:id', allowRoles('admin'), (req, res) => {
    res.json({ family: saveFamily(db, requireObject(req.body), id(req.params.id, 'family'), hashPassword) });
  });
  app.post('/api/classes', allowRoles('admin'), (req, res) => {
    res.status(201).json({ class: saveClass(db, requireObject(req.body)) });
  });
  app.patch('/api/classes/:id', allowRoles('admin'), (req, res) => {
    res.json({ class: updateClass(db, req.params.id, req.body) });
  });
  app.post('/api/attendance', allowRoles('admin', 'teacher'), (req, res) => {
    res.json({ saved: saveAttendance(db, requireObject(req.body), req.user) });
  });
  app.post('/api/announcements/draft', allowRoles('admin', 'teacher'), async (req, res) => {
    const details = draftDetails(requireObject(req.body));
    if (!details) throw new RequestError(400, 'Choose a listed announcement type and topic, and check the optional date, time, and location.');
    res.json(await draftAnnouncement(details, req.user.id));
  });
  app.post('/api/announcements', allowRoles('admin', 'teacher'), (req, res) => {
    const input = requireObject(req.body);
    const announcement = createAnnouncement(db, input, req.user);
    res.status(201).json({ announcement });
  });
  app.use('/api/announcement-drafts', allowRoles('admin', 'teacher'));
  app.get('/api/announcement-drafts', (req, res) => {
    res.json({ drafts: listAnnouncementDrafts(db, req.user.id) });
  });
  app.get('/api/announcement-drafts/:id', (req, res) => {
    res.json({ draft: getAnnouncementDraft(db, req.user.id, id(req.params.id, 'draft')) });
  });
  app.post('/api/announcement-drafts', (req, res) => {
    res.status(201).json({ draft: saveAnnouncementDraft(db, requireObject(req.body), req.user) });
  });
  app.patch('/api/announcement-drafts/:id', (req, res) => {
    const draft = saveAnnouncementDraft(db, requireObject(req.body), req.user, id(req.params.id, 'draft'));
    res.json({ draft });
  });
  app.post('/api/announcement-drafts/:id/publish', (req, res) => {
    const input = req.body === undefined ? {} : requireObject(req.body);
    const { created, announcement } = publishAnnouncementDraft(db, input, req.user, id(req.params.id, 'draft'));
    res.status(created ? 201 : 200).json({ announcement });
  });
  app.use('/api', (_req, res) => res.status(404).json({ message: 'This page could not be found.' }));

  if (existsSync(index)) {
    app.use(express.static(dist));
    app.get(/.*/, (_req, res) => res.sendFile('index.html', { root: dist }));
  } else {
    app.get('/', (_req, res) => res.type('text').send('Little Grove API is running. Run npm run dev to open the app, or npm run build to serve it here.'));
  }

  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof RequestError) return res.status(error.status).json({ message: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'This form contains invalid JSON.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: 'This form is too large to save.' });
    console.error('Local API error:', error.code ?? error.name);
    return res.status(500).json({ message: 'The local service could not complete this request. Try again.' });
  });
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createApp();
  const port = Number(process.env.PORT ?? 4173);
  app.listen(port, '127.0.0.1', () => {
    console.log('Little Grove is running at http://127.0.0.1:' + port);
  });
}
