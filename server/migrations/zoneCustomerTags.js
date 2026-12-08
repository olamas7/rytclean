module.exports = async function migrateZoneCustomerTags(connection) {
  const columns = async (table) => {
    const [rows] = await connection.query(`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`, [table]);
    return new Set(rows.map(({ name }) => name));
  };
  const zoneColumns = await columns('zones');
  if (!zoneColumns.has('abbreviation')) await connection.query(`ALTER TABLE zones
    ADD COLUMN abbreviation VARCHAR(8) NULL, ADD UNIQUE KEY uq_zone_abbreviation (abbreviation)`);
  if (!zoneColumns.has('next_tag_number')) await connection.query('ALTER TABLE zones ADD COLUMN next_tag_number SMALLINT UNSIGNED NOT NULL DEFAULT 1');
  if (!(await columns('customers')).has('generated_zone_tag')) {
    await connection.query('ALTER TABLE customers ADD COLUMN generated_zone_tag TINYINT(1) NOT NULL DEFAULT 0');
  }
};
