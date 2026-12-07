"""FastAPI application entrypoint."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sewer_module.api import router as sewer_router
from sqlalchemy.orm import Session, sessionmaker
from water_quality_module.api import router as quality_router

from app.api.v1.router import api_v1_router
from app.core.config import get_settings
from app.db.session import init_db
from app.orchestration import open_checkpointer


def create_app(
    *,
    init_db_on_startup: bool = True,
    checkpointer_database_url: str | None = None,
    session_factory: sessionmaker[Session] | None = None,
    cors_allowed_origins: list[str] | None = None,
) -> FastAPI:
    """Build and configure the FastAPI application."""
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI) -> AsyncIterator[None]:
        if init_db_on_startup:
            init_db()
        with open_checkpointer(database_url=checkpointer_database_url) as checkpointer:
            app_instance.state.checkpointer = checkpointer
            app_instance.state.session_factory = session_factory
            yield
            app_instance.state.checkpointer = None
            app_instance.state.session_factory = None

    app = FastAPI(
        title=settings.app_name,
        debug=settings.debug,
        lifespan=lifespan,
    )
    allowed_origins = (
        cors_allowed_origins
        if cors_allowed_origins is not None
        else settings.cors_allowed_origins
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=settings.cors_allow_credentials,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "Accept"],
    )
    app.include_router(api_v1_router, prefix=settings.api_v1_prefix)
    app.include_router(sewer_router)
    app.include_router(quality_router)
    return app


app = create_app()

