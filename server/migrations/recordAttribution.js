module.exports = async function migrateRecordAttribution(connection) {
  const [columns] = await connection.query(`SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('customers', 'users')`);
  const existing = new Set(columns.map((column) => `${column.table_name}.${column.column_name}`));
  // Keep historical actor IDs even if the staff account is later removed.
  for (const table of ['customers', 'users']) {
    for (const name of ['created_by_user_id', 'updated_by_user_id']) {
      if (!existing.has(`${table}.${name}`)) await connection.query(`ALTER TABLE ${table} ADD COLUMN ${name} INT NULL`);
    }
  }
};
