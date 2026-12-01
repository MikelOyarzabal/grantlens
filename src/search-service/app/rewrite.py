"""Query rewriting with the LLM (task 3.6).

Short or first-person queries ("quiero montar mi negocio") score low, because the calls are
written in the language of an administration ("ayudas al autoempleo"). When the best result of a
search scores below REWRITE_BELOW, the LLM rewrites the query in that language and the search is
run again; the rewritten search is kept only if its best result scores higher.

It must never make the search worse or slower than it has to be:
- Only when the search is weak (best score < QUERY_REWRITE_BELOW, 0.60): the queries that already
  work never call the LLM.
- At most REWRITE_TIMEOUT seconds (3 s, 1 s to connect). Ollama answers one request at a time, so
  a search may wait behind an assistant answer: then the search goes on with the original query.
- After a failure (Ollama stopped, timeout), no new attempt for PAUSE_AFTER_FAILURE seconds.
- Each rewrite is kept in memory (REWRITE_CACHE_SIZE queries): "Mostrar más" and the approximate
  results ask again without calling the LLM.
- Any error means "no rewrite": the search answers exactly as without this module.

Off by default: QUERY_REWRITE=true turns it on. Evaluated on 25 Nov 2026 and not adopted
(docs/search-eval.md, "Query rewriting (task 3.6): tried and discarded"): it raised the scores but
not the relevance (Q6 went from 4/5 to 2/5). With a non-local LLM, note that the query is sent to
the provider as typed.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections import OrderedDict
from functools import lru_cache

from common.llm.provider import LLMProvider, provider_from_env

log = logging.getLogger(__name__)

DEFAULT_REWRITE_BELOW = 0.60
REWRITE_TIMEOUT = 3.0
PAUSE_AFTER_FAILURE = 60.0
REWRITE_CACHE_SIZE = 500


def enabled(env: dict[str, str] | None = None) -> bool:
    env = os.environ if env is None else env
    value = env.get("QUERY_REWRITE", "").strip().lower()
    if value in ("true", "1", "yes", "on"):
        return True
    return False  # off by default, also with Ollama: see the module docstring


def rewrite_below() -> float:
    return float(os.environ.get("QUERY_REWRITE_BELOW", "").strip() or DEFAULT_REWRITE_BELOW)


@lru_cache
def get_rewriter() -> LLMProvider | None:
    """The LLM with a short timeout, or None if rewriting is off or no LLM is configured."""
    if not enabled():
        return None
    try:
        return provider_from_env(timeout=REWRITE_TIMEOUT)
    except Exception as exc:  # a bad configuration must not break the search
        log.warning("Query rewriting off: %s", exc)
        return None


class Rewriter:
    """Calls the LLM, remembers the answers and pauses after a failure. Thread-safe enough for
    FastAPI's thread pool: the worst case is two calls for the same new query."""

    def __init__(self, llm: LLMProvider | None, clock=time.monotonic) -> None:
        self.llm = llm
        self.clock = clock
        self.cache: OrderedDict[str, str | None] = OrderedDict()
        self.paused_until = 0.0
        self.lock = threading.Lock()

    def rewrite(self, query: str) -> str | None:
        """The rewritten query, or None (no LLM, paused, failed, or not different)."""
        if self.llm is None:
            return None
        key = " ".join(query.lower().split())
        with self.lock:
            if key in self.cache:
                self.cache.move_to_end(key)
                return self.cache[key]
            if self.clock() < self.paused_until:
                return None
        started = self.clock()
        try:
            rewritten = self.llm.rewrite_query(query)
        except Exception as exc:
            log.warning("Query rewriting failed, searching with the original query: %s", exc)
            with self.lock:
                self.paused_until = self.clock() + PAUSE_AFTER_FAILURE
            return None
        if rewritten and " ".join(rewritten.lower().split()) == key:
            rewritten = None  # the same query: nothing to search again
        log.info("Rewrote %r -> %r in %.2f s", query, rewritten, self.clock() - started)
        with self.lock:
            self.cache[key] = rewritten
            if len(self.cache) > REWRITE_CACHE_SIZE:
                self.cache.popitem(last=False)
        return rewritten


@lru_cache
def get_query_rewriter() -> Rewriter:
    """FastAPI dependency (one per process). Replaced in tests."""
    return Rewriter(get_rewriter())
