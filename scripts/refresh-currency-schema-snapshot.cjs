const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const directory = 'tmp/kip/migration-verification';
const result = JSON.parse(fs.readFileSync(`${directory}/result.json`, 'utf8'));
const migrations = fs.readdirSync('supabase/migrations').filter(name => /^20261204\d{6}_currency_.*\.sql$/.test(name)).sort();
assert.deepEqual(result.migrations, migrations, 'Verify every current currency migration first');
assert.equal(result.mainLocalWritten, false);
const original = fs.readFileSync('supabase-schema.sql', 'utf8');
const dump = fs.readFileSync(`${directory}/currency-schema.sql`, 'utf8');
assert.ok(dump.includes('ALTER SCHEMA "private" OWNER TO "postgres";'));
assert.ok(dump.includes('"currency_payment" "jsonb"'));
// Keep the repository's Supabase schema-dump conventions; no data is included.
const snapshot = dump.split(/\r?\n/).filter(line => !line.trimStart().startsWith('--') && !/^\\(?:un)?restrict\b/.test(line) && line !== 'SET transaction_timeout = 0;').join('\n')
  .replace(/^CREATE FUNCTION /gm, 'CREATE OR REPLACE FUNCTION ')
  .replace(/^CREATE VIEW /gm, 'CREATE OR REPLACE VIEW ')
  .replace(/^CREATE TRIGGER /gm, 'CREATE OR REPLACE TRIGGER ')
  .replace(/^CREATE SCHEMA /gm, 'CREATE SCHEMA IF NOT EXISTS ')
  .replace(/^CREATE TABLE /gm, 'CREATE TABLE IF NOT EXISTS ')
  .replace(/^CREATE SEQUENCE /gm, 'CREATE SEQUENCE IF NOT EXISTS ')
  .replace(/^[\t ]+$/gm, '')
  .replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n';
for (const match of original.matchAll(/^CREATE (?:OR REPLACE )?(?:TABLE|VIEW|FUNCTION|TYPE) (?:IF NOT EXISTS )?("[^"]+"\."[^"]+")/gm)) {
  assert.ok(snapshot.includes(match[1]), `Snapshot would remove existing object ${match[1]}`);
}
fs.copyFileSync('supabase-schema.sql', `${directory}/previous-repository-schema.sql`);
fs.writeFileSync('supabase-schema.sql', snapshot);
console.log(JSON.stringify({ source: 'main Local schema copied into disposable DB plus verified currency migrations', migrations: migrations.length,
  bytes: Buffer.byteLength(snapshot), sha256: crypto.createHash('sha256').update(snapshot).digest('hex'), mainLocalWritten: false, cloudWritten: false }));
