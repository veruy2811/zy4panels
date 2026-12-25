# ZY4 Nexus — Security Architecture

- **Password Hashing:** Argon2id (`memoryCost=65536`, `timeCost=3`, `parallelism=4`) enforced in production; no plaintext or weak hashes.
- **Node Agent Authentication:** Every request between the central API and Node Agent is signed with HMAC-SHA256 using timestamp replay protection (5-minute max skew) and constant-time comparison (`crypto.timingSafeEqual`).
- **Secrets at Rest:** AES-256-GCM authenticated encryption helper for TOTP secrets, webhook secrets, and remote storage credentials.
- **Two-Factor Authentication:** RFC 6238 TOTP generator/verifier with constant-time checking.
- **Container & Host Isolation:** Hardened Docker container specs drop all Linux capabilities (`CapDrop: ['ALL']`), enforce `no-new-privileges:true`, set `PidsLimit`, memory/CPU quotas, and non-root container UID (`1000:1000`).
- **Path Traversal Defense:** All file manager operations resolve paths strictly via `resolveSafePath()` and reject null bytes or escapes outside the server volume root.
- **Command Execution Safety:** KVM/libvirt uses `execFile('virsh', [...])` without shell interpolation and validates all identifiers via allowlist regex.
- **HTTP Security Headers:** `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS (Nginx), and CSP.
- **Rate Limiting:** Sliding-window API limiter plus stricter limits on `/api/v1/auth/*`.
