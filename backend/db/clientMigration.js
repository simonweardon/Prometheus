const fs = require('fs');

function addColumn(db, table, column, definition) {
  const exists = db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column);
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  return !exists;
}

// Proposals used to create a client row each. Keep one row per email, with the
// most recent details, and save any details that differed as a private note.
function mergeDuplicateClients(db) {
  const groups = db.prepare(
    'SELECT LOWER(TRIM(email)) AS email FROM clients GROUP BY LOWER(TRIM(email)) HAVING COUNT(*) > 1'
  ).all();
  for (const { email } of groups) {
    const rows = db.prepare(
      'SELECT * FROM clients WHERE LOWER(TRIM(email)) = ? ORDER BY updated_at DESC, id DESC'
    ).all(email);
    const [keep, ...others] = rows;
    const details = (row) => [row.name, row.company, row.phone].filter(Boolean).join(' · ');
    const older = new Set(others.map(details).filter((text) => text !== details(keep)));
    for (const row of others) {
      db.prepare('UPDATE proposals SET client_id = ? WHERE client_id = ?').run(keep.id, row.id);
      db.prepare('UPDATE client_notes SET client_id = ? WHERE client_id = ?').run(keep.id, row.id);
      db.prepare('DELETE FROM clients WHERE id = ?').run(row.id);
    }
    const first = (key) => (rows.find((row) => row[key]) || keep)[key];
    db.prepare('UPDATE clients SET company = ?, phone = ?, created_at = ? WHERE id = ?')
      .run(first('company'), first('phone'), rows.map((row) => row.created_at).sort()[0], keep.id);
    for (const text of older) {
      db.prepare('INSERT INTO client_notes (client_id, body, created_at) VALUES (?, ?, ?)')
        .run(keep.id, `Earlier contact details from a combined record: ${text}`, new Date().toISOString());
    }
  }
}

// Copies the database beside itself once, before rows are first combined.
function backupBeforeMerge(db) {
  const upgraded = db.prepare('PRAGMA table_info(clients)').all().some((row) => row.name === 'address');
  if (upgraded || db.memory || !db.prepare('SELECT 1 FROM clients LIMIT 1').get()) return;
  const target = `${db.name}.before-client-profiles`;
  if (fs.existsSync(target)) return;
  db.prepare('VACUUM INTO ?').run(target);
  console.log('Database copied before combining clients.');
}

function migrateClients(db) {
  backupBeforeMerge(db);
  db.transaction(() => {
    addColumn(db, 'clients', 'address', "TEXT NOT NULL DEFAULT ''");
    const newStatus = addColumn(db, 'clients', 'status', "TEXT NOT NULL DEFAULT 'lead'");
    addColumn(db, 'invoices', 'billing_month', 'TEXT');
    mergeDuplicateClients(db);
    if (newStatus) {
      db.exec("UPDATE clients SET status = 'active' WHERE id IN (SELECT client_id FROM proposals WHERE status = 'signed')");
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_email ON clients(LOWER(TRIM(email)))');
  }).immediate();
}

module.exports = { migrateClients };
