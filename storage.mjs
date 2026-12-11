import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const defaultDataDir = resolve(process.env.LITTLE_GROVE_DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url)));
export const databaseFilename = 'little-grove.sqlite';

const demoUsers = [
  { role: 'admin', email: 'admin@littlegrove.test', oldName: 'Emma Parker', name: 'Selamawit Girma' },
  { role: 'teacher', email: 'teacher@littlegrove.test', oldName: 'Maya Thompson', name: 'Samrawit Mekonnen' },
  { role: 'parent', email: 'parent@littlegrove.test', oldName: 'Sofia Bennett', name: 'Abeba Tamru' },
  { role: 'teacher', email: 'jamie@littlegrove.test', oldName: 'Jamie Ellis', name: 'Daniel Bekele' },
  { role: 'teacher', email: 'robin@littlegrove.test', oldName: 'Robin Reed', name: 'Hana Tesfaye' },
];

const demoClassrooms = [
  {
    name: 'Acorn Room', room: 'Room 1', teacherIndex: 1,
    students: [
      ['Amelia Bennett', 'Amen Amsalu'],
      ['Avery Brooks', 'Amarya Tadesse'],
      ['Dylan Hayes', 'Haset Alemu'],
      ['Eli Morgan', 'Epifanos Demeke'],
      ['Isla Wells', 'Hanibal Yilma'],
      ['Theo Patel', 'Liya Dawit'],
    ],
  },
  {
    name: 'Willow Room', room: 'Room 2', teacherIndex: 3,
    students: [
      ['Ari Shah', 'Elnatan Kebede'],
      ['Eva Flores', 'Betelhem Mulugeta'],
      ['Leo Chen', 'Yonas Getachew'],
      ['Mila Davies', 'Mahi Fikre'],
      ['Noah Brooks', 'Nahom Assefa'],
    ],
  },
  {
    name: 'Maple Room', room: 'Room 3', teacherIndex: 4,
    students: [
      ['Arlo Evans', 'Bereket Abebe'],
      ['Freya Lane', 'Saron Wondimu'],
      ['Jude Cooper', 'Yafet Ayele'],
      ['Luna Foster', 'Ruth Tekle'],
      ['Zara Cole', 'Hewan Mengistu'],
    ],
  },
];

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function today() {
  return dayFormatter.format(new Date());
}

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}

export function verifyPassword(password, hash) {
  const [salt, expected] = hash.split(':');
  const actual = hashPassword(password, salt).split(':')[1];
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}

export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function seedDemo(db, dataDir) {
  transaction(db, () => {
    if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return;

    const credentials = demoUsers.slice(0, 3).map(({ role, email }) => ({
      role,
      email,
      password: randomBytes(12).toString('base64url'),
    }));

    const insertUser = db.prepare('INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, ?, ?)');
    const userIds = demoUsers.map(({ name, email, role }, index) =>
      Number(insertUser.run(name, email, role, credentials[index] ? hashPassword(credentials[index].password) : null).lastInsertRowid),
    );
    const [admin, teacher, parent] = userIds;
    const insertClass = db.prepare('INSERT INTO classes (name, room, teacher_id) VALUES (?, ?, ?)');
    const insertStudent = db.prepare('INSERT INTO students (name, class_id) VALUES (?, ?)');
    const studentIds = demoClassrooms.flatMap(({ name, room, teacherIndex, students }) => {
      const classId = Number(insertClass.run(name, room, userIds[teacherIndex]).lastInsertRowid);
      return students.map(([, studentName]) => Number(insertStudent.run(studentName, classId).lastInsertRowid));
    });
    db.prepare('INSERT INTO parent_students (parent_id, student_id) VALUES (?, ?)').run(parent, studentIds[0]);

    const date = new Date(today() + 'T12:00:00Z');
    const days = [date.toISOString().slice(0, 10)];
    while (days.length < 7) {
      date.setUTCDate(date.getUTCDate() - 1);
      if (date.getUTCDay() > 0 && date.getUTCDay() < 6) days.push(date.toISOString().slice(0, 10));
    }
    const insertAttendance = db.prepare(
      'INSERT INTO attendance (student_id, date, status, recorded_by) VALUES (?, ?, ?, ?)',
    );
    days.forEach((day, dayIndex) => {
      studentIds.forEach((studentId, index) => {
        let status = 'present';
        if (index === (dayIndex + 2) % studentIds.length) status = 'late';
        if (index === (dayIndex + 9) % studentIds.length) status = 'absent';
        insertAttendance.run(studentId, day, status, admin);
      });
    });

    const insertAnnouncement = db.prepare(
      'INSERT INTO announcements (title, body, date, author_id, category) VALUES (?, ?, ?, ?, ?)',
    );
    insertAnnouncement.run(
      'Winter family morning',
      'Join us on Friday for a morning of crafts, warm drinks and stories in the main hall. Family members are welcome.',
      days[0], admin, 'Event',
    );
    insertAnnouncement.run(
      'A quick reminder about spare clothes',
      'Please bring a labelled change of clothes for your child’s cubby. We go outside in all kinds of weather!',
      days[1], teacher, 'Reminder',
    );
    insertAnnouncement.run(
      'Our reading corner is growing',
      'Thank you to everyone who shared book suggestions. We’ve added some new favourites for story time this week.',
      days[3], admin, 'Community',
    );

    const credentialsPath = join(dataDir, 'demo-credentials.json');
    const draftPath = credentialsPath + '.tmp';
    writeFileSync(draftPath, JSON.stringify(credentials, null, 2) + '\n', { mode: 0o600 });
    renameSync(draftPath, credentialsPath);
  });
}

