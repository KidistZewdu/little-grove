import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from './server.mjs';

const draftsPath = '/announcement-drafts';

async function startFixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'little-grove-saved-draft-test-'));
  let app;
  let server;
  let base;

  async function stop() {
    try {
      if (server?.listening) {
        await new Promise((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
        });
      }
    } finally {
      app?.locals.closeDatabase();
      app = undefined;
      server = undefined;
    }
  }

  async function start() {
    app = createApp({ dataDir, draftProvider: null });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port + '/api';
  }

  t.after(async () => {
    try {
      await stop();
    } finally {
      await rm(dataDir, { recursive: true });
    }
  });
  await start();
  const credentials = JSON.parse(await readFile(join(dataDir, 'demo-credentials.json'), 'utf8'));

  async function request(path, { method = 'GET', cookie, body } = {}) {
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

  async function login(role) {
    const { email, password } = credentials.find(account => account.role === role);
    const response = await request('/login', { method: 'POST', body: { email, password } });
    assert.equal(response.status, 200);
    assert.equal(response.data.user.role, role);
    return response.headers.get('set-cookie').split(';')[0];
  }

  async function workspace(cookie) {
    const response = await request('/workspace', { cookie });
    assert.equal(response.status, 200);
    return response.data;
  }

  return {
    request,
    login,
    workspace,
    notices: async cookie => (await workspace(cookie)).announcements,
    async restart() {
      await stop();
      await start();
    },
  };
}

