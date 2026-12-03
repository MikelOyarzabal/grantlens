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
    for label, line in zip(SUMMARY_LABELS, lines, strict=True):  # same length, checked above
        if line.lower().startswith(label.lower() + ":"):
            line = line[len(label) + 1 :].strip()
        found[label] = line
    return found


# --- Assistant "¿Cumplo los requisitos?" (task 3.5) ---

# The exact sentence for an answer that is not in the fragments (the client shows it as is).
NOT_SPECIFIED = "La convocatoria no lo especifica."

# Rules: only the fragments; the fixed sentence when the answer is not there; never a verdict on
# whether the person is eligible (that is for the official call and the issuing body). The notice
# "Orientación, no asesoramiento legal" and the link to the official call are added by the client.
ANSWER_SYSTEM = f"""Eres el asistente de GrantLens. Ayudas a una persona a entender qué pide una convocatoria de ayudas públicas españolas, a partir de unos fragmentos de su texto oficial.

Reglas:
- Responde solo con la información de los fragmentos. No uses conocimientos externos ni supongas nada que no esté escrito.
- Lee todos los fragmentos antes de responder. Si alguno contiene la respuesta, aunque sea en parte, responde con lo que dice. No digas que la convocatoria no indica algo que aparece en un fragmento.
- Solo si ningún fragmento contiene la respuesta, empieza exactamente con: "{NOT_SPECIFIED}" Después puedes añadir, en una frase, qué dice el texto que esté relacionado, si lo hay.
- Nunca digas si la persona cumple o no los requisitos, ni si puede o no puede pedir la ayuda, aunque te lo pregunte. Si la pregunta incluye datos de la persona (edad, dónde vive, desde cuándo…), no los compares con los requisitos: explica qué exige la convocatoria sobre eso, para que lo compruebe ella misma.
- Indica de qué fragmento sale cada dato con su número entre corchetes, por ejemplo [2].
- Responde en español, en un máximo de 120 palabras, con frases claras y sin títulos."""


def answer_user_message(question: str, chunks: list[str], title: str | None = None) -> str:
    """The question with the numbered fragments ([1], [2]...) of the grant."""
    context = "\n\n".join(f'[{i + 1}]\n"""\n{chunk.strip()}\n"""' for i, chunk in enumerate(chunks))
    head = f"Convocatoria: {title}\n\n" if title else ""
    # The rules that matter most, again after the question: a small model follows best what it
    # read last (without this, qwen3:8b answered "tu edad y lugar de residencia cumplen...").
    return (
        f"{head}Fragmentos del texto oficial:\n\n{context}\n\nPregunta: {question.strip()}\n\n"
        "Recuerda: responde solo con lo que dicen los fragmentos y cita su número. No digas si la "
        "persona cumple o no los requisitos ni valores sus datos personales: explica qué exige la "
        f'convocatoria. Usa "{NOT_SPECIFIED}" solo si ningún fragmento responde a la pregunta.'
    )


_CITATION = re.compile(r"\[\d+\]")


def drop_trailing_not_specified(answer: str) -> str:
    """Remove a closing "La convocatoria no lo especifica." from an answer that cites fragments.

    The prompt allows that sentence only when no fragment answers, and then at the start. qwen3:8b
    sometimes lists the requirements with their citations and still ends with it (936415, "¿Cumplo
    los requisitos?", demo rehearsal of 3 Dec), which contradicts the answer. The prompt is not
    changed: the evaluated answers stay as they are, and this only cuts that last sentence."""
    text = answer.rstrip()
    if not text.endswith(NOT_SPECIFIED):
        return answer
    before = text[: -len(NOT_SPECIFIED)].rstrip()
    if not _CITATION.search(before):
        return answer  # the whole answer is "no lo especifica" (with or without more): it stands
    return before


