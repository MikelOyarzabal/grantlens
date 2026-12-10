# Demo data

`grants.json.gz` is a snapshot of grants-db for the demo (task 4.4): 400 grants still open on the
delivery day or without a deadline date, with their official texts and AI summaries, chosen first
among the best matches of the demo queries (the searches of the demo script in
[`docs/demo-checklist.md`](../../docs/demo-checklist.md) come first). It lets GrantLens run without
the BDNS and without an LLM. The vectors are not included: loading it embeds the grants again (about
3 minutes on a CPU).

**Final export: 9 Dec 2026** (task 4.4b), after that day's BDNS load, with `--on 2026-12-15`: 400
grants, 352 with an AI summary, 1.17 MB. It includes the six grants of the demo script (937990,
940178, 939412, 938979, 941284 and 944167).

From the `src/` folder, with the stack running. The worker is stopped first because the demo data
cannot be loaded while it is loading from the BDNS, which it does as soon as it starts on a fresh
install (its first load takes 2–3 hours); started again, it goes on in the background:

```powershell
docker compose stop ingestion-worker
```
```powershell
docker compose run --rm ingestion-worker python -m worker.demo_data --load
```
```powershell
docker compose start ingestion-worker
```

(When no load is running, `docker compose exec ingestion-worker python -m worker.demo_data --load`
also works.)

To write it again from the current grants-db (then check that the grants of the demo script are still in it):

```powershell
docker compose exec ingestion-worker python -m worker.demo_data --export --on 2026-12-15
```

Details and options: `python -m worker.demo_data --help` and the docstring of
[`ingestion-worker/worker/demo_data.py`](../ingestion-worker/worker/demo_data.py).
