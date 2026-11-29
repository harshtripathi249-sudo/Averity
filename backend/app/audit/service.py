import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from sqlalchemy import asc, desc, text
from sqlalchemy.orm import Session
from app.database.models import AuditLog, User

GENESIS_HASH = "0" * 64


def canonical_json(data: Any) -> str:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), default=str)


def compute_audit_hash(
    previous_hash: str,
    actor_id: Optional[str],
    organization_id: Optional[str],
    action: str,
    resource_type: str,
    resource_id: Optional[str],
    event_metadata: dict[str, Any],
    timestamp_iso: str,
) -> str:
    payload = canonical_json(
        {
            "previous_hash": previous_hash,
            "actor_id": actor_id,
            "organization_id": organization_id,
            "action": action,
            "resource_type": resource_type,
            "resource_id": resource_id,
            "event_metadata": event_metadata,
            "timestamp": timestamp_iso,
        }
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def record_audit_event(
    db: Session,
    *,
    action: str,
    resource_type: str,
    resource_id: Optional[str] = None,
    actor_id: Optional[str] = None,
    organization_id: Optional[str] = None,
    event_metadata: Optional[dict[str, Any]] = None,
) -> AuditLog:
    """Append a hash-chained audit event.

    Each event hash covers the previous event's hash plus the canonical JSON of this event
    (sorted keys, compact separators, UTC ISO-8601 timestamp). The table is append-only at the
    database level (triggers), and ``verify_audit_chain`` recomputes every hash to detect edits,
    deletions or reordering. Whoever controls the database could still rewrite the whole chain,
    so this is tamper-evident, not tamper-proof.
    """
    # Round-trip through JSON so the hashed metadata is exactly what the JSON column will return.
    meta = json.loads(canonical_json(event_metadata or {}))
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        # Serialize writers so two transactions cannot both chain onto the same previous event.
        db.execute(text("SELECT pg_advisory_xact_lock(727274001)"))
    now = datetime.now(timezone.utc)

    last_entry = db.query(AuditLog).order_by(desc(AuditLog.timestamp), desc(AuditLog.id)).first()
    prev_hash = last_entry.event_hash if last_entry else GENESIS_HASH
    if last_entry is not None:
        last_ts = last_entry.timestamp
        if last_ts.tzinfo is None:
            last_ts = last_ts.replace(tzinfo=timezone.utc)
        # Timestamps are the chain order, so they must be strictly increasing.
        if now <= last_ts:
            now = last_ts + timedelta(microseconds=1)
    ts_iso = now.isoformat()

    ev_hash = compute_audit_hash(
        previous_hash=prev_hash,
        actor_id=actor_id,
        organization_id=organization_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        event_metadata=meta,
        timestamp_iso=ts_iso,
    )

    entry = AuditLog(
        actor_id=actor_id,
        organization_id=organization_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        event_metadata=meta,
        previous_hash=prev_hash,
        event_hash=ev_hash,
        timestamp=now,
    )
    db.add(entry)
    db.flush()
    return entry


def _timestamp_iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def verify_audit_chain(db: Session) -> dict[str, Any]:
    """Recompute every event hash in order and report the first place the chain breaks."""
    entries = db.query(AuditLog).order_by(asc(AuditLog.timestamp), asc(AuditLog.id)).all()
    previous = GENESIS_HASH
    for position, entry in enumerate(entries):
        expected = compute_audit_hash(
            previous_hash=previous,
            actor_id=entry.actor_id,
            organization_id=entry.organization_id,
            action=entry.action,
            resource_type=entry.resource_type,
            resource_id=entry.resource_id,
            event_metadata=entry.event_metadata or {},
            timestamp_iso=_timestamp_iso(entry.timestamp),
        )
        if entry.previous_hash != previous or entry.event_hash != expected:
            return {
                "valid": False,
                "events_checked": position,
                "total_events": len(entries),
                "broken_at_event_id": entry.id,
                "detail": "previous_hash does not link to the preceding event"
                if entry.previous_hash != previous
                else "event contents do not match the stored hash",
            }
        previous = entry.event_hash
    return {
        "valid": True,
        "events_checked": len(entries),
        "total_events": len(entries),
        "broken_at_event_id": None,
        "head_hash": previous,
        "detail": "Every event hash links to its predecessor and matches its contents.",
    }


def serialize_audit_entries(db: Session, entries: list[AuditLog]) -> list[dict[str, Any]]:
    actor_ids = {e.actor_id for e in entries if e.actor_id}
    actors = (
        {u.id: u for u in db.query(User).filter(User.id.in_(actor_ids)).all()} if actor_ids else {}
    )
    return [
        {
            "id": e.id,
            "actor_id": e.actor_id,
            "actor_email": actors[e.actor_id].email if e.actor_id in actors else None,
            "actor_role": actors[e.actor_id].role if e.actor_id in actors else None,
            "organization_id": e.organization_id,
            "action": e.action,
            "resource_type": e.resource_type,
            "resource_id": e.resource_id,
            "event_metadata": e.event_metadata,
            "previous_hash": e.previous_hash,
            "event_hash": e.event_hash,
            "timestamp": e.timestamp,
        }
        for e in entries
    ]
