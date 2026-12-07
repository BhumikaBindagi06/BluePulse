"""Evidence, diagnosis, and impact assessment ORM models."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, Column, Float, ForeignKey, Integer, String, Table, Text
from sqlalchemy.ext.mutable import MutableDict, MutableList
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.models.base import UTCDateTime, utc_now
from app.db.models.telemetry import event_evidence
from app.db.session import Base

if TYPE_CHECKING:
    from app.db.models.scenarios import Scenario
    from app.db.models.telemetry import DetectedEvent


diagnosis_evidence = Table(
    "diagnosis_evidence",
    Base.metadata,
    Column(
        "diagnosis_id",
        ForeignKey("diagnosis_results.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("evidence_id", ForeignKey("evidence_records.id", ondelete="CASCADE"), primary_key=True),
)


class EvidenceRecord(Base):
    """Persisted evidence item aligned with bluepulse_contracts.EvidenceItem."""

    __tablename__ = "evidence_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    external_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    scenario_id: Mapped[int | None] = mapped_column(
        ForeignKey("scenarios.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    domain: Mapped[str] = mapped_column(
        String(32), default="integrated", nullable=False, index=True
    )
    source: Mapped[str] = mapped_column(String(128), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    observed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    # Traceability fields
    source_module: Mapped[str] = mapped_column(String(64), default="integration", nullable=False)
    source_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    quality_status: Mapped[str] = mapped_column(String(32), default="valid", nullable=False)
    model_version: Mapped[str | None] = mapped_column(String(64), nullable=True)

    metadata_json: Mapped[dict[str, Any]] = mapped_column(
        MutableDict.as_mutable(JSON), default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, nullable=False)

    scenario: Mapped[Scenario | None] = relationship(back_populates="evidence_records")
    events: Mapped[list[DetectedEvent]] = relationship(
        secondary=event_evidence,
        back_populates="evidence_records",
    )
    diagnoses: Mapped[list[DiagnosisResultRecord]] = relationship(
        secondary=diagnosis_evidence,
        back_populates="evidence_records",
    )


class DiagnosisResultRecord(Base):
    """Persisted diagnosis aligned with bluepulse_contracts.DiagnosisResult."""

    __tablename__ = "diagnosis_results"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    external_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    scenario_id: Mapped[int | None] = mapped_column(
        ForeignKey("scenarios.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="completed", nullable=False)
    model_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details: Mapped[dict[str, Any]] = mapped_column(
        MutableDict.as_mutable(JSON), default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, nullable=False)

    scenario: Mapped[Scenario | None] = relationship(back_populates="diagnoses")
    evidence_records: Mapped[list[EvidenceRecord]] = relationship(
        secondary=diagnosis_evidence,
        back_populates="diagnoses",
        lazy="selectin",
    )
    impacts: Mapped[list[ImpactAssessmentRecord]] = relationship(
        back_populates="diagnosis",
        cascade="all, delete-orphan",
    )


class ImpactAssessmentRecord(Base):
    """Persisted impact assessment aligned with bluepulse_contracts.ImpactAssessment."""

    __tablename__ = "impact_assessments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    external_id: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    diagnosis_id: Mapped[int] = mapped_column(
        ForeignKey("diagnosis_results.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    severity: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    affected_components: Mapped[list[str]] = mapped_column(
        MutableList.as_mutable(JSON), default=list, nullable=False
    )
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    model_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details: Mapped[dict[str, Any]] = mapped_column(
        MutableDict.as_mutable(JSON), default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, nullable=False)

    diagnosis: Mapped[DiagnosisResultRecord] = relationship(back_populates="impacts")