function updateDemoNames(db) {
  transaction(db, () => {
    if (db.prepare('PRAGMA user_version').get().user_version >= 1) return;

    const findAccount = db.prepare('SELECT 1 FROM users WHERE email = ? AND role = ?');
    if (demoUsers.slice(0, 3).every(({ email, role }) => findAccount.get(email, role))) {
      const renameUser = db.prepare('UPDATE users SET name = ? WHERE email = ? AND role = ? AND name = ?');
      for (const { role, email, oldName, name } of demoUsers) {
        renameUser.run(name, email, role, oldName);
      }

      // IDs follow the original demo's insertion order. The old name check preserves user edits.
      const renameStudent = db.prepare('UPDATE students SET name = ? WHERE id = ? AND name = ?');
      demoClassrooms.flatMap(({ students }) => students).forEach(([oldName, name], index) => {
        renameStudent.run(name, index + 1, oldName);
      });
    }
    db.exec('PRAGMA user_version = 1');
  });
}

function addAnnouncementAudiences(db) {
  transaction(db, () => {
    if (db.prepare('PRAGMA user_version').get().user_version >= 2) return;

    db.exec(`
      ALTER TABLE announcements ADD COLUMN audience_class_id INTEGER REFERENCES classes(id);
      ALTER TABLE announcement_drafts ADD COLUMN audience_class_id INTEGER REFERENCES classes(id);
      ALTER TABLE announcement_drafts ADD COLUMN audience_all INTEGER NOT NULL DEFAULT 0
        CHECK (audience_all IN (0, 1) AND (audience_all = 0 OR audience_class_id IS NULL));
      PRAGMA user_version = 2;
    `);
  });
}

export function openDatabase(dataDir = defaultDataDir, { seed = true } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, databaseFilename));
  try {
    db.exec(`
      PRAGMA busy_timeout = 3000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'parent')),
        password_hash TEXT
      );
      CREATE TABLE IF NOT EXISTS classes (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        room TEXT NOT NULL,
        teacher_id INTEGER REFERENCES users(id)
      );
      CREATE TABLE IF NOT EXISTS students (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        class_id INTEGER NOT NULL REFERENCES classes(id)
      );
      CREATE TABLE IF NOT EXISTS parent_students (
        parent_id INTEGER NOT NULL REFERENCES users(id),
        student_id INTEGER NOT NULL REFERENCES students(id),
        PRIMARY KEY (parent_id, student_id)
      );
      CREATE TABLE IF NOT EXISTS attendance (
        student_id INTEGER NOT NULL REFERENCES students(id),
        date TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent')),
        recorded_by INTEGER NOT NULL REFERENCES users(id),
        PRIMARY KEY (student_id, date)
      );
      CREATE TABLE IF NOT EXISTS announcements (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        date TEXT NOT NULL,
        author_id INTEGER NOT NULL REFERENCES users(id),
        category TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS announcement_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id INTEGER NOT NULL REFERENCES users(id),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        category TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS announcement_draft_publications (
        draft_id INTEGER PRIMARY KEY,
        owner_id INTEGER NOT NULL REFERENCES users(id),
        announcement_id INTEGER NOT NULL UNIQUE REFERENCES announcements(id)
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id),
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_by_expiry ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS students_by_class ON students(class_id);
      CREATE INDEX IF NOT EXISTS drafts_by_owner ON announcement_drafts(owner_id, updated_at DESC, id DESC);
    `);
    if (seed) seedDemo(db, dataDir);
    updateDemoNames(db);
    addAnnouncementAudiences(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
