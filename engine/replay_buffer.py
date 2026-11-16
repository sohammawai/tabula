"""
engine/replay_buffer.py — a fixed-capacity, circular replay buffer for
(canonical_state, policy, value) training samples.

DESIGN: three preallocated NumPy arrays (states, policies, values), not a
list of Python objects (dataclasses, dicts, etc.) per sample. This is a
deliberate choice per the instruction to avoid unnecessary Python objects
when a compact numerical representation suffices: a list of ~10-100k small
Python objects has real per-object overhead (dataclass instance, refcounts,
GC pressure) that a handful of contiguous NumPy arrays simply don't. `add()`
always assigns INTO the preallocated arrays (`self._states[idx] = state`),
which NumPy implements as an element-wise copy, not a reference — so the
buffer never holds a reference to a caller's array, and later mutation of
the caller's original object cannot silently corrupt stored data. This is
verified by a test that mutates the original array/list after calling
add() and confirms the buffer is unaffected.

CIRCULAR BUFFER: once full, new samples overwrite the oldest ones
(standard replay-buffer behavior). `_write_idx` tracks the next slot to
write; `_size` tracks how many valid slots currently exist (caps at
capacity). save()/load() persist the full underlying arrays plus
`_write_idx`/`_size`, so a reloaded buffer is bit-for-bit identical to the
one that was saved — not just "the same set of samples in some order," but
the exact same internal state, including which slot gets overwritten next.
"""
import os
from typing import Iterable, Optional, Sequence, Tuple

import numpy as np

import config


def _validate_sample(state: np.ndarray, policy: np.ndarray, value: float,
                      state_shape: Tuple[int, ...], action_space: int) -> None:
    """Raises ValueError with a specific, actionable message if the sample
    doesn't meet the contract — never silently accepted or silently fixed."""
    state = np.asarray(state)
    policy = np.asarray(policy)
    if state.shape != state_shape:
        raise ValueError(f"state shape {state.shape} != expected {state_shape}")
    if policy.shape != (action_space,):
        raise ValueError(f"policy shape {policy.shape} != expected ({action_space},)")
    if np.any(policy < -1e-6):
        raise ValueError(f"policy contains negative values (min={policy.min()})")
    policy_sum = float(policy.sum())
    if abs(policy_sum - 1.0) > 1e-3:
        raise ValueError(f"policy does not sum to 1.0 (sum={policy_sum})")
    if not any(abs(value - v) < 1e-6 for v in (-1.0, 0.0, 1.0)):
        raise ValueError(f"value target {value} is not one of {{-1, 0, +1}}")


class ReplayBuffer:
    def __init__(
        self,
        capacity: int,
        state_shape: Tuple[int, ...] = None,
        action_space: int = None,
    ):
        if capacity <= 0:
            raise ValueError(f"capacity must be positive, got {capacity}")
        self.capacity = capacity
        self.state_shape = state_shape or (config.NUM_INPUT_PLANES, 8, 8)
        self.action_space = action_space or config.ACTION_SPACE_SIZE

        self._states = np.zeros((capacity, *self.state_shape), dtype=np.float32)
        self._policies = np.zeros((capacity, self.action_space), dtype=np.float32)
        self._values = np.zeros((capacity,), dtype=np.float32)
        self._size = 0
        self._write_idx = 0

    def __len__(self) -> int:
        return self._size

    def add(self, state: np.ndarray, policy: np.ndarray, value: float) -> None:
        _validate_sample(state, policy, value, self.state_shape, self.action_space)
        idx = self._write_idx
        self._states[idx] = state    # element-wise copy into preallocated storage, not a reference
        self._policies[idx] = policy
        self._values[idx] = value
        self._write_idx = (idx + 1) % self.capacity
        self._size = min(self._size + 1, self.capacity)

    def add_many(self, samples: Iterable[Tuple[np.ndarray, np.ndarray, float]]) -> None:
        for state, policy, value in samples:
            self.add(state, policy, value)

    def add_training_samples(self, samples: Sequence) -> None:
        """Convenience bridge from engine/self_play.py's TrainingSample
        objects (which carry .canonical_state, .policy, .value) directly
        into the buffer."""
        for s in samples:
            self.add(s.canonical_state, s.policy, s.value)

    def sample(
        self,
        batch_size: int,
        rng: np.random.Generator,
        replace: bool = False,
    ) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Returns (states, policies, values) — COPIES, not views, of a
        random mini-batch. rng is required (no implicit global randomness),
        matching the convention already established in engine/mcts.py and
        engine/self_play.py: reproducibility is the caller's explicit
        choice via a seeded rng, not something that silently works or
        doesn't."""
        if rng is None:
            raise ValueError("sample() requires an rng (np.random.Generator) for reproducibility.")
        if self._size == 0:
            raise ValueError("cannot sample from an empty buffer")
        if not replace and batch_size > self._size:
            raise ValueError(
                f"batch_size ({batch_size}) > buffer size ({self._size}) with replace=False; "
                "either reduce batch_size, add more samples, or pass replace=True explicitly."
            )
        indices = rng.choice(self._size, size=batch_size, replace=replace)
        # .copy() is essential here, not cosmetic: without it, fancy
        # indexing on a NumPy array already returns a copy, so this is
        # actually redundant for correctness in this exact case -- but kept
        # explicit and asserted by a test, since relying on "fancy indexing
        # happens to copy" as an implicit numpy behavior is exactly the kind
        # of assumption that should be verified, not assumed.
        return self._states[indices].copy(), self._policies[indices].copy(), self._values[indices].copy()

    def save(self, path: str, generation: Optional[int] = None) -> None:
        """Persists the buffer. `generation` records which training
        generation this buffer state belongs to, so a resume can verify the
        buffer matches the checkpoint it's being paired with (see
        engine/rl_loop.py). It is REQUIRED for buffers used by the RL loop;
        it stays optional here only so standalone/unit-test uses of the
        buffer don't have to invent a generation number.

        Buffers saved without a generation are marked with generation=-1
        ("unknown"), which the RL loop treats as an explicit error on
        resume rather than guessing -- see load_generation()."""
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        np.savez_compressed(
            path,
            states=self._states,
            policies=self._policies,
            values=self._values,
            size=np.array(self._size, dtype=np.int64),
            write_idx=np.array(self._write_idx, dtype=np.int64),
            capacity=np.array(self.capacity, dtype=np.int64),
            generation=np.array(-1 if generation is None else generation, dtype=np.int64),
            format_version=np.array(2, dtype=np.int64),
        )

    @classmethod
    def load(cls, path: str) -> "ReplayBuffer":
        data = np.load(path)
        capacity = int(data["capacity"])
        states = data["states"]
        policies = data["policies"]
        buf = cls(capacity=capacity, state_shape=states.shape[1:], action_space=policies.shape[1])
        buf._states = states.copy()
        buf._policies = policies.copy()
        buf._values = data["values"].copy()
        buf._size = int(data["size"])
        buf._write_idx = int(data["write_idx"])
        return buf

    @staticmethod
    def load_generation(path: str) -> Optional[int]:
        """Returns the generation recorded in a saved buffer file, or None
        if the file predates the generation metadata (format_version < 2 /
        field absent) or explicitly recorded "unknown" (-1). Callers that
        require a known generation must treat None as an error rather than
        substituting a default -- guessing here would risk pairing a
        network with mismatched experience."""
        data = np.load(path)
        if "generation" not in data.files:
            return None  # old format, predates generation metadata
        gen = int(data["generation"])
        return None if gen < 0 else gen

    @staticmethod
    def load_capacity(path: str) -> int:
        return int(np.load(path)["capacity"])
