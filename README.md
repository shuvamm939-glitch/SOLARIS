# SOLARIS 
### Space Weather Intelligence Platform

SOLARIS is a Flask-based space weather dashboard that brings solar activity, planetary visualisation and space weather data together in one place.

It uses data from NASA and NOAA to monitor solar activity, track space weather events and display important measurements through an interactive dashboard. It also includes a 3D solar system built with Three.js and an experimental machine learning model for Kp index prediction.

The idea is simple: make space weather easier to explore and understand.

## What's inside?

- **Live Space Weather Data** — Monitor X-ray flux, proton flux, electron flux, solar wind and geomagnetic conditions using NOAA data.
- **NASA Event Tracking** — Explore solar flares, CMEs, geomagnetic storms and other events through NASA DONKI.
- **3D Solar System** — Explore a textured solar system with moving planets, orbital paths, camera controls and mouse interaction.
- **Solar Observation** — View official Solar Dynamics Observatory imagery.
- **Analytics** — Explore historical measurements through interactive charts.
- **Aurora Forecast** — Visualise aurora activity using NOAA forecast data.
- **Space Weather Alerts** — Browse alerts and significant solar events.
- **ML Predictions** — Experiment with predicting Kp index values using a machine learning model.

## Tech Stack

| Technology | Usage |
|---|---|
| Python | Main programming language |
| Flask | Backend and API handling |
| HTML & CSS | Frontend structure and design |
| JavaScript | Frontend interactions |
| Three.js | 3D solar system |
| Chart.js | Data visualisation |
| Pandas & NumPy | Data processing |
| Scikit-learn | Machine learning |
| SQLAlchemy | Database management |
| SQLite | Local database |

## Getting Started

SOLARIS currently runs locally using Flask.

### Requirements

- Python 3.14
- VS Code (recommended)
- Internet connection for external data
- NASA API key (optional, but recommended)

### Installation

Clone the repository:

```bash
git clone YOUR_REPOSITORY_URL
cd SOLARIS
```

Create a virtual environment:

```powershell
py -3.14 -m venv .venv
```

Install the dependencies:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Create your environment file:

```powershell
Copy-Item .env.example .env
```

You can add your personal NASA API key to `.env`:

```env
NASA_API_KEY=your_api_key_here
```

A shared NASA DEMO_KEY is configured by default. Using your own key gives you higher API limits.

Keep your `.env` file private. Never push API keys to GitHub.

### Run the application

```powershell
.\.venv\Scripts\python.exe -m flask --app app run --debug --host 127.0.0.1 --port 5050
```

Open the dashboard:

http://127.0.0.1:5050/

The SQLite database is created automatically inside the `instance/` directory.

### Windows compatibility note

On some Windows installations, application control may block SQLAlchemy's prebuilt C-extension DLL.

If you encounter that issue, try installing its pure Python build:

```powershell
$env:DISABLE_SQLALCHEMY_CEXT = "1"
.\.venv\Scripts\python.exe -m pip install --no-binary=SQLAlchemy -r requirements.txt
```

## Data Sources

SOLARIS uses publicly available scientific data from:

