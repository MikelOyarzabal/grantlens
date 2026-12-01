"""Tests for the fact check of AI summaries (common/llm/facts.py): amounts and dates."""

from decimal import Decimal

from common.llm.facts import find_dates, parse_number, summary_amounts, unsupported_facts

SOURCE = """Cuarto. Cuantía: se concederán 4 becas por un importe total bruto de 2000 euros cada una,
con el límite de 8.000,00 EUR. Quinto. Plazo: desde el 21 de octubre de 2026 hasta el
22/11/2026. Las prácticas se harán entre el 1 de enero y el 31 de diciembre de 2027."""


def test_numbers_in_spanish_formats():
    assert parse_number("2.000") == parse_number("2000") == parse_number("2 000") == Decimal(2000)
    assert parse_number("2.000,50") == Decimal("2000.5")
    assert parse_number("1.050.000") == Decimal(1050000)
    assert [v for _, v in summary_amounts("2.000 € al mes; presupuesto total de 8.000 euros")] == [2000, 8000]


def test_dates_in_several_formats():
    found = {d for _, d in find_dates("22/11/2026, 2026-11-22, 22-11-26, 22 de noviembre de 2026")}
    assert found == {(2026, 11, 22)}
    assert {d for _, d in find_dates("el 1 de enero")} == {(None, 1, 1)}
    assert {d for _, d in find_dates("fins al 5 de desembre de 2026")} == {(2026, 12, 5)}  # Catalan
    assert find_dates("artículo 31/2/2026") == []  # not a real date


def test_a_summary_whose_figures_are_all_in_the_text_passes():
    summary = """- Qué es: Becas de prácticas.
- Para quién: Estudiantes con discapacidad.
- Cuánto: Importe por beneficiario de 2.000 €; presupuesto total de 8000 euros
- Plazo: Desde el 21/10/2026 hasta el 22 de noviembre de 2026
- Requisitos clave: Prácticas entre el 1 de enero de 2027 y el 31/12/2027."""
    assert unsupported_facts(summary, SOURCE) == []


def test_an_amount_or_a_date_not_in_the_text_is_reported():
    summary = """- Cuánto: 2.500 € por beneficiario; presupuesto total de 8.000 €
- Plazo: Hasta el 30/11/2026"""
    assert unsupported_facts(summary, SOURCE) == [
        "importe '2.500 €' no está en el texto",
        "fecha '30/11/2026' no está en el texto",
    ]


def test_a_sum_the_model_worked_out_is_not_in_the_text():
    # 4 becas x 2.000 € written as 8.400 € (or any other figure the text does not give).
    assert unsupported_facts("- Cuánto: 8.400 € en total", SOURCE) == ["importe '8.400 €' no está en el texto"]


def test_a_date_without_year_matches_by_day_and_month():
    assert unsupported_facts("- Plazo: hasta el 22 de noviembre", SOURCE) == []
    assert unsupported_facts("- Plazo: hasta el 23 de noviembre", SOURCE) == [
        "fecha '23 de noviembre' no está en el texto"
    ]


def test_amounts_after_a_leader_of_dots_are_found():
    # Real case (grant 939592): the amounts are written after a line of dots.
    source = (
        "Para gastos de inversión..........1000 €  Para gastos corrientes.......600 € Hasta 70 Km....103,00 €/curso"
    )
    summary = "- Cuánto: máximo 1.000 € para inversión, 600 € para gastos corrientes y 103 € por curso"
    assert unsupported_facts(summary, source) == []
    # But the digits after a decimal point are not a number of their own: "8.510,08" gives no "08".
    assert unsupported_facts("- Cuánto: 8 €", "Presupuesto: 8.510,08 €") == ["importe '8 €' no está en el texto"]
