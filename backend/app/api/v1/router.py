"""API v1 router aggregation."""

from fastapi import APIRouter

from app.api.v1.assessments import router as assessments_router
from app.api.v1.health import router as health_router
from app.api.v1.ingestion import router as ingestion_router
from app.api.v1.orchestration import router as orchestration_router
from app.api.v1.water_distribution import router as water_distribution_router

api_v1_router = APIRouter()
api_v1_router.include_router(health_router)
api_v1_router.include_router(ingestion_router)
api_v1_router.include_router(assessments_router)
api_v1_router.include_router(orchestration_router)
api_v1_router.include_router(water_distribution_router)

