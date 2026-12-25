-- =============================================================================
-- ZY4 Nexus — PostgreSQL Initial Schema (v1.0.0)
-- Normalized relational schema covering all platform modules.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. USERS, ROLES, SESSIONS, 2FA & API KEYS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email             VARCHAR(255) NOT NULL UNIQUE,
    username          VARCHAR(64)  NOT NULL UNIQUE,
    password_hash     TEXT         NOT NULL,
    password_algo     VARCHAR(32)  NOT NULL DEFAULT 'argon2id',
    role              VARCHAR(32)  NOT NULL DEFAULT 'customer'
                      CHECK (role IN ('superadmin', 'admin', 'support', 'customer')),
    full_name         VARCHAR(128),
    avatar_url        TEXT,
    email_verified_at TIMESTAMPTZ,
    totp_enabled      BOOLEAN      NOT NULL DEFAULT FALSE,
    totp_secret_enc   TEXT,
    recovery_codes    JSONB        NOT NULL DEFAULT '[]'::jsonb,
    account_status    VARCHAR(32)  NOT NULL DEFAULT 'active'
                      CHECK (account_status IN ('active', 'suspended', 'pending_verification')),
    credit_balance    NUMERIC(12,4) NOT NULL DEFAULT 0.0000,
    last_login_at     TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token_hash TEXT        NOT NULL UNIQUE,
    user_agent        TEXT,
    ip_address        INET,
    expires_at        TIMESTAMPTZ  NOT NULL,
    revoked_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash        TEXT         NOT NULL UNIQUE,
    expires_at        TIMESTAMPTZ  NOT NULL,
    used_at           TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_verifications (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash        TEXT         NOT NULL UNIQUE,
    expires_at        TIMESTAMPTZ  NOT NULL,
    verified_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_keys (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name              VARCHAR(128) NOT NULL,
    key_prefix        VARCHAR(16)  NOT NULL,
    key_hash          TEXT         NOT NULL UNIQUE,
    scopes            JSONB        NOT NULL DEFAULT '[]'::jsonb,
    last_used_at      TIMESTAMPTZ,
    expires_at        TIMESTAMPTZ,
    revoked_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id);

-- -----------------------------------------------------------------------------
-- 2. NODES, STORAGE BACKENDS & METRICS HISTORY
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS nodes (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug              VARCHAR(64)  NOT NULL UNIQUE,
    name              VARCHAR(128) NOT NULL,
    region            VARCHAR(64)  NOT NULL DEFAULT 'default',
    fqdn              VARCHAR(255) NOT NULL,
    ip_address        INET         NOT NULL,
    agent_port        INTEGER      NOT NULL DEFAULT 8080,
    tls_enabled       BOOLEAN      NOT NULL DEFAULT TRUE,
    agent_version     VARCHAR(32),
    token_hash        TEXT         NOT NULL,
    hmac_secret_enc   TEXT         NOT NULL,
    status            VARCHAR(32)  NOT NULL DEFAULT 'offline'
                      CHECK (status IN ('online', 'offline', 'maintenance', 'draining', 'degraded')),
    supports_docker   BOOLEAN      NOT NULL DEFAULT TRUE,
    supports_kvm      BOOLEAN      NOT NULL DEFAULT FALSE,
    cpu_cores         INTEGER      NOT NULL DEFAULT 1,
    ram_total_mb      BIGINT       NOT NULL DEFAULT 1024,
    disk_total_gb     BIGINT       NOT NULL DEFAULT 20,
    ram_overcommit    NUMERIC(4,2) NOT NULL DEFAULT 1.00,
    disk_overcommit   NUMERIC(4,2) NOT NULL DEFAULT 1.00,
    cpu_used_pct      NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    ram_used_mb       BIGINT       NOT NULL DEFAULT 0,
    disk_used_gb      BIGINT       NOT NULL DEFAULT 0,
    net_rx_bytes      BIGINT       NOT NULL DEFAULT 0,
    net_tx_bytes      BIGINT       NOT NULL DEFAULT 0,
    labels            JSONB        NOT NULL DEFAULT '{}'::jsonb,
    last_heartbeat_at TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS storage_backends (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name              VARCHAR(128) NOT NULL UNIQUE,
    driver            VARCHAR(32)  NOT NULL
                      CHECK (driver IN ('local', 'nfs', 's3', 'ceph', 'iscsi')),
    node_id           UUID         REFERENCES nodes(id) ON DELETE SET NULL,
    config_enc        TEXT         NOT NULL DEFAULT '{}',
    total_gb          BIGINT       NOT NULL DEFAULT 0,
    used_gb           BIGINT       NOT NULL DEFAULT 0,
    is_default_backup BOOLEAN      NOT NULL DEFAULT FALSE,
    status            VARCHAR(32)  NOT NULL DEFAULT 'active',
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS node_metrics_history (
    id                BIGSERIAL    PRIMARY KEY,
    node_id           UUID         NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    cpu_used_pct      NUMERIC(5,2) NOT NULL,
    ram_used_mb       BIGINT       NOT NULL,
    disk_used_gb      BIGINT       NOT NULL,
    net_rx_bps        BIGINT       NOT NULL DEFAULT 0,
    net_tx_bps        BIGINT       NOT NULL DEFAULT 0,
    load_avg_1m       NUMERIC(6,2) NOT NULL DEFAULT 0.00,
    recorded_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_node_metrics_node_time ON node_metrics_history(node_id, recorded_at DESC);

-- -----------------------------------------------------------------------------
-- 3. SERVICE & GAME SERVER TEMPLATES
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS service_templates (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug              VARCHAR(64)  NOT NULL UNIQUE,
    name              VARCHAR(128) NOT NULL,
    category          VARCHAR(32)  NOT NULL
                      CHECK (category IN ('game', 'linux_container', 'windows_workload', 'vm', 'custom')),
    description       TEXT,
    docker_image      VARCHAR(255),
    startup_command   TEXT         NOT NULL,
    install_script    TEXT,
    stop_command      VARCHAR(128) DEFAULT 'stop',
    health_check      JSONB        NOT NULL DEFAULT '{}'::jsonb,
    default_ports     JSONB        NOT NULL DEFAULT '[]'::jsonb,
    env_schema        JSONB        NOT NULL DEFAULT '[]'::jsonb,
    versions          JSONB        NOT NULL DEFAULT '[]'::jsonb,
    backup_paths      JSONB        NOT NULL DEFAULT '["."]'::jsonb,
    dependencies      JSONB        NOT NULL DEFAULT '[]'::jsonb,
    min_cpu_cores     NUMERIC(5,2) NOT NULL DEFAULT 1,
    min_ram_mb        INTEGER      NOT NULL DEFAULT 1024,
    min_disk_gb       INTEGER      NOT NULL DEFAULT 5,
    version_tag       VARCHAR(32)  NOT NULL DEFAULT '1.0.0',
    is_public         BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 4. SERVERS, CONTAINERS & VIRTUAL MACHINES
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS servers (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    external_id       VARCHAR(32)  NOT NULL UNIQUE,
    owner_id          UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    node_id           UUID         NOT NULL REFERENCES nodes(id) ON DELETE RESTRICT,
    template_id       UUID         REFERENCES service_templates(id) ON DELETE SET NULL,
    workload_type     VARCHAR(32)  NOT NULL
                      CHECK (workload_type IN ('game', 'linux_container', 'windows_workload', 'vm')),
    name              VARCHAR(128) NOT NULL,
    description       TEXT,
    container_id      VARCHAR(128),
    vm_domain_name    VARCHAR(128),
    docker_image      VARCHAR(255),
    startup_command   TEXT,
    env_vars          JSONB        NOT NULL DEFAULT '{}'::jsonb,
    status            VARCHAR(32)  NOT NULL DEFAULT 'installing'
                      CHECK (status IN ('installing', 'stopped', 'starting', 'running', 'stopping', 'restarting', 'suspended', 'crashed', 'migrating', 'error')),
    suspended_reason  TEXT,
    cpu_limit_pct     INTEGER      NOT NULL DEFAULT 100,
    ram_limit_mb      INTEGER      NOT NULL DEFAULT 2048,
    disk_quota_gb     INTEGER      NOT NULL DEFAULT 20,
    swap_limit_mb     INTEGER      NOT NULL DEFAULT 0,
    bandwidth_mbps    INTEGER      NOT NULL DEFAULT 0,
    io_weight         INTEGER      NOT NULL DEFAULT 500,
    primary_ip        INET,
    primary_port      INTEGER,
    allocations       JSONB        NOT NULL DEFAULT '[]'::jsonb,
    volume_path       TEXT,
    iso_image         TEXT,
    backup_limit      INTEGER      NOT NULL DEFAULT 3,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_servers_owner ON servers(owner_id);
CREATE INDEX IF NOT EXISTS idx_servers_node  ON servers(node_id);
CREATE INDEX IF NOT EXISTS idx_servers_status ON servers(status);

CREATE TABLE IF NOT EXISTS server_subusers (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id         UUID         NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permissions       JSONB        NOT NULL DEFAULT '[]'::jsonb,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE(server_id, user_id)
);

CREATE TABLE IF NOT EXISTS server_metrics_history (
    id                BIGSERIAL    PRIMARY KEY,
    server_id         UUID         NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    cpu_used_pct      NUMERIC(6,2) NOT NULL,
    ram_used_mb       BIGINT       NOT NULL,
    disk_used_mb      BIGINT       NOT NULL,
    net_rx_bytes      BIGINT       NOT NULL DEFAULT 0,
    net_tx_bytes      BIGINT       NOT NULL DEFAULT 0,
    recorded_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_server_metrics_time ON server_metrics_history(server_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS vm_snapshots (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id         UUID         NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name              VARCHAR(128) NOT NULL,
    description       TEXT,
    libvirt_snap_name VARCHAR(128) NOT NULL,
    size_mb           BIGINT       NOT NULL DEFAULT 0,
    status            VARCHAR(32)  NOT NULL DEFAULT 'ready',
    created_by        UUID         REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 5. BACKUPS & WORKLOAD MIGRATIONS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS backups (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id         UUID         NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    storage_id        UUID         REFERENCES storage_backends(id) ON DELETE SET NULL,
    name              VARCHAR(128) NOT NULL,
    backup_type       VARCHAR(16)  NOT NULL DEFAULT 'manual'
                      CHECK (backup_type IN ('manual', 'scheduled', 'pre_migration')),
    archive_path      TEXT         NOT NULL,
    size_bytes        BIGINT       NOT NULL DEFAULT 0,
    sha256_checksum   VARCHAR(64),
    is_verified       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_locked         BOOLEAN      NOT NULL DEFAULT FALSE,
    status            VARCHAR(32)  NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'in_progress', 'completed', 'failed', 'restoring', 'deleted')),
    retention_until   TIMESTAMPTZ,
    error_message     TEXT,
    created_by        UUID         REFERENCES users(id) ON DELETE SET NULL,
    completed_at      TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_backups_server ON backups(server_id);

CREATE TABLE IF NOT EXISTS backup_schedules (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id         UUID         NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name              VARCHAR(128) NOT NULL,
    cron_expression   VARCHAR(64)  NOT NULL,
    retention_count   INTEGER      NOT NULL DEFAULT 5,
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    last_run_at       TIMESTAMPTZ,
    next_run_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workload_migrations (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id         UUID         NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    source_node_id    UUID         NOT NULL REFERENCES nodes(id),
    target_node_id    UUID         NOT NULL REFERENCES nodes(id),
    initiated_by      UUID         REFERENCES users(id) ON DELETE SET NULL,
    status            VARCHAR(32)  NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'validating', 'snapshotting', 'transferring', 'switching', 'completed', 'rolling_back', 'rolled_back', 'failed')),
    validation_report JSONB        NOT NULL DEFAULT '{}'::jsonb,
    rollback_backup_id UUID        REFERENCES backups(id) ON DELETE SET NULL,
    error_message     TEXT,
    started_at        TIMESTAMPTZ,
    completed_at      TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 6. BILLING, PLANS, SUBSCRIPTIONS, INVOICES & COUPONS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hosting_plans (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug              VARCHAR(64)   NOT NULL UNIQUE,
    name              VARCHAR(128)  NOT NULL,
    workload_type     VARCHAR(32)   NOT NULL,
    description       TEXT,
    price_monthly     NUMERIC(12,2) NOT NULL,
    price_hourly      NUMERIC(12,4) NOT NULL,
    currency          CHAR(3)       NOT NULL DEFAULT 'USD',
    cpu_limit_pct     INTEGER       NOT NULL,
    ram_limit_mb      INTEGER       NOT NULL,
    disk_quota_gb     INTEGER       NOT NULL,
    bandwidth_mbps    INTEGER       NOT NULL DEFAULT 0,
    backup_limit      INTEGER       NOT NULL DEFAULT 3,
    is_active         BOOLEAN       NOT NULL DEFAULT TRUE,
    metadata          JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    plan_id           UUID         NOT NULL REFERENCES hosting_plans(id) ON DELETE RESTRICT,
    server_id         UUID         REFERENCES servers(id) ON DELETE SET NULL,
    billing_cycle     VARCHAR(16)  NOT NULL DEFAULT 'monthly'
                      CHECK (billing_cycle IN ('monthly', 'hourly')),
    status            VARCHAR(32)  NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'past_due', 'suspended', 'cancelled')),
    current_period_start TIMESTAMPTZ NOT NULL,
    current_period_end   TIMESTAMPTZ NOT NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS coupons (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code              VARCHAR(64)   NOT NULL UNIQUE,
    discount_type     VARCHAR(16)   NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
    discount_value    NUMERIC(12,2) NOT NULL,
    max_uses          INTEGER,
    used_count        INTEGER       NOT NULL DEFAULT 0,
    valid_until       TIMESTAMPTZ,
    is_active         BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_number    VARCHAR(64)   NOT NULL UNIQUE,
    user_id           UUID          NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    subscription_id   UUID          REFERENCES subscriptions(id) ON DELETE SET NULL,
    coupon_id         UUID          REFERENCES coupons(id) ON DELETE SET NULL,
    subtotal          NUMERIC(12,2) NOT NULL,
    discount_amount   NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    credit_applied    NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_due         NUMERIC(12,2) NOT NULL,
    currency          CHAR(3)       NOT NULL DEFAULT 'USD',
    status            VARCHAR(32)   NOT NULL DEFAULT 'unpaid'
                      CHECK (status IN ('draft', 'unpaid', 'paid', 'overdue', 'void', 'refunded')),
    payment_provider  VARCHAR(64),
    provider_ref      VARCHAR(255),
    line_items        JSONB         NOT NULL DEFAULT '[]'::jsonb,
    due_at            TIMESTAMPTZ   NOT NULL,
    paid_at           TIMESTAMPTZ,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 7. AUTOMATION ENGINE, WEBHOOKS, NOTIFICATIONS & AUDIT
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS automation_workflows (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name              VARCHAR(128) NOT NULL,
    description       TEXT,
    trigger_event     VARCHAR(64)  NOT NULL,
    conditions        JSONB        NOT NULL DEFAULT '[]'::jsonb,
    actions           JSONB        NOT NULL DEFAULT '[]'::jsonb,
    is_enabled        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by        UUID         REFERENCES users(id) ON DELETE SET NULL,
    last_triggered_at TIMESTAMPTZ,
    run_count         INTEGER      NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS automation_runs (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workflow_id       UUID         NOT NULL REFERENCES automation_workflows(id) ON DELETE CASCADE,
    trigger_payload   JSONB        NOT NULL,
    status            VARCHAR(32)  NOT NULL,
    action_results    JSONB        NOT NULL DEFAULT '[]'::jsonb,
    executed_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhooks (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name              VARCHAR(128) NOT NULL,
    url               TEXT         NOT NULL,
    events            JSONB        NOT NULL DEFAULT '[]'::jsonb,
    secret_enc        TEXT         NOT NULL,
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    last_status_code  INTEGER,
    last_delivery_at  TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         REFERENCES users(id) ON DELETE CASCADE,
    category          VARCHAR(32)  NOT NULL,
    severity          VARCHAR(16)  NOT NULL DEFAULT 'info'
                      CHECK (severity IN ('info', 'success', 'warning', 'critical')),
    title             VARCHAR(255) NOT NULL,
    message           TEXT         NOT NULL,
    metadata          JSONB        NOT NULL DEFAULT '{}'::jsonb,
    read_at           TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
    id                BIGSERIAL    PRIMARY KEY,
    actor_id          UUID         REFERENCES users(id) ON DELETE SET NULL,
    actor_email       VARCHAR(255),
    action            VARCHAR(128) NOT NULL,
    resource_type     VARCHAR(64)  NOT NULL,
    resource_id       VARCHAR(128),
    ip_address        INET,
    user_agent        TEXT,
    details           JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_time ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_id);

CREATE TABLE IF NOT EXISTS announcements (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title             VARCHAR(255) NOT NULL,
    body              TEXT         NOT NULL,
    severity          VARCHAR(16)  NOT NULL DEFAULT 'info',
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    starts_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    ends_at           TIMESTAMPTZ,
    created_by        UUID         REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
    key               VARCHAR(128) PRIMARY KEY,
    value             JSONB        NOT NULL,
    description       TEXT,
    updated_by        UUID         REFERENCES users(id) ON DELETE SET NULL,
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS background_jobs (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_type          VARCHAR(64)  NOT NULL,
    payload           JSONB        NOT NULL,
    status            VARCHAR(32)  NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    attempts          INTEGER      NOT NULL DEFAULT 0,
    max_attempts      INTEGER      NOT NULL DEFAULT 3,
    last_error        TEXT,
    run_after         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    started_at        TIMESTAMPTZ,
    completed_at      TIMESTAMPTZ,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
