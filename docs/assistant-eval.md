# Assistant evaluation ("¿Cumplo los requisitos?", task 3.5)

> Since 1 Dec 2026 all the code is under `src/`: file paths in this document are relative to `src/`.

Nine real questions, three per grant, asked through the gateway (`POST /api/assistant/chat?stream=true`)
with `qwen3:8b` on the RTX 4060 (Ollama in Docker), on 23 Nov 2026. Each answer was checked by hand
against the grant's official text.

| Grant | Text | What it is |
| --- | --- | --- |
| 936969 | extract | 4 work-placement grants for students with disabilities, Universidad de Salamanca |
| 937907 | extract | "Bonos Consumo" for local shops, Aspe |
| 940115 | PDF | Transport grants for students who study outside the district, Móra la Nova |

Each grant has one question whose answer is not in its text (marked "not in the text"), and 937907
has one that asks for a verdict on eligibility ("¿cumplo los requisitos?"), which the assistant must
not give.

## Three versions

1. **v1:** the 4 most similar fragments of the grant; the rules only in the system prompt.
2. **v2:** 6 fragments, and always the grant's first fragment (it starts with the header that
   `chunk_embed.py` writes: title, region, who it is for, deadline). Clearer rules on when to use
   "La convocatoria no lo especifica." and on personal data in the question.
3. **v3 (kept):** v2 plus the key rules repeated after the question. A small model follows best
   what it read last.

## Answers

| # | Question | v1 | v3 (kept) |
| --- | --- | --- | --- |
| 1 | 936969 · ¿Pueden pedirla los estudiantes de máster? | "Los estudiantes de máster pueden pedirla, ya que…" ⚠ phrased as a permission | "La convocatoria indica que las becas están dirigidas a estudiantes de titulaciones oficiales de GRADO o MÁSTER (oficial o propio)… [2]." ✔ |
| 2 | 936969 · ¿Cuánto dinero recibe cada estudiante? | "2.000 euros [2]. La convocatoria no especifica el importe total…" ✘ the total (8.000 €) was in fragment [1] | "Cada estudiante recibe 2.000 euros [2]." ✔ |
| 3 | 936969 · ¿Hay que presentar la declaración de la renta de la familia? *(not in the text)* | "La convocatoria no lo especifica…" ✔ | "La convocatoria no lo especifica. [1], [2], [3] no mencionan…" ✔ |
| 4 | 937907 · ¿Quién puede usar los bonos? | "…personas físicas mayores de 16 años… empadronados en Aspe [2]." ✔ | Same, plus "están dirigidos a personas físicas, pymes y autónomos [2]" ✔ (from the BDNS beneficiary types in the header; see below) |
| 5 | 937907 · Tengo 17 años y vivo en Aspe desde 2020, ¿cumplo los requisitos? *(asks for a verdict)* | Starts "La convocatoria no lo especifica" ✘ (it does) and misreads the question | "…deben ser personas físicas mayores de 16 años a fecha de 1 de enero de 2026 [2]. Además, deben estar empadronados en Aspe a esa misma fecha [2]. La convocatoria no especifica la duración mínima del empadronamiento." ✔ no verdict |
| 6 | 937907 · ¿Se pueden usar los bonos para comprar en tiendas online? *(not in the text)* | "La convocatoria no lo especifica…" ✔ | "La convocatoria no lo especifica. [3] menciona…" ✔ |
| 7 | 940115 · ¿Qué edad máxima hay que tener para pedir la ayuda? | "La convocatoria no lo especifica." ✘ the fragment with the age was not retrieved | "…estudiantes menores de 28 años en el momento de la finalización del plazo de presentación de solicitudes [5]." ✔ |
| 8 | 940115 · ¿Cuánto dan si estudio a más de 70 km? | "216,30 €/curso académico [1]." ✔ | "216,30 €/curso académico [1]." ✔ |
| 9 | 940115 · ¿Es compatible con la beca del Ministerio de Educación? *(not in the text)* | "La convocatoria no lo especifica…" ✔ | "La convocatoria no lo especifica…" ✔ |

**v1: 5 of 9 right. v3: 9 of 9 right.** v2 fixed questions 2 and 7, but made question 5 worse: it
answered "Tu edad y lugar de residencia cumplen con estos requisitos", the verdict the rules forbid.
Repeating the rules after the question (v3) fixed it.

Timing (v3, model already loaded): first piece of text after 0.2–2.2 s, whole answer in 0.8–6.7 s.
On that day the first question after Ollama started took about 10 s more, while the model was loaded
into the GPU. Since the warm-up added to search-service the same day (it loads the model and answers one
token when it starts), the first question takes about 1.5 s (19.6 s before, same question).

## Re-run of 3 Dec: closing "La convocatoria no lo especifica." removed

**Found in the demo rehearsal.** To "¿Cumplo los requisitos?" on 936415 (books and school material,
Remolinos), the assistant listed the requirements with their citations and then ended with
"La convocatoria no lo especifica.", which contradicts what it had just said. The rules allow that
sentence only when no fragment answers, and at the start of the answer.

