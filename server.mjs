import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createAnnouncementDrafter, draftDetails } from './announcement-drafts.mjs';
import { hashPassword, openDatabase, today, transaction, verifyPassword } from './storage.mjs';

const sessionName = 'little_grove_session';
const sessionLifetime = 8 * 60 * 60 * 1000;
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const statuses = new Set(['present', 'late', 'absent']);
const categories = new Set(['Community', 'Reminder', 'Event']);
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const index = resolve(dist, 'index.html');

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RequestError(400, 'Send the form as a JSON object.');
  }
  return value;
}

function field(value, label, maxLength, required = true) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (typeof value !== 'string' || (required && !result) || result.length > maxLength) {
    throw new RequestError(400, label + ' must ' + (required ? 'contain 1 to ' : 'use at most ') + maxLength + ' characters.');
  }
  return result;
}

function id(value, label) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new RequestError(400, 'Select a valid ' + label + '.');
  }
  return number;
}

function day(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value + 'T00:00:00Z');
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
  }
  throw new RequestError(400, 'Select a valid attendance date.');
}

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

const studentSelect = 'SELECT s.id, s.name, s.class_id AS classId FROM students s JOIN classes c ON c.id = s.class_id ';
const classSelect =
  'SELECT c.id, c.name, c.room, c.teacher_id AS teacherId, u.name AS teacherName FROM classes c ' +
  'LEFT JOIN users u ON u.id = c.teacher_id ';
const announcementSelect =
  'SELECT a.id, a.title, a.body, a.date, a.category, u.name AS author, a.audience_class_id AS audienceClassId, ' +
  'c.name AS audienceClassName FROM announcements a JOIN users u ON u.id = a.author_id ' +
  'LEFT JOIN classes c ON c.id = a.audience_class_id ';
const draftColumns =
  'id, title, body, category, updated_at AS updatedAt, audience_class_id AS audienceClassId, audience_all AS audienceAll';

function formatAnnouncement({ audienceClassId, ...announcement }) {
  return { ...announcement, audience: audienceClassId === null ? { type: 'all' } : { type: 'class', classId: audienceClassId } };
}

function getAnnouncement(db, announcementId) {
  return formatAnnouncement(db.prepare(announcementSelect + 'WHERE a.id = ?').get(announcementId));
}

function listAnnouncements(db, user) {
  const scope = {
    admin: '',
    teacher: 'WHERE a.audience_class_id IS NULL OR c.teacher_id = ? ',
    parent: 'WHERE a.audience_class_id IS NULL OR EXISTS (' +
      'SELECT 1 FROM parent_students p JOIN students s ON s.id = p.student_id ' +
      'WHERE p.parent_id = ? AND s.class_id = a.audience_class_id) ',
  }[user.role];
  const params = user.role === 'admin' ? [] : [user.id];
  return db.prepare(announcementSelect + scope + 'ORDER BY a.date DESC, a.id DESC').all(...params).map(formatAnnouncement);
}

function workspace(db, user) {
  const studentScope = {
    admin: '',
    teacher: 'WHERE c.teacher_id = ? ',
    parent: 'WHERE EXISTS (SELECT 1 FROM parent_students p WHERE p.student_id = s.id AND p.parent_id = ?) ',
  }[user.role];
  const classScope = user.role === 'parent'
    ? 'WHERE EXISTS (SELECT 1 FROM students s JOIN parent_students p ON p.student_id = s.id WHERE s.class_id = c.id AND p.parent_id = ?) '
    : studentScope;
  const params = user.role === 'admin' ? [] : [user.id];
  const attendanceSelect =
    'SELECT a.student_id AS studentId, a.date, a.status FROM attendance a ' +
    'JOIN students s ON s.id = a.student_id JOIN classes c ON c.id = s.class_id ';

  return {
    today: today(),
    students: db.prepare(studentSelect + studentScope + 'ORDER BY s.name COLLATE NOCASE').all(...params),
    classes: db.prepare(classSelect + classScope + 'ORDER BY c.name COLLATE NOCASE').all(...params),
    attendance: db.prepare(attendanceSelect + studentScope + 'ORDER BY a.date DESC, s.name COLLATE NOCASE').all(...params),
    announcements: listAnnouncements(db, user),
    families: user.role === 'admin' ? listFamilies(db) : [],
    teachers: user.role === 'admin'
      ? db.prepare("SELECT id, name FROM users WHERE role = 'teacher' ORDER BY name COLLATE NOCASE").all()
      : [],
  };
}

