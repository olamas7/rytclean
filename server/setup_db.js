require('dotenv').config();
const mysql = require('mysql2/promise');
const migrateCustomerDetails = require('./migrations/customerDetails');
const migrateRecordAttribution = require('./migrations/recordAttribution');
const migrateEnumeration = require('./migrations/enumeration');
const migrateCustomerEnumerationReviews = require('./migrations/customerEnumerationReviews');
const migrateCustomerHousePhoto = require('./migrations/customerHousePhoto');
const migrateCustomerBinPhoto = require('./migrations/customerBinPhoto');
const migrateCustomerPhotoUploads = require('./migrations/customerPhotoUploads');
const migrateRequiredPasswordChange = require('./migrations/requiredPasswordChange');
const migrateFieldWork = require('./migrations/fieldWork');
const migratePlanBinCounts = require('./migrations/planBinCounts');
const migrateCustomerCustomBins = require('./migrations/customerCustomBins');
const migrateStandardBinPlan = require('./migrations/standardBinPlan');
const retireLegacyPlans = require('./migrations/retireLegacyPlans');
const consolidateLegacyStandardPlans = require('./migrations/consolidateLegacyStandardPlans');
const migrateSubscriptionPricing = require('./migrations/subscriptionPricing');
const migrateBillingAccounts = require('./migrations/billingAccounts');
const migrateSmsNotifications = require('./migrations/smsNotifications');
const migrateSmsCampaigns = require('./migrations/smsCampaigns');
const migrateFleetOperations = require('./migrations/fleetOperations');
const migrateFuelRegister = require('./migrations/fuelRegister');
const migrateCustomerPayments = require('./migrations/customerPayments');
const migrateCustomerPortal = require('./migrations/customerPortal');
const migrateCustomerRates = require('./migrations/customerRates');

const {
  DB_HOST,
  DB_USER,
  DB_PASSWORD,
  DB_DATABASE,
} = process.env;

