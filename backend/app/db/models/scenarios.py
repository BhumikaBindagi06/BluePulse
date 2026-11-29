"""Scenario ORM model."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, Boolean, Integer, String, Text, UniqueConstraint
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.models.base import UTCDateTime, utc_now
from app.db.session import Base

if TYPE_CHECKING:
    from app.db.models.assessment import DiagnosisResultRecord, EvidenceRecord
    from app.db.models.telemetry import DetectedEvent, MonitoringReading


class Scenario(Base):
    """Simulation or operational scenario scoped by (domain, name)."""

    __tablename__ = "scenarios"
    __table_args__ = (UniqueConstraint("domain", "name", name="uq_scenarios_domain_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    domain: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_baseline: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    source_module: Mapped[str] = mapped_column(String(64), default="integration", nullable=False)
    model_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        MutableDict.as_mutable(JSON), default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, nullable=False)

    readings: Mapped[list[MonitoringReading]] = relationship(back_populates="scenario")
    events: Mapped[list[DetectedEvent]] = relationship(back_populates="scenario")
    evidence_records: Mapped[list[EvidenceRecord]] = relationship(back_populates="scenario")
    diagnoses: Mapped[list[DiagnosisResultRecord]] = relationship(back_populates="scenario")
