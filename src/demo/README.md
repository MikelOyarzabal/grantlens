# Demo data

`grants.json.gz` is a snapshot of grants-db for the demo (task 4.4): 400 grants still open on the
delivery day or without a deadline date, with their official texts and AI summaries, chosen first
among the best matches of the demo queries. It lets GrantLens run without the BDNS and without an
LLM. The vectors are not included: loading it embeds the grants again (about 3 minutes on a CPU).

From the `src/` folder, with the stack running:

```powershell
docker compose exec ingestion-worker python -m worker.demo_data --load
```

To write it again from the current grants-db (the final export was planned for 12 Dec 2026, task 4.4b):

```powershell
docker compose exec ingestion-worker python -m worker.demo_data --export --on 2026-12-15
```

Details and options: `python -m worker.demo_data --help` and the docstring of
[`ingestion-worker/worker/demo_data.py`](../ingestion-worker/worker/demo_data.py).
