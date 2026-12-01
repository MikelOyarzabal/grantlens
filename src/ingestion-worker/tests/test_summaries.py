"""Tests for the AI summary step of the ingestion (worker/summaries.py)."""

from datetime import date

from worker import summaries

from common.llm.prompts import MalformedSummary
from common.llm.provider import Completion, LLMError, LLMUnavailable


class FakeDB:
    """Answers PENDING_SQL with the given rows and records the summaries saved."""

    def __init__(self, rows):
        self.rows = rows
        self.saved: list[tuple] = []
        self.needs_review: list[tuple] = []
        self.pending_sql = ""
        self.pending_params = None

    def execute(self, sql, params=None):
        if "FROM grants" in sql:
            self.pending_sql, self.pending_params = sql, params
            return self
        if "ai_summary_status = 'needs_review'" in sql:
            self.needs_review.append(params)
        elif sql.strip().startswith("UPDATE grants"):
            self.saved.append(params)
        return self

    def fetchall(self):
        return self.rows[: self.pending_params["limit"]]


def row(code, text="Texto oficial"):
    return (code, f"Convocatoria {code}", "Ayuntamiento", "País Vasco", date(2026, 12, 1), None, 1000, text)


class FakeProvider:
    label = "fake:model"

    def __init__(self, failures=None, answers=None):
        self.failures = failures or {}  # bdns_code -> exception
        self.answers = answers or {}  # bdns_code -> summary (default: "resumen <code>")
        self.seen: list[str] = []

    def summarize(self, grant):
        self.seen.append(grant.bdns_code)
        if grant.bdns_code in self.failures:
            raise self.failures[grant.bdns_code]
        return self.answers.get(grant.bdns_code, f"resumen {grant.bdns_code}"), Completion("x", 10, 5, seconds=2.0)


def test_pending_query_only_takes_extract_or_pdf_without_summary_and_not_cancelled():
    sql = summaries.PENDING_SQL
    assert "ai_summary IS NULL" in sql
    assert "ai_summary_status IS NULL" in sql  # a summary that needs review is not tried again
    assert "text_source IN ('extract', 'pdf')" in sql
    assert "status <> 'cancelled'" in sql
    assert "CASE WHEN text_source = 'extract' THEN full_text ELSE pdf_text END" in sql
    assert "AND ai_summary IS NULL" in summaries.SAVE_SQL  # never overwrites


def test_summaries_are_saved_with_the_model_up_to_the_limit():
    db = FakeDB([row("1"), row("2"), row("3")])
    stats = summaries.generate_summaries(db, FakeProvider(), limit=2)

    assert db.saved == [("resumen 1", "fake:model", "1"), ("resumen 2", "fake:model", "2")]
    assert (stats.done, stats.failed) == (2, 0)
    assert str(stats) == "2 AI summaries written, 0 need review, 0 failed, 2.0 s each"


def test_dry_run_saves_nothing():
    db = FakeDB([row("1")])
    assert summaries.generate_summaries(db, FakeProvider(), limit=5, save=False).done == 1
    assert db.saved == []


def test_a_bad_answer_skips_that_grant_and_an_unreachable_llm_stops():
    provider = FakeProvider({
        "2": MalformedSummary("missing bullets: Plazo"),
        "3": LLMError("refused"),
        "4": LLMUnavailable("Ollama not reachable"),
    })  # fmt: skip
    db = FakeDB([row(c) for c in "12345"])
    stats = summaries.generate_summaries(db, provider, limit=10)

    assert provider.seen == ["1", "2", "3", "4"]  # 5 is not tried after the LLM went away
    assert [s[2] for s in db.saved] == ["1"]
    assert (stats.done, stats.failed, stats.stopped) == (1, 2, "Ollama not reachable")


def test_the_step_is_skipped_without_an_llm_or_with_a_bad_setting():
    db = FakeDB([row("1")])
    assert summaries.run(db, {}) is None
    assert summaries.run(db, {"LLM_PROVIDER": "gemini"}) is None  # no key: warning, not a crash
    assert summaries.run(db, {"LLM_PROVIDER": "ollama", "SUMMARY_LIMIT_PER_RUN": "0"}) is None
    assert db.saved == []


def test_the_step_never_raises(monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("bug")

    monkeypatch.setattr(summaries, "generate_summaries", broken)
    assert summaries.run(FakeDB([]), {"LLM_PROVIDER": "ollama"}) is None


def test_limit_from_env():
    assert summaries.limit_from_env({}) == 50
    assert summaries.limit_from_env({"SUMMARY_LIMIT_PER_RUN": "200"}) == 200


SOURCE_TEXT = "Cuantía: 300 euros por persona, con un presupuesto de 1.000,00 €. Plazo hasta el 1 de diciembre de 2026."
CHECKED = """- Qué es: Ayudas.
- Para quién: Vecinos.
- Cuánto: 300 € por persona; presupuesto total de 1.000 €
- Plazo: Hasta el 01/12/2026
- Requisitos clave: Estar empadronado."""


def test_a_summary_whose_figures_are_in_the_text_is_saved():
    db = FakeDB([row("1", text=SOURCE_TEXT)])
    stats = summaries.generate_summaries(db, FakeProvider(answers={"1": CHECKED}), limit=5)

    assert db.saved == [(CHECKED, "fake:model", "1")]
    assert db.needs_review == []
    assert (stats.done, stats.needs_review) == (1, 0)


def test_a_summary_with_a_figure_not_in_the_text_is_not_saved_but_marked_for_review():
    wrong = CHECKED.replace("300 €", "350 €").replace("01/12/2026", "15/12/2026")
    db = FakeDB([row("1", text=SOURCE_TEXT), row("2", text=SOURCE_TEXT)])
    provider = FakeProvider(answers={"1": wrong, "2": CHECKED})
    stats = summaries.generate_summaries(db, provider, limit=5)

    assert [s[2] for s in db.saved] == ["2"]  # the wrong one is never saved as ai_summary
    [(review, model, code)] = db.needs_review
    assert code == "1" and model == "fake:model"
    assert review.startswith("Motivo: importe '350 €' no está en el texto; fecha '15/12/2026' no está en el texto")
    assert wrong in review  # kept for a person to look at
    assert (stats.done, stats.needs_review, stats.failed) == (1, 1, 0)


def test_the_bdns_fields_given_to_the_model_count_as_source():
    # The deadline (2026-12-01 in row()) and the budget (1000) come from the BDNS fields.
    db = FakeDB([row("1", text="Bases de la convocatoria sin cifras.")])
    summary = CHECKED.replace("300 € por persona; ", "")
    summaries.generate_summaries(db, FakeProvider(answers={"1": summary}), limit=5)
    assert [s[2] for s in db.saved] == ["1"]


def test_the_budget_rounded_as_in_the_prompt_also_counts():
    # The BDNS gives 36735.17; the prompt shows it as "36.735 €", and the model copies that.
    grant = summaries.GrantText(bdns_code="1", title="X", text="Sin cifras.", budget_eur=36735.17)
    assert summaries.unsupported_facts("- Cuánto: Presupuesto total de 36.735 €", summaries.fact_source(grant)) == []
    assert summaries.unsupported_facts("- Cuánto: 36.735,17 €", summaries.fact_source(grant)) == []


def test_dry_run_marks_nothing():
    db = FakeDB([row("1", text=SOURCE_TEXT)])
    stats = summaries.generate_summaries(db, FakeProvider(answers={"1": "- Cuánto: 9 €"}), limit=5, save=False)
    assert stats.needs_review == 1 and db.needs_review == [] and db.saved == []
