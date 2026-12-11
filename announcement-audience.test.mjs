import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from './server.mjs';
import { hashPassword } from './storage.mjs';

const draftsPath = '/announcement-drafts';
const allFamilies = { type: 'all' };
const classAudience = classId => ({ type: 'class', classId });
const readingDay = {
  category: 'Event',
  title: 'Family Reading Day',
  body: 'Join us for Family Reading Day in the school library.',
};

function addAccount(db, { role, email, name }) {
  const password = randomBytes(16).toString('hex');
  const { lastInsertRowid } = db.prepare('INSERT INTO users (role, email, name, password_hash) VALUES (?, ?, ?, ?)')
    .run(role, email, name, hashPassword(password));
  return { role, email, password, id: Number(lastInsertRowid) };
}

async function fixture(t, { initialize } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'little-grove-audience-test-'));
  const databaseFile = join(dataDir, 'little-grove.sqlite');
  let server;
  let app;
  t.after(async () => {
    try {
      if (server?.listening) {
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      }
    } finally {
      app?.locals.closeDatabase();
      await rm(dataDir, { recursive: true });
    }
  });

  const accounts = initialize ? initialize(databaseFile) : {};
  app = createApp({ dataDir, draftProvider: null });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  if (!initialize) {
    const demo = JSON.parse(await readFile(join(dataDir, 'demo-credentials.json'), 'utf8'));
    for (const account of demo) accounts[account.role] = account;
  }

  async function request(path, cookie, method = 'GET', body) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  async function login(accountName) {
    const { email, password, role } = accounts[accountName];
    const result = await request('/login', null, 'POST', { email, password });
    assert.equal(result.status, 200);
    assert.equal(result.data.user.role, role);
    return result.headers.get('set-cookie').split(';')[0];
  }

  async function workspace(cookie) {
    const result = await request('/workspace', cookie);
    assert.equal(result.status, 200);
    return result.data;
  }

  return {
    request,
    login,
    workspace,
    async outsideFamily(studentId) {
      const db = new DatabaseSync(databaseFile);
      try {
        const account = addAccount(db, { role: 'parent', email: 'outside.family@example.test', name: 'Outside Class Parent' });
        db.prepare('INSERT INTO parent_students (parent_id, student_id) VALUES (?, ?)').run(account.id, studentId);
        accounts.outside = account;
      } finally {
        db.close();
      }
      return login('outside');
    },
  };
}

function noticesWithTitle(workspace, title) {
  return workspace.announcements.filter(item => item.title === title);
}

test('a teacher can save and publish only to an assigned class and only its families receive the notice', async t => {
  const app = await fixture(t);
  const [admin, teacher, inside] = await Promise.all(['admin', 'teacher', 'parent'].map(app.login));
  const [school, assigned, family] = await Promise.all([admin, teacher, inside].map(app.workspace));
  const classroom = assigned.classes.find(item => family.students.some(student => student.classId === item.id));
  const outsideStudent = school.students.find(student => !assigned.classes.some(item => item.id === student.classId));
  assert.ok(classroom);
  assert.ok(outsideStudent);
  const audience = classAudience(classroom.id);
  const otherAudience = classAudience(outsideStudent.classId);
  const outside = await app.outsideFamily(outsideStudent.id);
  assert.deepEqual((await app.workspace(outside)).students.map(student => student.id), [outsideStudent.id]);

  for (const deniedAudience of [allFamilies, otherAudience]) {
    const body = { ...readingDay, audience: deniedAudience };
    assert.equal((await app.request(draftsPath, teacher, 'POST', body)).status, 403);
    assert.equal((await app.request('/announcements', teacher, 'POST', body)).status, 403);
  }
  assert.equal((await app.request('/announcements', teacher, 'POST', readingDay)).status, 400);

  const saved = await app.request(draftsPath, teacher, 'POST', { ...readingDay, body: '', audience });
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.data.draft.audience, audience);
  const path = draftsPath + '/' + saved.data.draft.id;
  const completed = await app.request(path, teacher, 'PATCH', { body: readingDay.body });
  assert.equal(completed.status, 200);
  assert.deepEqual(completed.data.draft.audience, audience);
  assert.deepEqual((await app.request(path, teacher)).data.draft.audience, audience);

  assert.equal((await app.request(path, teacher, 'PATCH', { audience: otherAudience })).status, 403);
  assert.equal((await app.request(path + '/publish', teacher, 'POST', { audience: otherAudience })).status, 403);
  assert.equal((await app.request(path + '/publish', teacher, 'POST', { audience: allFamilies })).status, 403);
  assert.deepEqual(noticesWithTitle(await app.workspace(inside), readingDay.title), []);
  assert.deepEqual(noticesWithTitle(await app.workspace(outside), readingDay.title), []);

  const publish = () => app.request(path + '/publish', teacher, 'POST', {});
  const attempts = await Promise.all([publish(), publish()]);
  assert.deepEqual(attempts.map(item => item.status).sort(), [200, 201]);
  const announcement = attempts[0].data.announcement;
  assert.deepEqual(attempts[1].data.announcement, announcement);
  assert.deepEqual(announcement.audience, audience);
  assert.equal(announcement.audienceClassName, classroom.name);
  assert.deepEqual(noticesWithTitle(await app.workspace(inside), readingDay.title), [announcement]);
  assert.deepEqual(noticesWithTitle(await app.workspace(outside), readingDay.title), []);
  assert.deepEqual(noticesWithTitle(await app.workspace(admin), readingDay.title), [announcement]);
  assert.equal((await app.request(path, teacher)).status, 404);

  const savedBeforeReassignment = await app.request(draftsPath, teacher, 'POST', {
    ...readingDay, title: 'A second reading day', audience,
  });
  assert.equal(savedBeforeReassignment.status, 201);
  assert.equal((await app.request('/classes/' + classroom.id, admin, 'PATCH', { teacherId: null })).status, 200);
  const pendingPath = draftsPath + '/' + savedBeforeReassignment.data.draft.id + '/publish';
  assert.equal((await app.request(pendingPath, teacher, 'POST', {})).status, 403);
  const receipt = await publish();
  assert.equal(receipt.status, 200);
  assert.deepEqual(receipt.data.announcement, announcement);
  assert.deepEqual(noticesWithTitle(await app.workspace(inside), readingDay.title), [announcement]);
});

