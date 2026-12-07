# BluePulse Frontend Dashboard

React + Vite + TypeScript dashboard for the BluePulse municipal water monitoring and digital twin prototype.

## Prerequisites

- **Python 3.11+** with the project `.venv` configured
- **Node.js 20+** and **npm 10+**

---

## 1. Start the FastAPI Backend

From the repository root (`BluePulse/`):

```powershell
.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

The backend exposes:
- Health check: `http://127.0.0.1:8000/api/v1/health`
- Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`
- CORS is pre-configured for `http://localhost:5173` and `http://127.0.0.1:5173`.

---

## 2. Start the React Frontend

In a second terminal, from `BluePulse/frontend/`:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

### Environment Configuration

Copy `.env.example` to `.env` in `frontend/` if you want to customize the backend URL:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000
```

If `VITE_API_BASE_URL` is omitted, the frontend defaults to `http://127.0.0.1:8000`.

## Water distribution digital twin

The Water Distribution dashboard is available from the existing sidebar. Its Three.js city scene shows four designed districts and provides camera orbit/zoom, district selection, hydraulic layers, and asset/sensor inspection. City geometry is illustrative rather than GIS. District topology, demands, pipes, pumps, valves, and virtual sensors map to the synthetic WNTR network; no real coordinates or DMA boundaries are inferred.

Choose **Run WNTR simulation** to execute a 24-hour baseline or configured fault using the existing WNTR/EPANET solver and virtual-sensor pipeline. The selected fault is applied to a fresh copy of the model, and comparisons are calculated against a solver-run baseline. Solver outputs, warnings, sensor quality, model provenance, and comparison values are returned directly; the frontend does not generate hydraulic values. The simulation endpoints are `GET /api/v1/water-distribution/network` and `POST /api/v1/water-distribution/simulations`.

**Bundled simulation outputs** provide an offline replay path with the same model version. **Ingested backend records** remain a separate mode backed by `GET /api/v1/ingestion/readings` and `GET /api/v1/ingestion/events`; missing or invalid persisted data does not silently fall back to bundled values. Baseline/fault ingestion comparisons remain aligned by timestamp, asset, metric, and unit.

The default network, demand curves, faults, sensors, and city are synthetic examples, not live municipal telemetry or calibrated field data. Pipe material, real coordinates, and DMA boundaries remain unavailable and are not invented.

---

## 3. Production Build Check

```powershell
cd frontend
npm run build
```
