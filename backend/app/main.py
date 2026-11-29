"""FastAPI application entrypoint."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sewer_module.api import router as sewer_router

from app.api.v1.router import api_v1_router
from app.core.config import get_settings
from app.db.session import init_db


def create_app(*, init_db_on_startup: bool = True) -> FastAPI:
    """Build and configure the FastAPI application."""
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if init_db_on_startup:
            init_db()
        yield

    app = FastAPI(
        title=settings.app_name,
        debug=settings.debug,
        lifespan=lifespan,
    )
    app.include_router(api_v1_router, prefix=settings.api_v1_prefix)
    app.include_router(sewer_router)
    return app


app = create_app()

