# SOLARIS — Security Guide

> **Most recently updated:** 2026-11-29

---

## 1. Environment Variables and Secrets

All sensitive values are stored in environment variables. **Never hardcode credentials in source files.**

| Variable | Purpose | Required in Production |
|---|---|---|
| `SOLARIS_SECRET_KEY` | Flask session signing key | ✅ Yes |
| `SOLARIS_DATABASE_URI` | PostgreSQL connection string | ✅ Yes |
| `NASA_API_KEY` | NASA API access | Optional (defaults to `DEMO_KEY`) |
| `SOLARIS_ADMIN_TOKEN` | Protects `/api/predictions/train` | Recommended |

### Generating secrets

```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

Run this twice — once for `SOLARIS_SECRET_KEY` and once for `SOLARIS_ADMIN_TOKEN`.

---

## 2. ⚠️ NASA API Key Exposure in Git History

**A real NASA API key was committed to `.env.example` in an earlier version of this repository.**

### Immediate action required

1. **Revoke the key:**
   - Go to https://api.nasa.gov/
   - Sign in and revoke the key `7DKkJTWPqNgBwrjzJDKWnjjzTtJ9tm9DfhbjwTF7` immediately.
   - Generate a new key.

2. **Clean Git history:**

   The key exists in Git history even after deleting the file. Use one of:

   **Option A — `git filter-repo` (recommended):**
   ```bash
   pip install git-filter-repo
   git filter-repo --replace-text <(echo '7DKkJTWPqNgBwrjzJDKWnjjzTtJ9tm9DfhbjwTF7==>REMOVED_API_KEY')
   git push --force --all
   git push --force --tags
   ```

   **Option B — BFG Repo Cleaner:**
   ```bash
   echo '7DKkJTWPqNgBwrjzJDKWnjjzTtJ9tm9DfhbjwTF7' > secrets.txt
   java -jar bfg.jar --replace-text secrets.txt
   git reflog expire --expire=now --all
   git gc --prune=now --aggressive
   git push --force --all
   ```

3. **Notify collaborators** to re-clone the repository after force-push.

---

## 3. Flask Security Configuration

SOLARIS applies the following Flask security settings in production:

| Setting | Value | Purpose |
|---|---|---|
| `SESSION_COOKIE_HTTPONLY` | `True` | Prevents JavaScript from reading the session cookie |
| `SESSION_COOKIE_SAMESITE` | `Lax` | Mitigates CSRF attacks |
| `SESSION_COOKIE_SECURE` | `True` (production) | Forces cookies over HTTPS only |
| `PROPAGATE_EXCEPTIONS` | `False` | Prevents stack traces from reaching public users |
| `DEBUG` | `False` (production) | Disables debug mode in production |

---

## 4. Admin Endpoint Protection

The `/api/predictions/train` endpoint triggers expensive ML training and is protected by an admin token.

- The token is compared using `hmac.compare_digest()` to prevent timing attacks.
- The token is **never** exposed to frontend JavaScript.
- If `SOLARIS_ADMIN_TOKEN` is empty, the endpoint returns `403 FORBIDDEN` with a helpful message.

To call the endpoint:

```bash
curl -X POST https://your-app.vercel.app/api/predictions/train \
     -H "X-Admin-Token: your-admin-token"
# or
curl -X POST https://your-app.vercel.app/api/predictions/train \
     -H "Authorization: Bearer your-admin-token"
```

---

## 5. Database Security

- PostgreSQL credentials are stored only in environment variables.
- Local development uses SQLite in the `instance/` directory (excluded from Git via `.gitignore`).
- The `instance/` directory is in `.gitignore` — never commit database files.
- Connection pooling (`pool_pre_ping=True`) ensures stale connections are detected before use.

---

## 6. Input Validation

| Endpoint | Validation applied |
|---|---|
| `/api/iss/passes` | Latitude in [-90, 90]; longitude in [-180, 180]; altitude in [-500, 10000] |
| `/api/iss/trajectory` | Past/future clamped to [5, 180] min; step clamped to [15, 300] s |
| `/api/history/<product>` | Product validated against an explicit allowlist; hours clamped |
| `/api/predictions/train` | Admin token required |

---

## 7. Git Security Checklist

Before every commit, verify:

```bash
git status
# Confirm .env is NOT listed
# Confirm instance/ is NOT listed
```

`.gitignore` already excludes:
- `.env` and `.env.*` (but not `.env.example`)
- `instance/`
- `.venv/`
- `__pycache__/`
- `.vercel/`

---

## 8. Production Recommendations

- [ ] Rotate all secrets after initial deployment.
- [ ] Use Vercel environment variables — not `vercel.json` — for all secrets.
- [ ] Enable Vercel's DDoS protection (included in all plans).
- [ ] Set up database backups for PostgreSQL.
- [ ] Monitor NASA API usage to avoid hitting rate limits.
- [ ] Review this document after any major dependency upgrade.
