"""AI summaries of the grants (task 3.1): written once per grant, in the ingestion, and stored
in grants.ai_summary (PLAN.md, architecture rule 6: never generated per request).

Which grants: those without a summary whose embedded text is the official extract or the text
of the call's PDF (text_source 'extract' or 'pdf'). With only the structured fields there is
not enough text for a reliable summary. Cancelled grants are skipped. Open grants come first
(closest deadline first), then those without a deadline date, then the closed ones.

Before a summary is saved, every amount (€) and date in it must also be in the grant's text or
its BDNS fields (common/llm/facts.py). If one is not, the summary is not saved: the grant is
marked ai_summary_status = 'needs_review', with the rejected summary and the reason in
ai_summary_review, and it is not tried again automatically.

Each summary is saved as soon as it is written, so an interrupted run loses nothing: the next
one goes on with the grants still pending.

At most SUMMARY_LIMIT_PER_RUN per ingestion run (default 50), so a run with a slow or paid
LLM stays bounded; the rest are done in the next runs. If the LLM cannot be reached, the step
stops and the ingestion still ends as 'ok' (the summaries are extra, not the data itself).

    python -m worker.summaries --dry-run --limit 3      # print 3 summaries, save nothing
    python -m worker.summaries --limit 200              # generate and save up to 200 now
    python -m worker.summaries --code 942109 --dry-run  # one given grant
"""

from __future__ import annotations

import argparse
import logging
import os
import time
from dataclasses import dataclass, field

import psycopg

from common.llm.facts import unsupported_facts
from common.llm.prompts import GrantText, MalformedSummary
from common.llm.provider import LLMConfigError, LLMError, LLMProvider, LLMUnavailable, provider_from_env

log = logging.getLogger("ingestion-worker")

DEFAULT_LIMIT = 50

PENDING_SQL = """
SELECT bdns_code, title, issuing_body, region, deadline, deadline_text, budget_eur,
       CASE WHEN text_source = 'extract' THEN full_text ELSE pdf_text END AS text
FROM grants
WHERE ai_summary IS NULL
  AND ai_summary_status IS NULL
  AND text_source IN ('extract', 'pdf')
  AND status <> 'cancelled'
  {only_code}
ORDER BY CASE WHEN deadline >= current_date THEN 0 WHEN deadline IS NULL THEN 1 ELSE 2 END,
         deadline, bdns_code DESC
LIMIT %(limit)s
"""

# "AND ai_summary IS NULL": a summary already written (by another run) is never replaced.
SAVE_SQL = """
UPDATE grants SET ai_summary = %s, ai_summary_model = %s, ai_summary_at = now(),
                  ai_summary_status = 'ok', ai_summary_review = NULL
WHERE bdns_code = %s AND ai_summary IS NULL
"""

NEEDS_REVIEW_SQL = """
UPDATE grants SET ai_summary_status = 'needs_review', ai_summary_review = %s,
                  ai_summary_model = %s, ai_summary_at = now()
WHERE bdns_code = %s AND ai_summary IS NULL
"""


@dataclass
class SummaryStats:
    done: int = 0
    needs_review: int = 0
    failed: int = 0
    seconds: list[float] = field(default_factory=list)
    stopped: str | None = None  # why the step stopped early, if it did

    def __str__(self) -> str:
        avg = f", {sum(self.seconds) / len(self.seconds):.1f} s each" if self.seconds else ""
        stop = f"; stopped: {self.stopped}" if self.stopped else ""
        return f"{self.done} AI summaries written, {self.needs_review} need review, {self.failed} failed{avg}{stop}"


def limit_from_env(env: dict[str, str] | None = None) -> int:
    env = os.environ if env is None else env
    return int(env.get("SUMMARY_LIMIT_PER_RUN", "").strip() or DEFAULT_LIMIT)


def pending_grants(conn: psycopg.Connection, limit: int, code: str | None = None) -> list[GrantText]:
    sql = PENDING_SQL.format(only_code="AND bdns_code = %(code)s" if code else "")
    rows = conn.execute(sql, {"limit": limit, "code": code}).fetchall()
    return [
        GrantText(
            bdns_code=r[0],
            title=r[1],
            issuing_body=r[2],
            region=r[3],
            deadline=r[4],
            deadline_text=r[5],
            budget_eur=float(r[6]) if r[6] is not None else None,
            text=r[7] or "",
        )  # fmt: skip
        for r in rows
    ]


