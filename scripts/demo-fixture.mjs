import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openDatabase, today } from '../storage.mjs';

const tables = {
  users: 'id, name, email, role',
  classes: '*',
  students: '*',
  parent_students: '*',
  attendance: '*',
  announcements: '*',
  announcement_drafts: '*',
  announcement_draft_publications: '*',
};

export function makeDemoFixture() {
  const root = realpathSync(tmpdir());
  const fixtureDir = mkdtempSync(join(root, 'little-grove-fixture-'));
  let db;
  try {
    db = openDatabase(fixtureDir);
    const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?");
    return {
      date: today(),
      tables: Object.entries(tables).map(([name, columns]) => ({
        name,
        schema: schema.get(name).sql,
        rows: db.prepare('SELECT ' + columns + ' FROM ' + name).all(),
      })),
    };
  } finally {
    db?.close();
    if (dirname(realpathSync(fixtureDir)) !== root) throw new Error('Unexpected fixture directory.');
    rmSync(fixtureDir, { recursive: true });
  }
}
