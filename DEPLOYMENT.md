# SOLARIS — Deployment Guide (Vercel & Neon PostgreSQL)

> **Updated:** 2026-11-29 — Production Vercel Serverless & Neon Configuration

---

## 1. Architecture Overview

- **Frontend / Static Assets:** Served directly from Vercel's global Edge CDN via `public/static/` (CSS, JS, textures, Leaflet, Three.js).
- **Backend:** Flask application running as a Vercel Serverless Function via `api/index.py` (rewritten from `/(.*)`).
- **Production Database:** Neon PostgreSQL (or any cloud PostgreSQL) using SQLAlchemy 2 with serverless-optimized connection pooling.
- **Local Database:** SQLite in `instance/solaris.db` (auto-created on local run).

---

## 2. Vercel Configuration (`vercel.json`)

SOLARIS uses the modern Vercel Serverless specification without deprecated `builds`:

```json
{
  "version": 2,
  "headers": [
    {
      "source": "/static/(.*)",
      "headers": [
        {
          "key": "Cache-Control",
          "value": "public, max-age=31536000, immutable"
        }
      ]
    }
  ],
  "rewrites": [
    {
      "source": "/(.*)",
      "destination": "/api/index.py"
    }
  ]
}
```

---

## 3. Required Vercel Environment Variables

In **Vercel Dashboard → Project Settings → Environment Variables**, add the following:

| Variable | Description | Example / How to generate |
|---|---|---|
| `SOLARIS_DATABASE_URI` | Neon PostgreSQL connection string | `postgresql://neondb_owner:password@ep-xyz-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require` |
| `SOLARIS_SECRET_KEY` | Flask session cookie encryption | `python -c "import secrets; print(secrets.token_hex(32))"` |
| `SOLARIS_ADMIN_TOKEN` | Token to authorize `/api/predictions/train` | `python -c "import secrets; print(secrets.token_hex(32))"` |
| `NASA_API_KEY` | Your personal NASA API key (optional) | `DEMO_KEY` or personal key from https://api.nasa.gov/ |
| `PRODUCTION` | Production environment flag | `1` |

> **Neon Connection Note:** If your Neon connection string starts with `postgres://`, SOLARIS automatically normalizes it to `postgresql://`. If `sslmode=require` is not present, SOLARIS automatically adds it.

---

## 4. Step-by-Step Vercel Deployment

### Step 1: Push Changes to GitHub
From your terminal in the SOLARIS directory:
```bash
git add -A
git commit -m "fix(vercel): modern serverless entrypoint, public static assets, and Neon Postgres support"
git push origin main
```

### Step 2: Configure Neon PostgreSQL
1. Create a database on [Neon](https://neon.tech/) (free tier is sufficient).
2. Copy the Connection String (pooled connection recommended: `postgresql://user:pass@ep-xyz-pooler...`).
3. Add `SOLARIS_DATABASE_URI` to Vercel Environment Variables.

### Step 3: Trigger Deployment
1. Go to your [Vercel Dashboard](https://vercel.com).
2. Select your `solaris` project.
3. If connected to GitHub, the push in Step 1 triggers an automatic build.
4. Or trigger a manual redeployment under the **Deployments** tab $\rightarrow$ click the three dots on the latest deployment $\rightarrow$ **Redeploy**.

---

## 5. Post-Deployment Verification

Check these URLs on your deployed Vercel domain:

1. **Dashboard:** `https://your-domain.vercel.app/`
2. **API Health:** `https://your-domain.vercel.app/api/health`
   Expected response:
   ```json
   {
     "service": "SOLARIS",
     "status": "CONNECTED",
     "sources": {
       "backend": {"status": "CONNECTED"},
       "database": {"status": "CONNECTED"}
     }
   }
   ```
3. **Static Assets:** `https://your-domain.vercel.app/static/css/dashboard.css` (should return 200 directly from Vercel Edge).
4. **ISS Tracker:** `https://your-domain.vercel.app/iss-tracker`
5. **Solar System 3D:** `https://your-domain.vercel.app/solar-system`
6. **Predictions:** `https://your-domain.vercel.app/predictions`
