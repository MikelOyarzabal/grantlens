# Build context is the repository root, so the shared common/ package can be copied.
FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/srv
COPY ingestion-worker/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY common ./common
COPY grants-db/migrations ./grants-db/migrations
COPY ingestion-worker/worker ./worker
CMD ["python", "-m", "worker.main"]
