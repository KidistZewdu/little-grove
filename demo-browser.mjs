import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import fixture from 'virtual:little-grove-fixture';
import { draftDetails, sampleTemplate } from './announcement-drafts.mjs';
import { today } from './workspace-sql.mjs';
import {
  createAnnouncement, getAnnouncementDraft, id, listAnnouncementDrafts, publishAnnouncementDraft,
  RequestError, requireObject, saveAnnouncementDraft, saveAttendance, saveClass, saveFamily, saveStudent,
  updateClass, updateStudent, workspace,
} from './workspace-service.mjs';

const databaseKey = 'little-grove.browser-demo.v1.database';
const roleKey = 'little-grove.browser-demo.v1.role';
const roleIds = new Map(fixture.tables[0].rows.filter(({ role, email }) => email === role + '@littlegrove.test')
  .map(({ role, id }) => [role, id]));
let openedDatabase;
let role = readStorage(roleKey);

function readStorage(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function writeStorage(key, value) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Browsers with storage disabled can still use the current tab.
  }
}

function seed(db) {
  const dateDifference = Date.parse(today()) - Date.parse(fixture.date);
  for (const { name, schema, rows } of fixture.tables) {
    db.exec(schema);
    for (const row of rows) {
      const columns = Object.keys(row);
      const values = Object.values(row);
      const dateIndex = columns.indexOf('date');
      if (dateIndex >= 0) {
        values[dateIndex] = new Date(Date.parse(values[dateIndex]) + dateDifference).toISOString().slice(0, 10);
      }
      db.run('INSERT INTO ' + name + ' (' + columns.join(', ') + ') VALUES (' + columns.map(() => '?').join(', ') + ')', values);
    }
  }
}

function database() {
  openedDatabase ??= initSqlJs({ locateFile: () => wasmUrl }).then(({ Database }) => {
    const cached = readStorage(databaseKey);
    const db = cached ? new Database(Uint8Array.from(atob(cached), byte => byte.charCodeAt(0))) : new Database();
    db.exec('PRAGMA foreign_keys = ON;');
    if (!cached) seed(db);
    return db;
  }).catch(error => {
    openedDatabase = undefined;
    throw error;
  });
  return openedDatabase;
}

function persist(db) {
  let contents = '';
  for (const byte of db.export()) contents += String.fromCharCode(byte);
  db.exec('PRAGMA foreign_keys = ON;');
  writeStorage(databaseKey, btoa(contents));
}

function sqliteAdapter(db) {
  function withStatement(sql, values, run) {
    const statement = db.prepare(sql);
    try {
      statement.bind(values);
      return run(statement);
    } catch (error) {
      if (error.message.startsWith('UNIQUE constraint failed:')) error.errcode = 2067;
      throw error;
    } finally {
      statement.free();
    }
  }

  return {
    exec: sql => db.exec(sql),
    prepare: sql => ({
      get: (...values) => withStatement(sql, values, statement => statement.step() ? statement.getAsObject() : undefined),
      all: (...values) => withStatement(sql, values, statement => {
        const rows = [];
        while (statement.step()) rows.push(statement.getAsObject());
        return rows;
      }),
      run: (...values) => withStatement(sql, values, statement => {
        statement.step();
        return { changes: db.getRowsModified(), lastInsertRowid: db.exec('SELECT last_insert_rowid()')[0].values[0][0] };
      }),
    }),
  };
}

const admin = ['admin'];
const staff = ['admin', 'teacher'];
const routes = {
  'GET workspace': [[], (db, user) => workspace(db, user)],
  'POST students': [admin, (db, _user, body) => ({ student: saveStudent(db, requireObject(body)) })],
  'PATCH students/:id': [admin, (db, _user, body, key) => ({ student: updateStudent(db, key, body) })],
  'POST classes': [admin, (db, _user, body) => ({ class: saveClass(db, requireObject(body)) })],
  'PATCH classes/:id': [admin, (db, _user, body, key) => ({ class: updateClass(db, key, body) })],
  'POST families': [admin, (db, _user, body) => ({ family: saveFamily(db, requireObject(body), null) })],
  'PATCH families/:id': [admin, (db, _user, body, key) => ({ family: saveFamily(db, requireObject(body), id(key, 'family')) })],
  'POST attendance': [staff, (db, user, body) => ({ saved: saveAttendance(db, requireObject(body), user) })],
  'POST announcements/draft': [staff, (_db, _user, body) => {
    const details = draftDetails(requireObject(body));
    if (!details) throw new RequestError(400, 'Choose a topic and check the optional date, time, and location.');
    return sampleTemplate(details);
  }],
  'POST announcements': [staff, (db, user, body) => ({ announcement: createAnnouncement(db, requireObject(body), user) })],
  'GET announcement-drafts': [staff, (db, user) => ({ drafts: listAnnouncementDrafts(db, user.id) })],
  'GET announcement-drafts/:id': [staff, (db, user, _body, key) => ({ draft: getAnnouncementDraft(db, user.id, id(key, 'draft')) })],
  'POST announcement-drafts': [staff, (db, user, body) => ({ draft: saveAnnouncementDraft(db, requireObject(body), user) })],
  'PATCH announcement-drafts/:id': [staff, (db, user, body, key) => ({ draft: saveAnnouncementDraft(db, requireObject(body), user, id(key, 'draft')) })],
  'POST announcement-drafts/:id/publish': [staff, (db, user, body = {}, key) => ({
    announcement: publishAnnouncementDraft(db, requireObject(body), user, id(key, 'draft')).announcement,
  })],
};

function getUser(db, selected) {
  const userId = roleIds.get(selected);
  if (!userId) return null;
  return db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(userId) ?? null;
}

export async function browserRequest(path, method, body) {
  try {
    if (path === 'session' && method === 'GET' && !role) return Response.json({ user: null });
    if (path === 'logout' && method === 'POST') {
      role = null;
      writeStorage(roleKey, null);
      return new Response(null, { status: 204 });
    }
    const databaseFile = await database();
    const db = sqliteAdapter(databaseFile);
    if (path === 'demo-role' && method === 'POST') {
      const selected = requireObject(body).role;
      const user = getUser(db, selected);
      if (!user) throw new RequestError(400, 'Choose a demo role.');
      role = selected;
      writeStorage(roleKey, selected);
      return Response.json({ user });
    }
    const user = getUser(db, role);
    if (path === 'session' && method === 'GET') return Response.json({ user });
    const match = /\/(\d+)(?=\/|$)/.exec(path);
    const route = routes[method + ' ' + (match ? path.replace(match[0], '/:id') : path)];
    if (!route) throw new RequestError(404, 'This page could not be found.');
    if (!user) throw new RequestError(401, 'Choose a demo role to continue.');
    const [roles, run] = route;
    if (roles.length && !roles.includes(user.role)) throw new RequestError(403, 'This demo role cannot use that action.');
    const result = run(db, user, body, match?.[1]);
    if (method !== 'GET' && path !== 'announcements/draft') persist(databaseFile);
    return Response.json(result);
  } catch (error) {
    if (error instanceof RequestError) return Response.json({ message: error.message }, { status: error.status });
    return Response.json({ message: 'Little Grove could not open or update this demo. Try opening a new tab.' }, { status: 500 });
  }
}
