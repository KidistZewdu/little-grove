import { closeSync, existsSync, mkdirSync, openSync, rmSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { databaseFilename, defaultDataDir } from './storage.mjs';

const requiredTables = ['users', 'classes', 'students', 'parent_students', 'attendance', 'announcements'];

async function copyDatabase(sourcePath, destination, { restoring = false } = {}) {
  if (['-wal', '-shm', '-journal'].some(suffix => existsSync(destination + suffix))) {
    throw new Error('The destination has SQLite journal files. Choose a new location.');
  }

  const source = new DatabaseSync(resolve(sourcePath), { readOnly: true });
  let reserved = false;
  try {
    const savedTables = new Set(source.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(row => row.name));
    if (!requiredTables.every(name => savedTables.has(name))) {
      throw new Error('Choose a Little Grove database with the required tables.');
    }

    const file = openSync(destination, 'wx', 0o600);
    reserved = true;
    closeSync(file);
    await backup(source, destination);

    const copy = new DatabaseSync(destination);
    try {
      // Browser sessions must be renewed after restoring a snapshot.
      if (restoring && savedTables.has('sessions')) copy.exec('DELETE FROM sessions');
      const { journal_mode: mode } = copy.prepare('PRAGMA journal_mode = DELETE').get();
      const checks = copy.prepare('PRAGMA quick_check').all();
      if (mode !== 'delete' || checks.length !== 1 || checks[0].quick_check !== 'ok') {
        throw new Error('The database copy failed verification.');
      }
    } finally {
      copy.close();
    }
  } catch (error) {
    if (reserved) rmSync(destination, { force: true });
    throw error;
  } finally {
    source.close();
  }
}

const [operation, ...paths] = process.argv.slice(2);

try {
  if (operation === 'backup' && paths.length === 1) {
    const destination = resolve(paths[0]);
    await copyDatabase(join(defaultDataDir, databaseFilename), destination);
    console.log(`Little Grove backup saved to ${destination}`);
  } else if (operation === 'restore' && paths.length === 2) {
    const destinationDir = resolve(paths[1]);
    mkdirSync(destinationDir, { mode: 0o700 });
    try {
      await copyDatabase(paths[0], join(destinationDir, databaseFilename), { restoring: true });
    } catch (error) {
      try {
        rmdirSync(destinationDir);
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOTEMPTY') throw cleanupError;
      }
      throw error;
    }
    console.log(`Little Grove data restored to ${destinationDir}`);
  } else {
    throw new Error('Use npm run db:backup -- <new-file> or npm run db:restore -- <backup> <new-directory>.');
  }
} catch (error) {
  console.error(error.code === 'EEXIST'
    ? 'The destination already exists. Choose a new location.'
    : `Little Grove database copy failed. ${error.message}`);
  process.exitCode = 1;
}
