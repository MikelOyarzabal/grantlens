"""Prompts for the LLM, in Spanish (the summaries are shown in the UI as they are).

The summary prompt (PLAN.md, section 7): answer only from the text of the grant, five bullets
at most (what, for whom, how much, deadline, key requirements), "no especificado" for any data
the text does not give. Never any personal data of the user: only public grant data goes in.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date

# The text of a grant sent to the LLM is cut to this many characters. A local model on an
# 8 GB GPU works with an 8K-token context; ~16,000 Spanish characters are ~4,500 tokens, which
# leaves room for the instructions and the answer. Most extracts are shorter; the longest
# (up to 85,000 characters) keep their beginning, where the BDNS extracts put the purpose,
# beneficiaries, amount and deadline. The prompt tells the model when the text was cut.
MAX_TEXT_CHARS = 16_000

# The five bullets, in this order. A missing bullet is a malformed answer.
SUMMARY_LABELS = ("Qué es", "Para quién", "Cuánto", "Plazo", "Requisitos clave")

SUMMARY_SYSTEM = """Eres un asistente que explica convocatorias de ayudas públicas españolas a ciudadanos, en un lenguaje claro y sencillo.

Reglas:
- Usa solo la información del texto de la convocatoria que te doy. No uses conocimientos externos ni supongas nada.
- Si un dato no aparece en el texto, escribe exactamente "no especificado". No lo inventes ni lo estimes.
- Escribe siempre en español, aunque el texto esté en otra lengua (catalán, euskera, gallego…).
- No copies párrafos enteros: resume. Cada viñeta, una o dos frases cortas.
- Cifras, fechas y plazos, tal como aparecen en el texto.
- "Para quién" son los beneficiarios que dice el texto (normalmente en su apartado "Beneficiarios"). No los confundas con las entidades que colaboran, se adhieren o gestionan la ayuda.

Responde únicamente con estas cinco líneas, en este orden y sin nada antes ni después:
- Qué es: (qué se subvenciona o se concede)
- Para quién: (quién puede solicitarla)
- Cuánto: (importe por beneficiario si aparece; si solo aparece el presupuesto total, dilo así: "presupuesto total de …")
- Plazo: (plazo de solicitud)
- Requisitos clave: (los dos o tres requisitos más importantes)"""


@dataclass(frozen=True)
class GrantText:
    """The public data of one grant that the summary is made from."""

    bdns_code: str
    title: str
    text: str  # official extract (full_text) or the text of the call's PDF (pdf_text)
    issuing_body: str | None = None
    region: str | None = None
    deadline: date | None = None
    deadline_text: str | None = None
    budget_eur: float | None = None


def cut_text(text: str, limit: int = MAX_TEXT_CHARS) -> tuple[str, bool]:
    """The text, cut between words to at most `limit` characters; and whether it was cut."""
    text = text.strip()
    if len(text) <= limit:
        return text, False
    cut = text[:limit]
    space = cut.rfind(" ")
    return (cut[:space] if space > limit * 0.8 else cut).rstrip(), True


def summary_user_message(grant: GrantText) -> str:
    """The grant's fields from the BDNS and its official text, as one message."""
    if grant.deadline:
        deadline = grant.deadline.strftime("%d/%m/%Y")
    else:
        deadline = grant.deadline_text or "no especificado"
    budget = f"{grant.budget_eur:,.0f} €".replace(",", ".") if grant.budget_eur else "no especificado"
    text, was_cut = cut_text(grant.text)
    note = "\n(El texto es largo y se ha recortado: resume solo lo que aparece.)" if was_cut else ""
    return (
        "Datos de la convocatoria en la Base de Datos Nacional de Subvenciones:\n"
        f"- Título: {grant.title}\n"
        f"- Órgano convocante: {grant.issuing_body or 'no especificado'}\n"
        f"- Ámbito: {grant.region or 'no especificado'}\n"
        f"- Fin del plazo de solicitud: {deadline}\n"
        f"- Presupuesto total: {budget}\n\n"
        f"Texto oficial de la convocatoria:{note}\n"
        f'"""\n{text}\n"""'
    )


class MalformedSummary(ValueError):
    """The model did not answer with the five bullets."""


_THINK_BLOCK = re.compile(r"<think>.*?(?:</think>|$)", re.DOTALL | re.IGNORECASE)


def strip_reasoning(raw: str) -> str:
    """Remove reasoning that leaked into the answer. Qwen3 is called with thinking off
    ("think": false), but if a <think>…</think> block still appears, it goes, also when it was
    never closed (the answer was cut) or only its closing tag is left."""
    raw = _THINK_BLOCK.sub("", raw)
    if "</think>" in raw.lower():
        raw = raw[raw.lower().rindex("</think>") + len("</think>") :]
    return raw


def clean_summary(raw: str) -> str:
    """Keep the five bullet lines, in a fixed format ("- Qué es: …"), or raise MalformedSummary.

    Small models sometimes add a preamble, bold labels or blank lines; those are removed.
    A reasoning block (<think>…</think>) is dropped too, in case the model writes one.
    """
    raw = strip_reasoning(raw)
    found: dict[str, str] = {}
    for line in raw.splitlines():
        line = line.strip().lstrip("-*•· ").replace("**", "").strip()
        for label in SUMMARY_LABELS:
            if line.lower().startswith(label.lower() + ":") and label not in found:
                value = line[len(label) + 1 :].strip()
                if value:
                    found[label] = value
                break
    missing = [label for label in SUMMARY_LABELS if label not in found]
    if missing:
        by_order = _by_order(raw)
        if by_order is None:
            raise MalformedSummary(f"missing bullets: {', '.join(missing)}")
        found = by_order
    return "\n".join(f"- {label}: {found[label]}" for label in SUMMARY_LABELS)


def _by_order(raw: str) -> dict[str, str] | None:
    """Some answers have the five lines in the right order but without their labels
    ("Ayudas para…", "Estudiantes de…"). With exactly five non-empty lines, they are taken in
    order; a line that does start with its own label loses it. Any other number of lines: None."""
    lines = [line.strip().lstrip("-*•· ").replace("**", "").strip() for line in raw.splitlines()]
    lines = [line for line in lines if line]
    if len(lines) != len(SUMMARY_LABELS):
        return None
    found = {}
    for label, line in zip(SUMMARY_LABELS, lines):
        if line.lower().startswith(label.lower() + ":"):
            line = line[len(label) + 1 :].strip()
        found[label] = line
    return found


# --- Eligibility assistant (task 3.5, optional): defined with the interface, used later. ---

ANSWER_SYSTEM = """Eres un asistente que responde dudas sobre convocatorias de ayudas públicas españolas.
Responde en español y solo con la información de los fragmentos que te doy. Si no está, di que no lo sabes.
Termina siempre con: "Orientación, no asesoramiento legal." """


def answer_user_message(question: str, chunks: list[str]) -> str:
    context = "\n\n".join(f'Fragmento {i + 1}:\n"""\n{chunk}\n"""' for i, chunk in enumerate(chunks))
    return f"{context}\n\nPregunta: {question}"
