import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import draftOptions from './draft-options.json' with { type: 'json' };
import { createAnnouncementDrafter } from './announcement-drafts.mjs';
import { createApp } from './server.mjs';

const details = {
  category: 'Event',
  topic: draftOptions.topics.Event[0],
  date: '2027-05-20',
  time: '09:30',
  location: draftOptions.locations[0],
};

async function startApp(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'little-grove-draft-test-'));
  let app;
  let server;
  t.after(async () => {
    try {
      if (server?.listening) {
        await new Promise((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
        });
      }
    } finally {
      app?.locals.closeDatabase();
      await rm(dataDir, { recursive: true });
    }
  });
  app = createApp({ ...options, dataDir });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const credentials = JSON.parse(await readFile(join(dataDir, 'demo-credentials.json'), 'utf8'));
  const accounts = Object.fromEntries(credentials.map(account => [account.role, account]));

  async function request(path, { cookie, body } = {}) {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, data: await response.json() };
  }

  async function login(role) {
    const { email, password } = accounts[role];
    const response = await request('/login', { body: { email, password } });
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
    login,
    workspace,
    draft: (cookie, body = details) => request('/announcements/draft', { cookie, body }),
    publish: (cookie, body) => request('/announcements', { cookie, body }),
  };
}

test('only staff can request drafts and parents see only the explicitly published version', async (t) => {
  const sent = [];
  const suggestion = { title: 'Visit Little Grove', body: 'Join us for a morning together.' };
  const app = await startApp(t, {
    async draftProvider(input) {
      sent.push(input);
      return suggestion;
    },
  });
  const [admin, teacher, parent] = await Promise.all(['admin', 'teacher', 'parent'].map(app.login));
  const initialFamilyView = await app.workspace(parent);

  assert.equal((await app.draft()).status, 401);
  assert.equal((await app.draft(parent)).status, 403);
  assert.deepEqual(sent, []);

  const minimal = { category: 'Reminder', topic: draftOptions.topics.Reminder[0] };
  for (const [cookie, input] of [[admin, details], [teacher, minimal]]) {
    const response = await app.draft(cookie, input);
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, { source: 'ai', ...suggestion });
  }
  assert.deepEqual(sent, [details, minimal]);

  const staffBeforePublication = await app.workspace(admin);
  assert.deepEqual(staffBeforePublication.announcements, initialFamilyView.announcements);
  assert.deepEqual(await app.workspace(parent), initialFamilyView);

  const teacherWorkspace = await app.workspace(teacher);
  const classroom = teacherWorkspace.classes.find(({ id }) => initialFamilyView.classes.some(item => item.id === id));
  assert.ok(classroom);
  const reviewed = {
    category: details.category, ...suggestion, body: 'Join us for a morning together at 09:30.',
    audience: { type: 'class', classId: classroom.id },
  };
  const publication = await app.publish(teacher, reviewed);
  assert.equal(publication.status, 201);
  const familyAfterPublication = await app.workspace(parent);
  assert.deepEqual(familyAfterPublication.announcements.find(item => item.id === publication.data.announcement.id), publication.data.announcement);
  assert.equal(publication.data.announcement.body, reviewed.body);
  assert.deepEqual(familyAfterPublication.attendance, initialFamilyView.attendance);
  assert.deepEqual(familyAfterPublication.students, initialFamilyView.students);
});

test('the draft route rejects free-form and extra data before calling the provider', async (t) => {
  let providerCalls = 0;
  const app = await startApp(t, {
    async draftProvider() {
      providerCalls++;
      return { title: 'Draft title', body: 'Draft message.' };
    },
  });
  const teacher = await app.login('teacher');
  const invalidInputs = [
    { topic: 'A notice about Fictional Student' },
    { location: '12 Example Street' },
    { date: '2027-02-30' },
    { time: '24:10' },
    { studentNames: ['Fictional Student'] },
    { familyEmail: 'family@example.test' },
    { attendance: [{ status: 'late' }] },
    { body: 'An editor message stays in Little Grove.' },
    { audience: { type: 'all' } },
    { classId: 1 },
    { familyIds: [1] },
  ];
  for (const input of invalidInputs) {
    const response = await app.draft(teacher, { ...details, ...input });
    assert.equal(response.status, 400, Object.keys(input).join(', '));
  }
  assert.equal(providerCalls, 0);
});

async function checkFallback(t, options) {
  const app = await startApp(t, options);
  const [admin, parent] = await Promise.all(['admin', 'parent'].map(app.login));
  const initial = await app.workspace(parent);
  const response = await app.draft(admin, { category: 'Reminder', topic: draftOptions.topics.Reminder[0] });
  assert.equal(response.status, 200);
  assert.equal(response.data.source, 'template');
  assert.ok(response.data.title.trim());
  assert.ok(response.data.body.trim());
  assert.deepEqual(await app.workspace(parent), initial);

  const manual = {
    category: 'Reminder', title: 'A manual reminder', body: 'Please bring a water bottle.',
    audience: { type: 'all' },
  };
  const publication = await app.publish(admin, manual);
  assert.equal(publication.status, 201);
  const family = await app.workspace(parent);
  assert.ok(family.announcements.some(item => item.title === manual.title && item.body === manual.body));
}

test('a missing AI key offers a sample template and manual publishing remains available', async (t) => {
  const originalKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  t.after(() => {
    if (originalKey !== undefined) process.env.OPENAI_API_KEY = originalKey;
  });
  await checkFallback(t);
});

test('an AI service failure offers a sample template and manual publishing remains available', async (t) => {
  let providerCalls = 0;
  await checkFallback(t, {
    async draftProvider() {
      providerCalls++;
      throw new Error('Simulated upstream timeout');
    },
  });
  assert.equal(providerCalls, 1);
});

test('the OpenAI adapter sends only the approved details and parses the structured draft', async (t) => {
  const suggestion = { title: 'School community morning', body: 'You are welcome to join us.' };
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    status: 'completed',
    output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(suggestion) }] },
    ],
  }));
  const originalKey = process.env.OPENAI_API_KEY;
  const testKey = randomBytes(16).toString('hex');
  process.env.OPENAI_API_KEY = testKey;
  t.after(() => {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  });

  const draft = await createAnnouncementDrafter()(details, 97);
  assert.deepEqual(draft, { source: 'ai', ...suggestion });
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, request] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.Authorization, 'Bearer ' + testKey);
  const payload = JSON.parse(request.body);
  assert.equal(payload.store, false);
  assert.equal(payload.input, JSON.stringify(details));
  assert.equal(payload.text.format.type, 'json_schema');
});