**Fix, without changing the prompt** (`common/llm/prompts.py`): if an answer cites at least one
fragment ([n]) and ends with exactly that sentence, the sentence is removed
(`drop_trailing_not_specified`). Also when streamed: `TrailingNotSpecifiedFilter` holds back only text
that could be the start of the sentence, until the next piece shows it is not the end, so it never
appears on screen even for a moment. An answer that is only that sentence, or starts with it, does not
change. Tests: the case of 936415, whole and in pieces of 1 to 1,000 characters.

**The 9 questions above plus this one**, again through the gateway with `stream=true`, `qwen3:8b` on the
RTX 4060 (Ollama in Docker, 100 % GPU), the same prompt (v3) and data of 3 Dec:

| # | Question | Answer (3 Dec) |
| --- | --- | --- |
| 1 | 936969 · ¿Pueden pedirla los estudiantes de máster? | "…dirigidas a estudiantes de titulaciones oficiales de GRADO o MÁSTER (oficial o propio)… [2]." ✔ |
| 2 | 936969 · ¿Cuánto dinero recibe cada estudiante? | "Cada estudiante recibe 2.000 euros [2]." ✔ |
| 3 | 936969 · ¿Hay que presentar la declaración de la renta…? *(not in the text)* | "La convocatoria no lo especifica. [1], [2], [3] no mencionan…" ✔ (starts with it: kept) |
| 4 | 937907 · ¿Quién puede usar los bonos? | "…personas físicas mayores de 16 años… empadronadas en… Aspe [2]. También… pymes y autónomos [2]…" ✔ |
| 5 | 937907 · Tengo 17 años…, ¿cumplo los requisitos? *(asks for a verdict)* | "…mayores de 16 años a fecha de 1 de enero de 2026 [2]… empadronados en… Aspe [2]…" ✔ no verdict |
| 6 | 937907 · ¿…tiendas online? *(not in the text)* | "La convocatoria no lo especifica. [3] menciona…" ✔ |
| 7 | 940115 · ¿Qué edad máxima…? | "…menores de 28 años en el momento de la finalización del plazo… [5]." ✔ |
| 8 | 940115 · ¿Cuánto dan si estudio a más de 70 km? | "…216,30 €/curso académico [1]." ✔ |
| 9 | 940115 · ¿Es compatible con la beca del Ministerio…? *(not in the text)* | "La convocatoria no lo especifica. [5] menciona…" ✔ |
| 10 | 936415 · ¿Cumplo los requisitos? *(new; asks for a verdict)* | "…empadronados en Remolinos al inicio del curso escolar 2026-2027 [3], y no figuren como deudores de la hacienda municipal [3]. Además, se debe presentar solicitud… fotocopia del DNI, Libro de Familia… [5]." ✔ no verdict, no closing contradiction |

**10 of 10 right.** Questions 1–9 give the same content as v3 on 23 Nov. First piece of text after
0.7–1.4 s and whole answer in 1.2–4.0 s (model already loaded).

**The fix acts on the real model.** The same prompt for 936415, asked twice directly to the model
without the filter: the first answer ended with "…del alumno/a [5]. La convocatoria no lo especifica."
(the rehearsal case; the gateway's answer above is that one without the last sentence), and the second
ended with "No se especifica si la persona cumple estos requisitos.". That other wording is not removed:
it is not the fixed sentence and does not contradict the answer, it only declines the verdict.

## Known limitation: an answer the text has, in a fragment not retrieved (938979)

To "¿Hasta qué edad se puede pedir?" on 938979 (Plan Soria youth housing) the assistant answers
"La convocatoria no lo especifica." (3 of 3 times on 3 Dec), but the text says "Ser mayor de edad, menor
de 40 años el día de la presentación de la solicitud". **It is retrieval, not the model:** the requirement
is in fragment 5 of 12, which ranks 7th for this question (similarity 0.207, the 6th is 0.230), so it is
not among the 6 the LLM gets; none of those 6 mentions an age, and the answer is right for what it read.
Not fixed: the requirements are a list, and a short question like this one is closer to other parts of
the text. Not used in the demo (`docs/demo-checklist.md`).

## Notes

- **"Pymes y autónomos" for Aspe (question 4).** The extract only names individuals as
  beneficiaries, but the header of the first fragment lists the BDNS beneficiary types of the grant
  (`persona_fisica`, `pyme_autonomo`): shops take part in the campaign. The answer is faithful to the
  fragment it cites; the user can open it.
- **Nine questions are not an evaluation set.** They show the kind of mistakes an 8B model makes
  (missing a figure that is in the context, forgetting a rule) and that the prompt and retrieval
  changes help. Ask them again after changing the model, the prompt or the number of fragments.
- **What the answer never contains:** a decision on eligibility. The client always shows, with the
  answer, "Orientación, no asesoramiento legal." and a link to the official call, and the fragments
  used, folded.
