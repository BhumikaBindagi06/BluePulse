# BluePulse

Member 2's water-quality module is in [water_quality_module](water_quality_module/README.md).
It is a standalone WNTR/EPANET simulation package with a CLI, output schemas,
tests, and an optional FastAPI router for Member 4.

## Run Locally

### 1. Create a virtual environment and install packages

```bash
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -e ./contracts
pip install -e "./backend[dev]"
```

### 2. Configure environment variables

Copy `.env.example` to `.env` in `backend/` (or the repo root if running from there):

```bash
cp .env.example backend/.env
```

SQLite (`sqlite:///./bluepulse.db`) is used by default. To use PostgreSQL, set `DATABASE_URL` in `.env` (e.g., `postgresql+psycopg://user:password@localhost:5432/bluepulse`).

### 3. Start the FastAPI server

Run from the repository root (`BluePulse/`) so both `backend/app` and `sewer_module` resolve cleanly:

```bash
uvicorn app.main:app --app-dir backend --reload
```

Verify the health endpoints at `http://127.0.0.1:8000/api/v1/health` and `http://127.0.0.1:8000/api/v1/sewer/health`.

Interactive Swagger UI documentation is available at `http://127.0.0.1:8000/docs`.

### 4. Run tests and linting

```bash
ruff check contracts backend
cd backend && pytest
```

## Shared Database & Data Ingestion API

### Database Models (`backend/app/db/models/`)

- `Scenario` (`scenarios`): Simulation or operational scenarios uniquely keyed by `(domain, name)`.
- `MonitoringReading` (`monitoring_readings`): Multi-domain time-series readings (`sewer`, `water_distribution`, `water_quality`, `integrated`) with UTC timestamps, traceability metadata, and JSON `metrics`.
- `DetectedEvent` (`detected_events`): Anomalies, fault events, and risk alerts linked to multiple readings (`event_readings`) and evidence records (`event_evidence`).
- `EvidenceRecord` (`evidence_records`), `DiagnosisResultRecord` (`diagnosis_results`), and `ImpactAssessmentRecord` (`impact_assessments`): Persisted assessment pipeline entities aligned with `bluepulse_contracts`.

### Ingestion Endpoints (`/api/v1/ingestion`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `POST` | `/api/v1/ingestion/scenarios` | Create or update a scenario keyed by `(domain, name)` |
| `POST` | `/api/v1/ingestion/readings` | Idempotently ingest a monitoring reading (`409` on conflicting `idempotency_key`) |
| `POST` | `/api/v1/ingestion/events` | Idempotently ingest a detected event linked to `reading_ids` / `evidence_ids` |
| `GET` | `/api/v1/ingestion/readings` | Query stored readings with domain, scenario, asset, time-range, and pagination filters |
| `GET` | `/api/v1/ingestion/events` | Query stored events with domain, scenario, asset, type, severity, status, and pagination filters |
