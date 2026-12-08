module.exports = async function migrateCustomerBinPhoto(connection) {
  const [columns] = await connection.query(`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customers' AND COLUMN_NAME IN ('bin_photo_key', 'bin_photo_mime')`);
  const existing = new Set(columns.map(({ name }) => name));
  const additions = [['bin_photo_key', 'VARCHAR(80)'], ['bin_photo_mime', 'VARCHAR(32)']]
    .filter(([name]) => !existing.has(name)).map(([name, type]) => `ADD COLUMN ${name} ${type} NULL`);
  if (additions.length) await connection.query(`ALTER TABLE customers ${additions.join(', ')}`);
};
