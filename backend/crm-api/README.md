# Deploy the CRM API for the demo

This FastAPI service provides shared PostgreSQL data, password sign-in, role checks, audit history, imports, and CRM workflows. Candidate matching can call the separate optional `backend/ai-service`; when that service is not configured, the frontend clearly shows its transparent demo scoring instead.

## Services

- Frontend: the existing Vercel project rooted at `frontend/`.
- API: create a separate Vercel project from the same GitHub repository, with Root Directory set to `backend/crm-api`.
- Database: create a Neon PostgreSQL project and use its pooled connection string for the API's `DATABASE_URL`.

Vercel detects the FastAPI application at `app/main.py`. The Python version is pinned to 3.12. The included `vercel.json` schedules the daily notification check at 03:30 UTC (09:00 India time); the worker sends the leadership digest only on Mondays.

## API environment variables

Set these in the API Vercel project for Production. Add Preview values separately if preview deployments should use a database.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Neon pooled PostgreSQL URL, using the `postgresql+psycopg://` SQLAlchemy scheme and SSL |
| `JWT_SECRET` | Random secret, at least 32 characters; do not reuse the bootstrap or cron secret |
| `BOOTSTRAP_KEY` | Separate random one-time key used to create the first Administrator |
| `CRON_SECRET` | Separate random secret used to authorize the scheduled notification route |
| `JWT_ISSUER` | `bd-crm` |
| `JWT_AUDIENCE` | `bd-crm-web` |
| `FRONTEND_BASE_URL` | `https://bd-crm-demo.vercel.app` |
| `ALLOWED_ORIGINS` | `https://bd-crm-demo.vercel.app` |
| `AI_SERVICE_URL` | Private HTTPS URL of the deployed AI service; omit to use demo matching only |
| `AI_SERVICE_SHARED_KEY` | Long random shared key, matching the AI service; server-side only |
| `CANDIDATE_DOCUMENT_ENCRYPTION_KEY` | Fernet key used to encrypt candidate ID and photo files before database storage; generate with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and store only in the API environment |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | Email provider credentials; without these, password reset and scheduled emails cannot be delivered |

Keep `CANDIDATE_DOCUMENT_ENCRYPTION_KEY` backed up securely and unchanged: losing or rotating it makes existing ID/photo files unreadable. Private candidate document routes are limited to Administrators, BD Leads, and Users assigned to a candidate requirement; file uploads and views are audited. Do not upload real IDs or photos to a demo deployment unless the client has approved the purpose, access, and retention period.

The AI service has its own environment: `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-4o-mini`), and the same `AI_SERVICE_SHARED_KEY`. Deploy it as a separate private FastAPI service and allow the CRM API to reach it. Do not expose the AI service to the browser. Candidate matching sends role, skills, experience, and location only; it does not send names, contact details, resumes, or notes.

Never put database passwords, JWT keys, bootstrap keys, cron secrets, or email credentials in frontend variables, source files, GitHub, or chat. Generate them locally and enter them directly in the provider's environment-variable settings.

## Initialize the database and first administrator

1. Set `DATABASE_URL` locally in a secure shell environment, then run migrations from this directory:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   alembic upgrade head
   ```

2. Deploy the API project and copy its HTTPS URL.
3. Create the first Administrator once by calling `POST https://<api-host>/api/auth/bootstrap-admin` with `{ "key": "<BOOTSTRAP_KEY>", "email": "...", "fullName": "...", "password": "..." }`. The password must be at least 12 characters and contain uppercase, lowercase, a number, and a symbol. The endpoint locks after the first user is created.
4. Add `VITE_API_URL=https://<api-host>` to the frontend Vercel project's Production environment and redeploy the frontend. Do not prefix the API origin with `/api`; the frontend adds route paths itself.
5. Sign in as the Administrator and create the remaining authorized users. The API database starts with standard dropdown values and no client/sample CRM records; only import approved sample data for a demo.

## Notes

- The health endpoint at `/health` checks that PostgreSQL can answer a query.
- The scheduled endpoint is hidden from OpenAPI and rejects requests unless the `Authorization: Bearer <CRON_SECRET>` header matches.
- Use sample data only on the free demo database. Neon Free currently provides 1 GB storage and 100 compute hours per project per month; compute scales to zero when idle. Check current plan limits before relying on it for a client presentation.
- Free database plans are for demos, not production guarantees. Use a paid plan with backups and suitable availability before storing real client data.
- Scheduled email requires SMTP configuration. Keep `CRON_SECRET` set in the API Vercel project's Production environment so Vercel Cron invokes the protected endpoint.