def fact_source(grant: GrantText) -> str:
    """What the amounts and dates of a summary are checked against: the whole official text
    (not cut, unlike the prompt) and the BDNS fields the prompt gives (budget and deadline)."""
    extra = [grant.deadline_text or ""]
    if grant.deadline:
        extra.append(grant.deadline.isoformat())
    if grant.budget_eur is not None:
        extra.append(f"{grant.budget_eur:.2f}".replace(".", ","))
        extra.append(f"{grant.budget_eur:.0f}")  # rounded, as the prompt gives it ("36.735 €")
    return grant.text + "\n" + "\n".join(extra)


def generate_summaries(
    conn: psycopg.Connection,
    provider: LLMProvider,
    limit: int,
    *,
    save: bool = True,
    code: str | None = None,
    on_summary=None,
) -> SummaryStats:
    """Summarise up to `limit` pending grants. A grant whose summary fails is left for the next
        run; an unreachable LLM stops the step. `on_summary(grant, summary, completion)` is called
        after each one (the command line prints them), with the problems found by the fact
    check (empty if it passed)."""
    stats = SummaryStats()
    for grant in pending_grants(conn, limit, code):
        try:
            summary, completion = provider.summarize(grant)
        except LLMUnavailable as exc:
            stats.stopped = str(exc)
            log.warning("AI summaries stopped: %s", exc)
            break
        except (MalformedSummary, LLMError) as exc:
            stats.failed += 1
            log.warning("AI summary of grant %s failed: %s", grant.bdns_code, exc)
            continue
        stats.seconds.append(completion.seconds)
        problems = unsupported_facts(summary, fact_source(grant))
        if problems:
            stats.needs_review += 1
            log.warning("AI summary of grant %s needs review: %s", grant.bdns_code, "; ".join(problems))
            if save:
                review = "Motivo: " + "; ".join(problems) + "\n\n" + summary
                conn.execute(NEEDS_REVIEW_SQL, (review, provider.label, grant.bdns_code))
        else:
            stats.done += 1
            if save:
                conn.execute(SAVE_SQL, (summary, provider.label, grant.bdns_code))
        if on_summary:
            on_summary(grant, summary, completion, problems)
    return stats


def run(conn: psycopg.Connection, env: dict[str, str] | None = None) -> SummaryStats | None:
    """The summary step of an ingestion run. Never raises: a problem with the LLM must not make
    the ingestion fail. Returns None when no LLM is configured."""
    try:
        provider = provider_from_env(env)
    except LLMConfigError as exc:
        log.warning("AI summaries skipped: %s", exc)
        return None
    if provider is None:
        log.info("AI summaries skipped: LLM_PROVIDER is not set")
        return None
    limit = limit_from_env(env)
    if limit <= 0:
        return None
    try:
        return generate_summaries(conn, provider, limit)
    except Exception:
        log.exception("AI summary step failed")
        return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate AI summaries of grants now.")
    parser.add_argument("--limit", type=int, default=3, help="how many grants (default 3)")
    parser.add_argument("--code", help="only this BDNS code")
    parser.add_argument("--dry-run", action="store_true", help="print the summaries, do not save them")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    provider = provider_from_env()
    if provider is None:
        raise SystemExit("Set LLM_PROVIDER (ollama, gemini or anthropic) first")

    def show(grant: GrantText, summary: str, completion, problems: list[str]) -> None:
        if problems:
            print(f"\nNEEDS REVIEW {grant.bdns_code}: " + "; ".join(problems))
        print(f"\n=== {grant.bdns_code} · {grant.title[:100]}")
        print(f"({len(grant.text):,} characters of text; {completion.seconds:.1f} s; "
              f"{completion.input_tokens} tokens in, {completion.output_tokens} out)")  # fmt: skip
        print(summary, flush=True)

    from worker import runs  # the ingestion's lock: never two writers at once

    with psycopg.connect(os.environ["GRANTS_DB_URL"], autocommit=True) as conn:
        if (
            not args.dry_run
            and not conn.execute("SELECT pg_try_advisory_lock(%s)", (runs.INGEST_LOCK_ID,)).fetchone()[0]
        ):
            raise SystemExit("An ingestion run is in progress; try again when it ends")
        started = time.monotonic()
        stats = generate_summaries(conn, provider, args.limit, save=not args.dry_run, code=args.code, on_summary=show)
    print(f"\n{provider.label}: {stats} ({time.monotonic() - started:.0f} s in total)"
          f"{' (dry run: nothing saved)' if args.dry_run else ''}")  # fmt: skip


if __name__ == "__main__":
    main()
