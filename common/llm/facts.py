"""Check that the amounts (€) and dates of an AI summary also appear in the grant's source.

An LLM can copy a figure wrong or make one up. Before a summary is saved, every amount in euros
and every date it contains must be found in the source: the official text of the grant plus the
BDNS fields the model was given (total budget and deadline). Formats are normalized, so
"2.000 €", "2000 euros" and "2.000,00 EUR" are the same amount, and "22/11/2026",
"22-11-2026" and "22 de noviembre de 2026" are the same date. A date without a year
("22 de noviembre") matches any source date with that day and month.

Only what can be checked mechanically is checked: a wrong name or a wrong group of
beneficiaries is not caught here.
"""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal, InvalidOperation

# Month names in Spanish, Catalan and Galician (the BDNS extracts of their communities).
MONTHS = {
    "enero": 1, "febrero": 2, "marzo": 3, "abril": 4, "mayo": 5, "junio": 6, "julio": 7,
    "agosto": 8, "septiembre": 9, "setiembre": 9, "octubre": 10, "noviembre": 11, "diciembre": 12,
    "gener": 1, "febrer": 2, "març": 3, "marc": 3, "maig": 5, "juny": 6, "juliol": 7,
    "setembre": 9, "novembre": 11, "desembre": 12,
    "xaneiro": 1, "febreiro": 2, "maio": 5, "xuño": 6, "xullo": 7, "setembro": 9,
    "outubro": 10, "novembro": 11, "decembro": 12,
}  # fmt: skip
_MONTH = "|".join(sorted(MONTHS, key=len, reverse=True))

# A number as written in Spanish texts: 2.000 / 2 000 / 2000 / 2.000,50 / 1.050.000
_NUMBER = r"\d{1,3}(?:[.\s ]\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?"
# An amount in the summary: a number followed by € / euros / EUR.
_AMOUNT = re.compile(rf"({_NUMBER})\s*(?:€|euros?\b|eur\b)", re.IGNORECASE)
# Not preceded by a digit or by "digit + separator" (inside another number), but a number after
# a leader of dots ("Para inversión ..........1000 €") counts.
_ANY_NUMBER = re.compile(rf"(?<!\d)(?<!\d[.,])({_NUMBER})(?![\d])")
# The same without spaces as thousands separators: in the source, "artículo 5 200 personas"
# must also give 5 and 200, not only 5200.
_ANY_NUMBER_NO_SPACE = re.compile(r"(?<!\d)(?<!\d[.,])(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)(?![\d])")

_NUMERIC_DATE = re.compile(r"(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)")
_ISO_DATE = re.compile(r"(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)")
_TEXT_DATE = re.compile(
    rf"(?<!\d)(\d{{1,2}})(?:º|\.º)?\s+(?:de\s+|d['’]\s*)?({_MONTH})\b(?:\s+(?:de\s+|del\s+)?(\d{{4}}))?",
    re.IGNORECASE,
)


def parse_number(text: str) -> Decimal | None:
    """ "2.000,50" -> 2000.50; "2 000" -> 2000; "1.050" -> 1050 (a dot before 3 digits is
    a thousands separator in Spanish)."""
    text = re.sub(r"[\s .]", "", text).replace(",", ".")
    try:
        return Decimal(text).normalize()
    except InvalidOperation:
        return None


def summary_amounts(summary: str) -> list[tuple[str, Decimal]]:
    found = []
    for match in _AMOUNT.finditer(summary):
        value = parse_number(match.group(1))
        if value is not None:
            found.append((match.group(0).strip(), value))
    return found


def source_numbers(source: str) -> set[Decimal]:
    """Every number in the source, euros or not ("una cuantía de 2.000" also counts)."""
    matches = [*_ANY_NUMBER.finditer(source), *_ANY_NUMBER_NO_SPACE.finditer(source)]
    return {v for m in matches if (v := parse_number(m.group(1))) is not None}


def _year(text: str | None) -> int | None:
    if not text:
        return None
    year = int(text)
    return year + 2000 if year < 100 else year


def _make(year: int | None, month: int, day: int) -> tuple[int | None, int, int] | None:
    try:
        date(year or 2000, month, day)  # validates day and month (2000 is a leap year)
    except ValueError:
        return None
    return (year, month, day)


def find_dates(text: str) -> list[tuple[str, tuple[int | None, int, int]]]:
    """(as written, (year or None, month, day)) for every date in the text."""
    found = []
    for m in _ISO_DATE.finditer(text):
        if d := _make(int(m.group(1)), int(m.group(2)), int(m.group(3))):
            found.append((m.group(0), d))
    for m in _NUMERIC_DATE.finditer(text):
        if d := _make(_year(m.group(3)), int(m.group(2)), int(m.group(1))):
            found.append((m.group(0), d))
    for m in _TEXT_DATE.finditer(text):
        if d := _make(_year(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1))):
            found.append((m.group(0).strip(), d))
    return found


def unsupported_facts(summary: str, source: str) -> list[str]:
    """The amounts and dates of the summary that are not in the source (empty: all found)."""
    problems = []
    numbers = source_numbers(source)
    for written, value in summary_amounts(summary):
        if value not in numbers:
            problems.append(f"importe {written!r} no está en el texto")

    source_dates = {d for _, d in find_dates(source)}
    day_months = {(m, d) for _, m, d in source_dates}
    for written, (year, month, day) in find_dates(summary):
        if year is None:
            ok = (month, day) in day_months
        else:
            # A source date without a year ("hasta el 22 de noviembre") also supports it.
            ok = (year, month, day) in source_dates or (None, month, day) in source_dates
        if not ok:
            problems.append(f"fecha {written!r} no está en el texto")
    return problems
