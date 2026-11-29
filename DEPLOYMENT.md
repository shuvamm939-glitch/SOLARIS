# SOLARIS — Deployment Guide

> **Most recently updated:** 2026-11-29

---

## 1. Prerequisites

| Requirement | Minimum version |
|---|---|
| Python | 3.11+ |
| Git | Any recent |
| PostgreSQL (production) | 14+ |
| A free [Vercel](https://vercel.com) account | — |

---

## 2. Local Development Setup

### Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/SOLARIS.git
cd SOLARIS
```

### Create and activate a virtual environment

```powershell
# Windows (PowerShell)
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

```bash
# macOS / Linux
python3.11 -m venv .venv
source .venv/bin/activate
```

### Install dependencies

```bash
pip install -r requirements.txt
```

### Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in:

```env
# Generate a strong secret:
#   python -c "import secrets; print(secrets.token_hex(32))"
SOLARIS_SECRET_KEY=your-local-secret-here

# Leave blank for local SQLite (default)
# SOLARIS_DATABASE_URI=

NASA_API_KEY=DEMO_KEY   # or your personal key from https://api.nasa.gov/

# Generate an admin token to enable model training:
#   python -c "import secrets; print(secrets.token_hex(32))"
SOLARIS_ADMIN_TOKEN=your-admin-token-here

FLASK_RUN_HOST=127.0.0.1
FLASK_RUN_PORT=5050
```

### Run locally

```powershell
# Windows (PowerShell)
.\.venv\Scripts\python.exe -m flask --app app run --debug --host 127.0.0.1 --port 5050
```

Open: **http://127.0.0.1:5050/**

The SQLite database is created automatically in the `instance/` directory.

---

## 3. PostgreSQL Setup (Production)

SOLARIS uses SQLite locally and PostgreSQL in production.

### Create the database

```sql
CREATE DATABASE solaris;
CREATE USER solaris_user WITH PASSWORD 'strong-password-here';
GRANT ALL PRIVILEGES ON DATABASE solaris TO solaris_user;
```

### Run the initial migration

SOLARIS uses SQLAlchemy's `create_all()` for initial table creation. Run this once against your production database:

```bash
SOLARIS_DATABASE_URI="postgresql://solaris_user:password@host:5432/solaris" \
SOLARIS_SECRET_KEY="your-production-secret" \
python - <<'EOF'
from app import create_app
from database.db import db
app = create_app()
with app.app_context():
    db.create_all()
    print("Tables created successfully.")
EOF
```

> **Important:** After the initial setup, use proper migration tooling (e.g., Alembic) if you change the schema. Never automatically drop existing tables.

### Connection string format

```env
# Standard PostgreSQL
SOLARIS_DATABASE_URI=postgresql://user:password@host:5432/dbname

# Vercel Postgres / Neon (they use postgres:// — SOLARIS normalises this automatically)
SOLARIS_DATABASE_URI=postgres://user:password@host:5432/dbname
```

---

## 4. Vercel Deployment

### Step 1 — Push to GitHub

Ensure your repository is on GitHub and the following are **not** committed:
- `.env`
- `instance/` (database files)
- `.venv/`

### Step 2 — Import to Vercel

1. Go to **https://vercel.com/new**
2. Select **Import Git Repository** and choose your SOLARIS repository.
3. Set the following:
   - **Framework Preset:** Other (or Flask)
   - **Root Directory:** `./`
   - **Build Command:** *(leave blank — Vercel uses `vercel.json`)*
   - **Output Directory:** *(leave blank)*

### Step 3 — Configure Environment Variables in Vercel

In **Project Settings → Environment Variables**, add:

| Variable | Value |
|---|---|
| `SOLARIS_SECRET_KEY` | Generate: `python -c "import secrets; print(secrets.token_hex(32))"` |
| `SOLARIS_DATABASE_URI` | Your PostgreSQL / Neon connection string |
| `NASA_API_KEY` | Your personal NASA API key (or `DEMO_KEY`) |
| `SOLARIS_ADMIN_TOKEN` | Generate: `python -c "import secrets; print(secrets.token_hex(32))"` |
| `PRODUCTION` | `1` |

> **Never** paste these values into `vercel.json` or any source file.

### Step 4 — Deploy

Click **Deploy**. Vercel will install dependencies from `requirements.txt` and serve `app.py`.

### Step 5 — Post-deployment checks

After deployment, verify these URLs work:

- `https://your-project.vercel.app/`
- `https://your-project.vercel.app/api/health`
- `https://your-project.vercel.app/iss-tracker`
- `https://your-project.vercel.app/solar-activity`
- `https://your-project.vercel.app/api/iss/elements`

---

## 5. Triggering Model Training in Production

The `/api/predictions/train` endpoint is protected by the admin token.

```bash
curl -X POST https://your-project.vercel.app/api/predictions/train \
     -H "X-Admin-Token: your-admin-token-here"
```

> **Note:** Vercel serverless functions have a maximum execution time (default 10s, up to 60s on Pro). The Kp training job runs in a background thread and may not complete before the function times out. Train the model locally and commit the resulting `instance/kp_model.json` file, **or** run training on a standard server.

---

## 6. Troubleshooting

| Problem | Solution |
|---|---|
| `RuntimeError: SOLARIS_SECRET_KEY must be set in production` | Add `SOLARIS_SECRET_KEY` to Vercel environment variables |
| `sqlalchemy.exc.OperationalError` on startup | Check `SOLARIS_DATABASE_URI` format; ensure PostgreSQL is reachable |
| 404 on all routes | Confirm `vercel.json` routes catch-all is in place |
| `psycopg2` install fails | Use `psycopg2-binary` (already in `requirements.txt`) |
| Static assets return 404 | Confirm `vercel.json` has the `/static/(.*)` route |
| Training endpoint returns 403 | Set `SOLARIS_ADMIN_TOKEN` in Vercel env vars and pass it as `X-Admin-Token` |
