"""Request and response models of the search-service API (they also generate the OpenAPI spec)."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.recommend import AgeRange, InterestId
from common.models import BeneficiaryType, GrantStatus, Region

REGION_DESCRIPTION = (
    "Autonomous community of the grant, 'España' for grants of the State, or null for a local "
    "grant whose community is not known (it only appears in searches without a region filter)"
)


class SearchResult(BaseModel):
    bdns_code: str = Field(examples=["916969"])
    title: str
    issuing_body: str | None
    region: Region | None = Field(description=REGION_DESCRIPTION)
    deadline: date | None = Field(description="Last day to apply; null if the BDNS only gives it as text")
    status: GrantStatus = Field(description="'open', 'closed' or 'unknown' (no deadline date)")
    score: float = Field(description="Cosine similarity of the best matching chunk (higher is better)")
    snippet: str = Field(description="The most relevant fragment of the grant text")
    has_summary: bool = Field(description="Whether an AI summary is available in the detail view")
    variant_count: int = Field(
        default=0,
        description="Other near-identical grants of the same call that the search does not list (see the detail)",
    )


class SearchResponse(BaseModel):
    query: str
    results: list[SearchResult]
    min_score: float = Field(description="Score the best result must reach for the search to count as answered")
    approximate: bool = Field(
        default=False, description="The results are below the minimum score (only with approximate=true)"
    )
    approximate_available: bool = Field(
        default=False,
        description="No result reached the minimum, but there are weaker ones: ask with approximate=true",
    )
    rewritten_query: str | None = Field(
        default=None,
        description="The query the LLM wrote and the results come from (task 3.6); null if the query was used as typed",
    )


class AlertFilters(BaseModel):
    """The filters an alert keeps: the same as /grants/search."""

    region: Region | None = None
    beneficiary: BeneficiaryType | None = None


class MatchRequest(BaseModel):
    query_text: str = Field(min_length=2, max_length=500, examples=["becas Erasmus para máster"])
    filters: AlertFilters = AlertFilters()
    since: datetime = Field(description="Only grants first loaded, or whose text changed, after this moment")
    limit: int = Field(default=20, ge=1, le=50)


class Match(BaseModel):
    bdns_code: str
    title: str
    issuing_body: str | None
    region: Region | None
    deadline: date | None
    status: GrantStatus = Field(description="'open' or 'unknown': closed and cancelled grants are never matched")
    score: float


class MatchResponse(BaseModel):
    min_score: float = Field(description="Matches score at least this (MATCH_MIN_SCORE)")
    matches: list[Match]


class RecommendRequest(BaseModel):
    """The parts of a profile that recommendations use (never the user's name or email)."""

    interests: list[InterestId] = Field(min_length=1, max_length=13, examples=[["educacion", "movilidad"]])
    region: Region | None = Field(default=None, description="Without it, only grants of the State are recommended")
    beneficiary: BeneficiaryType | None = None
    age_range: AgeRange | None = None
    limit: int = Field(default=5, ge=1, le=10)


class Recommendation(BaseModel):
    bdns_code: str
    title: str
    issuing_body: str | None
    region: Region | None
    deadline: date | None
    status: GrantStatus = Field(description="'open' or 'unknown': closed and cancelled grants are never recommended")
    score: float
    snippet: str
    has_summary: bool
    variant_count: int = 0
    interests: list[InterestId] = Field(description="The interests of the profile whose search found it")
    reason: str = Field(
        description="Why it is recommended, in Spanish, e.g. 'Por tu interés en Cultura · En País Vasco'"
    )


class InterestQuery(BaseModel):
    interest: InterestId
    query: str = Field(description="The search written by hand for this interest and profile")


class RecommendResponse(BaseModel):
    min_score: float = Field(description="Recommendations score at least this (RECOMMEND_MIN_SCORE)")
    national_only: bool = Field(description="True when the profile has no region: only grants of the State")
    queries: list[InterestQuery]
    recommendations: list[Recommendation]


class GrantVariant(BaseModel):
    """Another grant of the same call: same issuing body, same official text, a title that starts
    the same (task 4.6). Usually the same call registered once per regime or line."""

    bdns_code: str
    title: str
    deadline: date | None
    status: GrantStatus


class GrantDetail(BaseModel):
    """One grant with everything the detail view shows."""

    bdns_code: str = Field(examples=["939853"])
    title: str
    issuing_body: str | None
    region: Region | None = Field(description=REGION_DESCRIPTION)
    beneficiary_types: list[BeneficiaryType]
    budget_eur: float | None = Field(description="Total budget of the call, in euros")
    open_date: date | None = Field(description="First day to apply")
    deadline: date | None = Field(description="Last day to apply; null if the BDNS only gives it as text")
    deadline_text: str | None = Field(description="Application period as text, when there is no deadline date")
    status: GrantStatus = Field(description="'open', 'closed', 'unknown' (no deadline date) or 'cancelled'")
    source_url: str = Field(description="Official page of the grant in the BDNS")
    boe_id: str | None = Field(description="BOE identifier, if the extract was published in the BOE")
    purpose: str | None = Field(description="Policy area, e.g. 'Cultura'")
    regulatory_bases: str | None = Field(description="Title of the regulatory bases")
    regulatory_bases_url: str | None = Field(description="Link to the regulatory bases")
    application_url: str | None = Field(description="Electronic office where the application is made")
    extract: str | None = Field(description="Official extract of the call, as plain text")
    text_source: Literal["extract", "fields", "pdf"] | None = Field(
        description="Text used for search: 'extract', 'fields' (no extract yet) or 'pdf'"
    )
    ai_summary: str | None = Field(description="Plain-language summary generated by an LLM (task 3.1)")
    ai_summary_model: str | None
    ai_summary_at: datetime | None
    updated_at: datetime = Field(description="Last time the ingestion updated this grant")
    assistant_enabled: bool = Field(
        description=(
            "Whether this server has an LLM for the assistant (LLM_PROVIDER is not 'none'). The assistant "
            "also needs text_source 'extract' or 'pdf'"
        )
    )
    variants: list[GrantVariant] = Field(
        default=[], description="The other grants of the same call (not cancelled); empty for most grants"
    )


class ErrorBody(BaseModel):
    code: str = Field(examples=["NOT_FOUND"])
    message: str


class ErrorResponse(BaseModel):
    """Error format shared by every GrantLens service."""

    error: ErrorBody


class AssistantRequest(BaseModel):
    bdns_code: str = Field(pattern=r"^\d{1,10}$", examples=["936969"])
    question: str = Field(min_length=5, max_length=500, examples=["¿Pueden pedirla estudiantes de máster?"])


class FragmentOut(BaseModel):
    """A fragment of the grant's official text given to the LLM, for the user to check."""

    number: int = Field(description="As cited in the answer: [1], [2]...")
    chunk_index: int = Field(description="Position of the fragment in the grant's text")
    text: str
    score: float = Field(description="Similarity to the question")


class AssistantResponse(BaseModel):
    answer: str
    fragments: list[FragmentOut]
    source_url: str = Field(description="Official page of the grant (BDNS)")
    disclaimer: str = Field(description='"Orientación, no asesoramiento legal..." (always shown with the answer)')
    model: str = Field(description="LLM that wrote the answer, e.g. ollama:qwen3:8b")
