# Build context is src/ (docker-compose.yml), so the shared common/ package can be copied.
FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/srv \
    HF_HOME=/srv/.cache/huggingface
# CPU-only PyTorch: the default Linux wheel includes CUDA and is ~2.5 GB larger.
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
COPY ingestion-worker/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY common ./common
COPY grants-db/migrations ./grants-db/migrations
COPY ingestion-worker/worker ./worker
CMD ["python", "-m", "worker.main"]
