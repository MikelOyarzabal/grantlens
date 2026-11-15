"""Request and response models of the search-service API (they also generate the OpenAPI spec)."""

from datetime import date

from pydantic import BaseModel, Field

from common.models import GrantStatus, Region


class SearchResult(BaseModel):
    bdns_code: str = Field(examples=["916969"])
    title: str
    issuing_body: str | None
    region: Region
    deadline: date | None = Field(description="Last day to apply; null if the BDNS only gives it as text")
    status: GrantStatus = Field(description="'open', 'closed' or 'unknown' (no deadline date)")
    score: float = Field(description="Cosine similarity of the best matching chunk (higher is better)")
    snippet: str = Field(description="The most relevant fragment of the grant text")
    has_summary: bool = Field(description="Whether an AI summary is available in the detail view")


class SearchResponse(BaseModel):
    query: str
    results: list[SearchResult]


class ErrorBody(BaseModel):
    code: str = Field(examples=["NOT_FOUND"])
    message: str


class ErrorResponse(BaseModel):
    """Error format shared by every GrantLens service."""

    error: ErrorBody