function checkClass(db, classId) {
  if (!db.prepare('SELECT id FROM classes WHERE id = ?').get(classId)) {
    throw new RequestError(400, 'Select an existing class.');
  }
}

function checkTeacher(db, teacherId) {
  if (teacherId !== null && !db.prepare("SELECT id FROM users WHERE id = ? AND role = 'teacher'").get(teacherId)) {
    throw new RequestError(400, 'Select an existing teacher.');
  }
}

function saveClass(db, input, existing) {
  const name = field(input.name === undefined && existing ? existing.name : input.name, 'Class name', 100);
  const room = field(input.room === undefined ? existing?.room ?? '' : input.room, 'Room', 60, false);
  const teacher = input.teacherId === undefined ? existing?.teacherId ?? null : input.teacherId;
  const teacherId = teacher === null ? null : id(teacher, 'teacher');
  checkTeacher(db, teacherId);
  try {
    const classId = existing
      ? existing.id
      : Number(db.prepare('INSERT INTO classes (name, room, teacher_id) VALUES (?, ?, ?)').run(name, room, teacherId).lastInsertRowid);
    if (existing) {
      db.prepare('UPDATE classes SET name = ?, room = ?, teacher_id = ? WHERE id = ?').run(name, room, teacherId, classId);
    }
    return db.prepare(classSelect + 'WHERE c.id = ?').get(classId);
  } catch (error) {
    if (error.errcode === 2067) throw new RequestError(409, 'A class already uses that name.');
    throw error;
  }
}

function saveStudent(db, input, existing) {
  const name = field(input.name === undefined && existing ? existing.name : input.name, 'Student name', 100);
  const classId = id(input.classId === undefined && existing ? existing.classId : input.classId, 'class');
  checkClass(db, classId);
  if (existing) {
    db.prepare('UPDATE students SET name = ?, class_id = ? WHERE id = ?').run(name, classId, existing.id);
    return { id: existing.id, name, classId };
  }
  const result = db.prepare('INSERT INTO students (name, class_id) VALUES (?, ?)').run(name, classId);
  return { id: Number(result.lastInsertRowid), name, classId };
}


function listFamilies(db) {
  const families = new Map();
  const rows = db.prepare(
    "SELECT u.id, u.name, u.email, p.student_id AS studentId FROM users u " +
    "LEFT JOIN parent_students p ON p.parent_id = u.id WHERE u.role = 'parent' " +
    'ORDER BY u.name COLLATE NOCASE, u.id, p.student_id',
  ).all();
  for (const { id, name, email, studentId } of rows) {
    if (!families.has(id)) families.set(id, { id, name, email, studentIds: [] });
    if (studentId !== null) families.get(id).studentIds.push(studentId);
  }
  return [...families.values()];
}

