const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { migrateClients } = require('./clientMigration');

let current = null;

function openDatabase(dbPath) {
  if (current) {
    try { current.close(); } catch (err) { /* already closed */ }
    current = null;
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  current = db;
  return db;
}

function migrate(db) {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  db.exec(schema);
  migrateClients(db);
}

function getDb() {
  if (!current) throw new Error('Database is not open');
  return current;
}

module.exports = { openDatabase, migrate, getDb };
