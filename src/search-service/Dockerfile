# Build context is src/ (docker-compose.yml), so the shared common/ package can be copied.
FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/srv \
    HF_HOME=/srv/.cache/huggingface
# CPU-only PyTorch (for the query embeddings): the default Linux wheel includes CUDA.
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
COPY search-service/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY common ./common
COPY grants-db/migrations ./grants-db/migrations
COPY search-service/app ./app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
