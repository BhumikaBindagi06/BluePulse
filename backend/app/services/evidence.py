"""Evidence collection and normalization service."""

from __future__ import annotations

from bluepulse_contracts import EvidenceItem
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.assessment import EvidenceRecord
from app.db.models.telemetry import DetectedEvent, MonitoringReading
from app.db.repositories import record_evidence


class EvidenceService:
    """Collects and normalizes evidence items for downstream diagnosis."""

    def collect(self, source: str, raw_records: list[dict[str, object]]) -> list[EvidenceItem]:
        """Convert raw module records into validated EvidenceItem contracts."""
        items: list[EvidenceItem] = []
        for idx, record in enumerate(raw_records, start=1):
            item_id = str(record.get("id") or f"{source}-{idx}")
            summary = str(record.get("summary") or "No summary provided")
            items.append(
                EvidenceItem(
                    id=item_id,
                    source=source,
                    summary=summary,
                    metadata=dict(record),
                )
            )
        return items

    def collect_from_db(
        self,
        db: Session,
        *,
        domain: str | None = None,
        scenario_id: int | None = None,
        asset_id: str | None = None,
        event_ids: list[int] | None = None,
        reading_ids: list[int] | None = None,
        limit: int = 100,
    ) -> list[EvidenceRecord]:
        """Collect persisted events/readings into idempotent EvidenceRecord rows."""
        collected: list[EvidenceRecord] = []

        if event_ids is not None or reading_ids is None:
            evt_stmt = select(DetectedEvent)
            if event_ids is not None:
                evt_stmt = evt_stmt.where(DetectedEvent.id.in_(event_ids))
            else:
                if domain is not None:
                    evt_stmt = evt_stmt.where(DetectedEvent.domain == domain)
                if scenario_id is not None:
                    evt_stmt = evt_stmt.where(DetectedEvent.scenario_id == scenario_id)
                if asset_id is not None:
                    evt_stmt = evt_stmt.where(DetectedEvent.asset_id == asset_id)
            events = db.scalars(
                evt_stmt.order_by(DetectedEvent.detected_at.desc(), DetectedEvent.id.desc()).limit(
                    limit
                )
            ).all()
            for evt in events:
                ext_id = f"event-{evt.id}"
                item = EvidenceItem(
                    id=ext_id,
                    source=evt.source_module,
                    summary=evt.summary,
                    timestamp=evt.detected_at,
                    metadata={
                        "record_type": "detected_event",
                        "event_id": evt.id,
                        "domain": evt.domain,
                        "asset_id": evt.asset_id,
                        "event_type": evt.event_type,
                        "severity": evt.severity,
                        "metric_name": evt.metric_name,
                        "observed_value": evt.observed_value,
                        "threshold": evt.threshold,
                        "details": dict(evt.details),
                    },
                )
                collected.append(
                    record_evidence(
                        db,
                        item,
                        domain=evt.domain,
                        scenario=evt.scenario,
                        source_module=evt.source_module,
                        source_id=evt.source_id or str(evt.id),
                        model_version=evt.model_version,
                        idempotency_key=f"ev:{ext_id}",
                    )
                )

        remaining = limit - len(collected)
        if remaining > 0 and (reading_ids is not None or event_ids is None):
            r_stmt = select(MonitoringReading)
            if reading_ids is not None:
                r_stmt = r_stmt.where(MonitoringReading.id.in_(reading_ids))
            else:
                if domain is not None:
                    r_stmt = r_stmt.where(MonitoringReading.domain == domain)
                if scenario_id is not None:
                    r_stmt = r_stmt.where(MonitoringReading.scenario_id == scenario_id)
                if asset_id is not None:
                    r_stmt = r_stmt.where(MonitoringReading.asset_id == asset_id)
            readings = db.scalars(
                r_stmt.order_by(
                    MonitoringReading.recorded_at.desc(), MonitoringReading.id.desc()
                ).limit(remaining)
            ).all()
            for reading in readings:
                ext_id = f"reading-{reading.id}"
                item = EvidenceItem(
                    id=ext_id,
                    source=reading.source_module,
                    summary=f"{reading.domain} reading for asset {reading.asset_id}",
                    timestamp=reading.recorded_at,
                    metadata={
                        "record_type": "monitoring_reading",
                        "reading_id": reading.id,
                        "domain": reading.domain,
                        "asset_id": reading.asset_id,
                        "asset_type": reading.asset_type,
                        "unit": reading.unit,
                        "quality_status": reading.quality_status,
                        "metrics": dict(reading.metrics),
                    },
                )
                collected.append(
                    record_evidence(
                        db,
                        item,
                        domain=reading.domain,
                        scenario=reading.scenario,
                        source_module=reading.source_module,
                        source_id=reading.source_id or str(reading.id),
                        quality_status=reading.quality_status,
                        model_version=reading.model_version,
                        idempotency_key=f"ev:{ext_id}",
                    )
                )

        return collected