function saveFamily(db, input, existingId = null) {
  const name = field(input.name, 'Parent or guardian name', 100);
  const email = field(input.email, 'Email', 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RequestError(400, 'Enter a valid email address.');

  const password = input.password;
  if (existingId === null && (typeof password !== 'string' || password.length < 12 || password.length > 128 || !password.trim())) {
    throw new RequestError(400, 'Use a password between 12 and 128 characters.');
  }
  if (!Array.isArray(input.studentIds)) throw new RequestError(400, 'Choose which children this family can see.');
  const studentIds = [...new Set(input.studentIds.map(value => id(value, 'student')))];

  try {
    return transaction(db, () => {
      const lookup = db.prepare('SELECT 1 FROM students WHERE id = ?');
      if (studentIds.some(studentId => !lookup.get(studentId))) throw new RequestError(400, 'Choose existing students.');
      let familyId = existingId;
      if (familyId === null) {
        familyId = Number(db.prepare("INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, 'parent', ?)")
          .run(name, email, hashPassword(password)).lastInsertRowid);
      } else {
        const change = db.prepare("UPDATE users SET name = ?, email = ? WHERE id = ? AND role = 'parent'").run(name, email, familyId);
        if (!change.changes) throw new RequestError(404, 'That family account could not be found.');
        db.prepare('DELETE FROM parent_students WHERE parent_id = ?').run(familyId);
      }
      const link = db.prepare('INSERT INTO parent_students (parent_id, student_id) VALUES (?, ?)');
      for (const studentId of studentIds) link.run(familyId, studentId);
      return { id: familyId, name, email, studentIds };
    });
  } catch (error) {
    if (error.errcode === 2067) throw new RequestError(409, 'An account already uses that email.');
    throw error;
  }
}
function saveAttendance(db, input, user) {
  const date = day(input.date);
  if (date > today()) throw new RequestError(400, 'Choose today or an earlier date.');
  if (!Array.isArray(input.records) || input.records.length === 0) {
    throw new RequestError(400, 'Select an attendance status for at least one student.');
  }
  const studentAccess = db.prepare(
    'SELECT s.id FROM students s JOIN classes c ON c.id = s.class_id WHERE s.id = ? ' +
    (user.role === 'teacher' ? 'AND c.teacher_id = ?' : ''),
  );
  const save = db.prepare(
    'INSERT INTO attendance (student_id, date, status, recorded_by) VALUES (?, ?, ?, ?) ' +
    'ON CONFLICT(student_id, date) DO UPDATE SET status = excluded.status, recorded_by = excluded.recorded_by',
  );

  transaction(db, () => {
    const seen = new Set();
    for (const rawRecord of input.records) {
      const record = requireObject(rawRecord);
      const studentId = id(record.studentId, 'student');
      if (!statuses.has(record.status) || seen.has(studentId)) {
        throw new RequestError(400, 'Provide one valid status per student.');
      }
      const params = user.role === 'teacher' ? [studentId, user.id] : [studentId];
      if (!studentAccess.get(...params)) throw new RequestError(403, 'A student is outside your attendance roster.');
      seen.add(studentId);
      save.run(studentId, date, record.status, user.id);
    }
  });
  return input.records.length;
}

function announcementCategory(category) {
  if (!categories.has(category)) throw new RequestError(400, 'Select a valid category.');
  return category;
}

function announcementAudience(db, audience, user, required = false) {
  if (audience === null || audience === undefined) {
    if (required) throw new RequestError(400, 'Choose an audience before publishing.');
    return null;
  }
  if (typeof audience !== 'object' || Array.isArray(audience)) {
    throw new RequestError(400, 'Select a valid audience.');
  }
  const keys = Object.keys(audience);
  if (audience.type === 'all' && keys.length === 1) {
    if (user.role !== 'admin') throw new RequestError(403, 'Teachers can only select classes assigned to them.');
    return { type: 'all' };
  }
  if (audience.type !== 'class' || keys.length !== 2 || !Object.hasOwn(audience, 'classId')) {
    throw new RequestError(400, 'Select a valid audience.');
  }

  const classId = id(audience.classId, 'class');
  if (user.role === 'admin') {
    checkClass(db, classId);
  } else if (!db.prepare('SELECT 1 FROM classes WHERE id = ? AND teacher_id = ?').get(classId, user.id)) {
    throw new RequestError(403, 'Teachers can only select classes assigned to them.');
  }
  return { type: 'class', classId };
}

function publishAnnouncement(db, input, user) {
  const audience = announcementAudience(db, input.audience, user, true);
  const title = field(input.title, 'Title', 120);
  const body = field(input.body, 'Message', 2400);
  const category = announcementCategory(input.category ?? 'Community');
  const result = db.prepare(
    'INSERT INTO announcements (title, body, date, author_id, category, audience_class_id) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(title, body, today(), user.id, category, audience.classId ?? null);
  return getAnnouncement(db, result.lastInsertRowid);
}

function formatAnnouncementDraft({ audienceClassId, audienceAll, ...draft }) {
  const audience = audienceClassId !== null
    ? { type: 'class', classId: audienceClassId }
    : audienceAll ? { type: 'all' } : null;
  return { ...draft, audience };
}

function getAnnouncementDraft(db, ownerId, draftId) {
  const draft = db.prepare('SELECT ' + draftColumns + ' FROM announcement_drafts WHERE owner_id = ? AND id = ?')
    .get(ownerId, draftId);
  if (!draft) throw new RequestError(404, 'That announcement draft could not be found.');
  return formatAnnouncementDraft(draft);
}

function draftText(value, label, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new RequestError(400, label + ' must be text of at most ' + maxLength + ' characters.');
  }
  return value;
}

function draftFields(input, previous = { title: '', body: '', category: 'Community', audience: null }) {
  const { title = previous.title, body = previous.body, category = previous.category, audience = previous.audience } = input;
  return { title, body, category, audience };
}

function saveAnnouncementDraft(db, input, user, draftId) {
  return transaction(db, () => {
    const existing = draftId === undefined ? undefined : getAnnouncementDraft(db, user.id, draftId);
    const fields = draftFields(input, existing);
    const audience = announcementAudience(db, fields.audience, user);
    const updatedAt = new Date().toISOString();
    const values = [
      draftText(fields.title, 'Title', 120), draftText(fields.body, 'Message', 2400),
      announcementCategory(fields.category), audience?.classId ?? null, audience?.type === 'all' ? 1 : 0, updatedAt,
    ];
    if (existing) {
      const draft = db.prepare(
        'UPDATE announcement_drafts SET title = ?, body = ?, category = ?, audience_class_id = ?, audience_all = ?, updated_at = ? ' +
        'WHERE owner_id = ? AND id = ? RETURNING ' + draftColumns,
      ).get(...values, user.id, draftId);
      return formatAnnouncementDraft(draft);
    }
    const draft = db.prepare(
      'INSERT INTO announcement_drafts (title, body, category, audience_class_id, audience_all, updated_at, owner_id) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ' + draftColumns,
    ).get(...values, user.id);
    return formatAnnouncementDraft(draft);
  });
}

function publishAnnouncementDraft(db, input, user, draftId) {
  return transaction(db, () => {
    // The receipt outlives the draft, so a retry can return the original notice.
    const receipt = db.prepare(
      'SELECT announcement_id FROM announcement_draft_publications WHERE owner_id = ? AND draft_id = ?',
    ).get(user.id, draftId);
    if (receipt) {
      return { created: false, announcement: getAnnouncement(db, receipt.announcement_id) };
    }
    const draft = getAnnouncementDraft(db, user.id, draftId);
    const announcement = publishAnnouncement(db, draftFields(input, draft), user);
    db.prepare('INSERT INTO announcement_draft_publications (draft_id, owner_id, announcement_id) VALUES (?, ?, ?)')
      .run(draftId, user.id, announcement.id);
    db.prepare('DELETE FROM announcement_drafts WHERE owner_id = ? AND id = ?').run(user.id, draftId);
    return { created: true, announcement };
  });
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
    const existing = db.prepare(studentSelect + 'WHERE s.id = ?').get(id(req.params.id, 'student'));
    if (!existing) throw new RequestError(404, 'That student could not be found.');
    res.json({ student: saveStudent(db, requireObject(req.body), existing) });
  });
  app.post('/api/families', allowRoles('admin'), (req, res) => {
    res.status(201).json({ family: saveFamily(db, requireObject(req.body)) });
  });
  app.patch('/api/families/:id', allowRoles('admin'), (req, res) => {
    res.json({ family: saveFamily(db, requireObject(req.body), id(req.params.id, 'family')) });
  });
  app.post('/api/classes', allowRoles('admin'), (req, res) => {
    res.status(201).json({ class: saveClass(db, requireObject(req.body)) });
  });
  app.patch('/api/classes/:id', allowRoles('admin'), (req, res) => {
    const existing = db.prepare(classSelect + 'WHERE c.id = ?').get(id(req.params.id, 'class'));
    if (!existing) throw new RequestError(404, 'That class could not be found.');
    res.json({ class: saveClass(db, requireObject(req.body), existing) });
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
    const announcement = transaction(db, () => publishAnnouncement(db, input, req.user));
    res.status(201).json({ announcement });
  });
  app.use('/api/announcement-drafts', allowRoles('admin', 'teacher'));
  app.get('/api/announcement-drafts', (req, res) => {
    const drafts = db.prepare(
      'SELECT ' + draftColumns + ' FROM announcement_drafts WHERE owner_id = ? ORDER BY updated_at DESC, id DESC',
    ).all(req.user.id).map(formatAnnouncementDraft);
    res.json({ drafts });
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
