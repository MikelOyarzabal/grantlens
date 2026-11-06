from fastapi import FastAPI

app = FastAPI(
    title="GrantLens search-service",
    version="0.1.0",
    description="Semantic search over Spanish public grants.",
)

# Routes are added in later tasks (0.3: /health).
