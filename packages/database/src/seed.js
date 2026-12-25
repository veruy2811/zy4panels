'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function hashPassword(password) {
  try {
    const argon2 = require('argon2');
    return {
      hash: await argon2.hash(password, {
        type: argon2.argon2id,
        memoryCost: Number(process.env.ARGON2_MEMORY_COST || 65536),
        timeCost: Number(process.env.ARGON2_TIME_COST || 3),
        parallelism: Number(process.env.ARGON2_PARALLELISM || 4),
      }),
      algo: 'argon2id',
    };
  } catch {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'Argon2id library is required in production. Install "argon2" before seeding.'
      );
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return { hash: `scrypt$${salt}$${derived}`, algo: 'scrypt-dev' };
  }
}

async function seed() {
  let Pool;
  try {
    ({ Pool } = require('pg'));
  } catch {
    console.error('[seed] Missing dependency "pg". Run `npm install` first.');
    process.exit(1);
  }

  const databaseUrl = process.env.DATABASE_URL;
  const adminEmail = process.env.INITIAL_ADMIN_EMAIL;
  const adminUsername = process.env.INITIAL_ADMIN_USERNAME || 'admin';
  const adminPassword = process.env.INITIAL_ADMIN_PASSWORD;

  if (!databaseUrl) throw new Error('DATABASE_URL is required.');
  if (!adminEmail || !adminPassword || adminPassword.startsWith('CHANGE_ME')) {
    throw new Error(
      'Set valid INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD env vars before seeding.'
    );
  }

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const { hash, algo } = await hashPassword(adminPassword);
    await pool.query(
      `INSERT INTO users (email, username, password_hash, password_algo, role, full_name, email_verified_at)
       VALUES ($1, $2, $3, $4, 'superadmin', 'ZY4 Nexus Administrator', NOW())
       ON CONFLICT (email) DO NOTHING`,
      [adminEmail, adminUsername, hash, algo]
    );
    console.log(`[seed] Ensured superadmin account: ${adminEmail}`);

    // Seed game server templates from /templates/games
    const templatesDir = path.join(__dirname, '..', '..', '..', 'templates', 'games');
    if (fs.existsSync(templatesDir)) {
      const files = fs.readdirSync(templatesDir).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        const tpl = JSON.parse(fs.readFileSync(path.join(templatesDir, file), 'utf8'));
        await pool.query(
          `INSERT INTO service_templates
            (slug, name, category, description, docker_image, startup_command, install_script,
             stop_command, health_check, default_ports, env_schema, versions, backup_paths,
             dependencies, min_cpu_cores, min_ram_mb, min_disk_gb, version_tag, is_public)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           ON CONFLICT (slug) DO UPDATE SET
             name = EXCLUDED.name,
             docker_image = EXCLUDED.docker_image,
             startup_command = EXCLUDED.startup_command,
             env_schema = EXCLUDED.env_schema,
             updated_at = NOW()`,
          [
            tpl.slug, tpl.name, tpl.category || 'game', tpl.description || '',
            tpl.docker_image || null, tpl.startup_command, tpl.install_script || null,
            tpl.stop_command || 'stop', JSON.stringify(tpl.health_check || {}),
            JSON.stringify(tpl.default_ports || []), JSON.stringify(tpl.env_schema || []),
            JSON.stringify(tpl.versions || []), JSON.stringify(tpl.backup_paths || ['.']),
            JSON.stringify(tpl.dependencies || []), tpl.min_cpu_cores || 1,
            tpl.min_ram_mb || 1024, tpl.min_disk_gb || 5, tpl.version_tag || '1.0.0', true,
          ]
        );
      }
      console.log(`[seed] Loaded ${files.length} game server templates.`);
    }

    // Seed default platform settings
    const settings = [
      ['platform.name', 'ZY4 Nexus', 'Displayed product brand name'],
      ['platform.maintenance_mode', false, 'Global maintenance mode toggle'],
      ['security.require_email_verification', true, 'Require email verification on signup'],
      ['billing.grace_period_days', 7, 'Days before suspending overdue servers'],
      ['scheduler.strategy', 'balanced_spread', 'Default placement strategy'],
    ];
    for (const [key, value, description] of settings) {
      await pool.query(
        `INSERT INTO system_settings (key, value, description)
         VALUES ($1, $2::jsonb, $3) ON CONFLICT (key) DO NOTHING`,
        [key, JSON.stringify(value), description]
      );
    }

    console.log('[seed] Seeding complete.');
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  seed().catch((err) => {
    console.error('[seed] Fatal error:', err.message);
    process.exit(1);
  });
}

module.exports = { seed };
