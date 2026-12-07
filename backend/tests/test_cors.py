"""Tests for FastAPI CORS configuration and preflight handling."""

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import app, create_app


def test_cors_preflight_allows_localhost_5173() -> None:
    """Preflight OPTIONS from http://localhost:5173 returns expected CORS headers."""
    client = TestClient(app)
    response = client.options(
        "/api/v1/orchestration/workflows/run",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert "POST" in response.headers["access-control-allow-methods"]
    assert "content-type" in response.headers["access-control-allow-headers"].lower()
    assert response.headers.get("access-control-allow-credentials") != "true"


def test_cors_preflight_allows_127_0_0_1_5173() -> None:
    """Preflight OPTIONS from http://127.0.0.1:5173 returns expected CORS headers."""
    client = TestClient(app)
    response = client.options(
        "/api/v1/health",
        headers={
            "Origin": "http://127.0.0.1:5173",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:5173"


def test_cors_preflight_blocks_disallowed_origin() -> None:
    """Preflight OPTIONS from an untrusted origin is rejected."""
    client = TestClient(app)
    response = client.options(
        "/api/v1/health",
        headers={
            "Origin": "https://untrusted.example.com",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


def test_cors_get_request_includes_allow_origin() -> None:
    """Standard GET requests from allowed origins include Access-Control-Allow-Origin."""
    client = TestClient(app)
    response = client.get(
        "/api/v1/health",
        headers={"Origin": "http://localhost:5173"},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_create_app_supports_custom_cors_origins(tmp_path: Path) -> None:
    """create_app accepts custom cors_allowed_origins for production/test overrides."""
    cp_db = tmp_path / "checkpoints.db"
    custom_app = create_app(
        init_db_on_startup=False,
        checkpointer_database_url=f"sqlite:///{cp_db}",
        cors_allowed_origins=["https://dashboard.bluepulse.local"],
    )
    with TestClient(custom_app) as client:
        allowed = client.options(
            "/api/v1/health",
            headers={
                "Origin": "https://dashboard.bluepulse.local",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert allowed.status_code == 200
        assert (
            allowed.headers["access-control-allow-origin"]
            == "https://dashboard.bluepulse.local"
        )

        disallowed = client.options(
            "/api/v1/health",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert disallowed.status_code == 400
        assert "access-control-allow-origin" not in disallowed.headers


def test_settings_reads_cors_allowed_origins_from_env(tmp_path: Path) -> None:
    """Settings loads CORS_ALLOWED_ORIGINS JSON list from .env."""
    env_file = tmp_path / ".env"
    env_file.write_text(
        'CORS_ALLOWED_ORIGINS=["https://app.bluepulse.example"]\n',
        encoding="utf-8",
    )
    settings = Settings(_env_file=env_file)
    assert settings.cors_allowed_origins == ["https://app.bluepulse.example"]