test('an administrator can publish to all families or one class', async t => {
  const app = await fixture(t);
  const [admin, teacher, inside] = await Promise.all(['admin', 'teacher', 'parent'].map(app.login));
  const [school, assigned] = await Promise.all([admin, teacher].map(app.workspace));
  const outsideStudent = school.students.find(student => !assigned.classes.some(item => item.id === student.classId));
  assert.ok(outsideStudent);
  const outside = await app.outsideFamily(outsideStudent.id);
  const schoolWide = await app.request('/announcements', admin, 'POST', {
    ...readingDay, title: 'School-wide library update', audience: allFamilies,
  });
  const specific = await app.request('/announcements', admin, 'POST', {
    ...readingDay, audience: classAudience(outsideStudent.classId),
  });
  assert.equal(schoolWide.status, 201);
  assert.equal(specific.status, 201);
  assert.deepEqual(schoolWide.data.announcement.audience, allFamilies);
  assert.equal(schoolWide.data.announcement.audienceClassName, null);
  const [familyInTeacherClass, familyInTargetClass, teacherView] = await Promise.all([inside, outside, teacher].map(app.workspace));
  for (const view of [familyInTeacherClass, familyInTargetClass, teacherView]) {
    assert.deepEqual(noticesWithTitle(view, schoolWide.data.announcement.title), [schoolWide.data.announcement]);
  }
  assert.deepEqual(noticesWithTitle(familyInTeacherClass, readingDay.title), []);
  assert.deepEqual(noticesWithTitle(teacherView, readingDay.title), []);
  assert.deepEqual(noticesWithTitle(familyInTargetClass, readingDay.title), [specific.data.announcement]);
});

function legacyDatabase(databaseFile) {
  const db = new DatabaseSync(databaseFile);
  try {
    db.exec(`
      PRAGMA user_version = 1;
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'parent')), password_hash TEXT
      );
      CREATE TABLE announcements (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, date TEXT NOT NULL,
        author_id INTEGER NOT NULL REFERENCES users(id), category TEXT NOT NULL
      );
      CREATE TABLE announcement_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES users(id),
        title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE announcement_draft_publications (
        draft_id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id),
        announcement_id INTEGER NOT NULL UNIQUE REFERENCES announcements(id)
      );
    `);
    const admin = addAccount(db, { role: 'admin', email: 'legacy.admin@example.test', name: 'Legacy Administrator' });
    const parent = addAccount(db, { role: 'parent', email: 'legacy.parent@example.test', name: 'Legacy Parent' });
    const { lastInsertRowid } = db.prepare('INSERT INTO announcements (title, body, date, author_id, category) VALUES (?, ?, ?, ?, ?)')
      .run('Legacy announcement', 'Previously published to everyone.', '2026-12-07', admin.id, 'Community');
    db.prepare('INSERT INTO announcement_drafts (id, owner_id, title, body, category, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(3, admin.id, readingDay.title, readingDay.body, readingDay.category, '2026-12-08T09:00:00Z');
    db.prepare('INSERT INTO announcement_draft_publications (draft_id, owner_id, announcement_id) VALUES (?, ?, ?)')
      .run(2, admin.id, Number(lastInsertRowid));
    return { admin, parent };
  } finally {
    db.close();
  }
}

test('migration keeps legacy notices school-wide and requires an audience for unselected drafts', async t => {
  const app = await fixture(t, { initialize: legacyDatabase });
  const [admin, parent] = await Promise.all(['admin', 'parent'].map(app.login));
  const family = await app.workspace(parent);
  assert.equal(family.announcements.length, 1);
  assert.equal(family.announcements[0].title, 'Legacy announcement');
  assert.deepEqual(family.announcements[0].audience, allFamilies);
  assert.equal(family.announcements[0].audienceClassName, null);
  const legacyRetry = await app.request(draftsPath + '/2/publish', admin, 'POST', {});
  assert.equal(legacyRetry.status, 200);
  assert.deepEqual(legacyRetry.data.announcement, family.announcements[0]);

  const drafts = await app.request(draftsPath, admin);
  const [draft] = drafts.data.drafts;
  assert.equal(drafts.status, 200);
  assert.equal(drafts.data.drafts.length, 1);
  assert.equal(draft.title, readingDay.title);
  assert.equal(draft.audience, null);
  const publishPath = draftsPath + '/' + draft.id + '/publish';
  assert.equal((await app.request(publishPath, admin, 'POST', {})).status, 400);
  assert.deepEqual((await app.workspace(parent)).announcements, family.announcements);

  const published = await app.request(publishPath, admin, 'POST', { audience: allFamilies });
  assert.equal(published.status, 201);
  assert.deepEqual(published.data.announcement.audience, allFamilies);
  assert.deepEqual(noticesWithTitle(await app.workspace(parent), readingDay.title), [published.data.announcement]);
});