test('Family Reading Day stays private across sign-out and restart until a teacher publishes it once', async t => {
  const app = await startFixture(t);
  let [teacher, administrator, parent] = await Promise.all(['teacher', 'admin', 'parent'].map(app.login));
  const family = await app.workspace(parent);
  const publishedBefore = family.announcements;
  const teacherWorkspace = await app.workspace(teacher);
  const classroom = teacherWorkspace.classes.find(({ id }) => family.classes.some(item => item.id === id));
  assert.ok(classroom);
  const template = await app.request('/announcements/draft', {
    method: 'POST',
    cookie: teacher,
    body: { category: 'Event', topic: 'Family reading day', location: 'School library' },
  });
  assert.equal(template.status, 200);
  assert.equal(template.data.source, 'template');
  assert.match(template.data.title, /family reading day/i);
  assert.match(template.data.body, /School library/);

  const partial = { title: template.data.title, body: '', category: 'Event', audience: { type: 'class', classId: classroom.id } };
  const saved = await app.request(draftsPath, { method: 'POST', cookie: teacher, body: partial });
  assert.equal(saved.status, 201);
  const { id, updatedAt } = saved.data.draft;
  assert.ok(Number.isSafeInteger(id));
  assert.ok(Number.isFinite(Date.parse(updatedAt)));
  assert.deepEqual(saved.data.draft, { id, updatedAt, ...partial });
  const draftPath = draftsPath + '/' + id;
  const publishPath = draftPath + '/publish';

  assert.equal((await app.request(draftsPath)).status, 401);
  for (const [path, method, body] of [
    [draftsPath, 'GET'],
    [draftsPath, 'POST', partial],
    [draftPath, 'GET'],
    [draftPath, 'PATCH', partial],
    [publishPath, 'POST', partial],
  ]) {
    assert.equal((await app.request(path, { method, cookie: parent, body })).status, 403);
  }

  const administratorList = await app.request(draftsPath, { cookie: administrator });
  assert.equal(administratorList.status, 200);
  assert.deepEqual(administratorList.data.drafts, []);
  for (const [path, method, body] of [
    [draftPath, 'GET'],
    [draftPath, 'PATCH', { ...partial, title: 'Attempt to overwrite' }],
    [publishPath, 'POST', { ...partial, body: template.data.body }],
  ]) {
    assert.equal((await app.request(path, { method, cookie: administrator, body })).status, 404);
  }
  assert.deepEqual(await app.notices(parent), publishedBefore);

  assert.equal((await app.request('/logout', { method: 'POST', cookie: teacher })).status, 200);
  assert.equal((await app.request(draftPath, { cookie: teacher })).status, 401);
  await app.restart();
  [teacher, administrator, parent] = await Promise.all(['teacher', 'admin', 'parent'].map(app.login));

  const reopened = await app.request(draftPath, { cookie: teacher });
  assert.equal(reopened.status, 200);
  assert.deepEqual(reopened.data.draft, saved.data.draft);
  const teacherList = await app.request(draftsPath, { cookie: teacher });
  assert.equal(teacherList.status, 200);
  assert.deepEqual(teacherList.data.drafts, [reopened.data.draft]);

  const incomplete = await app.request(publishPath, { method: 'POST', cookie: teacher, body: partial });
  assert.equal(incomplete.status, 400);
  assert.equal((await app.request(draftPath, { cookie: teacher })).status, 200);
  assert.deepEqual(await app.notices(parent), publishedBefore);

  const edited = {
    ...partial,
    title: 'Family Reading Day',
    body: 'Join us in the school library for Family Reading Day. Bring a favourite picture book to share.',
    category: 'Event',
  };
  const patched = await app.request(draftPath, { method: 'PATCH', cookie: teacher, body: edited });
  assert.equal(patched.status, 200);
  assert.deepEqual(patched.data.draft, { id, updatedAt: patched.data.draft.updatedAt, ...edited });
  assert.deepEqual(await app.notices(parent), publishedBefore);

  const finalEditor = { ...edited, body: edited.body + ' We look forward to seeing you.' };
  const publish = body => app.request(publishPath, { method: 'POST', cookie: teacher, body });
  const firstAttempts = await Promise.all([publish(finalEditor), publish(finalEditor)]);
  assert.deepEqual(firstAttempts.map(result => result.status).sort(), [200, 201]);
  const [{ data: { announcement } }] = firstAttempts;
  assert.deepEqual(firstAttempts[1].data.announcement, announcement);
  assert.equal(announcement.title, finalEditor.title);
  assert.equal(announcement.body, finalEditor.body);
  assert.equal(announcement.category, finalEditor.category);
  assert.equal((await app.request(draftPath, { cookie: teacher })).status, 404);
  assert.deepEqual((await app.request(draftsPath, { cookie: teacher })).data.drafts, []);
  assert.equal((await app.request(publishPath, { method: 'POST', cookie: administrator, body: finalEditor })).status, 404);

  await app.restart();
  [teacher, parent] = await Promise.all(['teacher', 'parent'].map(app.login));
  const retry = await publish({ ...finalEditor, body: 'Changed text in a retry.' });
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.data.announcement, announcement);
  const publishedAfter = await app.notices(parent);
  assert.equal(publishedAfter.length, publishedBefore.length + 1);
  assert.deepEqual(publishedAfter.filter(notice => notice.title === finalEditor.title), [announcement]);
});

test('an administrator can save and update their own partially written announcement', async t => {
  const app = await startFixture(t);
  const [administrator, teacher, parent] = await Promise.all(['admin', 'teacher', 'parent'].map(app.login));
  const initialNotices = await app.notices(parent);
  const partial = { title: '', body: 'Bring a water bottle.', category: 'Reminder', audience: null };
  const result = await app.request(draftsPath, { method: 'POST', cookie: administrator, body: partial });
  assert.equal(result.status, 201);
  const { id, updatedAt } = result.data.draft;
  assert.deepEqual(result.data.draft, { id, updatedAt, ...partial });
  const opened = await app.request(draftsPath + '/' + id, { cookie: administrator });
  assert.deepEqual(opened.data.draft, result.data.draft);
  assert.deepEqual((await app.request(draftsPath, { cookie: teacher })).data.drafts, []);
  const revised = { ...partial, title: 'A hydration reminder' };
  const update = await app.request(draftsPath + '/' + id, { method: 'PATCH', cookie: administrator, body: revised });
  assert.equal(update.status, 200);
  assert.equal(update.data.draft.title, revised.title);
  assert.deepEqual(await app.notices(parent), initialNotices);
});
