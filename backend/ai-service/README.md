# BD CRM AI service

This FastAPI service provides optional AI candidate-to-requirement matching through OpenAI. It does not connect to the CRM database. The CRM API authenticates the user, checks access to the selected requirement, and sends only role-relevant profile fields to this service. Candidate names, email addresses, phone numbers, resumes, and notes are excluded.

Suggested scores and explanations are screening aids only. A recruiter must review a profile and explicitly add it to a requirement; AI output is never saved as a hiring decision.

Run after installing Python dependencies:

```bash
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --port 8001
```

Configure the AI service environment from `.env.example` with `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-4o-mini`), and a long random `AI_SERVICE_SHARED_KEY`. Configure the CRM API with `AI_SERVICE_URL=http://localhost:8001` and the same `AI_SERVICE_SHARED_KEY`. Keep both keys on the server; never put them in Vite variables or browser code. If AI is not configured, the CRM displays its transparent demo match scores instead.
