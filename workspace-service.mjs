import { today, transaction } from './workspace-sql.mjs';

const statuses = new Set(['present', 'late', 'absent']);
const categories = new Set(['Community', 'Reminder', 'Event']);

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RequestError(400, 'Send the form as a JSON object.');
  }
  return value;
}

export function field(value, label, maxLength, required = true) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (typeof value !== 'string' || (required && !result) || result.length > maxLength) {
    throw new RequestError(400, label + ' must ' + (required ? 'contain 1 to ' : 'use at most ') + maxLength + ' characters.');
  }
  return result;
}

export function id(value, label) {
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

export function workspace(db, user) {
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

export function saveClass(db, input, existing) {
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

export function saveStudent(db, input, existing) {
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

export function saveFamily(db, input, existingId, encodePassword) {
  const name = field(input.name, 'Parent or guardian name', 100);
  const email = field(input.email, 'Email', 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RequestError(400, 'Enter a valid email address.');

  const password = input.password;
  if (!existingId && encodePassword && (typeof password !== 'string' || password.length < 12 || password.length > 128 || !password.trim())) {
    throw new RequestError(400, 'Use a password between 12 and 128 characters.');
  }
  if (!Array.isArray(input.studentIds)) throw new RequestError(400, 'Choose which children this family can see.');
  const studentIds = [...new Set(input.studentIds.map(value => id(value, 'student')))];

  try {
    return transaction(db, () => {
      const lookup = db.prepare('SELECT 1 FROM students WHERE id = ?');
      if (studentIds.some(studentId => !lookup.get(studentId))) throw new RequestError(400, 'Choose existing students.');
      let familyId = existingId;
      if (!familyId) {
        familyId = Number(db.prepare("INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, 'parent', ?)")
          .run(name, email, encodePassword ? encodePassword(password) : null).lastInsertRowid);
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
export function saveAttendance(db, input, user) {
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

export function getAnnouncementDraft(db, ownerId, draftId) {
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

export function saveAnnouncementDraft(db, input, user, draftId) {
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

export function publishAnnouncementDraft(db, input, user, draftId) {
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

export function updateStudent(db, studentId, input) {
  const existing = db.prepare(studentSelect + 'WHERE s.id = ?').get(id(studentId, 'student'));
  if (!existing) throw new RequestError(404, 'That student could not be found.');
  return saveStudent(db, requireObject(input), existing);
}

export function updateClass(db, classId, input) {
  const existing = db.prepare(classSelect + 'WHERE c.id = ?').get(id(classId, 'class'));
  if (!existing) throw new RequestError(404, 'That class could not be found.');
  return saveClass(db, requireObject(input), existing);
}

export function createAnnouncement(db, input, user) {
  return transaction(db, () => publishAnnouncement(db, input, user));
}

export function listAnnouncementDrafts(db, ownerId) {
  return db.prepare(
    'SELECT ' + draftColumns + ' FROM announcement_drafts WHERE owner_id = ? ORDER BY updated_at DESC, id DESC',
  ).all(ownerId).map(formatAnnouncementDraft);
}