async function setupDatabase() {
  if (!DB_HOST || !DB_USER || !DB_DATABASE) {
    throw new Error('Missing DB_HOST, DB_USER, or DB_DATABASE in server/.env');
  }

  const connection = await mysql.createConnection({
    host: DB_HOST,
    user: DB_USER,
    password: DB_PASSWORD,
    multipleStatements: true,
  });

  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${DB_DATABASE}\`;`);
    await connection.query(`USE \`${DB_DATABASE}\`;`);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        fullname VARCHAR(150) NOT NULL,
        username VARCHAR(80) NOT NULL UNIQUE,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(80) NOT NULL DEFAULT 'Admin',
        work_title VARCHAR(80) NOT NULL DEFAULT 'admin',
        status TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );
    `);

    await connection.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS work_title VARCHAR(80) NOT NULL DEFAULT 'admin' AFTER role");
    await require('./migrations/staffMenuAccess')(connection);
    await require('./migrations/staffPhone')(connection);
    await migrateRequiredPasswordChange(connection);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS activity_logs (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NULL,
        action VARCHAR(120) NOT NULL,
        details TEXT NULL,
        ip_address VARCHAR(100) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_activity_user_id (user_id),
        CONSTRAINT fk_activity_user
          FOREIGN KEY (user_id)
          REFERENCES users(id)
          ON DELETE SET NULL
      );
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS zones (
        id INT AUTO_INCREMENT PRIMARY KEY,
        zone_code VARCHAR(40) NOT NULL UNIQUE,
        name VARCHAR(150) NOT NULL,
        city VARCHAR(120) NOT NULL,
        coverage_area VARCHAR(255) NULL,
        status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
        boundary_geojson JSON NULL,
        center_lat DECIMAL(10, 7) NULL,
        center_lng DECIMAL(10, 7) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );
    `);

    await connection.query('ALTER TABLE zones ADD COLUMN IF NOT EXISTS boundary_geojson JSON NULL');
    await connection.query('ALTER TABLE zones ADD COLUMN IF NOT EXISTS center_lat DECIMAL(10, 7) NULL');
    await connection.query('ALTER TABLE zones ADD COLUMN IF NOT EXISTS center_lng DECIMAL(10, 7) NULL');

    await connection.query(`
      CREATE TABLE IF NOT EXISTS plans (
        id INT AUTO_INCREMENT PRIMARY KEY,
        plan_code VARCHAR(60) NOT NULL UNIQUE,
        name VARCHAR(150) NOT NULL,
        billing_cycle ENUM('monthly', 'quarterly', 'yearly') NOT NULL DEFAULT 'monthly',
        amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
        pickup_frequency INT NOT NULL DEFAULT 1,
        grace_days INT NOT NULL DEFAULT 0,
        status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS customers (
        id INT AUTO_INCREMENT PRIMARY KEY,
        customer_code VARCHAR(40) NOT NULL UNIQUE,
        full_name VARCHAR(150) NOT NULL,
        phone VARCHAR(40) NOT NULL,
        email VARCHAR(150) NOT NULL,
        address VARCHAR(255) NULL,
        zone_code VARCHAR(40) NULL,
        plan_code VARCHAR(60) NOT NULL,
        latitude DECIMAL(10, 7) NULL,
        longitude DECIMAL(10, 7) NULL,
        location_address VARCHAR(255) NULL,
        status ENUM('active', 'inactive') NOT NULL DEFAULT 'active',
        next_pickup_date DATE NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );
    `);

    await connection.query('ALTER TABLE customers ADD COLUMN IF NOT EXISTS latitude DECIMAL(10, 7) NULL');
    await connection.query('ALTER TABLE customers ADD COLUMN IF NOT EXISTS longitude DECIMAL(10, 7) NULL');
    await connection.query('ALTER TABLE customers ADD COLUMN IF NOT EXISTS location_address VARCHAR(255) NULL');
    await migrateCustomerDetails(connection);
    await require('./migrations/customerAddressLength')(connection);
    await migrateRecordAttribution(connection);
    await migrateEnumeration(connection);
    await migrateCustomerEnumerationReviews(connection);
    await migrateCustomerHousePhoto(connection);
    await migrateCustomerBinPhoto(connection);
    await migrateCustomerPhotoUploads(connection);
    await migrateFieldWork(connection);
    await migratePlanBinCounts(connection);
    await migrateCustomerCustomBins(connection);
    await require('./migrations/customerBinRateNote')(connection);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS collection_routes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        route_code VARCHAR(40) NOT NULL UNIQUE,
        route_name VARCHAR(150) NOT NULL,
        zone_id INT NOT NULL,
        start_point VARCHAR(150) NOT NULL,
        end_point VARCHAR(150) NOT NULL,
        estimated_duration_mins INT NOT NULL,
        status ENUM('active', 'inactive', 'draft') NOT NULL DEFAULT 'active',
        notes TEXT NULL,
        route_geojson JSON NULL,
        start_lat DECIMAL(10, 7) NULL,
        start_lng DECIMAL(10, 7) NULL,
        end_lat DECIMAL(10, 7) NULL,
        end_lng DECIMAL(10, 7) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_routes_zone (zone_id),
        CONSTRAINT fk_routes_zone
          FOREIGN KEY (zone_id)
          REFERENCES zones(id)
          ON DELETE RESTRICT
      );
    `);

    await connection.query('ALTER TABLE collection_routes ADD COLUMN IF NOT EXISTS route_geojson JSON NULL');
    await connection.query('ALTER TABLE collection_routes ADD COLUMN IF NOT EXISTS start_lat DECIMAL(10, 7) NULL');
    await connection.query('ALTER TABLE collection_routes ADD COLUMN IF NOT EXISTS start_lng DECIMAL(10, 7) NULL');
    await connection.query('ALTER TABLE collection_routes ADD COLUMN IF NOT EXISTS end_lat DECIMAL(10, 7) NULL');
    await connection.query('ALTER TABLE collection_routes ADD COLUMN IF NOT EXISTS end_lng DECIMAL(10, 7) NULL');

    await connection.query(`
      CREATE TABLE IF NOT EXISTS drivers (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL UNIQUE,
        driver_code VARCHAR(40) NOT NULL UNIQUE,
        full_name VARCHAR(150) NOT NULL,
        phone VARCHAR(40) NOT NULL,
        vehicle_number VARCHAR(40) NOT NULL,
        zone_id INT NOT NULL,
        status ENUM('available', 'on-route', 'off-duty', 'inactive') NOT NULL DEFAULT 'available',
        completion_rate DECIMAL(5, 2) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_drivers_zone (zone_id),
        CONSTRAINT fk_drivers_user
          FOREIGN KEY (user_id)
          REFERENCES users(id)
          ON DELETE CASCADE,
        CONSTRAINT fk_drivers_zone
          FOREIGN KEY (zone_id)
          REFERENCES zones(id)
          ON DELETE RESTRICT
      );
    `);

    await connection.query('ALTER TABLE drivers ADD COLUMN IF NOT EXISTS user_id INT NULL AFTER id');

    await connection.query(`
      CREATE TABLE IF NOT EXISTS pickup_requests (
        id INT AUTO_INCREMENT PRIMARY KEY,
        pickup_code VARCHAR(40) NOT NULL UNIQUE,
        customer_code VARCHAR(40) NOT NULL,
        zone_id INT NOT NULL,
        driver_id INT NULL,
        waste_type VARCHAR(80) NOT NULL,
        pickup_date DATE NOT NULL,
        pickup_time TIME NOT NULL,
        status ENUM('scheduled', 'assigned', 'on the way', 'completed', 'cancelled') NOT NULL DEFAULT 'scheduled',
        emergency TINYINT(1) NOT NULL DEFAULT 0,
        extra_bin TINYINT(1) NOT NULL DEFAULT 0,
        address VARCHAR(255) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_pickups_zone (zone_id),
        INDEX idx_pickups_driver (driver_id),
        CONSTRAINT fk_pickups_zone
          FOREIGN KEY (zone_id)
          REFERENCES zones(id)
          ON DELETE RESTRICT,
        CONSTRAINT fk_pickups_driver
          FOREIGN KEY (driver_id)
          REFERENCES drivers(id)
          ON DELETE SET NULL
      );
    `);

    await connection.query(`
      CREATE TABLE IF NOT EXISTS driver_assignments (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        pickup_request_id INT NOT NULL,
        driver_id INT NOT NULL,
        assigned_by_user_id INT NULL,
        status ENUM('active', 'reassigned', 'completed', 'cancelled') NOT NULL DEFAULT 'active',
        assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        unassigned_at TIMESTAMP NULL,
        INDEX idx_assignments_pickup (pickup_request_id),
        INDEX idx_assignments_driver (driver_id),
        INDEX idx_assignments_user (assigned_by_user_id),
        CONSTRAINT fk_assignments_pickup
          FOREIGN KEY (pickup_request_id)
          REFERENCES pickup_requests(id)
          ON DELETE CASCADE,
        CONSTRAINT fk_assignments_driver
          FOREIGN KEY (driver_id)
          REFERENCES drivers(id)
          ON DELETE RESTRICT,
        CONSTRAINT fk_assignments_user
          FOREIGN KEY (assigned_by_user_id)
          REFERENCES users(id)
          ON DELETE SET NULL
      );
    `);

    await connection.query(
      `
        INSERT INTO users (fullname, username, password, role, work_title, status)
        SELECT ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (
          SELECT 1 FROM users WHERE username = ?
        );
      `,
      ['System Admin', 'admin', 'admin123', 'Admin', 'admin', 1, 'admin'],
    );

    await migrateSubscriptionPricing(connection);
    await migrateStandardBinPlan(connection);
    await migrateBillingAccounts(connection);
    await require('./migrations/prepaidAnniversaryBilling')(connection);
    await require('./migrations/billingVerificationMode')(connection);
    await require('./migrations/bulkBillingStatus')(connection);
    await migrateSmsNotifications(connection);
    await migrateSmsCampaigns(connection);
    await migrateFleetOperations(connection);
    await require('./migrations/tallyBilling')(connection);
    await require('./migrations/tallyStandardFallback')(connection);
    await migrateFuelRegister(connection);
    await migrateCustomerPayments(connection);
    await require('./migrations/paymentCorrections')(connection);
    await migrateCustomerPortal(connection);
    await migrateCustomerRates(connection);
    await require('./migrations/zoneCustomerTags')(connection);
    await retireLegacyPlans(connection);
    await consolidateLegacyStandardPlans(connection);
    console.log(`Database ready: ${DB_DATABASE}`);
    console.log('Tables ensured: users, activity_logs, zones, plans, customers, collection_routes, drivers, pickup_requests, driver_assignments');
    console.log('Default login: admin / admin123');
  } finally {
    await connection.end();
  }
}

setupDatabase().catch((error) => {
  console.error('Database setup failed:', error.message);
  process.exit(1);
});
