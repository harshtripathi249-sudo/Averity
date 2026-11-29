"""Small in-process sliding-window limiter.

Adequate for a single-process deployment and for the demo. A multi-instance deployment must
replace this with a shared store (Redis) because counters here are per process.
"""
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, status

from app.core.config import get_settings

settings = get_settings()


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str, window_seconds: float, now: float) -> deque[float]:
        events = self._events[key]
        while events and events[0] <= now - window_seconds:
            events.popleft()
        return events

    def count(self, key: str, window_seconds: float) -> int:
        with self._lock:
            return len(self._prune(key, window_seconds, time.monotonic()))

    def add(self, key: str, window_seconds: float) -> int:
        with self._lock:
            now = time.monotonic()
            events = self._prune(key, window_seconds, now)
            events.append(now)
            return len(events)

    def reset(self, key: str) -> None:
        with self._lock:
            self._events.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._events.clear()


limiter = SlidingWindowLimiter()


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def enforce_rate_limit(scope: str, identity: str, *, limit: int, window_seconds: int) -> None:
    """Count this call and raise 429 once more than ``limit`` calls fall inside the window."""
    if not settings.RATE_LIMIT_ENABLED:
        return
    if limiter.add(f"{scope}:{identity}", window_seconds) > limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please wait and try again.",
            headers={"Retry-After": str(window_seconds)},
        )
