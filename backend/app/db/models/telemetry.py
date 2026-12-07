"""Telemetry readings, detected events, and many-to-many link tables."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    JSON,
    Column,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
)
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.models.base import UTCDateTime, utc_now
from app.db.session import Base

if TYPE_CHECKING:
    from app.db.models.assessment import EvidenceRecord
    from app.db.models.scenarios import Scenario


event_readings = Table(
    "event_readings",
    Base.metadata,
    Column("event_id", ForeignKey("detected_events.id", ondelete="CASCADE"), primary_key=True),
    Column(
        "reading_id", ForeignKey("monitoring_readings.id", ondelete="CASCADE"), primary_key=True
    ),
)

event_evidence = Table(
    "event_evidence",
    Base.metadata,
    Column("event_id", ForeignKey("detected_events.id", ondelete="CASCADE"), primary_key=True),
    Column("evidence_id", ForeignKey("evidence_records.id", ondelete="CASCADE"), primary_key=True),
)


class MonitoringReading(Base):
    """Time-series reading from water distribution, water quality, or sewer modules."""

    __tablename__ = "monitoring_readings"
    __table_args__ = (
        Index(
            "ix_readings_domain_scenario_asset_time",
            "domain",
            "scenario_id",
            "asset_id",
            "recorded_at",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    scenario_id: Mapped[int | None] = mapped_column(
        ForeignKey("scenarios.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    domain: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    asset_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    asset_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    resolution: Mapped[str] = mapped_column(String(32), default="step", nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, index=True)

    # Traceability fields
    source_module: Mapped[str] = mapped_column(String(64), nullable=False)
    source_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    unit: Mapped[str | None] = mapped_column(String(32), nullable=True)
    quality_status: Mapped[str] = mapped_column(String(32), default="valid", nullable=False)
    model_version: Mapped[str | None] = mapped_column(String(64), nullable=True)

    metrics: Mapped[dict[str, Any]] = mapped_column(
        MutableDict.as_mutable(JSON), default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, nullable=False)

    scenario: Mapped[Scenario | None] = relationship(back_populates="readings")
    events: Mapped[list[DetectedEvent]] = relationship(
        secondary=event_readings,
        back_populates="readings",
    )


class DetectedEvent(Base):
    """Unified anomaly, fault event, or threshold/risk alert across all modules."""

    __tablename__ = "detected_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    scenario_id: Mapped[int | None] = mapped_column(
        ForeignKey("scenarios.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    domain: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    asset_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    severity: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(32), default="open", nullable=False)

    metric_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    observed_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    baseline_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    threshold: Mapped[float | None] = mapped_column(Float, nullable=True)

    summary: Mapped[str] = mapped_column(Text, nullable=False)
    disclaimer: Mapped[str | None] = mapped_column(Text, nullable=True)
    detected_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, index=True)

    # Traceability fields
    source_module: Mapped[str] = mapped_column(String(64), nullable=False)
    source_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    model_version: Mapped[str | None] = mapped_column(String(64), nullable=True)

    details: Mapped[dict[str, Any]] = mapped_column(
        MutableDict.as_mutable(JSON), default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, nullable=False)

    scenario: Mapped[Scenario | None] = relationship(back_populates="events")
    readings: Mapped[list[MonitoringReading]] = relationship(
        secondary=event_readings,
        back_populates="events",
    )
    evidence_records: Mapped[list[EvidenceRecord]] = relationship(
        secondary=event_evidence,
        back_populates="events",
    )
