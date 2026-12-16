import { randomBytes, scryptSync } from 'node:crypto';
// Only the isolated legacy regression fixtures use this shared, per-process test credential.
export const fixturePassword = randomBytes(18).toString('base64url');
const salt = randomBytes(16).toString('hex');
const secret = salt + ':' + scryptSync(fixturePassword, salt, 64).toString('hex');
export function enableFixtures(db) {
  db.prepare('UPDATE members SET secret=? WHERE secret IS NULL').run(secret);
}
