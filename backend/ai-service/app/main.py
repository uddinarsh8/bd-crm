import json
from typing import Any

import httpx
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    ai_service_shared_key: str = ""
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


settings = Settings()

app = FastAPI(
    title="BD CRM AI Service",
    description="Optional AI capabilities called by the authorized Python CRM API.",
    version="0.2.0",
)


class CandidateInput(BaseModel):
    candidateId: str = Field(max_length=80)
    designation: str | None = Field(default=None, max_length=160)
    skills: list[str] = Field(default_factory=list, max_length=60)
    experienceYears: float | None = Field(default=None, ge=0, le=60)
    location: str | None = Field(default=None, max_length=100)


class MatchRequest(BaseModel):
    roleTitle: str = Field(max_length=160)
    keySkills: str | None = Field(default=None, max_length=2000)
    experienceRange: str | None = Field(default=None, max_length=100)
    workLocation: str | None = Field(default=None, max_length=100)
    candidates: list[CandidateInput] = Field(min_length=1, max_length=100)


@app.get("/health", tags=["health"])
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "BD CRM AI Service",
        "featuresEnabled": bool(settings.openai_api_key and settings.ai_service_shared_key),
        "matchingModel": settings.openai_model,
    }


@app.post("/match-candidates", tags=["candidate matching"])
async def match_candidates(payload: MatchRequest, x_ai_service_key: str | None = Header(default=None)) -> dict[str, Any]:
    shared_key = settings.ai_service_shared_key
    api_key = settings.openai_api_key
    if not shared_key or x_ai_service_key != shared_key:
        raise HTTPException(401, "AI service authentication failed.")
    if not api_key:
        raise HTTPException(503, "AI matching is not configured. Add an OpenAI API key to the AI service.")

    # Candidate names, email addresses, phone numbers, resumes and notes are intentionally
    # excluded. Only role-relevant fields required for a skills/experience/location fit are sent.
    candidate_data = [candidate.model_dump() for candidate in payload.candidates]
    system_prompt = (
        "You assist a recruiter by comparing structured candidate profile facts with one staffing requirement. "
        "Do not infer qualifications that are not present. Treat missing profile fields as unknown, not as a mismatch. "
        "Return only valid JSON with a matches array. Each item must contain candidateId, score (integer 0-100), "
        "matchedSkills (use labels from the requirement when possible), missingSkills (requirement labels not evidenced), "
        "experienceFit (match|partial|unknown|mismatch), locationFit (match|partial|unknown|mismatch), "
        "explanation (one short sentence grounded in provided facts), and recommendation (short review suggestion). "
        "The score is only a screening aid and must never be represented as an automated hiring decision."
    )
    user_prompt = json.dumps({
        "requirement": {
            "roleTitle": payload.roleTitle,
            "skills": payload.keySkills,
            "experienceRange": payload.experienceRange,
            "workLocation": payload.workLocation,
        },
        "candidates": candidate_data,
    }, ensure_ascii=False)

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(35.0, connect=8.0)) as client:
            response = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={
                    "model": settings.openai_model,
                    "temperature": 0.1,
                    "max_tokens": 5000,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            response.raise_for_status()
            result = response.json()
            content = result["choices"][0]["message"]["content"]
            parsed = json.loads(content)
    except (httpx.HTTPError, KeyError, IndexError, TypeError, json.JSONDecodeError) as error:
        raise HTTPException(502, "AI candidate matching is temporarily unavailable.") from error

    allowed_ids = {candidate.candidateId for candidate in payload.candidates}
    matches = []
    for item in parsed.get("matches", []):
        if not isinstance(item, dict) or item.get("candidateId") not in allowed_ids:
            continue
        try:
            score = max(0, min(100, int(item.get("score", 0))))
        except (TypeError, ValueError):
            score = 0
        matches.append({
            "candidateId": item["candidateId"],
            "score": score,
            "matchedSkills": [str(value)[:100] for value in item.get("matchedSkills", []) if isinstance(value, str)][:30],
            "missingSkills": [str(value)[:100] for value in item.get("missingSkills", []) if isinstance(value, str)][:30],
            "experienceFit": str(item.get("experienceFit", "unknown"))[:20],
            "locationFit": str(item.get("locationFit", "unknown"))[:20],
            "explanation": str(item.get("explanation", "Review the available profile details."))[:400],
            "recommendation": str(item.get("recommendation", "Review the profile manually."))[:240],
        })
    return {"provider": "OpenAI", "model": settings.openai_model, "matches": matches}
