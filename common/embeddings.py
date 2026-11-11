"""Text embeddings, shared by ingestion-worker (grant chunks) and search-service (queries).

The model is chosen with EMBEDDING_MODEL. It is loaded on first use, so importing this
module is cheap and tests can replace the embedder with a fake one.
"""

from __future__ import annotations

import os
from typing import Protocol

DEFAULT_MODEL = "sentence-transformers/paraphrase-multilingual-mpnet-base-v2"


class Embedder(Protocol):
    model_name: str

    @property
    def dimension(self) -> int: ...

    def encode(self, texts: list[str]) -> list[list[float]]: ...


class SentenceTransformerEmbedder:
    def __init__(self, model_name: str | None = None) -> None:
        self.model_name = model_name or os.environ.get("EMBEDDING_MODEL", DEFAULT_MODEL)
        self._model = None

    @property
    def model(self):
        if self._model is None:
            from sentence_transformers import SentenceTransformer  # heavy import (torch)

            self._model = SentenceTransformer(self.model_name)
        return self._model

    @property
    def dimension(self) -> int:
        return self.model.get_embedding_dimension()  # sentence-transformers >= 6

    def encode(self, texts: list[str]) -> list[list[float]]:
        # Normalised vectors, so cosine similarity in Qdrant behaves as expected.
        vectors = self.model.encode(texts, batch_size=32, normalize_embeddings=True)
        return vectors.tolist()
