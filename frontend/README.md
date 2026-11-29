# BluePulse Frontend Dashboard (Stage 1)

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

---

## 3. Production Build Check

```powershell
cd frontend
npm run build
```
