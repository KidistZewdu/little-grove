import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { createApp } from './server.mjs';

const copyProcess = promisify(execFile);

async function startApp(dataDir) {
  const app = createApp({ dataDir });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
      app.locals.closeDatabase();
    },
  };
}

async function request(base, path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const content = await response.text();
  return {
    status: response.status,
    data: content === '' ? undefined : JSON.parse(content),
    setCookie: response.headers.get('set-cookie'),
  };
}

async function login(base, credentials) {
  const { email, password, role } = credentials;
  const result = await request(base, '/login', { method: 'POST', body: { email, password } });
  assert.equal(result.status, 200);
  assert.equal(result.data.user.role, role);
  assert.match(result.setCookie, /;\s*HttpOnly\b/i);
  assert.match(result.setCookie, /;\s*SameSite=(Strict|Lax)\b/i);
  return result.setCookie.split(';')[0];
}

async function workspace(base, cookie) {
  const result = await request(base, '/workspace', { cookie });
  assert.equal(result.status, 200);
  return result.data;
}

test('the workspace enforces roles and persists changes across server restarts', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'little-grove-test-'));
  let app;
  t.after(async () => {
    await app?.close();
    await rm(dataDir, { recursive: true });
  });
  app = await startApp(dataDir);
  const credentials = JSON.parse(await readFile(join(dataDir, 'demo-credentials.json'), 'utf8'));
  const accounts = Object.fromEntries(credentials.map((account) => [account.role, account]));

  assert.deepEqual((await request(app.base, '/session')).data, { user: null });
  assert.equal((await request(app.base, '/workspace')).status, 401);
  assert.equal((await request(app.base, '/login', {
    method: 'POST', body: { email: accounts.admin.email, password: 'invalid-password' },
  })).status, 401);

  const [admin, teacher, parent] = await Promise.all([
    login(app.base, accounts.admin), login(app.base, accounts.teacher), login(app.base, accounts.parent),
  ]);
  const [school, assigned, family] = await Promise.all([
    workspace(app.base, admin), workspace(app.base, teacher), workspace(app.base, parent),
  ]);
  const familyIds = new Set(family.students.map((student) => student.id));
  const outOfScope = school.students.find((student) => !assigned.students.some(({ id }) => id === student.id));
  const child = family.students.find((student) => assigned.students.some(({ id }) => id === student.id));
  assert.ok(outOfScope, 'the demo includes classes outside the teacher assignment');
  assert.ok(child, 'the demo parent has a child in the demo teacher’s assignment');

  await t.test('limits the data and actions each account can access', async () => {
    assert.ok(assigned.classes.length < school.classes.length);
    assert.ok(assigned.students.every(({ classId }) => assigned.classes.some(({ id }) => id === classId)));
    assert.ok(family.students.length < school.students.length);
    assert.ok(family.attendance.every(({ studentId }) => familyIds.has(studentId)));
    assert.deepEqual(family.announcements, school.announcements);

    const previous = family.attendance.find(({ studentId, date }) => studentId === child.id && date === school.today);
    const changedStatus = previous?.status === 'absent' ? 'present' : 'absent';
    const deniedAttendance = await request(app.base, '/attendance', {
      method: 'POST', cookie: teacher,
      body: {
        date: school.today,
        records: [{ studentId: child.id, status: changedStatus }, { studentId: outOfScope.id, status: 'present' }],
      },
    });
    assert.ok([403, 404].includes(deniedAttendance.status));
    const afterDenial = (await workspace(app.base, parent)).attendance.find(({ studentId, date }) => (
      studentId === child.id && date === school.today
    ));
    assert.deepEqual(afterDenial, previous);
    assert.equal((await request(app.base, '/attendance', {
      method: 'POST', cookie: parent,
      body: { date: school.today, records: [{ studentId: child.id, status: 'present' }] },
    })).status, 403);
    assert.equal((await request(app.base, '/students', {
      method: 'POST', cookie: teacher, body: { name: 'Fictional Student', classId: child.classId },
    })).status, 403);
    assert.equal((await request(app.base, '/announcements', {
      method: 'POST', cookie: parent, body: { title: 'A family update', body: 'Fictional update.' },
    })).status, 403);
  });

  let newClassId;
  let newStudentId;
  await t.test('creates and edits a class and student', async () => {
    const newClass = await request(app.base, '/classes', {
      method: 'POST', cookie: admin, body: { name: 'Clover Group', room: 'Room 7' },
    });
    assert.equal(newClass.status, 201);
    newClassId = newClass.data.class.id;
    const classUpdate = await request(app.base, `/classes/${newClassId}`, {
      method: 'PATCH', cookie: admin, body: { room: 'Room 8', teacherId: assigned.classes[0].teacherId },
    });
    assert.equal(classUpdate.status, 200);
    assert.equal(classUpdate.data.class.room, 'Room 8');

    const newStudent = await request(app.base, '/students', {
      method: 'POST', cookie: admin, body: { name: 'River Flint', classId: newClassId },
    });
    assert.equal(newStudent.status, 201);
    newStudentId = newStudent.data.student.id;
    const studentUpdate = await request(app.base, `/students/${newStudentId}`, {
      method: 'PATCH', cookie: admin, body: { name: 'River Finch' },
    });
    assert.equal(studentUpdate.status, 200);
    assert.equal(studentUpdate.data.student.classId, newClassId);
    assert.ok((await workspace(app.base, teacher)).students.some(({ id }) => id === newStudentId));
    assert.ok(!(await workspace(app.base, parent)).students.some(({ id }) => id === newStudentId));
  });


  const newFamily = { role: 'parent', name: 'Eden Tamru', email: 'eden.tamru@example.test', password: 'Fictional password for test' };
  await t.test('creates family access for linked children and updates it immediately', async () => {
    assert.deepEqual(assigned.families, []);
    assert.deepEqual(family.families, []);
    assert.ok(school.families.some(item => item.studentIds.includes(child.id)));
    const input = { name: newFamily.name, email: newFamily.email, password: newFamily.password, studentIds: [child.id] };

    for (const cookie of [teacher, parent]) {
      assert.equal((await request(app.base, '/families', { method: 'POST', cookie, body: input })).status, 403);
    }
    const created = await request(app.base, '/families', { method: 'POST', cookie: admin, body: input });
    assert.equal(created.status, 201);
    assert.deepEqual(created.data.family, { id: created.data.family.id, name: input.name, email: input.email, studentIds: [child.id] });
    assert.equal((await request(app.base, '/families', {
      method: 'POST', cookie: admin, body: { ...input, email: input.email.toUpperCase() },
    })).status, 409);

    const newParent = await login(app.base, newFamily);
    const initial = await workspace(app.base, newParent);
    assert.deepEqual(initial.students.map(student => student.id), [child.id]);
    assert.ok(initial.attendance.some(({ studentId }) => studentId === child.id));
    assert.ok(initial.attendance.every(({ studentId }) => studentId === child.id));
    assert.equal((await request(app.base, '/families/' + created.data.family.id, {
      method: 'PATCH', cookie: newParent, body: { ...input, studentIds: [outOfScope.id] },
    })).status, 403);
    const { password: _password, ...details } = input;
    assert.equal((await request(app.base, '/families/' + created.data.family.id, {
      method: 'PATCH', cookie: admin, body: { ...details, studentIds: [outOfScope.id, 999999] },
    })).status, 400);
    assert.deepEqual((await workspace(app.base, newParent)).students.map(student => student.id), [child.id]);

    assert.equal((await request(app.base, '/families/' + created.data.family.id, {
      method: 'PATCH', cookie: admin, body: { ...details, studentIds: [outOfScope.id] },
    })).status, 200);
    const updated = await workspace(app.base, newParent);
    assert.deepEqual(updated.students.map(student => student.id), [outOfScope.id]);
    assert.ok(updated.attendance.every(({ studentId }) => studentId === outOfScope.id));
  });

  let announcementId;
  await t.test('updates a date-specific attendance record and publishes an announcement', async () => {
    for (const status of ['present', 'late']) {
      assert.equal((await request(app.base, '/attendance', {
        method: 'POST', cookie: teacher,
        body: { date: school.today, records: [{ studentId: child.id, status }] },
      })).status, 200);
    }
    const invalid = await request(app.base, '/attendance', {
      method: 'POST', cookie: teacher,
      body: { date: '2026-02-30', records: [{ studentId: child.id, status: 'present' }] },
    });
    assert.equal(invalid.status, 400);

    const announcement = await request(app.base, '/announcements', {
      method: 'POST', cookie: teacher,
      body: { title: 'Garden morning', body: 'Bring a hat on Friday.', audience: { type: 'class', classId: child.classId } },
    });
    assert.equal(announcement.status, 201);
    announcementId = announcement.data.announcement.id;
    const latest = await workspace(app.base, parent);
    const attendance = latest.attendance.filter(({ studentId, date }) => studentId === child.id && date === school.today);
    assert.deepEqual(attendance.map(({ status }) => status), ['late']);
    assert.ok(latest.announcements.some(({ id }) => id === announcementId));
  });

  await t.test('invalidates old credentials for a signed-out session and keeps records after restart', async () => {
    const logout = await request(app.base, '/logout', { method: 'POST', cookie: parent });
    assert.ok([200, 204].includes(logout.status));
    assert.equal((await request(app.base, '/workspace', { cookie: parent })).status, 401);

    await app.close();
    app = undefined;
    app = await startApp(dataDir);
    const schoolAfterRestart = await workspace(app.base, await login(app.base, accounts.admin));
    assert.ok(schoolAfterRestart.classes.some(({ id, room }) => id === newClassId && room === 'Room 8'));
    assert.ok(schoolAfterRestart.students.some(({ id, name }) => id === newStudentId && name === 'River Finch'));
    assert.ok(schoolAfterRestart.attendance.some(({ studentId, date, status }) => (
      studentId === child.id && date === school.today && status === 'late'
    )));
    assert.ok(schoolAfterRestart.announcements.some(({ id }) => id === announcementId));
    const restoredFamily = await workspace(app.base, await login(app.base, newFamily));
    assert.deepEqual(restoredFamily.students.map(student => student.id), [outOfScope.id]);
    assert.ok(!restoredFamily.announcements.some(({ id }) => id === announcementId));
  });

  await t.test('recovers a live backup with its family links, attendance, and drafts', async t => {
    const liveDraft = await request(app.base, '/announcement-drafts', {
      method: 'POST', cookie: admin, body: {
        title: 'Recovery drill', body: 'A fictional private draft.', category: 'Reminder', audience: { type: 'all' },
      },
    });
    assert.equal(liveDraft.status, 201);

    const backupFile = join(dataDir, 'snapshot.sqlite');
    const restoredDir = join(dataDir, 'recovered-workspace');
    const env = { ...process.env, LITTLE_GROVE_DATA_DIR: dataDir };
    const copy = (...args) => copyProcess(process.execPath, ['database-copy.mjs', ...args], { env, timeout: 10_000 });
    await copy('backup', backupFile);
    const savedBackup = await readFile(backupFile);
    await assert.rejects(copy('backup', backupFile), /destination already exists/i);
    assert.deepEqual(await readFile(backupFile), savedBackup);
    await copy('restore', backupFile, restoredDir);
    await assert.rejects(copy('restore', backupFile, restoredDir), /destination already exists/i);
    await assert.rejects(readFile(join(restoredDir, 'demo-credentials.json')), { code: 'ENOENT' });

    const restored = await startApp(restoredDir);
    t.after(() => restored.close());
    assert.equal((await request(app.base, '/workspace', { cookie: admin })).status, 200);
    assert.equal((await request(restored.base, '/workspace', { cookie: admin })).status, 401);
    const restoredAdmin = await login(restored.base, accounts.admin);
    const recovered = await workspace(restored.base, restoredAdmin);
    assert.ok(recovered.families.some(family => family.email === newFamily.email && family.studentIds.includes(outOfScope.id)));
    assert.ok(recovered.attendance.some(record => record.studentId === child.id && record.date === school.today && record.status === 'late'));
    assert.ok(recovered.announcements.some(item => item.id === announcementId));
    const draft = await request(restored.base, '/announcement-drafts/' + liveDraft.data.draft.id, { cookie: restoredAdmin });
    assert.equal(draft.status, 200);
    assert.equal(draft.data.draft.title, 'Recovery drill');
  });

});
