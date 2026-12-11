import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultDataDir, openDatabase } from './storage.mjs';

openDatabase().close();
const credentialsPath = join(defaultDataDir, 'demo-credentials.json');
if (!existsSync(credentialsPath)) {
  console.log('Use the existing account passwords to sign in to this workspace.');
  process.exit(0);
}
const credentials = JSON.parse(readFileSync(credentialsPath, 'utf8'));

console.log('\nLittle Grove demo accounts');
for (const { role, email, password } of credentials) {
  console.log(role.padEnd(8) + email.padEnd(28) + password);
}
