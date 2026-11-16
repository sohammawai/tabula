"""Append-only JSONL metrics log — the machine-readable metrics format for
the RL training loop (structured events, not just print statements).

Each line is one self-contained JSON object with a "timestamp" and a "type"
("iteration" or "train_step"), so the file can be tailed, parsed
incrementally, or loaded into pandas without any custom parser.

NOTE (fixed in Phase 5): the original version of this file computed
METRICS_PATH at import time and never created LOG_DIR, so the very first
log_event() raised FileNotFoundError on a fresh checkout (verified, not
theoretical). The directory is now created on demand, and the path is
injectable so tests can log somewhere temporary instead of polluting the
project's logs/ directory.
"""
import json
import os
import time
from typing import Optional

from config import LOG_DIR

METRICS_PATH = os.path.join(LOG_DIR, "metrics.jsonl")


class MetricsLogger:
    """Instance-based logger so callers (e.g. tests) can direct output to
    their own path. The module-level functions below delegate to a default
    instance, preserving the original call sites."""

    def __init__(self, path: Optional[str] = None):
        self.path = path or METRICS_PATH

    def log_event(self, event: dict) -> None:
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        event = {"timestamp": time.time(), **event}
        with open(self.path, "a") as f:
            f.write(json.dumps(event, default=str) + "\n")

    def read_all_events(self) -> list:
        if not os.path.exists(self.path):
            return []
        events = []
        with open(self.path) as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    events.append(json.loads(line))
                except json.JSONDecodeError:
                    # A partially-written final line (e.g. from an
                    # interrupted run) is skipped rather than crashing the
                    # reader -- the rest of the log is still valid.
                    continue
        return events

    def read_recent_events(self, n: int = 500) -> list:
        return self.read_all_events()[-n:]


_default_logger = MetricsLogger()


def log_event(event: dict) -> None:
    _default_logger.log_event(event)


def read_all_events() -> list:
    return _default_logger.read_all_events()


def read_recent_events(n: int = 500) -> list:
    return _default_logger.read_recent_events(n)