class TrailingNotSpecifiedFilter:
    """drop_trailing_not_specified for a streamed answer. Text that could be the start of the
    sentence is held back until the next piece shows it is not the end of the answer; everything
    else passes through at once."""

    def __init__(self) -> None:
        self._sent = ""  # text already passed on, to know whether it cites a fragment
        self._held = ""

    def feed(self, piece: str) -> str:
        text = self._held + piece
        cut = self._hold_from(text)
        self._held = text[cut:]
        out = text[:cut]
        self._sent += out
        return out

    def finish(self) -> str:
        held, self._held = self._held, ""
        if held.strip() == NOT_SPECIFIED and _CITATION.search(self._sent):
            return ""
        return held

    @staticmethod
    def _hold_from(text: str) -> int:
        """Where the held-back tail starts: the earliest point from which the rest (whitespace
        included) could still be, or already is, the whole sentence at the end of the answer."""
        for i in range(len(text)):
            if i and not text[i - 1].isspace() and not text[i].isspace():
                continue  # the sentence starts a word
            tail = text[i:].lstrip()
            if tail and NOT_SPECIFIED.startswith(tail):
                return i
        return len(text)


class StreamCleaner:
    """Removes reasoning from a streamed answer, piece by piece (like strip_reasoning does with a
    whole one): a <think>…</think> block, or a stray "</think>" at the start, which qwen3:8b
    writes with /no_think. Text is held back only while it could still be the start of a tag."""

    def __init__(self) -> None:
        self._buffer = ""
        self._started = False  # the real answer has begun: from here on, text passes through

    def feed(self, piece: str) -> str:
        if self._started:
            return piece
        self._buffer += piece
        text = self._buffer.lstrip()
        if text.startswith("<think>"):
            end = text.find("</think>")
            if end < 0:
                return ""  # still reasoning
            text = text[end + len("</think>") :]
        elif text.startswith("</think>"):
            text = text[len("</think>") :]
        elif "<think>".startswith(text) or "</think>".startswith(text):
            return ""  # could still become a tag: wait for more
        text = text.lstrip()
        if not text:
            self._buffer = ""
            return ""
        self._started = True
        self._buffer = ""
        return text

    def finish(self) -> str:
        """What is left at the end (a short answer that looked like the start of a tag)."""
        rest, self._buffer = ("" if self._started else self._buffer.strip()), ""
        return "" if rest.startswith(("<think>", "</think>")) else rest


# ---------- query rewriting (task 3.6) ----------

REWRITE_SYSTEM = """Reescribes búsquedas de ayudas públicas españolas para un buscador semántico.
Convierte lo que escribe la persona en una búsqueda breve con las palabras que usaría el título de una convocatoria oficial: tipo de ayuda, finalidad y a quién va dirigida.

Reglas:
- Mantén el lugar, la edad, el colectivo y los demás datos que dé la persona. No añadas ninguno que no haya dicho: tampoco "España" ni otro lugar.
- No uses huecos ni marcadores como [provincia], <ciudad> o "XXX".
- No inventes requisitos ni importes.
- Si el texto no trata de ayudas, becas o subvenciones, o no se entiende, devuélvelo igual.
- Responde solo con la búsqueda reescrita, en una línea, sin comillas ni explicaciones."""

# Placeholders a model may leave in the query: "[provincia]", "<ciudad>", "{lugar}", "XXX".
_PLACEHOLDER = re.compile(r"[\[<{][^\]>}]*[\]>}]|\bX{3,}\b")
_SPAIN = re.compile(r"\s*,?\s*\b(?:en|de|para|por toda)\s+(?:toda\s+)?españa\b|\s*,?\s*\bespaña\b", re.IGNORECASE)
REWRITE_MAX_CHARS = 200


def rewrite_user_message(query: str) -> str:
    return f"Búsqueda: {query}"


def clean_rewrite(raw: str, original: str) -> str | None:
    """The rewritten query, or None if it cannot be used (empty, too long, a placeholder left in).
    "España" is removed unless the person wrote it: it pushes the search towards national calls."""
    lines = [line.strip() for line in strip_reasoning(raw).splitlines() if line.strip()]
    if not lines:
        return None
    text = lines[-1].strip().strip("\"'«»“”").strip()
    text = re.sub(r"^(?:búsqueda(?: reescrita)?\s*:\s*)", "", text, flags=re.IGNORECASE).strip()
    if _PLACEHOLDER.search(text):
        return None
    if not re.search(r"\bespaña\b", original, re.IGNORECASE):
        text = _SPAIN.sub("", text).strip(" ,.")
    if not text or len(text) > REWRITE_MAX_CHARS:
        return None
    return text