- [NASA DONKI](https://ccmc.gsfc.nasa.gov/DONKI/guide/) — Solar flares, CMEs and other space weather events.
- [NOAA SWPC](https://services.swpc.noaa.gov/) — Solar wind, particle flux, geomagnetic indices and alerts.
- [NASA Solar Dynamics Observatory](https://sdo.gsfc.nasa.gov/) — Solar observation imagery.
- [GFZ Potsdam](https://www.gfz.de/) — Historical Kp index data used for model training.

Data is retrieved through the Flask backend and displayed on the dashboard.

### Data handling

Not every measurement is available all the time. SOLARIS handles this using separate source statuses:

- `CONNECTED`
- `DELAYED`
- `CACHED`
- `UNAVAILABLE`
- `ERROR`

Measurements include their source and timestamps wherever available.

If a source does not provide a value, the dashboard displays it as unavailable instead of filling it with made-up data.

## Machine Learning

SOLARIS includes an experimental Kp index prediction model.

The model uses historical Kp observations from GFZ Potsdam and a Ridge autoregression approach based on previous Kp intervals and UTC time features.

To train the model, open the Predictions page and select **Train & activate Kp model**.

Alternatively, run:

```powershell
.\.venv\Scripts\python.exe -m backend.train_kp_model
```

The training pipeline:
- Downloads historical Kp observations.
- Prepares the dataset.
- Uses chronological training and testing.
- Compares the model against a persistence baseline.
- Activates the model only if it passes the validation requirement.

The model is experimental and is not a replacement for official NOAA forecasts.

Dataset reference: Matzka et al. (2021), [DOI: 10.1029/2020SW002641](https://doi.org/10.1029/2020SW002641).

## API Routes

Some of the main backend endpoints:

| Route | Purpose |
|---|---|
| `/api/health` | Application health |
| `/api/dashboard` | Dashboard data |
| `/api/xray` | X-ray flux |
| `/api/proton` | Proton flux |
| `/api/electron` | Electron flux |
| `/api/solar-wind` | Solar wind measurements |
| `/api/kp-index` | Kp index |
| `/api/imf` | Interplanetary magnetic field |
| `/api/geomagnetic` | Geomagnetic measurements |
| `/api/aurora` | Aurora forecast |
| `/api/alerts` | Space weather alerts |
| `/api/events` | Solar events |
| `/api/cme` | CME information |
| `/api/predictions` | ML predictions |

## Project Structure

```text
SOLARIS/
│
├── app.py
├── config.py
├── requirements.txt
├── .env.example
│
├── backend/
│   ├── nasa_api.py
│   ├── noaa_api.py
│   ├── data_processor.py
│   ├── cache_manager.py
│   └── alert_engine.py
│
├── routes/
├── database/
├── ml/
├── templates/
├── static/
│   ├── css/
│   ├── js/
│   ├── assets/
│   └── vendor/
│
├── tests/
└── instance/
```

## Testing

Run the test suite using:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## A Note About the 3D Solar System

The solar system in SOLARIS is designed for visual exploration and education.

Planet sizes and orbital distances are compressed to fit the dashboard. The animation is not a live astronomical simulation, and the planetary textures are not live solar observations.

Actual solar measurements and event records are retrieved separately from NASA and NOAA.

## Credits & Licenses

- NASA and NOAA for publicly available space weather data.
- GFZ Potsdam for historical Kp index data.
- Solar System Scope for planetary textures ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- Three.js and Chart.js for visualisation tools.

Planet textures are stored locally in `static/assets/textures/`.

## Development

SOLARIS is an ongoing project. There is room to improve its visualisation, prediction models, data analysis and overall monitoring capabilities.

Built with Python, JavaScript and a lot of curiosity about space.

---

**SOLARIS — Exploring the space weather around us.** 

## ISS Tracker Enhancements

- Added a **primary 24/7 Earth downlink** (`iss-earth-247`) sourced from YouTube‑nocookie (`https://www.youtube.com/watch?v=4QJEibrt9B8`). This feed is now the default camera on the ISS Tracker page.
- Integrated a **secondary 4K ESA Columbus view** (`sen-iss-4k`) and retained the **NASA ISS HD** feed.
- Replaced YouTube UI with a native SOLARIS HUD showing `LIVE`, `EARTH 24/7`, and `AUDIO MUTED` tags.
- Implemented clean Play/Pause/Mute controls with zero JavaScript console errors.
- Updated assets (CSS/JS) with versioned cache‑busting (`?v=iss‑v4`).
- Added comprehensive unit tests covering the new camera endpoints.

These changes provide a seamless, Apple‑inspired visual experience while preserving all existing SOLARIS functionality.

---

## Production Deployment (Vercel & Neon PostgreSQL)

### 1. Environment Variables in Vercel
In **Vercel Dashboard → Project Settings → Environment Variables**, add the following:

| Variable | Description | Example / How to generate |
|---|---|---|
| `SOLARIS_DATABASE_URI` | Neon PostgreSQL connection string | `postgresql://user:pass@ep-xyz-pooler...neon.tech/neondb?sslmode=require` |
| `SOLARIS_SECRET_KEY` | Flask session cookie encryption | `python -c "import secrets; print(secrets.token_hex(32))"` |
| `SOLARIS_ADMIN_TOKEN` | Token to authorize `/api/predictions/train` | `python -c "import secrets; print(secrets.token_hex(32))"` |
| `NASA_API_KEY` | NASA API key (optional) | `DEMO_KEY` or personal key from https://api.nasa.gov/ |
| `PRODUCTION` | Production environment flag | `1` |

### 2. Dual Database Architecture
- **Production (Vercel):** Connects to Neon PostgreSQL using `SOLARIS_DATABASE_URI` with serverless connection pooling (`psycopg` v3 & `pg8000`).
- **Local Development:** Uses local SQLite (`instance/solaris.db`) automatically without requiring a PostgreSQL server.

### 3. Verification Endpoints
1. **Dashboard:** `https://your-domain.vercel.app/`
2. **Health Check:** `https://your-domain.vercel.app/api/health`
3. **ISS Tracker:** `https://your-domain.vercel.app/iss-tracker`
4. **Static Assets:** `https://your-domain.vercel.app/static/css/dashboard.css`
