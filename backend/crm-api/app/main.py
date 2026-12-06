from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import smtplib
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from email.message import EmailMessage
import csv
import io
import httpx
from cryptography.fernet import Fernet, InvalidToken
from typing import Any
from uuid import UUID

from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from sqlalchemy import cast, func, or_, select, text
from sqlalchemy.orm import Session, joinedload

from app.database import Base, engine, get_db
from app.models import (Account, Activity, ActivityParticipant, AccountComment, PipelineStageHistory, Candidate, CandidateBackgroundCheck, CandidatePrivateDocument, RequirementCandidate, CandidateStageHistory, CandidateActivity, AuditEvent, Contact, DropdownValue, FollowUpTask,
                        NotificationSetting, Position, RecentContact, Requirement, SavedContactView, User,
                        Deal, DealComponent, ComplianceDealDetail, ProcessAssessment, ROIMetric, ROIActual,
                        TrainingProgram, TalentRequest, OutreachSequence, SequenceEnrollment, MessageTemplate,
                        SequenceStep, OutreachTouch, MarketingPost, PostResult, WeeklyPlan)
from app.settings import settings

app = FastAPI(title="BD CRM API", version="1.0.0", description="BD CRM shared backend using FastAPI and PostgreSQL")
app.add_middleware(CORSMiddleware, allow_origins=[item.strip() for item in settings.allowed_origins.split(",") if item.strip()], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

DEFAULTS = {
    "Location": ["Bangalore", "Chennai", "Coimbatore", "Delhi", "Gurgaon", "Hyderabad", "Mumbai", "Noida", "Pune", "US", "Japan", "Romania", "Other"],
    "RelationshipRating": ["Hot", "Warm", "Slightly Warm", "Cold", "Parked"],
    "ActivityType": ["Call", "Email", "LinkedIn", "WhatsApp", "Meeting (formal)", "Meeting (informal)", "Event"],
    "ActivityOutcome": ["Connected", "No Answer", "Call Back Later", "Route via Vendor Management", "Not Interested"],
    "RequirementStatus": ["New", "Profiles Shared", "Interviews", "Offer Made", "Partially Filled", "Closed Won", "Closed Lost", "On Hold"],
}
STAGES = ["Mapped", "Contacted", "Connected", "L1", "L2", "L3", "Requirement"]
ROLE_NAMES = {"Administrator": "Administrator", "BDLead": "BDLead", "BD Lead": "BDLead", "User": "User", "Leader": "Leader", "Marketing": "Marketing"}

if settings.create_schema_on_start:
    Base.metadata.create_all(engine)


def encode_token(data: dict[str, Any]) -> str:
    header = b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = b64(json.dumps(data, separators=(",", ":")).encode())
    signature = b64(hmac.new(settings.jwt_secret.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
    return f"{header}.{payload}.{signature}"


def b64(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode()


def decode_token(token: str) -> dict[str, Any]:
    try:
        header, payload, signature = token.split(".")
        expected = b64(hmac.new(settings.jwt_secret.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected): raise ValueError()
        data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if data.get("iss") != settings.jwt_issuer or data.get("aud") != settings.jwt_audience or data.get("exp", 0) < int(datetime.now(timezone.utc).timestamp()): raise ValueError()
        return data
    except Exception as exc:
        raise HTTPException(401, "Sign in again.") from exc


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${b64(salt)}${b64(digest)}"


def verify_password(password: str, saved: str) -> bool:
    try:
        scheme, salt, digest = saved.split("$")
        actual = hashlib.scrypt(password.encode(), salt=base64.urlsafe_b64decode(salt + "=" * (-len(salt) % 4)), n=2**14, r=8, p=1)
        return scheme == "scrypt" and hmac.compare_digest(b64(actual), digest)
    except Exception:
        return False


def caller(request: Request, authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> User:
    if not authorization or not authorization.lower().startswith("bearer "): raise HTTPException(401, "Sign in required.")
    claims = decode_token(authorization[7:])
    user = db.get(User, claims.get("sub"))
    if user is None or not user.is_active or user.token_version != claims.get("ver"): raise HTTPException(401, "Sign in again.")
    if user.last_activity_at and datetime.now(timezone.utc) - user.last_activity_at > timedelta(minutes=30):
        user.token_version += 1; db.commit(); raise HTTPException(401, "Your session expired after 30 minutes of inactivity.")
    user.last_activity_at = datetime.now(timezone.utc); db.commit()
    if user.must_change_password and request.url.path != "/api/auth/change-password": raise HTTPException(403, "Change your password before using the CRM.")
    if user.role == "Marketing" and not request.url.path.startswith(("/api/marketing/", "/api/auth/change-password")):
        raise HTTPException(403, "Marketing access is limited to approved content workflows.")
    return user


def require_roles(*roles: str):
    def dependency(user: User = Depends(caller)) -> User:
        if user.role not in roles: raise HTTPException(403, "You do not have permission to do this.")
        return user
    return dependency


def audit(db: Session, user: User | None, action: str, entity: str, record_id: str | None = None, key: str | None = None, old: Any = None, new: Any = None):
    db.add(AuditEvent(user_id=user.id if user else None, action=action, entity_type=entity, record_id=record_id, record_key=key, old_value=jsonable(old), new_value=jsonable(new)))


def jsonable(value: Any) -> Any:
    if value is None: return None
    if hasattr(value, "__dict__") and not isinstance(value, type): return {k: jsonable(v) for k, v in value.__dict__.items() if not k.startswith("_")}
    if isinstance(value, dict): return {k: jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)): return [jsonable(v) for v in value]
    if isinstance(value, (datetime, date)): return value.isoformat()
    if isinstance(value, UUID): return str(value)
    return value


def send_email(to: str, subject: str, body: str) -> bool:
    if not settings.smtp_host or not settings.smtp_from: return False
    message = EmailMessage(); message["From"] = settings.smtp_from; message["To"] = to; message["Subject"] = subject; message.set_content(body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as server:
        server.starttls()
        if settings.smtp_username: server.login(settings.smtp_username, settings.smtp_password)
        server.send_message(message)
    return True


def next_outreach_due(db: Session, start: datetime, offset_days: int) -> datetime:
    candidate = start.date() + timedelta(days=max(0, offset_days))
    holidays = {row.value for row in db.scalars(select(DropdownValue).where(DropdownValue.category == "Holiday", DropdownValue.is_active.is_(True))).all()}
    while candidate.weekday() >= 5 or candidate.isoformat() in holidays:
        candidate += timedelta(days=1)
    return datetime.combine(candidate, datetime.min.time().replace(hour=9), ZoneInfo("Asia/Kolkata"))


def check_lookup(db: Session, category: str, value: str | None) -> bool:
    if value is None: return True
    configured = db.scalars(select(DropdownValue).where(DropdownValue.category == category)).all()
    return value in [x.value for x in configured if x.is_active] if configured else value in DEFAULTS.get(category, [])


def contact_view(db: Session, c: Contact, can_view_margins: bool = True) -> dict[str, Any]:
    result = {"id": c.id, "stakeholderId": c.stakeholder_id, "account": c.account.name, "accountId": c.account_id, "fullName": c.full_name, "designation": c.designation, "practice": c.practice, "location": c.location, "email": c.email, "phone": c.phone, "linkedinUrl": c.linkedin_url, "source": c.source, "notes": c.notes, "relationshipRating": c.relationship_rating, "ownerId": c.owner_id, "owner": c.owner.full_name if c.owner else None, "reportsToId": c.reports_to_id, "reportsTo": c.reports_to.full_name if c.reports_to else None, "routeViaVendorManagement": c.route_via_vendor_management, "lastActivityAt": jsonable(c.last_activity_at), "lastDiscussion": c.last_discussion, "nextAction": c.next_action, "nextFollowUpAt": jsonable(c.next_follow_up_at), "engagementStage": c.engagement_stage, "expectedAnnualValue": c.expected_annual_value}
    if can_view_margins: result["annualTarget"] = c.annual_target
    return result


def activity_view(a: Activity, allowed_ids: set[str] | None = None) -> dict[str, Any]:
    ids = list(dict.fromkeys([a.contact_id, *(a.related_contact_ids or [])]))
    if allowed_ids is not None: ids = [i for i in ids if i in allowed_ids]
    return {"id": a.id, "contactId": a.contact_id, "contactIds": ids, "contact": a.contact.full_name, "accountId": a.account_id, "account": a.contact.account.name, "occurredAt": jsonable(a.occurred_at), "type": a.type, "outcome": a.outcome, "meetingLevel": a.meeting_level, "attendees": a.attendees, "participants": [{"contactId": p.contact_id, "contact": p.contact.full_name if p.contact else None, "userId": p.user_id, "user": p.user.full_name if p.user else None, "name": p.external_name, "participantType": p.participant_type} for p in a.participants], "durationMinutes": a.duration_minutes, "status": a.status, "assignedToId": a.assigned_to_id, "assignedTo": a.assigned_to.full_name if a.assigned_to else None, "summary": a.summary, "nextAction": a.next_action, "nextActionDueAt": jsonable(a.next_action_due_at), "loggedBy": a.logged_by.full_name if a.logged_by else None}


def requirement_view(r: Requirement, can_view_margins: bool = True) -> dict[str, Any]:
    result = {"id": r.id, "requirementCode": r.requirement_code, "contactId": r.contact_id, "contact": r.contact.full_name, "accountId": r.account_id, "account": r.account.name, "sourceMeetingId": r.source_meeting_id, "requirementType": r.requirement_type, "businessNeeds": r.business_needs, "commercialExpectations": r.commercial_expectations, "technicalStack": r.technical_stack or [], "technicalSpecifications": r.technical_specifications, "technicalDeliverables": r.technical_deliverables, "roleTitle": r.role_title, "skills": r.skills, "positionsRequested": r.positions_requested, "experienceRange": r.experience_range, "workLocation": r.work_location, "bdOwner": r.bd_owner, "dateReceived": jsonable(r.date_received), "engagementType": r.engagement_type, "monthlyBillRate": r.monthly_bill_rate, "contractMonths": r.contract_months, "feePerHire": r.fee_per_hire, "projectValue": r.project_value, "potentialRevenue": r.potential_revenue, "realisedRevenue": r.realised_revenue, "status": r.status, "summary": r.summary, "positions": [{"id": p.id, "positionNumber": p.position_number, "status": p.status, "candidateName": p.candidate_name, "joiningDate": jsonable(p.joining_date), "actualBillRateOrFee": p.actual_bill_rate_or_fee} for p in r.positions]}
    if can_view_margins:
        result.update({"expectedMarginPercent": r.expected_margin_percent, "potentialBottomLine": r.potential_bottom_line, "realisedBottomLine": r.realised_bottom_line})
        for position, item in zip(r.positions, result["positions"]): item["actualMarginPercent"] = position.actual_margin_percent
    return result


def default_margin(db: Session, engagement_type: str) -> float:
    category = f"DefaultMarginPercent:{engagement_type}"
    item = db.scalar(select(DropdownValue).where(DropdownValue.category == category, DropdownValue.is_active.is_(True)).order_by(DropdownValue.sort_order))
    if item is None:
        item = db.scalar(select(DropdownValue).where(DropdownValue.category == "DefaultMarginPercent", DropdownValue.is_active.is_(True)).order_by(DropdownValue.sort_order))
    try: return float(item.value) if item else 20.0
    except (ValueError, TypeError): return 20.0


@app.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        db.rollback()
        raise HTTPException(503, "CRM database is unavailable.") from exc
    return {"ok": True, "service": "BD CRM FastAPI", "database": "connected"}


@app.get("/api/internal/notifications/run", include_in_schema=False)
def run_scheduled_notifications(authorization: str | None = Header(default=None)):
    """Vercel Cron entry point; the worker itself sends only due India-time digests."""
    if not settings.cron_secret:
        raise HTTPException(503, "Scheduled notifications are not configured.")
    expected = f"Bearer {settings.cron_secret}"
    if not authorization or not hmac.compare_digest(authorization, expected):
        raise HTTPException(401, "Unauthorized.")
    from app.worker import run_due_notifications

    run_due_notifications()
    return {"ok": True, "message": "Scheduled notification check completed."}


@app.post("/api/auth/bootstrap-admin", status_code=201)
def bootstrap_admin(data: dict[str, Any], db: Session = Depends(get_db)):
    if not settings.bootstrap_key or not hmac.compare_digest(str(data.get("key", "")), settings.bootstrap_key): raise HTTPException(401, "Invalid bootstrap key.")
    if db.scalar(select(User.id).limit(1)): raise HTTPException(409, "Initial administrator setup has already been completed.")
    password = str(data.get("password", ""))
    if len(password) < 12 or not any(c.isupper() for c in password) or not any(c.islower() for c in password) or not any(c.isdigit() for c in password) or not any(not c.isalnum() for c in password): raise HTTPException(400, "Password must be 12+ characters with upper/lowercase, a number, and a symbol.")
    user = User(email=data["email"].strip().lower(), full_name=data["fullName"].strip(), role="Administrator", password_hash=hash_password(password), must_change_password=False)
    db.add(user); db.flush(); audit(db, user, "Initial administrator created", "User", user.id, user.email, new="Administrator"); db.commit()
    return {"id": user.id, "email": user.email, "fullName": user.full_name, "role": user.role}


@app.post("/api/auth/login")
def login(data: dict[str, Any], request: Request, db: Session = Depends(get_db)):
    email = str(data.get("email", "")).strip().lower(); user = db.scalar(select(User).where(User.email == email)); now = datetime.now(timezone.utc)
    if user is None or not user.is_active:
        audit(db, None, "Failed login", "User", key=email, new="Invalid credentials"); db.commit(); raise HTTPException(401, "Incorrect email or password. Please try again.")
    if user.locked_until and user.locked_until > now: raise HTTPException(423, "Account is temporarily locked. Try again later.")
    if not verify_password(str(data.get("password", "")), user.password_hash):
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= 5: user.locked_until = now + timedelta(minutes=15); user.failed_login_attempts = 0
        audit(db, user, "Failed login", "User", user.id, email, new="Account locked for 15 minutes" if user.locked_until else "Invalid credentials"); db.commit(); raise HTTPException(401, "Incorrect email or password. Please try again.")
    user.failed_login_attempts = 0; user.locked_until = None; user.last_activity_at = now
    token = encode_token({"sub": user.id, "role": user.role, "name": user.full_name, "ver": user.token_version, "iss": settings.jwt_issuer, "aud": settings.jwt_audience, "iat": int(now.timestamp()), "exp": int((now + timedelta(hours=8)).timestamp())})
    audit(db, user, "Login", "User", user.id, email, new="Succeeded"); db.commit()
    return {"accessToken": token, "tokenType": "Bearer", "expiresInSeconds": 28800, "mustChangePassword": user.must_change_password, "user": {"id": user.id, "email": user.email, "fullName": user.full_name, "role": user.role}}


@app.post("/api/auth/forgot-password")
def forgot_password(data: dict[str, Any], db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == str(data.get("email", "")).strip().lower(), User.is_active.is_(True)))
    if user:
        token = secrets.token_urlsafe(32); user.password_reset_token_hash = hashlib.sha256(token.encode()).hexdigest(); user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(minutes=30)
        url = f"{settings.frontend_base_url}/login?email={user.email}&token={token}"
        send_email(user.email, "Reset your BD CRM password", f"Use this one-time link within 30 minutes:\n{url}")
        audit(db, user, "Password reset requested", "User", user.id, user.email, new="Reset link issued")
    db.commit(); return {"message": "If this account is active, a reset link has been sent."}


@app.post("/api/auth/reset-password")
def reset_password(data: dict[str, Any], db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == str(data.get("email", "")).strip().lower(), User.is_active.is_(True)))
    token_hash = hashlib.sha256(str(data.get("token", "")).encode()).hexdigest()
    if not user or not user.password_reset_token_hash or not hmac.compare_digest(user.password_reset_token_hash, token_hash) or not user.password_reset_expires_at or user.password_reset_expires_at < datetime.now(timezone.utc): raise HTTPException(400, "This reset link is invalid or expired.")
    password = str(data.get("newPassword", ""))
    if len(password) < 12 or not any(c.isupper() for c in password) or not any(c.islower() for c in password) or not any(c.isdigit() for c in password) or not any(not c.isalnum() for c in password): raise HTTPException(400, "Password must be 12+ characters with upper/lowercase, a number, and a symbol.")
    user.password_hash = hash_password(password); user.must_change_password = False; user.password_reset_token_hash = None; user.password_reset_expires_at = None; user.token_version += 1
    audit(db, user, "Password reset completed", "User", user.id, user.email, new="Password changed"); db.commit(); return {"message": "Password reset complete."}


@app.post("/api/auth/change-password")
def change_password(data: dict[str, Any], user: User = Depends(caller), db: Session = Depends(get_db)):
    if not verify_password(str(data.get("currentPassword", "")), user.password_hash): raise HTTPException(400, "Current password is incorrect.")
    password = str(data.get("newPassword", ""))
    if len(password) < 12 or not any(c.isupper() for c in password) or not any(c.islower() for c in password) or not any(c.isdigit() for c in password) or not any(not c.isalnum() for c in password): raise HTTPException(400, "Password must be 12+ characters with upper/lowercase, a number, and a symbol.")
    user.password_hash = hash_password(password); user.must_change_password = False; user.token_version += 1
    audit(db, user, "Password changed", "User", user.id, user.email, new="Password changed"); db.commit(); return {"message": "Password changed. Sign in again."}


@app.get("/api/lookups")
def lookups(user: User = Depends(caller), db: Session = Depends(get_db)):
    result = {key: list(value) for key, value in DEFAULTS.items()}
    rows = db.scalars(select(DropdownValue).where(DropdownValue.is_active.is_(True)).order_by(DropdownValue.sort_order)).all()
    for row in rows: result.setdefault(row.category, []).append(row.value)
    result["DefaultMargins"] = {kind: str(default_margin(db, kind)) for kind in ("Contract", "Permanent hire", "Project/RPO")}
    return result


def visible_contacts(db: Session, user: User):
    query = select(Contact).options(joinedload(Contact.account), joinedload(Contact.owner), joinedload(Contact.reports_to)).order_by(Contact.full_name)
    if user.role == "User": query = query.where(Contact.owner_id == user.id)
    return db.scalars(query).unique().all()


@app.get("/api/accounts")
def accounts(user: User = Depends(caller), db: Session = Depends(get_db)):
    items = db.scalars(select(Account).options(joinedload(Account.contacts), joinedload(Account.requirements).joinedload(Requirement.contact)).order_by(Account.name)).unique().all(); result = []
    for a in items:
        cs = [c for c in a.contacts if user.role != "User" or c.owner_id == user.id]
        rs = [r for r in a.requirements if user.role != "User" or r.contact.owner_id == user.id]
        result.append({"id": a.id, "name": a.name, "status": a.status, "description": a.description, "comments": a.comments, "segment": a.segment, "subSegment": a.sub_segment, "city": a.city, "companySize": a.company_size, "aum": float(a.aum) if a.aum is not None else None, "ownerId": a.owner_id, "workflows": a.workflows or [], "contacts": len(cs), "requirements": len(rs), "openRequirements": sum(r.status not in ("Closed Won", "Closed Lost") for r in rs), "potentialRevenue": sum(float(r.potential_revenue or 0) for r in rs), "realisedRevenue": sum(float(r.realised_revenue or 0) for r in rs)})
    return result


@app.post("/api/accounts", status_code=201)
def create_account(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    name = str(data.get("name", "")).strip()
    if not name or len(name) > 160: raise HTTPException(400, "Account name is required and must be at most 160 characters.")
    if data.get("status", "Active") not in ("Active", "Inactive"): raise HTTPException(400, "Account status must be Active or Inactive.")
    if db.scalar(select(Account.id).where(func_lower(Account.name) == name.lower())): raise HTTPException(409, "This account already exists.")
    workflows = data.get("workflows", [])
    if not isinstance(workflows, list) or any(x not in ("Compliance Platform", "AI Transformation", "AI Foundry", "Recruitment") for x in workflows): raise HTTPException(400, "Choose supported business workflows.")
    stakeholders = data.get("stakeholders", [])
    if not isinstance(stakeholders, list) or len(stakeholders) > 50: raise HTTPException(400, "Stakeholders must be a list of up to 50 contacts.")
    owner_id = user.id if user.role == "User" else data.get("ownerId")
    if owner_id and (not db.get(User, owner_id) or not db.get(User, owner_id).is_active): raise HTTPException(400, "Choose an active account owner.")
    item = Account(name=name, description=data.get("description"), status=data.get("status", "Active"), segment=data.get("segment"), sub_segment=data.get("subSegment"), city=data.get("city"), company_size=data.get("companySize"), aum=data.get("aum"), owner_id=owner_id, workflows=workflows, comments=data.get("comments"))
    db.add(item); db.flush()
    created = []
    for index, row in enumerate(stakeholders):
        if not isinstance(row, dict): raise HTTPException(400, "Each stakeholder must include contact details.")
        full_name = str(row.get("fullName", row.get("name", ""))).strip()
        if not full_name or len(full_name) > 160: raise HTTPException(400, f"Stakeholder {index + 1} needs a name (up to 160 characters).")
        location = str(row.get("location") or item.city or "Other")
        if not check_lookup(db, "Location", location): location = "Other"
        contact_owner_id = user.id if user.role == "User" else owner_id or user.id
        contact = Contact(stakeholder_id=f"SH-{uuid4().hex[:12].upper()}", account_id=item.id, full_name=full_name, designation=row.get("designation"), location=location, email=str(row.get("email") or "").strip().lower() or None, phone=row.get("phone"), notes=row.get("notes", row.get("comments")), relationship_rating="Cold", owner_id=contact_owner_id)
        db.add(contact); created.append(contact)
    db.flush()
    audit(db, user, "Account created", "Account", item.id, item.name, new={"name": item.name, "status": item.status, "segment": item.segment, "workflows": workflows, "stakeholdersCreated": len(created)})
    for contact in created: audit(db, user, "Stakeholder created with account", "Contact", contact.id, contact.stakeholder_id, new={"fullName": contact.full_name, "accountId": item.id})
    db.commit()
    return {"id": item.id, "name": item.name, "status": item.status, "description": item.description, "comments": item.comments, "segment": item.segment, "subSegment": item.sub_segment, "city": item.city, "companySize": item.company_size, "aum": float(item.aum) if item.aum is not None else None, "ownerId": item.owner_id, "workflows": item.workflows, "stakeholders": [{"id": c.id, "fullName": c.full_name, "designation": c.designation, "email": c.email, "phone": c.phone} for c in created]}


def func_lower(column):
    from sqlalchemy import func
    return func.lower(column)


@app.patch("/api/accounts/{account_id}")
def update_account(account_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead")), db: Session = Depends(get_db)):
    item = db.get(Account, account_id)
    if not item: raise HTTPException(404, "Account not found.")
    before = {"name": item.name, "status": item.status, "description": item.description, "comments": item.comments, "ownerId": item.owner_id}
    name = str(data.get("name", item.name)).strip(); status = data.get("status", item.status)
    if not name or len(name) > 160 or status not in ("Active", "Inactive"): raise HTTPException(400, "Enter a valid account name and status.")
    duplicate = db.scalar(select(Account.id).where(func_lower(Account.name) == name.lower(), Account.id != item.id))
    if duplicate: raise HTTPException(409, "This account already exists.")
    workflows = data.get("workflows", item.workflows or [])
    if not isinstance(workflows, list) or any(x not in ("Compliance Platform", "AI Transformation", "AI Foundry", "Recruitment") for x in workflows): raise HTTPException(400, "Choose supported business workflows.")
    owner_id = data.get("ownerId", item.owner_id)
    owner = db.get(User, owner_id) if owner_id else None
    if owner_id and (not owner or not owner.is_active): raise HTTPException(400, "Choose an active account owner.")
    item.name = name; item.status = status; item.description = data.get("description", item.description); item.comments = data.get("comments", item.comments); item.segment=data.get("segment", item.segment); item.sub_segment=data.get("subSegment", item.sub_segment); item.city=data.get("city", item.city); item.company_size=data.get("companySize", item.company_size); item.aum=data.get("aum", item.aum); item.workflows=workflows; item.owner_id=owner_id
    after = {"name": item.name, "status": item.status, "description": item.description, "comments": item.comments, "ownerId": item.owner_id, "segment": item.segment, "subSegment": item.sub_segment, "city": item.city, "companySize": item.company_size, "aum": float(item.aum) if item.aum is not None else None, "workflows": workflows}
    audit(db, user, "Account updated", "Account", item.id, item.name, before, after); db.commit()
    return {"id": item.id, **after}


@app.get("/api/accounts/{account_id}/comments")
def account_comments(account_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    account = db.get(Account, account_id)
    if not account: raise HTTPException(404, "Account not found.")
    rows = db.scalars(select(AccountComment).where(AccountComment.account_id == account_id).order_by(AccountComment.created_at.desc())).all()
    return [{"id": row.id, "body": row.body, "author": db.get(User, row.author_id).full_name if row.author_id and db.get(User, row.author_id) else "CRM user", "createdAt": jsonable(row.created_at)} for row in rows]


@app.post("/api/accounts/{account_id}/comments", status_code=201)
def add_account_comment(account_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    account = db.get(Account, account_id); body = str(data.get("body", "")).strip()
    if not account: raise HTTPException(404, "Account not found.")
    if not body or len(body) > 4000: raise HTTPException(400, "Enter an account comment of up to 4,000 characters.")
    row = AccountComment(account_id=account.id, author_id=user.id, body=body); db.add(row); db.flush(); audit(db, user, "Account comment added", "Account", account.id, account.name, new={"commentId": row.id, "body": body}); db.commit()
    return {"id": row.id, "body": row.body, "author": user.full_name, "createdAt": jsonable(row.created_at)}


@app.get("/api/contacts")
def contacts(search: str | None = None, rating: str | None = None, practice: str | None = None, quiet: bool = False, user: User = Depends(caller), db: Session = Depends(get_db)):
    query = select(Contact).options(joinedload(Contact.account), joinedload(Contact.owner), joinedload(Contact.reports_to))
    if user.role == "User": query = query.where(Contact.owner_id == user.id)
    if rating: query = query.where(Contact.relationship_rating == rating)
    if practice: query = query.where(Contact.practice == practice)
    if search:
        like = f"%{search}%"; query = query.join(Account).where(or_(Contact.full_name.ilike(like), Contact.email.ilike(like), Account.name.ilike(like), Contact.designation.ilike(like), Contact.practice.ilike(like)))
    if quiet: query = query.where(or_(Contact.last_activity_at.is_(None), Contact.last_activity_at < datetime.now(timezone.utc) - timedelta(days=30)))
    return [contact_view(db, item, user.role != "User") for item in db.scalars(query.order_by(Contact.full_name)).unique().all()]


def check_contact_write(db: Session, data: dict[str, Any], user: User, item: Contact | None = None):
    name = str(data.get("fullName", "")).strip(); account_id = data.get("accountId"); location = data.get("location"); rating = data.get("relationshipRating")
    account = db.get(Account, account_id) if account_id else None
    if not name or not location or not rating or not account: raise HTTPException(400, "Name, account, location, and relationship rating are required.")
    if not check_lookup(db, "Location", location) or not check_lookup(db, "RelationshipRating", rating): raise HTTPException(400, "Choose an approved location and relationship rating.")
    owner_id = user.id if user.role == "User" else data.get("ownerId") or (item.owner_id if item else None) or user.id
    owner = db.get(User, owner_id)
    if not owner or not owner.is_active: raise HTTPException(400, "Choose an active contact owner.")
    manager_id = data.get("reportsToId")
    if manager_id:
        manager = db.get(Contact, manager_id)
        if not manager or manager.account_id != account.id or (item and manager.id == item.id): raise HTTPException(400, "Choose a manager at the same account, not the contact itself.")
    if item and user.role == "User" and item.owner_id != user.id: raise HTTPException(404, "Contact not found.")
    if item and user.role == "User" and owner_id != item.owner_id: raise HTTPException(403, "Users cannot reassign contacts.")
    email = str(data.get("email") or "").strip().lower() or None
    query = select(Contact).where(or_(Contact.email == email if email else False, (func_lower(Contact.full_name) == name.lower()) & (Contact.account_id == account.id) & (Contact.reports_to_id == manager_id)))
    if item:
        query = query.where(Contact.id != item.id)
    duplicate = db.scalar(query)
    if duplicate and not data.get("allowPossibleDuplicate"): raise HTTPException(409, detail={"duplicateWarning": True, "error": "A contact with the same email or same name under this manager already exists. Save it anyway?"})
    return account, owner, manager_id, email, duplicate is not None


@app.post("/api/contacts", status_code=201)
def create_contact(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    account, owner, manager_id, email, duplicate = check_contact_write(db, data, user)
    c = Contact(stakeholder_id=str(data.get("stakeholderId") or f"SH-{uuid4().hex[:16].upper()}"), account_id=account.id, full_name=str(data["fullName"]).strip(), designation=data.get("designation"), practice=data.get("practice"), location=data["location"], email=email, phone=data.get("phone"), linkedin_url=data.get("linkedinUrl"), source=data.get("source"), notes=data.get("notes"), relationship_rating=data["relationshipRating"], owner_id=owner.id, reports_to_id=manager_id, route_via_vendor_management=bool(data.get("routeViaVendorManagement")), expected_annual_value=data.get("expectedAnnualValue"), annual_target=data.get("annualTarget"))
    db.add(c); db.flush(); audit(db, user, "Contact created", "Contact", c.id, c.stakeholder_id, new={"fullName": c.full_name, "accountId": c.account_id, "ownerId": c.owner_id, "possibleDuplicateOverride": duplicate}); db.commit()
    return contact_view(db, c, user.role != "User")


@app.patch("/api/contacts/{contact_id}")
def update_contact(contact_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    c = db.scalar(select(Contact).options(joinedload(Contact.account), joinedload(Contact.owner), joinedload(Contact.reports_to)).where(Contact.id == contact_id))
    if not c: raise HTTPException(404, "Contact not found.")
    account, owner, manager_id, email, duplicate = check_contact_write(db, data, user, c)
    before = {"accountId": c.account_id, "fullName": c.full_name, "designation": c.designation, "practice": c.practice, "location": c.location, "email": c.email, "phone": c.phone, "relationshipRating": c.relationship_rating, "ownerId": c.owner_id, "reportsToId": c.reports_to_id, "routeViaVendorManagement": c.route_via_vendor_management, "notes": c.notes, "expectedAnnualValue": c.expected_annual_value, "annualTarget": c.annual_target}
    c.account_id = account.id; c.full_name = str(data["fullName"]).strip(); c.designation = data.get("designation"); c.practice = data.get("practice"); c.location = data["location"]; c.email = email; c.phone = data.get("phone"); c.linkedin_url=data.get("linkedinUrl"); c.source=data.get("source"); c.notes=data.get("notes"); c.relationship_rating = data["relationshipRating"]; c.owner_id = owner.id; c.reports_to_id = manager_id; c.route_via_vendor_management = bool(data.get("routeViaVendorManagement")); c.expected_annual_value = data.get("expectedAnnualValue"); c.annual_target = c.annual_target if user.role == "User" else data.get("annualTarget")
    after = {"accountId": c.account_id, "fullName": c.full_name, "designation": c.designation, "practice": c.practice, "location": c.location, "email": c.email, "phone": c.phone, "relationshipRating": c.relationship_rating, "ownerId": c.owner_id, "reportsToId": c.reports_to_id, "routeViaVendorManagement": c.route_via_vendor_management, "notes": c.notes, "expectedAnnualValue": c.expected_annual_value, "annualTarget": c.annual_target, "possibleDuplicateOverride": duplicate}
    audit(db, user, "Contact updated", "Contact", c.id, c.stakeholder_id, before, after); db.commit(); db.refresh(c)
    return contact_view(db, c, user.role != "User")


@app.delete("/api/contacts/{contact_id}", status_code=204)
def delete_contact(contact_id: str, user: User = Depends(require_roles("Administrator", "BDLead")), db: Session = Depends(get_db)):
    c = db.get(Contact, contact_id)
    if not c: raise HTTPException(404, "Stakeholder not found.")
    has_activity = db.scalar(select(Activity.id).where(or_(Activity.contact_id == c.id, Activity.related_contact_ids.contains([c.id]))).limit(1))
    has_task = db.scalar(select(FollowUpTask.id).where(FollowUpTask.contact_id == c.id).limit(1))
    has_requirement = db.scalar(select(Requirement.id).where(Requirement.contact_id == c.id).limit(1))
    has_manager = db.scalar(select(Contact.id).where(Contact.reports_to_id == c.id).limit(1))
    if has_activity or has_task or has_requirement or has_manager:
        raise HTTPException(409, "This stakeholder has linked CRM history. Reassign the linked records before deleting the contact.")
    audit(db, user, "Stakeholder deleted", "Contact", c.id, c.stakeholder_id, old={"fullName": c.full_name, "accountId": c.account_id})
    db.delete(c); db.commit(); return Response(status_code=204)


@app.get("/api/contacts/owners")
def contact_owners(user: User = Depends(require_roles("Administrator", "BDLead")), db: Session = Depends(get_db)):
    return [{"id": u.id, "fullName": u.full_name, "email": u.email, "role": u.role, "isActive": u.is_active} for u in db.scalars(select(User).where(User.is_active.is_(True), User.role.in_(["User", "BDLead"]))).all()]


@app.post("/api/contacts/{contact_id}/view", status_code=204)
def record_view(contact_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    c = db.get(Contact, contact_id)
    if not c or (user.role == "User" and c.owner_id != user.id): raise HTTPException(404, "Contact not found.")
    row = db.get(RecentContact, (user.id, c.id))
    if row: row.viewed_at = datetime.now(timezone.utc)
    else: db.add(RecentContact(user_id=user.id, contact_id=c.id))
    db.commit(); return Response(status_code=204)


@app.get("/api/contacts/recent")
def recent_contacts(user: User = Depends(caller), db: Session = Depends(get_db)):
    rows = db.scalars(select(RecentContact).join(Contact).where(RecentContact.user_id == user.id, (Contact.owner_id == user.id) if user.role == "User" else True).order_by(RecentContact.viewed_at.desc()).limit(8)).all()
    return [{"id": row.contact_id, "stakeholderId": db.get(Contact, row.contact_id).stakeholder_id, "account": db.get(Contact, row.contact_id).account.name, "fullName": db.get(Contact, row.contact_id).full_name, "viewedAt": jsonable(row.viewed_at)} for row in rows]


@app.get("/api/activities")
def activities(contactId: str | None = None, accountId: str | None = None, activityType: str | None = None, startAt: str | None = None, endAt: str | None = None, user: User = Depends(caller), db: Session = Depends(get_db)):
    query = select(Activity).options(joinedload(Activity.contact).joinedload(Contact.account), joinedload(Activity.logged_by), joinedload(Activity.assigned_to), joinedload(Activity.participants).joinedload(ActivityParticipant.contact), joinedload(Activity.participants).joinedload(ActivityParticipant.user)).order_by(Activity.occurred_at.desc())
    allowed = None
    if user.role == "User":
        allowed = set(db.scalars(select(Contact.id).where(Contact.owner_id == user.id)).all())
        query = query.where(or_(Activity.contact_id.in_(allowed or ["00000000-0000-0000-0000-000000000000"]), Activity.related_contact_ids.overlap(list(allowed))))
    if contactId: query = query.where(or_(Activity.contact_id == contactId, Activity.related_contact_ids.contains([contactId])))
    if accountId: query = query.where(Activity.account_id == accountId)
    if activityType: query = query.where(Activity.type == activityType)
    if startAt: query = query.where(Activity.occurred_at >= parse_datetime(startAt))
    if endAt: query = query.where(Activity.occurred_at <= parse_datetime(endAt))
    return [activity_view(a, allowed) for a in db.scalars(query).unique().all()]


@app.post("/api/activities", status_code=201)
def create_activity(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    contact_id = data.get("contactId"); selected = list(dict.fromkeys([contact_id, *(data.get("contactIds") or [])]))
    if not contact_id or not selected or any(not isinstance(value, str) for value in selected): raise HTTPException(400, "Choose a primary stakeholder for this activity.")
    cs = db.scalars(select(Contact).where(Contact.id.in_(selected))).all()
    if len(cs) != len(selected): raise HTTPException(404, "One or more selected contacts were not found.")
    if user.role == "User" and any(c.owner_id != user.id for c in cs): raise HTTPException(403, "You can only log activities for contacts you own.")
    if len({c.account_id for c in cs}) != 1: raise HTTPException(400, "All participants in one activity must belong to the same account.")
    typ = str(data.get("type", "")); outcome = data.get("outcome"); level = data.get("meetingLevel")
    if not typ or not outcome or not check_lookup(db, "ActivityType", typ) or not check_lookup(db, "ActivityOutcome", outcome): raise HTTPException(400, "Choose an approved interaction type and outcome.")
    summary = str(data.get("summary") or "").strip()
    if not summary or len(summary) > 250: raise HTTPException(400, "Add a discussion summary of at most 250 characters.")
    if typ == "Meeting (formal)" and (not level or not data.get("attendees")): raise HTTPException(400, "Formal meetings need a level and attendees.")
    if level and level not in ("L1", "L2", "L3"): raise HTTPException(400, "Meeting level must be L1, L2, or L3.")
    duration = data.get("durationMinutes")
    if duration is not None and (int(duration) < 0 or int(duration) > 1440): raise HTTPException(400, "Duration must be between 0 and 1,440 minutes.")
    status = str(data.get("status") or ("Scheduled" if parse_datetime(data.get("occurredAt")) and parse_datetime(data.get("occurredAt")) > datetime.now(timezone.utc) else "Completed"))
    if status not in ("Scheduled", "Completed", "Cancelled"): raise HTTPException(400, "Activity status must be Scheduled, Completed, or Cancelled.")
    assigned_id = data.get("assignedToId") or user.id
    assigned_user = db.get(User, assigned_id)
    if not assigned_user or not assigned_user.is_active: raise HTTPException(400, "Choose an active employee for this activity.")
    if user.role == "User" and assigned_id != user.id: raise HTTPException(403, "Users can only assign activities to themselves.")
    next_action = data.get("nextAction"); due = parse_datetime(data.get("nextActionDueAt"))
    if (not next_action or not str(next_action).strip() or not due) and any(c.relationship_rating != "Parked" for c in cs): raise HTTPException(400, "Add a next action and due date, unless all selected contacts are Parked.")
    owner_id = data.get("nextActionOwnerId") or user.id
    if user.role == "User" and owner_id != user.id: raise HTTPException(403, "Users can assign follow-ups only to themselves.")
    if next_action and due:
        task_owner = db.get(User, owner_id)
        if not task_owner or not task_owner.is_active: raise HTTPException(400, "Choose an active follow-up owner.")
    now = parse_datetime(data.get("occurredAt")) or datetime.now(timezone.utc)
    primary = next(c for c in cs if c.id == contact_id)
    a = Activity(contact_id=primary.id, related_contact_ids=[c.id for c in cs if c.id != primary.id], account_id=primary.account_id, occurred_at=now, duration_minutes=int(duration) if duration is not None else None, status=status, assigned_to_id=assigned_id, type=typ, outcome=outcome, meeting_level=level, attendees=data.get("attendees"), summary=summary, next_action=next_action, next_action_due_at=due, next_action_owner_id=owner_id, logged_by_id=user.id)
    db.add(a); db.flush()
    participants = data.get("participants", [])
    if not isinstance(participants, list) or len(participants) > 100: raise HTTPException(400, "Participants must be a list of up to 100 attendees.")
    for participant in participants:
        if not isinstance(participant, dict): raise HTTPException(400, "Each participant must be a structured attendee record.")
        participant_contact = db.get(Contact, participant.get("contactId")) if participant.get("contactId") else None
        participant_user = db.get(User, participant.get("userId")) if participant.get("userId") else None
        external_name = str(participant.get("name") or "").strip() or None
        if participant.get("contactId") and (not participant_contact or participant_contact.account_id != primary.account_id): raise HTTPException(400, "Meeting stakeholder participants must belong to the same account.")
        if participant.get("userId") and (not participant_user or not participant_user.is_active): raise HTTPException(400, "Choose an active CRM participant.")
        if not participant_contact and not participant_user and not external_name: raise HTTPException(400, "Each participant needs a CRM contact, employee, or name.")
        db.add(ActivityParticipant(activity_id=a.id, contact_id=participant_contact.id if participant_contact else None, user_id=participant_user.id if participant_user else None, external_name=external_name, participant_type=str(participant.get("participantType") or "Attendee")[:30]))
    old = {c.id: {"lastActivityAt": jsonable(c.last_activity_at), "lastDiscussion": c.last_discussion, "engagementStage": c.engagement_stage} for c in cs}
    stage = level or ("Connected" if outcome == "Connected" else "Contacted")
    for c in cs:
        prior_stage = c.engagement_stage
        if not c.last_activity_at or now >= c.last_activity_at:
            c.last_activity_at = now; c.last_discussion = a.summary
            if c.id == primary.id: c.next_action = next_action; c.next_follow_up_at = due
        if level in ("L2", "L3") and next_action and owner_id and c.owner_id != owner_id:
            previous_owner_id = c.owner_id; c.owner_id = owner_id
            audit(db, user, "Contact ownership transferred after senior meeting", "Contact", c.id, c.stakeholder_id, old={"ownerId": previous_owner_id}, new={"ownerId": owner_id, "meetingLevel": level})
        if outcome == "Route via Vendor Management": c.route_via_vendor_management = True
        if STAGES.index(stage) > STAGES.index(c.engagement_stage):
            c.engagement_stage = stage
            db.add(PipelineStageHistory(contact_id=c.id, from_stage=prior_stage, to_stage=stage, changed_by_id=user.id, activity_id=a.id))
    if next_action and due: db.add(FollowUpTask(contact_id=primary.id, title=str(next_action).strip(), owner_id=owner_id, due_at=due))
    enrollments = db.scalars(select(SequenceEnrollment).where(SequenceEnrollment.account_id == primary.account_id, SequenceEnrollment.status == "Active")).all()
    for enrollment in enrollments:
        db.add(OutreachTouch(account_id=primary.account_id, contact_id=primary.id, owner_id=user.id, activity_type=typ, occurred_at=now, outcome=str(outcome), activity_id=a.id, enrollment_id=enrollment.id))
        if str(outcome) in ("No Answer", "Not Interested"):
            enrollment.status = "Nurture"; enrollment.next_due_at = None
            audit(db, user, "No response: account returned to nurture", "SequenceEnrollment", enrollment.id, primary.account.name)
        elif typ.startswith("Meeting"):
            enrollment.status = "Paused"; enrollment.next_due_at = None
            audit(db, user, "Outreach paused for booked meeting", "SequenceEnrollment", enrollment.id, primary.account.name)
        else:
            next_number = enrollment.next_step_number + 1
            following = db.scalar(select(SequenceStep).where(SequenceStep.sequence_id == enrollment.sequence_id, SequenceStep.step_number == next_number))
            if following is None: enrollment.status = "Complete"; enrollment.next_due_at = None
            else:
                enrollment.next_step_number = next_number
                enrollment.next_due_at = next_outreach_due(db, now, following.days_after_previous)
    audit(db, user, "Activity logged", "Activity", a.id, a.id, new={"accountId": primary.account_id, "type": typ, "outcome": outcome, "meetingLevel": level, "contactIds": selected, "durationMinutes": duration, "status": status})
    for c in cs: audit(db, user, "Contact activity fields updated", "Contact", c.id, c.stakeholder_id, old[c.id], {"lastActivityAt": jsonable(c.last_activity_at), "lastDiscussion": c.last_discussion, "nextAction": c.next_action, "nextFollowUpAt": jsonable(c.next_follow_up_at), "engagementStage": c.engagement_stage, "routeViaVendorManagement": c.route_via_vendor_management})
    db.commit(); db.refresh(a)
    return {"id": a.id, "engagementStage": primary.engagement_stage, "followUpCreated": bool(next_action and due)}


@app.patch("/api/activities/{activity_id}")
def update_activity(activity_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    activity = db.scalar(select(Activity).options(joinedload(Activity.contact)).where(Activity.id == activity_id))
    if not activity or (user.role == "User" and activity.contact.owner_id != user.id): raise HTTPException(404, "Activity not found.")
    before = {"occurredAt": jsonable(activity.occurred_at), "type": activity.type, "outcome": activity.outcome, "meetingLevel": activity.meeting_level, "durationMinutes": activity.duration_minutes, "status": activity.status, "assignedToId": activity.assigned_to_id, "summary": activity.summary, "attendees": activity.attendees}
    if "occurredAt" in data:
        occurred_at = parse_datetime(data["occurredAt"])
        if not occurred_at: raise HTTPException(400, "Choose a valid date and time.")
        activity.occurred_at = occurred_at
    if "type" in data:
        if not check_lookup(db, "ActivityType", data["type"]): raise HTTPException(400, "Choose an approved activity type.")
        activity.type = data["type"]
    if "outcome" in data:
        if not check_lookup(db, "ActivityOutcome", data["outcome"]): raise HTTPException(400, "Choose an approved outcome.")
        activity.outcome = data["outcome"]
    if "meetingLevel" in data:
        if data["meetingLevel"] not in (None, "", "L1", "L2", "L3"): raise HTTPException(400, "Choose a valid meeting stage.")
        activity.meeting_level = data["meetingLevel"] or None
    if "durationMinutes" in data:
        duration = data["durationMinutes"]
        if duration is not None and not 0 <= int(duration) <= 1440: raise HTTPException(400, "Duration must be between 0 and 1,440 minutes.")
        activity.duration_minutes = int(duration) if duration is not None else None
    if "status" in data:
        if data["status"] not in ("Scheduled", "Completed", "Cancelled"): raise HTTPException(400, "Choose Scheduled, Completed, or Cancelled.")
        activity.status = data["status"]
    if "assignedToId" in data:
        assigned_id = data["assignedToId"] or user.id
        assigned_user = db.get(User, assigned_id)
        if not assigned_user or not assigned_user.is_active: raise HTTPException(400, "Choose an active employee for this activity.")
        if user.role == "User" and assigned_id != user.id: raise HTTPException(403, "Users can only assign activities to themselves.")
        activity.assigned_to_id = assigned_id
    if "summary" in data:
        summary = str(data["summary"]).strip()
        if not summary or len(summary) > 250: raise HTTPException(400, "Add a summary of at most 250 characters.")
        activity.summary = summary
    if "attendees" in data: activity.attendees = data["attendees"]
    if "participants" in data:
        rows = data["participants"]
        if not isinstance(rows, list) or len(rows) > 100: raise HTTPException(400, "Participants must be a list of up to 100 attendees.")
        activity.participants.clear()
        for participant in rows:
            if not isinstance(participant, dict): raise HTTPException(400, "Each participant must be a structured attendee record.")
            contact = db.get(Contact, participant.get("contactId")) if participant.get("contactId") else None
            participant_user = db.get(User, participant.get("userId")) if participant.get("userId") else None
            name = str(participant.get("name") or "").strip() or None
            if participant.get("contactId") and (not contact or contact.account_id != activity.account_id): raise HTTPException(400, "Meeting stakeholders must belong to the same account.")
            if participant.get("userId") and (not participant_user or not participant_user.is_active): raise HTTPException(400, "Choose an active CRM participant.")
            if not contact and not participant_user and not name: raise HTTPException(400, "Each participant needs a CRM contact, employee, or name.")
            activity.participants.append(ActivityParticipant(contact_id=contact.id if contact else None, user_id=participant_user.id if participant_user else None, external_name=name, participant_type=str(participant.get("participantType") or "Attendee")[:30]))
    if "nextAction" in data: activity.next_action = data["nextAction"]
    if "nextActionDueAt" in data: activity.next_action_due_at = parse_datetime(data["nextActionDueAt"])
    after = {"occurredAt": jsonable(activity.occurred_at), "type": activity.type, "outcome": activity.outcome, "meetingLevel": activity.meeting_level, "durationMinutes": activity.duration_minutes, "status": activity.status, "assignedToId": activity.assigned_to_id, "summary": activity.summary, "attendees": activity.attendees}
    audit(db, user, "Activity updated", "Activity", activity.id, activity.id, old=before, new=after); db.commit(); db.refresh(activity)
    return activity_view(activity)


@app.delete("/api/activities/{activity_id}", status_code=204)
def delete_activity(activity_id: str, user: User = Depends(require_roles("Administrator", "BDLead")), db: Session = Depends(get_db)):
    activity = db.get(Activity, activity_id)
    if not activity: raise HTTPException(404, "Activity not found.")
    if db.scalar(select(Requirement.id).where(Requirement.source_meeting_id == activity.id).limit(1)):
        raise HTTPException(409, "This meeting is the source for a requirement and cannot be deleted.")
    audit(db, user, "Activity deleted", "Activity", activity.id, activity.id, old={"type": activity.type, "summary": activity.summary, "accountId": activity.account_id})
    db.delete(activity); db.commit(); return Response(status_code=204)


def parse_datetime(value):
    if not value: return None
    if isinstance(value, datetime): return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00")); return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError: raise HTTPException(400, "Invalid date or time value.")


@app.get("/api/tasks")
def tasks(bucket: str | None = None, user: User = Depends(caller), db: Session = Depends(get_db)):
    query = select(FollowUpTask).options(joinedload(FollowUpTask.contact), joinedload(FollowUpTask.owner)).order_by(FollowUpTask.due_at)
    if user.role == "User": query = query.where(FollowUpTask.owner_id == user.id)
    now = datetime.now(timezone.utc)
    if bucket == "Overdue": query = query.where(FollowUpTask.status != "Completed", FollowUpTask.due_at < now)
    elif bucket == "Due Today": query = query.where(FollowUpTask.status != "Completed", FollowUpTask.due_at >= datetime.combine(now.date(), datetime.min.time(), timezone.utc), FollowUpTask.due_at < datetime.combine(now.date() + timedelta(days=1), datetime.min.time(), timezone.utc))
    elif bucket == "Upcoming": query = query.where(FollowUpTask.status != "Completed", FollowUpTask.due_at >= datetime.combine(now.date() + timedelta(days=1), datetime.min.time(), timezone.utc))
    elif bucket == "Completed": query = query.where(FollowUpTask.status == "Completed")
    rows = db.scalars(query).unique().all()
    return [{"id": t.id, "contactId": t.contact_id, "contact": t.contact.full_name, "title": t.title, "ownerId": t.owner_id, "owner": t.owner.full_name, "dueAt": jsonable(t.due_at), "status": t.status, "bucket": "Completed" if t.status == "Completed" else "Overdue" if t.due_at < now else "Due Today" if t.due_at.date() == now.date() else "Upcoming"} for t in rows]


@app.patch("/api/tasks/{task_id}/complete")
def complete_task(task_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    task = db.scalar(select(FollowUpTask).options(joinedload(FollowUpTask.contact)).where(FollowUpTask.id == task_id))
    if not task or (user.role == "User" and task.owner_id != user.id): raise HTTPException(404, "Follow-up not found.")
    if task.status == "Completed": raise HTTPException(409, "This task is already completed.")
    next_action = str(data.get("nextAction") or "").strip(); due = parse_datetime(data.get("nextDueAt"))
    if bool(next_action) != bool(due): raise HTTPException(400, "Enter both a next action and due date, or leave both empty.")
    before = {"status": task.status, "dueAt": jsonable(task.due_at)}; contact_before = {"nextAction": task.contact.next_action, "nextFollowUpAt": jsonable(task.contact.next_follow_up_at)}
    task.status = "Completed"; task.completed_at = datetime.now(timezone.utc)
    if next_action and due:
        task.contact.next_action = next_action
        task.contact.next_follow_up_at = due
        db.add(FollowUpTask(contact_id=task.contact_id, title=next_action, owner_id=task.owner_id, due_at=due))
    else:
        task.contact.next_action = None
        task.contact.next_follow_up_at = None
    audit(db, user, "Follow-up completed", "Task", task.id, task.title, before, {"status": task.status, "nextAction": next_action, "nextDueAt": jsonable(due)})
    audit(db, user, "Contact follow-up fields updated", "Contact", task.contact.id, task.contact.stakeholder_id, contact_before, {"nextAction": task.contact.next_action, "nextFollowUpAt": jsonable(task.contact.next_follow_up_at)})
    db.commit()
    return {"id": task.id, "status": task.status, "nextTaskCreated": bool(next_action and due)}


@app.patch("/api/tasks/{task_id}/reopen")
def reopen_task(task_id: str, user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    task = db.scalar(select(FollowUpTask).where(FollowUpTask.id == task_id))
    if not task or (user.role == "User" and task.owner_id != user.id): raise HTTPException(404, "Follow-up not found.")
    if task.status != "Completed": raise HTTPException(409, "Only completed follow-ups can be reopened.")
    task.status = "Pending"; task.completed_at = None
    audit(db, user, "Follow-up reopened", "Task", task.id, task.title, {"status": "Completed"}, {"status": "Pending"})
    db.commit()
    return {"id": task.id, "status": task.status}


@app.get("/api/requirements")
def requirements(status: str | None = None, user: User = Depends(caller), db: Session = Depends(get_db)):
    q = select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account), joinedload(Requirement.positions))
    if user.role == "User": q = q.where(Requirement.contact.has(Contact.owner_id == user.id))
    if status: q = q.where(Requirement.status == status)
    return [requirement_view(r, user.role != "User") for r in db.scalars(q.order_by(Requirement.date_received.desc())).unique().all()]


@app.get("/api/requirements/{requirement_id}")
def get_requirement(requirement_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    r = db.scalar(select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account), joinedload(Requirement.positions)).where(Requirement.id == requirement_id))
    if not r or (user.role == "User" and r.contact.owner_id != user.id): raise HTTPException(404, "Requirement not found.")
    return requirement_view(r, user.role != "User")


def potential(data, count):
    kind = data.get("engagementType", "Contract")
    if kind == "Contract": return count * float(data.get("monthlyBillRate") or 0) * float(data.get("contractMonths") or 0)
    if kind == "Permanent hire": return count * float(data.get("feePerHire") or 0)
    return float(data.get("projectValue") or 0)


@app.post("/api/requirements", status_code=201)
def create_requirement(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    c = db.get(Contact, data.get("contactId"))
    if not c or (user.role == "User" and c.owner_id != user.id): raise HTTPException(404, "Stakeholder not found.")
    meeting_id = data.get("sourceMeetingId")
    meeting = db.get(Activity, meeting_id) if meeting_id else None
    if meeting_id and (not meeting or meeting.account_id != c.account_id or not meeting.type.startswith("Meeting")):
        raise HTTPException(400, "Choose a meeting from the selected client, or leave the meeting blank.")
    requested_bd_owner = str(data.get("bdOwner") or user.full_name).strip()
    if requested_bd_owner.casefold() != user.full_name.casefold():
        if user.role not in ("Administrator", "BDLead"):
            raise HTTPException(403, "You can assign a requirement only to yourself.")
        assigned_user = db.scalar(select(User).where(func.lower(User.full_name) == requested_bd_owner.lower(), User.is_active.is_(True), User.role.in_(["User", "BDLead"])))
        if not assigned_user:
            raise HTTPException(400, "Choose an active BD Lead or User as the requirement owner.")
        requested_bd_owner = assigned_user.full_name
    req_type = str(data.get("requirementType", "Staffing"))
    if req_type not in ("Staffing", "Business", "Technical"): raise HTTPException(400, "Choose Staffing, Business, or Technical requirement type.")
    count = int(data.get("positionsRequested") or (1 if req_type != "Staffing" else 0)); kind = data.get("engagementType", "Contract")
    if not data.get("roleTitle") or len(str(data.get("summary", ""))) > 250 or count < 1: raise HTTPException(400, "Enter a title, summary up to 250 characters, and at least one position.")
    if kind not in ("Contract", "Permanent hire", "Project/RPO"): raise HTTPException(400, "Choose an approved engagement type.")
    if req_type == "Staffing":
        terms = {"Contract": (data.get("monthlyBillRate"), data.get("contractMonths")), "Permanent hire": (data.get("feePerHire"),), "Project/RPO": (data.get("projectValue"),)}[kind]
        try:
            if any(value is None or float(value) <= 0 for value in terms): raise ValueError()
            if kind == "Contract" and int(data["contractMonths"]) < 1: raise ValueError()
        except (ValueError, TypeError): raise HTTPException(400, "Enter commercial terms for staffing. Rates and values must be greater than zero.")
    margin = default_margin(db, kind) if user.role == "User" else float(data.get("expectedMarginPercent") if data.get("expectedMarginPercent") is not None else default_margin(db, kind))
    if not 0 <= margin <= 100: raise HTTPException(400, "Expected margin must be from 0 to 100.")
    amount = potential(data, count) if req_type == "Staffing" else 0
    year = datetime.now(timezone.utc).year; sequence = len(db.scalars(select(Requirement.id).where(Requirement.date_received >= datetime(year, 1, 1, tzinfo=timezone.utc))).all()) + 1
    stack = data.get("technicalStack", [])
    if not isinstance(stack, list) or any(not isinstance(x, str) for x in stack): raise HTTPException(400, "Technical stack must be a list of text values.")
    r = Requirement(requirement_code=f"REQ-{year}-{sequence:03}", contact_id=c.id, account_id=c.account_id, source_meeting_id=meeting.id if meeting else None, requirement_type=req_type, business_needs=data.get("businessNeeds"), commercial_expectations=data.get("commercialExpectations"), technical_stack=[x.strip()[:80] for x in stack if x.strip()], technical_specifications=data.get("technicalSpecifications"), technical_deliverables=data.get("technicalDeliverables"), role_title=str(data["roleTitle"]).strip(), skills=data.get("skills"), positions_requested=count, experience_range=data.get("experienceRange"), work_location=data.get("workLocation"), bd_owner=requested_bd_owner, engagement_type=kind, monthly_bill_rate=data.get("monthlyBillRate"), contract_months=data.get("contractMonths"), fee_per_hire=data.get("feePerHire"), project_value=data.get("projectValue"), expected_margin_percent=margin, potential_revenue=amount, potential_bottom_line=amount * margin / 100, summary=str(data.get("summary", "")).strip(), status="New")
    r.positions = [Position(position_number=n) for n in range(1, count + 1)]
    if c.engagement_stage != "Requirement":
        old_stage = c.engagement_stage; c.engagement_stage = "Requirement"; db.flush()
        db.add(PipelineStageHistory(contact_id=c.id, from_stage=old_stage, to_stage="Requirement", changed_by_id=user.id, activity_id=meeting.id if meeting else None))
    db.add(r); db.flush(); audit(db, user, "Requirement created", "Requirement", r.id, r.requirement_code, new={"requirementType": req_type, "roleTitle": r.role_title, "positions": count, "potentialRevenue": amount, "sourceMeeting": meeting.id if meeting else None, "bdOwner": r.bd_owner}); db.commit()
    r = db.scalar(select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account), joinedload(Requirement.positions)).where(Requirement.id == r.id)); return requirement_view(r, user.role != "User")


@app.patch("/api/requirements/{requirement_id}")
def update_requirement(requirement_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    r = db.scalar(select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account), joinedload(Requirement.positions)).where(Requirement.id == requirement_id))
    if not r or (user.role == "User" and r.contact.owner_id != user.id): raise HTTPException(404, "Requirement not found.")
    if user.role == "User" and any(key in data for key in ("expectedMarginPercent", "potentialBottomLine", "realisedBottomLine")):
        raise HTTPException(403, "Only BD Leads and Administrators can edit margin values.")
    before = {"roleTitle": r.role_title, "raisedByContactId": r.contact_id, "dateReceived": jsonable(r.date_received), "skills": r.skills, "positionsRequested": r.positions_requested, "experienceRange": r.experience_range, "workLocation": r.work_location, "engagementType": r.engagement_type, "monthlyBillRate": r.monthly_bill_rate, "contractMonths": r.contract_months, "feePerHire": r.fee_per_hire, "projectValue": r.project_value, "expectedMarginPercent": r.expected_margin_percent, "potentialRevenue": r.potential_revenue, "potentialBottomLine": r.potential_bottom_line, "summary": r.summary}
    title = str(data.get("roleTitle", r.role_title)).strip(); count = int(data.get("positionsRequested", r.positions_requested)); summary = str(data.get("summary", r.summary)).strip()
    engagement_type = str(data.get("engagementType", r.engagement_type or "Contract"))
    bill_rate = data.get("monthlyBillRate", r.monthly_bill_rate); months = data.get("contractMonths", r.contract_months); fee = data.get("feePerHire", r.fee_per_hire); project = data.get("projectValue", r.project_value)
    try:
        if not title or len(title) > 160 or count < 1 or len(summary) > 250: raise ValueError()
        req_type = str(data.get("requirementType", r.requirement_type))
        if req_type not in ("Staffing", "Business", "Technical") or engagement_type not in ("Contract", "Permanent hire", "Project/RPO"): raise ValueError()
        terms = ((bill_rate, months) if engagement_type == "Contract" else (fee,) if engagement_type == "Permanent hire" else (project,)) if req_type == "Staffing" else ()
        if any(value is None or float(value) <= 0 for value in terms): raise ValueError()
        if req_type == "Staffing" and engagement_type == "Contract" and int(months) < 1: raise ValueError()
        margin = r.expected_margin_percent if user.role == "User" else float(data.get("expectedMarginPercent", r.expected_margin_percent))
        if margin is None or not 0 <= float(margin) <= 100: raise ValueError()
    except (TypeError, ValueError): raise HTTPException(400, "Enter a valid role, position count, summary, commercial terms, and margin.")

    active_positions = [p for p in sorted(r.positions, key=lambda item: item.position_number) if p.status != "Cancelled"]
    if count < len(active_positions): raise HTTPException(400, "Position count cannot be lower than the number of positions already in progress. Cancel positions first if needed.")
    while len(r.positions) < count:
        r.positions.append(Position(position_number=max((p.position_number for p in r.positions), default=0) + 1))
    if count < len(r.positions):
        removable = sorted((p for p in r.positions if p.status == "Open"), key=lambda item: item.position_number, reverse=True)
        while len(r.positions) > count and removable:
            position = removable.pop(0); r.positions.remove(position)
        if len(r.positions) > count: raise HTTPException(400, "Only unassigned open positions can be removed.")

    r.role_title = title; r.skills = data.get("skills", r.skills); r.positions_requested = count; r.experience_range = data.get("experienceRange", r.experience_range); r.work_location = data.get("workLocation", r.work_location); r.engagement_type = engagement_type; r.monthly_bill_rate = bill_rate; r.contract_months = months; r.fee_per_hire = fee; r.project_value = project; r.expected_margin_percent = margin; r.summary = summary
    if data.get("contactId"):
        contact = db.get(Contact, str(data["contactId"]))
        if not contact or contact.account_id != r.account_id: raise HTTPException(400, "Choose a stakeholder linked to this account.")
        r.contact_id = contact.id
    if data.get("dateReceived"):
        try: r.date_received = datetime.combine(date.fromisoformat(str(data["dateReceived"])), datetime.min.time(), timezone.utc)
        except ValueError: raise HTTPException(400, "Enter a valid requirement received date.")
    req_type = str(data.get("requirementType", r.requirement_type))
    r.requirement_type = req_type
    r.business_needs = data.get("businessNeeds", r.business_needs)
    r.commercial_expectations = data.get("commercialExpectations", r.commercial_expectations)
    r.technical_stack = data.get("technicalStack", r.technical_stack or [])
    r.technical_specifications = data.get("technicalSpecifications", r.technical_specifications)
    r.technical_deliverables = data.get("technicalDeliverables", r.technical_deliverables)
    r.potential_revenue = potential({"engagementType": engagement_type, "monthlyBillRate": bill_rate, "contractMonths": months, "feePerHire": fee, "projectValue": project}, count) if req_type == "Staffing" else 0
    r.potential_bottom_line = r.potential_revenue * float(margin) / 100; recalculate(r)
    if r.status != "On Hold": r.status = derive_status(r)
    after = {"roleTitle": r.role_title, "raisedByContactId": r.contact_id, "dateReceived": jsonable(r.date_received), "skills": r.skills, "positionsRequested": r.positions_requested, "experienceRange": r.experience_range, "workLocation": r.work_location, "engagementType": r.engagement_type, "monthlyBillRate": r.monthly_bill_rate, "contractMonths": r.contract_months, "feePerHire": r.fee_per_hire, "projectValue": r.project_value, "expectedMarginPercent": r.expected_margin_percent, "potentialRevenue": r.potential_revenue, "potentialBottomLine": r.potential_bottom_line, "summary": r.summary}
    audit(db, user, "Requirement details and value updated", "Requirement", r.id, r.requirement_code, before, after); db.commit()
    return requirement_view(r, user.role != "User")


def derive_status(r: Requirement):
    positions = r.positions; joined = sum(p.status == "Joined" for p in positions); cancelled = sum(p.status == "Cancelled" for p in positions)
    if joined and joined + cancelled == r.positions_requested: return "Closed Won"
    if joined: return "Partially Filled"
    if all(p.status == "Cancelled" for p in positions): return "Closed Lost"
    for state, label in [("Offered", "Offer Made"), ("Interviewing", "Interviews"), ("ProfilesShared", "Profiles Shared")]:
        if any(p.status == state for p in positions): return label
    return "New"


def recalculate(r: Requirement):
    joined = [p for p in r.positions if p.status == "Joined"]
    def revenue(p):
        if r.engagement_type == "Contract": return float(p.actual_bill_rate_or_fee or 0) * int(r.contract_months or 0)
        if r.engagement_type == "Permanent hire": return float(p.actual_bill_rate_or_fee or 0)
        return float(r.project_value or 0) / max(r.positions_requested, 1)
    r.realised_revenue = sum(revenue(p) for p in joined)
    r.realised_bottom_line = sum(revenue(p) * float(p.actual_margin_percent or 0) / 100 for p in joined)


@app.patch("/api/requirements/{requirement_id}/status")
def requirement_status(requirement_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead")), db: Session = Depends(get_db)):
    r = db.scalar(select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account), joinedload(Requirement.positions)).where(Requirement.id == requirement_id))
    if not r: raise HTTPException(404, "Requirement not found.")
    status = data.get("status")
    if status not in ("On Hold", "Resume"):
        raise HTTPException(400, "Requirement stage is derived from position fulfilment. You may place it On Hold or resume it to its derived stage.")
    before = r.status; r.status = "On Hold" if status == "On Hold" else derive_status(r)
    audit(db, user, "Requirement placed on hold" if r.status == "On Hold" else "Requirement resumed", "Requirement", r.id, r.requirement_code, before, r.status); db.commit(); return requirement_view(r, user.role != "User")


@app.patch("/api/requirements/{requirement_id}/positions/{position_id}")
def update_position(requirement_id: str, position_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    r = db.scalar(select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account), joinedload(Requirement.positions)).where(Requirement.id == requirement_id))
    if not r or (user.role == "User" and r.contact.owner_id != user.id): raise HTTPException(404, "Requirement not found.")
    if user.role == "User" and "actualMarginPercent" in data: raise HTTPException(403, "Only BD Leads and Administrators can edit margin values.")
    p = next((item for item in r.positions if item.id == position_id), None)
    if not p: raise HTTPException(404, "Position not found.")
    status = str(data.get("status", "Open"))
    if status not in ("Open", "ProfilesShared", "Interviewing", "Offered", "Joined", "Dropped", "Cancelled"): raise HTTPException(400, "Choose an approved position status.")
    if data.get("actualRateOrFee") is not None and float(data["actualRateOrFee"]) < 0: raise HTTPException(400, "Actual rate or fee cannot be negative.")
    if data.get("actualMarginPercent") is not None and not 0 <= float(data["actualMarginPercent"]) <= 100: raise HTTPException(400, "Actual margin must be 0 to 100 percent.")
    before = {"status": p.status, "candidateName": p.candidate_name, "joiningDate": jsonable(p.joining_date), "actualRateOrFee": p.actual_bill_rate_or_fee, "actualMarginPercent": p.actual_margin_percent}; requested_status = status
    p.status = "Open" if status == "Dropped" else status; p.candidate_name = None if status == "Dropped" else data.get("candidateName"); p.joining_date = None if status == "Dropped" or not data.get("joiningDate") else date.fromisoformat(data["joiningDate"]); p.actual_bill_rate_or_fee = None if status == "Dropped" else data.get("actualRateOrFee"); p.actual_margin_percent = None if status == "Dropped" else (r.expected_margin_percent if user.role == "User" and status == "Joined" else data.get("actualMarginPercent"))
    if p.status == "Joined" and (not p.candidate_name or not p.joining_date or p.actual_bill_rate_or_fee is None or p.actual_margin_percent is None): raise HTTPException(400, "Joined positions need a candidate, joining date, actual rate or fee, and actual margin.")
    old_status = r.status; recalculate(r); r.status = derive_status(r)
    after = {"status": p.status, "candidateName": p.candidate_name, "joiningDate": jsonable(p.joining_date), "actualRateOrFee": p.actual_bill_rate_or_fee, "actualMarginPercent": p.actual_margin_percent}
    audit(db, user, "Candidate dropped; position reopened" if requested_status == "Dropped" else "Position fulfilment changed", "Requirement", r.id, r.requirement_code, before, after)
    if old_status != r.status: audit(db, user, "Requirement stage derived from fulfilment", "Requirement", r.id, r.requirement_code, old_status, r.status)
    db.commit(); return requirement_view(r, user.role != "User")


CANDIDATE_STAGES = ("Added", "Contacted", "Connected", "Interviewed", "Sourced", "Submitted", "Client Review", "L1", "L2", "L3", "Offer Negotiation", "Selected", "Onboarded")
CANDIDATE_STATUSES = ("In Process", "Rejected", "Withdrawn", "Selected", "Onboarded")


def candidate_view(candidate: Candidate) -> dict[str, Any]:
    return {"id": candidate.id, "fullName": candidate.full_name, "email": candidate.email, "phone": candidate.phone, "designation": candidate.designation, "skills": candidate.skills or [], "experienceYears": float(candidate.experience_years) if candidate.experience_years is not None else None, "location": candidate.location, "source": candidate.source, "notes": candidate.notes, "resumeFileName": candidate.resume_file_name, "createdAt": jsonable(candidate.created_at)}


@app.get("/api/candidates")
def search_candidates(search: str | None = None, user: User = Depends(caller), db: Session = Depends(get_db)):
    query = select(Candidate)
    if user.role == "User": query = query.join(RequirementCandidate, RequirementCandidate.candidate_id == Candidate.id).join(Requirement, Requirement.id == RequirementCandidate.requirement_id).where(Requirement.contact.has(Contact.owner_id == user.id)).distinct()
    if search:
        term = f"%{search.strip()}%"
        query = query.where(or_(Candidate.full_name.ilike(term), Candidate.email.ilike(term), Candidate.designation.ilike(term), Candidate.location.ilike(term), cast(Candidate.skills, Text).ilike(term)))
    rows = db.scalars(query.order_by(Candidate.full_name).limit(100)).unique().all()
    return [candidate_view(row) for row in rows]


@app.post("/api/requirements/{requirement_id}/candidate-matches")
async def ai_candidate_matches(requirement_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    requirement = db.get(Requirement, requirement_id)
    if not requirement or (user.role == "User" and not db.scalar(select(Contact.id).where(Contact.id == requirement.contact_id, Contact.owner_id == user.id))):
        raise HTTPException(404, "Requirement not found.")
    if not settings.ai_service_url or not settings.ai_service_shared_key:
        raise HTTPException(503, "AI matching is not configured. Showing transparent demo matching instead.")
    candidate_query = select(Candidate)
    if user.role == "User":
        candidate_query = candidate_query.join(RequirementCandidate, RequirementCandidate.candidate_id == Candidate.id).join(Requirement, Requirement.id == RequirementCandidate.requirement_id).where(Requirement.contact.has(Contact.owner_id == user.id)).distinct()
    candidates = db.scalars(candidate_query.order_by(Candidate.full_name).limit(100)).unique().all()
    if not candidates:
        return {"provider": "OpenAI", "model": "gpt-4o-mini", "matches": []}
    # Only send role-relevant attributes; candidate names, contact data, resume content,
    # notes, and current selection outcomes stay in the CRM database.
    request_body = {
        "roleTitle": requirement.role_title,
        "keySkills": requirement.skills,
        "experienceRange": requirement.experience_range,
        "workLocation": requirement.work_location,
        "candidates": [{"candidateId": candidate.id, "designation": candidate.designation, "skills": candidate.skills or [], "experienceYears": float(candidate.experience_years) if candidate.experience_years is not None else None, "location": candidate.location} for candidate in candidates],
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(40.0, connect=8.0)) as client:
            response = await client.post(f"{settings.ai_service_url.rstrip('/')}/match-candidates", json=request_body, headers={"X-AI-Service-Key": settings.ai_service_shared_key})
            response.raise_for_status()
            result = response.json()
    except httpx.HTTPStatusError as error:
        if error.response.status_code in (401, 503): raise HTTPException(error.response.status_code, "AI matching is unavailable. Check AI service configuration.") from error
        raise HTTPException(502, "AI matching is temporarily unavailable.") from error
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, "AI matching is temporarily unavailable.") from error
    allowed_ids = {candidate.id for candidate in candidates}
    matches = [item for item in result.get("matches", []) if isinstance(item, dict) and item.get("candidateId") in allowed_ids]
    return {"provider": result.get("provider", "OpenAI"), "model": result.get("model", "gpt-4o-mini"), "matches": matches}


@app.get("/api/requirements/{requirement_id}/candidates")
def requirement_candidates(requirement_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    requirement = db.get(Requirement, requirement_id)
    if not requirement or (user.role == "User" and not db.scalar(select(Contact.id).where(Contact.id == requirement.contact_id, Contact.owner_id == user.id))): raise HTTPException(404, "Requirement not found.")
    rows = db.scalars(select(RequirementCandidate).options(joinedload(RequirementCandidate.candidate), joinedload(RequirementCandidate.stage_history)).where(RequirementCandidate.requirement_id == requirement.id).order_by(RequirementCandidate.candidate_id, RequirementCandidate.cycle_number)).unique().all()
    return [{"id": row.id, "candidate": candidate_view(row.candidate), "cycle": row.cycle_number, "stage": row.stage, "status": row.status, "selectionLocked": row.selection_locked, "history": [{"stage": h.stage, "status": h.status, "feedback": h.feedback, "interviewAt": jsonable(h.interview_at), "interviewerId": h.interviewer_id, "changedAt": jsonable(h.changed_at)} for h in row.stage_history]} for row in rows]


@app.post("/api/requirements/{requirement_id}/candidates", status_code=201)
def add_requirement_candidate(requirement_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    requirement = db.get(Requirement, requirement_id)
    if not requirement or (user.role == "User" and not db.scalar(select(Contact.id).where(Contact.id == requirement.contact_id, Contact.owner_id == user.id))): raise HTTPException(404, "Requirement not found.")
    candidate = db.get(Candidate, data.get("candidateId")) if data.get("candidateId") else None
    if data.get("candidateId") and not candidate: raise HTTPException(404, "Candidate not found.")
    if not candidate:
        name = str(data.get("fullName", "")).strip(); email = str(data.get("email") or "").strip().lower() or None
        if not name or len(name) > 160: raise HTTPException(400, "Candidate name is required.")
        if email: candidate = db.scalar(select(Candidate).where(func.lower(Candidate.email) == email))
        if not candidate:
            skills = data.get("skills", [])
            if not isinstance(skills, list) or any(not isinstance(x, str) for x in skills): raise HTTPException(400, "Skills must be a list of text values.")
            candidate = Candidate(full_name=name, email=email, phone=data.get("phone"), designation=data.get("designation"), skills=[x.strip()[:80] for x in skills if x.strip()], experience_years=data.get("experienceYears"), location=data.get("location"), source=data.get("source"), notes=data.get("notes"), created_by_id=user.id)
            db.add(candidate); db.flush(); audit(db, user, "Candidate created", "Candidate", candidate.id, candidate.full_name, new={"skills": candidate.skills, "source": candidate.source})
    stage = str(data.get("stage", "Added")); status = str(data.get("status", "In Process"))
    lock = bool(data.get("selectionLocked"))
    if stage not in CANDIDATE_STAGES or status not in CANDIDATE_STATUSES or ((stage in ("Selected", "Onboarded") or status in ("Selected", "Onboarded")) and not lock) or (lock and (stage not in ("Selected", "Onboarded") or status not in ("Selected", "Onboarded"))): raise HTTPException(400, "Choose a valid starting stage and status; final selection must be explicitly confirmed.")
    previous = db.scalar(select(RequirementCandidate).where(RequirementCandidate.requirement_id == requirement.id, RequirementCandidate.candidate_id == candidate.id).order_by(RequirementCandidate.cycle_number.desc()))
    if previous and previous.selection_locked: raise HTTPException(409, "This candidate is already finally selected for this requirement.")
    if previous and previous.status not in ("Rejected", "Withdrawn"): raise HTTPException(409, "This candidate already has an active selection cycle for this requirement.")
    cycle = (previous.cycle_number + 1) if previous else 1
    link = RequirementCandidate(requirement_id=requirement.id, candidate_id=candidate.id, cycle_number=cycle, stage=stage, status=status, selection_locked=lock, created_by_id=user.id)
    db.add(link); db.flush()
    interviewer_id = data.get("interviewerId")
    if interviewer_id and (not db.get(User, interviewer_id) or not db.get(User, interviewer_id).is_active): raise HTTPException(400, "Choose an active interviewer.")
    db.add(CandidateStageHistory(application_id=link.id, stage=stage, status=status, feedback=str(data.get("feedback") or "").strip() or None, interview_at=parse_datetime(data.get("interviewAt")), interviewer_id=interviewer_id, changed_by_id=user.id))
    audit(db, user, "Candidate added to requirement", "RequirementCandidate", link.id, requirement.requirement_code, new={"candidateId": candidate.id, "candidate": candidate.full_name, "cycle": cycle, "stage": stage, "status": status})
    db.commit(); return {"id": link.id, "candidate": candidate_view(candidate), "cycle": cycle, "stage": stage, "status": status, "selectionLocked": link.selection_locked}


@app.post("/api/requirements/{requirement_id}/candidates/{application_id}/resume")
async def upload_candidate_resume(requirement_id: str, application_id: str, file: UploadFile = File(...), user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    link = db.scalar(select(RequirementCandidate).join(Requirement).where(RequirementCandidate.id == application_id, RequirementCandidate.requirement_id == requirement_id))
    if not link or (user.role == "User" and not db.scalar(select(Contact.id).where(Contact.id == link.requirement.contact_id, Contact.owner_id == user.id))): raise HTTPException(404, "Candidate selection cycle not found.")
    file_name = (file.filename or "resume.pdf").replace("\\", "/").split("/")[-1][:255]
    if not file_name.lower().endswith(".pdf") or file.content_type not in ("application/pdf", "application/octet-stream"):
        raise HTTPException(400, "Upload a PDF resume.")
    content = await file.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024: raise HTTPException(413, "Resume files must be 5 MB or smaller.")
    if not content.startswith(b"%PDF-"): raise HTTPException(400, "The selected file is not a valid PDF.")
    candidate = link.candidate
    before = {"resumeFileName": candidate.resume_file_name}
    candidate.resume_file_name = file_name
    candidate.resume_content_type = "application/pdf"
    candidate.resume_data = content
    audit(db, user, "Candidate resume uploaded", "Candidate", candidate.id, candidate.full_name, old=before, new={"resumeFileName": file_name})
    db.commit()
    return {"candidateId": candidate.id, "resumeFileName": candidate.resume_file_name}


@app.get("/api/requirements/{requirement_id}/candidates/{application_id}/resume")
def download_candidate_resume(requirement_id: str, application_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    link = db.scalar(select(RequirementCandidate).join(Requirement).where(RequirementCandidate.id == application_id, RequirementCandidate.requirement_id == requirement_id))
    if not link or (user.role == "User" and not db.scalar(select(Contact.id).where(Contact.id == link.requirement.contact_id, Contact.owner_id == user.id))): raise HTTPException(404, "Candidate selection cycle not found.")
    candidate = link.candidate
    if not candidate.resume_data: raise HTTPException(404, "No resume is attached to this candidate.")
    file_name = (candidate.resume_file_name or "resume.pdf").replace('"', "")
    return Response(content=candidate.resume_data, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{file_name}"', "X-Content-Type-Options": "nosniff"})


@app.patch("/api/requirements/{requirement_id}/candidates/{application_id}")
def update_requirement_candidate(requirement_id: str, application_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    link = db.scalar(select(RequirementCandidate).join(Requirement).where(RequirementCandidate.id == application_id, RequirementCandidate.requirement_id == requirement_id))
    if not link or (user.role == "User" and not db.scalar(select(Contact.id).where(Contact.id == link.requirement.contact_id, Contact.owner_id == user.id))): raise HTTPException(404, "Candidate selection cycle not found.")
    stage = str(data.get("stage", link.stage)); status = str(data.get("status", link.status)); lock = bool(data.get("selectionLocked", link.selection_locked))
    if stage not in CANDIDATE_STAGES or status not in CANDIDATE_STATUSES: raise HTTPException(400, "Choose an approved candidate stage and status.")
    if lock and (stage not in ("Selected", "Onboarded") or status not in ("Selected", "Onboarded")): raise HTTPException(409, "Selection can only be locked after the final selection stage is confirmed.")
    if status in ("Selected", "Onboarded") and not lock: raise HTTPException(409, "Confirm final selection before marking a candidate selected or onboarded.")
    interviewer_id = data.get("interviewerId")
    if interviewer_id and (not db.get(User, interviewer_id) or not db.get(User, interviewer_id).is_active): raise HTTPException(400, "Choose an active interviewer.")
    interview_at = parse_datetime(data.get("interviewAt")); feedback = str(data.get("feedback") or "").strip() or None
    old = {"stage": link.stage, "status": link.status, "selectionLocked": link.selection_locked}
    link.stage = stage; link.status = status; link.selection_locked = lock
    history = CandidateStageHistory(application_id=link.id, stage=stage, status=status, feedback=feedback, interview_at=interview_at, interviewer_id=interviewer_id, changed_by_id=user.id)
    db.add(history); audit(db, user, "Candidate selection cycle updated", "RequirementCandidate", link.id, link.requirement.requirement_code, old=old, new={"stage": stage, "status": status, "selectionLocked": lock, "feedback": feedback})
    db.commit(); return {"id": link.id, "stage": stage, "status": status, "selectionLocked": lock, "historyId": history.id}


def candidate_activity_view(item: CandidateActivity) -> dict[str, Any]:
    return {"id": item.id, "candidateId": item.candidate_id, "applicationId": item.application_id, "type": item.type, "occurredAt": jsonable(item.occurred_at), "durationMinutes": item.duration_minutes, "status": item.status, "summary": item.summary, "nextAction": item.next_action, "nextActionDueAt": jsonable(item.next_action_due_at), "assignedToId": item.assigned_to_id, "assignedTo": item.assigned_to.full_name if item.assigned_to else None, "loggedBy": item.logged_by.full_name if item.logged_by else None}


def candidate_accessible_to_user(db: Session, candidate_id: str, user: User) -> bool:
    if user.role != "User": return True
    return bool(db.scalar(select(RequirementCandidate.id).join(Requirement).join(Contact).where(RequirementCandidate.candidate_id == candidate_id, Contact.owner_id == user.id).limit(1)))


BACKGROUND_CHECK_TYPES = ("Full background verification", "Criminal check only", "Identity verification", "Employment verification", "Other")
BACKGROUND_CHECK_STATUSES = ("Not started", "In progress", "Clear", "Review needed", "Failed", "Not required")
PRIVATE_DOCUMENT_CATEGORIES = ("id", "photo")


def candidate_private_access(candidate_id: str, user: User, db: Session) -> Candidate:
    candidate = db.get(Candidate, candidate_id)
    if not candidate or user.role not in ("Administrator", "BDLead", "User") or not candidate_accessible_to_user(db, candidate_id, user):
        raise HTTPException(404, "Candidate not found.")
    return candidate


def candidate_document_cipher() -> Fernet:
    key = settings.candidate_document_encryption_key.strip()
    if not key:
        raise HTTPException(503, "Private candidate file storage is not configured. Set CANDIDATE_DOCUMENT_ENCRYPTION_KEY on the CRM server.")
    try:
        return Fernet(key.encode())
    except (ValueError, TypeError) as error:
        raise HTTPException(503, "Private candidate file encryption key is invalid. Configure a Fernet key on the CRM server.") from error


def background_check_view(item: CandidateBackgroundCheck | None, candidate: Candidate) -> dict[str, Any]:
    return {"candidateId": candidate.id, "checkType": item.check_type if item else "Full background verification", "status": item.status if item else "Not started", "provider": item.provider if item else None, "initiatedAt": jsonable(item.initiated_at) if item else None, "completedAt": jsonable(item.completed_at) if item else None, "notes": item.notes if item else None, "updatedAt": jsonable(item.updated_at) if item else None}


@app.get("/api/candidates/{candidate_id}/background-check")
def get_candidate_background_check(candidate_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    candidate = candidate_private_access(candidate_id, user, db)
    item = db.scalar(select(CandidateBackgroundCheck).where(CandidateBackgroundCheck.candidate_id == candidate.id))
    return background_check_view(item, candidate)


@app.put("/api/candidates/{candidate_id}/background-check")
def save_candidate_background_check(candidate_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    candidate = candidate_private_access(candidate_id, user, db)
    check_type = str(data.get("checkType") or "").strip()
    status = str(data.get("status") or "").strip()
    notes = str(data.get("notes") or "").strip() or None
    provider = str(data.get("provider") or "").strip() or None
    if check_type not in BACKGROUND_CHECK_TYPES or status not in BACKGROUND_CHECK_STATUSES:
        raise HTTPException(400, "Choose a supported background-check type and status.")
    if len(notes or "") > 1000 or len(provider or "") > 160:
        raise HTTPException(400, "Provider must be at most 160 characters and operational notes at most 1,000 characters.")
    def parse_optional_date(value: Any, label: str) -> date | None:
        if not value: return None
        try: return date.fromisoformat(str(value))
        except ValueError as error: raise HTTPException(400, f"Enter a valid {label} date.") from error
    initiated = parse_optional_date(data.get("initiatedAt"), "start")
    completed = parse_optional_date(data.get("completedAt"), "completion")
    if completed and initiated and completed < initiated:
        raise HTTPException(400, "Completion date cannot be before the start date.")
    item = db.scalar(select(CandidateBackgroundCheck).where(CandidateBackgroundCheck.candidate_id == candidate.id))
    before = {"checkType": item.check_type, "status": item.status, "provider": item.provider, "initiatedAt": jsonable(item.initiated_at), "completedAt": jsonable(item.completed_at)} if item else None
    if not item:
        item = CandidateBackgroundCheck(candidate_id=candidate.id)
        db.add(item)
    item.check_type = check_type; item.status = status; item.provider = provider; item.initiated_at = initiated; item.completed_at = completed; item.notes = notes; item.updated_by_id = user.id
    audit(db, user, "Candidate background check updated", "Candidate", candidate.id, candidate.full_name, old=before, new={"checkType": check_type, "status": status, "provider": provider, "initiatedAt": jsonable(initiated), "completedAt": jsonable(completed)})
    db.commit(); db.refresh(item)
    return background_check_view(item, candidate)


@app.get("/api/candidates/{candidate_id}/documents")
def list_candidate_private_documents(candidate_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    candidate = candidate_private_access(candidate_id, user, db)
    rows = db.scalars(select(CandidatePrivateDocument).where(CandidatePrivateDocument.candidate_id == candidate.id).order_by(CandidatePrivateDocument.category)).all()
    return [{"id": row.id, "category": row.category, "documentType": row.document_type, "fileName": row.file_name, "contentType": row.content_type, "uploadedAt": jsonable(row.uploaded_at)} for row in rows]


@app.put("/api/candidates/{candidate_id}/documents/{category}")
async def save_candidate_private_document(candidate_id: str, category: str, file: UploadFile = File(...), document_type: str = Query(default=""), user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    candidate = candidate_private_access(candidate_id, user, db)
    if category not in PRIVATE_DOCUMENT_CATEGORIES:
        raise HTTPException(400, "Document category must be id or photo.")
    file_name = (file.filename or "candidate-document").replace("\\", "/").split("/")[-1][:255]
    extension = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""
    allowed = {"id": {"pdf", "jpg", "jpeg", "png", "webp"}, "photo": {"jpg", "jpeg", "png", "webp"}}[category]
    allowed_types = {"application/pdf", "image/jpeg", "image/png", "image/webp", "application/octet-stream"}
    if extension not in allowed or file.content_type not in allowed_types or (category == "photo" and file.content_type == "application/pdf"):
        raise HTTPException(400, "ID documents must be PDF or image files; candidate photos must be JPG, PNG, or WebP.")
    if len(document_type) > 80:
        raise HTTPException(400, "Document type must be at most 80 characters.")
    content = await file.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "Candidate ID and photo files must be 5 MB or smaller.")
    if extension == "pdf" and not content.startswith(b"%PDF-"):
        raise HTTPException(400, "The selected ID file is not a valid PDF.")
    if not content:
        raise HTTPException(400, "Choose a file to upload.")
    encrypted = candidate_document_cipher().encrypt(content)
    item = db.scalar(select(CandidatePrivateDocument).where(CandidatePrivateDocument.candidate_id == candidate.id, CandidatePrivateDocument.category == category))
    before = {"fileName": item.file_name} if item else None
    if not item:
        item = CandidatePrivateDocument(candidate_id=candidate.id, category=category)
        db.add(item)
    item.document_type = document_type.strip() or None; item.file_name = file_name; item.content_type = file.content_type or "application/octet-stream"; item.encrypted_data = encrypted; item.uploaded_by_id = user.id
    db.flush()
    audit(db, user, "Candidate private document uploaded", "CandidatePrivateDocument", item.id, candidate.full_name, old=before, new={"category": category, "fileName": file_name, "documentType": item.document_type})
    db.commit(); db.refresh(item)
    return {"id": item.id, "category": item.category, "documentType": item.document_type, "fileName": item.file_name, "contentType": item.content_type, "uploadedAt": jsonable(item.uploaded_at)}


@app.get("/api/candidates/{candidate_id}/documents/{category}/file")
def get_candidate_private_document(candidate_id: str, category: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    candidate = candidate_private_access(candidate_id, user, db)
    if category not in PRIVATE_DOCUMENT_CATEGORIES:
        raise HTTPException(404, "Candidate document not found.")
    item = db.scalar(select(CandidatePrivateDocument).where(CandidatePrivateDocument.candidate_id == candidate.id, CandidatePrivateDocument.category == category))
    if not item:
        raise HTTPException(404, "Candidate document not found.")
    try:
        content = candidate_document_cipher().decrypt(item.encrypted_data)
    except InvalidToken as error:
        raise HTTPException(500, "Candidate document could not be decrypted. Check the server encryption key.") from error
    audit(db, user, "Candidate private document viewed", "CandidatePrivateDocument", item.id, candidate.full_name, new={"category": category})
    db.commit()
    return Response(content=content, media_type=item.content_type, headers={"Content-Disposition": f'inline; filename="{item.file_name.replace(chr(34), "")}"', "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})


@app.get("/api/candidates/{candidate_id}/activities")
def candidate_activities(candidate_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    candidate = db.get(Candidate, candidate_id)
    if not candidate or not candidate_accessible_to_user(db, candidate_id, user): raise HTTPException(404, "Candidate not found.")
    rows = db.scalars(select(CandidateActivity).options(joinedload(CandidateActivity.assigned_to), joinedload(CandidateActivity.logged_by)).where(CandidateActivity.candidate_id == candidate_id).order_by(CandidateActivity.occurred_at.desc())).unique().all()
    return [candidate_activity_view(item) for item in rows]


@app.post("/api/candidates/{candidate_id}/activities", status_code=201)
def create_candidate_activity(candidate_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    candidate = db.get(Candidate, candidate_id)
    if not candidate or not candidate_accessible_to_user(db, candidate_id, user): raise HTTPException(404, "Candidate not found.")
    application_id = data.get("applicationId")
    application = db.get(RequirementCandidate, application_id) if application_id else None
    if application_id and (not application or application.candidate_id != candidate_id): raise HTTPException(400, "Choose a valid selection cycle for this candidate.")
    typ = str(data.get("type") or "").strip()
    if not check_lookup(db, "ActivityType", typ): raise HTTPException(400, "Choose an approved activity type.")
    summary = str(data.get("summary") or "").strip()
    if not summary or len(summary) > 500: raise HTTPException(400, "Add a summary of up to 500 characters.")
    duration = data.get("durationMinutes")
    if duration is not None and (int(duration) < 0 or int(duration) > 1440): raise HTTPException(400, "Duration must be between 0 and 1,440 minutes.")
    occurred_at = parse_datetime(data.get("occurredAt")) or datetime.now(timezone.utc)
    status = str(data.get("status") or ("Scheduled" if occurred_at > datetime.now(timezone.utc) else "Completed"))
    if status not in ("Scheduled", "Completed", "Cancelled"): raise HTTPException(400, "Activity status must be Scheduled, Completed, or Cancelled.")
    assigned_to_id = data.get("assignedToId") or user.id
    assigned_user = db.get(User, assigned_to_id)
    if not assigned_user or not assigned_user.is_active: raise HTTPException(400, "Choose an active employee.")
    if user.role == "User" and assigned_to_id != user.id: raise HTTPException(403, "Users can only assign activities to themselves.")
    next_action = str(data.get("nextAction") or "").strip() or None
    next_action_due_at = parse_datetime(data.get("nextActionDueAt"))
    if bool(next_action) != bool(next_action_due_at): raise HTTPException(400, "Enter both the next action and its due date.")
    activity = CandidateActivity(candidate_id=candidate_id, application_id=application.id if application else None, type=typ, occurred_at=occurred_at, duration_minutes=int(duration) if duration is not None else None, status=status, summary=summary, next_action=next_action, next_action_due_at=next_action_due_at, assigned_to_id=assigned_to_id, logged_by_id=user.id)
    db.add(activity); db.flush()
    audit(db, user, "Candidate activity logged", "CandidateActivity", activity.id, candidate.full_name, new={"candidateId": candidate.id, "applicationId": activity.application_id, "type": typ, "summary": summary, "status": status})
    db.commit(); db.refresh(activity)
    return candidate_activity_view(activity)


@app.get("/api/contact-views")
def list_views(user: User = Depends(caller), db: Session = Depends(get_db)):
    return [{"id": v.id, "name": v.name, "baseView": v.base_view, "query": v.query, "sort": v.sort, "ratingFilter": v.rating_filter} for v in db.scalars(select(SavedContactView).where(SavedContactView.user_id == user.id).order_by(SavedContactView.name)).all()]


@app.post("/api/contact-views")
def save_view(data: dict[str, Any], user: User = Depends(caller), db: Session = Depends(get_db)):
    name = str(data.get("name", "")).strip()
    if not name: raise HTTPException(400, "View name is required.")
    if db.scalar(select(SavedContactView.id).where(SavedContactView.user_id == user.id, SavedContactView.name == name)): raise HTTPException(409, "A saved view with that name already exists.")
    v = SavedContactView(user_id=user.id, name=name, base_view=str(data.get("baseView", "All")), query=str(data.get("query", "")), sort=str(data.get("sort", "fullName")), rating_filter=str(data.get("ratingFilter", ""))); db.add(v); db.flush(); audit(db, user, "Contact view saved", "SavedView", v.id, v.name); db.commit(); return {"id": v.id, "name": v.name, "baseView": v.base_view, "query": v.query, "sort": v.sort, "ratingFilter": v.rating_filter}


@app.put("/api/contact-views/{view_id}")
def update_view(view_id: str, data: dict[str, Any], user: User = Depends(caller), db: Session = Depends(get_db)):
    v = db.scalar(select(SavedContactView).where(SavedContactView.id == view_id, SavedContactView.user_id == user.id))
    if not v: raise HTTPException(404, "Saved view not found.")
    before = {"name": v.name, "query": v.query, "sort": v.sort}; v.name = str(data.get("name", v.name)).strip(); v.base_view = str(data.get("baseView", v.base_view)); v.query = str(data.get("query", v.query)); v.sort = str(data.get("sort", v.sort)); v.rating_filter = str(data.get("ratingFilter", v.rating_filter)); audit(db, user, "Contact view updated", "SavedView", v.id, v.name, before, {"name": v.name, "query": v.query, "sort": v.sort}); db.commit(); return {"id": v.id, "name": v.name, "baseView": v.base_view, "query": v.query, "sort": v.sort, "ratingFilter": v.rating_filter}


@app.delete("/api/contact-views/{view_id}", status_code=204)
def delete_view(view_id: str, user: User = Depends(caller), db: Session = Depends(get_db)):
    v = db.scalar(select(SavedContactView).where(SavedContactView.id == view_id, SavedContactView.user_id == user.id))
    if not v: raise HTTPException(404, "Saved view not found.")
    audit(db, user, "Contact view deleted", "SavedView", v.id, v.name); db.delete(v); db.commit(); return Response(status_code=204)


@app.get("/api/admin/users")
def admin_users(user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    return [{"id": u.id, "email": u.email, "fullName": u.full_name, "role": u.role, "isActive": u.is_active, "mustChangePassword": u.must_change_password} for u in db.scalars(select(User).order_by(User.full_name)).all()]


@app.post("/api/admin/users", status_code=201)
def admin_create_user(data: dict[str, Any], user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    email = str(data.get("email", "")).strip().lower(); name = str(data.get("fullName", "")).strip(); role = ROLE_NAMES.get(str(data.get("role", "User")))
    if not name or not email or not role: raise HTTPException(400, "Enter a name, email, and approved role.")
    if db.scalar(select(User.id).where(User.email == email)): raise HTTPException(409, "Enter a unique email address.")
    user_new = User(email=email, full_name=name, role=role, password_hash=hash_password(secrets.token_urlsafe(32)), must_change_password=True); token = secrets.token_urlsafe(32); user_new.password_reset_token_hash = hashlib.sha256(token.encode()).hexdigest(); user_new.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(minutes=30)
    db.add(user_new); db.flush(); email_sent = send_email(email, "Set up your BD CRM account", f"Use this one-time link within 30 minutes:\n{settings.frontend_base_url}/login?email={email}&token={token}"); audit(db, user, "User created", "User", user_new.id, email, new=role); db.commit()
    return {"id": user_new.id, "email": user_new.email, "fullName": user_new.full_name, "role": user_new.role, "resetLinkSent": email_sent}


@app.patch("/api/admin/users/{user_id}")
def admin_update_user(user_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target: raise HTTPException(404, "User not found.")
    active = data.get("isActive", target.is_active); role = ROLE_NAMES.get(str(data.get("role", target.role)))
    if target.id == user.id and active is False: raise HTTPException(400, "You cannot deactivate your own account.")
    if not role: raise HTTPException(400, "Choose an approved role.")
    before = {"isActive": target.is_active, "role": target.role}; target.is_active = bool(active); target.role = role; target.token_version += 1; audit(db, user, "User permissions changed", "User", target.id, target.email, before, {"isActive": target.is_active, "role": target.role}); db.commit()
    return {"id": target.id, "email": target.email, "fullName": target.full_name, "role": target.role, "isActive": target.is_active}


@app.post("/api/admin/users/{user_id}/reset-password")
def admin_reset_user(user_id: str, user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target or not target.is_active: raise HTTPException(404, "Active user not found.")
    token = secrets.token_urlsafe(32); target.password_reset_token_hash = hashlib.sha256(token.encode()).hexdigest(); target.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(minutes=30); target.must_change_password = True; target.token_version += 1
    email_sent = send_email(target.email, "Reset your BD CRM password", f"Use this one-time link within 30 minutes:\n{settings.frontend_base_url}/login?email={target.email}&token={token}"); audit(db, user, "Administrator password reset link requested", "User", target.id, target.email, new="Setup link sent" if email_sent else "Email not configured"); db.commit(); return {"message": "A one-time password setup link was sent." if email_sent else "The reset token was created, but email could not be sent. Configure SMTP and try again.", "resetLinkSent": email_sent}


@app.get("/api/admin/dropdowns")
def admin_dropdowns(user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    return [{"id": d.id, "category": d.category, "value": d.value, "sortOrder": d.sort_order, "isActive": d.is_active} for d in db.scalars(select(DropdownValue).order_by(DropdownValue.category, DropdownValue.sort_order)).all()]


@app.post("/api/admin/dropdowns")
def admin_add_dropdown(data: dict[str, Any], user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    category = str(data.get("category", "")).strip(); value = str(data.get("value", "")).strip()
    if not category or not value: raise HTTPException(400, "Category and value are required.")
    is_margin = category == "DefaultMarginPercent" or category.startswith("DefaultMarginPercent:")
    if is_margin and (not value.replace(".", "", 1).isdigit() or not 0 <= float(value) <= 100): raise HTTPException(400, "Default margin must be from 0 to 100.")
    if category.startswith("DefaultMarginPercent:") and category.split(":", 1)[1] not in ("Contract", "Permanent hire", "Project/RPO"): raise HTTPException(400, "Choose an approved engagement type for the margin default.")
    existing = db.scalar(select(DropdownValue).where(DropdownValue.category == category, DropdownValue.value == value))
    if existing:
        if not is_margin and existing.is_active: raise HTTPException(409, "That value already exists.")
        old = existing.value; existing.value = value; existing.is_active = True; existing.sort_order = int(data.get("sortOrder", 0)); d = existing
    else: old = None; d = DropdownValue(category=category, value=value, sort_order=int(data.get("sortOrder", 0))); db.add(d)
    if is_margin:
        for prior in db.scalars(select(DropdownValue).where(DropdownValue.category == category, DropdownValue.id != d.id, DropdownValue.is_active.is_(True))).all(): prior.is_active = False
    audit(db, user, "Default requirement margin changed" if is_margin else "Dropdown value added", "Setting" if is_margin else "DropdownValue", d.id, category, old, value); db.commit(); return {"id": d.id, "category": d.category, "value": d.value, "sortOrder": d.sort_order, "isActive": d.is_active}


@app.patch("/api/admin/dropdowns/{dropdown_id}")
def admin_update_dropdown(dropdown_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    d = db.get(DropdownValue, dropdown_id)
    if not d: raise HTTPException(404, "Dropdown value not found.")
    old = {"category": d.category, "value": d.value, "sortOrder": d.sort_order, "isActive": d.is_active}; new_value = str(data.get("value", d.value)).strip()
    if (d.category == "DefaultMarginPercent" or d.category.startswith("DefaultMarginPercent:")) and (not new_value.replace(".", "", 1).isdigit() or not 0 <= float(new_value) <= 100): raise HTTPException(400, "Default margin must be from 0 to 100.")
    d.category = str(data.get("category", d.category)).strip(); d.value = new_value; d.sort_order = int(data.get("sortOrder", d.sort_order)); d.is_active = bool(data.get("isActive", d.is_active)); audit(db, user, "Dropdown value changed", "DropdownValue", d.id, d.value, old, {"category": d.category, "value": d.value, "sortOrder": d.sort_order, "isActive": d.is_active}); db.commit(); return {"id": d.id, "category": d.category, "value": d.value, "sortOrder": d.sort_order, "isActive": d.is_active}


@app.get("/api/admin/notification-recipients")
def notification_recipients(user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    item = db.get(NotificationSetting, 1); return {"emails": (item.weekly_report_recipients if item else "").replace(";", ",").replace("\n", ",").split(",") if item else []}


@app.get("/api/admin/notification-status")
def notification_status(user: User = Depends(require_roles("Administrator"))):
    configured = bool(settings.smtp_host and settings.smtp_from)
    return {"emailConfigured": configured, "dailySummary": "09:00 Asia/Kolkata", "weeklySummary": "Monday 09:00 Asia/Kolkata", "providerReady": configured}


@app.put("/api/admin/notification-recipients")
def set_notification_recipients(data: dict[str, Any], user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    emails = list(dict.fromkeys(str(email).strip().lower() for email in data.get("emails", []) if str(email).strip()))
    if any("@" not in email or "." not in email.split("@")[-1] for email in emails): raise HTTPException(400, "Enter valid email addresses.")
    item = db.get(NotificationSetting, 1)
    if not item: item = NotificationSetting(id=1); db.add(item)
    old = item.weekly_report_recipients; item.weekly_report_recipients = ";".join(emails); audit(db, user, "Weekly report recipients changed", "NotificationSetting", key="weekly-report", old=old, new=item.weekly_report_recipients); db.commit(); return {"emails": emails}


@app.post("/api/admin/weekly-report/send")
def send_weekly_report(user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    """Send the current leadership summary on demand; deployments can schedule this endpoint externally."""
    setting = db.get(NotificationSetting, 1)
    recipients = [address.strip() for address in (setting.weekly_report_recipients if setting else "").replace(",", ";").split(";") if address.strip()]
    if not recipients:
        raise HTTPException(409, "Add leadership report recipients in Administration first.")
    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    week_start = (now.date() - timedelta(days=now.weekday()))
    start_at = datetime.combine(week_start, datetime.min.time(), ZoneInfo("Asia/Kolkata"))
    end_at = datetime.combine(now.date() + timedelta(days=1), datetime.min.time(), ZoneInfo("Asia/Kolkata"))
    activity_rows = db.scalars(select(Activity).where(Activity.occurred_at >= start_at, Activity.occurred_at < end_at).order_by(Activity.occurred_at.desc())).all()
    pending_tasks = db.scalars(select(FollowUpTask).where(FollowUpTask.status != "Completed", FollowUpTask.due_at < end_at).order_by(FollowUpTask.due_at).limit(25)).all()
    open_deals = db.scalars(select(Deal).where(Deal.status == "Open").order_by(Deal.workflow, Deal.stage)).all()
    submitted_plans = db.scalars(select(WeeklyPlan).where(WeeklyPlan.week_start == week_start, WeeklyPlan.summary_locked_at.is_not(None))).all()
    activity_counts: dict[str, int] = {}
    for activity in activity_rows:
        label = activity.type.split(" ")[0]
        activity_counts[label] = activity_counts.get(label, 0) + 1
    lines = [
        f"BD CRM leadership summary — week of {week_start.strftime('%d %b %Y')}",
        f"Generated {now.strftime('%d %b %Y, %I:%M %p IST')}",
        "",
        f"Activities logged this week: {len(activity_rows)} ({', '.join(f'{kind}: {count}' for kind, count in sorted(activity_counts.items())) or 'none'})",
        f"Open follow-ups due by today: {len(pending_tasks)}",
        f"Open Go-to-market deals: {len(open_deals)}",
        f"Weekly plans submitted: {len(submitted_plans)}",
        "",
        "Follow-ups needing attention:",
    ]
    lines.extend([f"- {task.title} — {task.contact.full_name} ({task.owner.full_name}), due {task.due_at.astimezone(ZoneInfo('Asia/Kolkata')).strftime('%d %b')}" for task in pending_tasks] or ["- None"])
    lines.extend(["", "Open opportunities:"])
    lines.extend([f"- {deal.title} — {deal.account.name}; {deal.workflow}, {deal.stage}; ₹{float(deal.estimated_value or 0):,.0f}" for deal in open_deals] or ["- None"])
    body = "\n".join(lines)
    subject = f"BD CRM weekly leadership summary — {week_start.strftime('%d %b %Y')}"
    try:
        for address in recipients:
            if not send_email(address, subject, body):
                raise HTTPException(503, "SMTP is not configured. Set the mail server settings before sending reports.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, "The weekly report could not be sent. Check SMTP settings and try again.") from exc
    audit(db, user, "Weekly leadership report sent", "NotificationSetting", key="weekly-report", new={"recipients": recipients, "weekStart": week_start.isoformat()})
    db.commit()
    return {"sent": len(recipients), "weekStart": week_start.isoformat()}


@app.get("/api/audit")
def audit_list(search: str | None = None, user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    rows = db.scalars(select(AuditEvent).order_by(AuditEvent.created_at.desc()).limit(500)).all(); result = []
    for row in rows:
        u = db.get(User, row.user_id) if row.user_id else None
        if search and search.lower() not in " ".join([row.action, row.entity_type, row.record_key or "", u.full_name if u else "System"]).lower(): continue
        result.append({"id": row.id, "user": u.full_name if u else "System", "action": row.action, "entityType": row.entity_type, "record": row.record_key or row.record_id, "oldValue": json.dumps(row.old_value) if row.old_value is not None else None, "newValue": json.dumps(row.new_value) if row.new_value is not None else None, "createdAt": jsonable(row.created_at)})
    return result


@app.post("/api/import/contacts")
def import_contacts(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    rows = data.get("rows", [])
    if not isinstance(rows, list) or not 1 <= len(rows) <= 5000: raise HTTPException(400, "Import between 1 and 5,000 rows at a time.")
    accounts_by_name = {a.name.lower(): a for a in db.scalars(select(Account)).all()}; team = db.scalars(select(User).where(User.is_active.is_(True))).all()
    contacts_all = db.scalars(select(Contact).options(joinedload(Contact.account), joinedload(Contact.reports_to), joinedload(Contact.owner))).unique().all()
    seen_ids: set[str] = set(); seen_emails: set[str] = set(); rejected = []; created = updated = 0
    for row in rows:
        errors = []; name = str(row.get("fullName") or "").strip(); email = str(row.get("email") or "").strip().lower() or None; sid = str(row.get("stakeholderId") or "").strip()
        account = accounts_by_name.get(str(row.get("account") or "").strip().lower()); owner = next((u for u in team if u.full_name.lower() == str(row.get("bdOwner") or "").strip().lower()), None)
        if not name or not row.get("location") or not account: errors.append("Name, account, and location are required or account is unknown.")
        if not check_lookup(db, "RelationshipRating", row.get("relationshipStatus")): errors.append("Unknown relationship status.")
        if not check_lookup(db, "Location", row.get("location")): errors.append("Unknown location.")
        if sid and sid.lower() in seen_ids: errors.append("Duplicate stakeholder ID in this upload.")
        if email and email in seen_emails: errors.append("Duplicate email in this upload.")
        if sid: seen_ids.add(sid.lower())
        if email: seen_emails.add(email)
        existing = next((c for c in contacts_all if (sid and c.stakeholder_id.lower() == sid.lower()) or (email and (c.email or "").lower() == email)), None)
        if user.role == "User":
            if existing and existing.owner_id != user.id: errors.append("Users cannot import another owner's contact.")
            if row.get("bdOwner") and str(row["bdOwner"]).lower() != user.full_name.lower(): errors.append("Users can import only their own contacts.")
            owner = user
        elif not owner: errors.append("Choose an active BD owner.")
        manager = next((c for c in contacts_all if c.full_name.lower() == str(row.get("reportsTo") or "").strip().lower() and account and c.account_id == account.id), None)
        if row.get("reportsTo") and not manager: errors.append("Reports To contact was not found in this account.")
        same_person = next((c for c in contacts_all if c is not existing and account and c.account_id == account.id and c.full_name.lower() == name.lower() and c.reports_to_id == (manager.id if manager else None)), None)
        if same_person: errors.append("A contact with the same name under this manager already exists in this account.")
        if errors: rejected.append({"row": sid or name, "errors": errors}); continue
        if existing:
            existing.account_id = account.id; existing.full_name = name; existing.designation = row.get("designation"); existing.practice = row.get("practice"); existing.location = row["location"]; existing.email = email; existing.phone = row.get("phone"); existing.relationship_rating = row["relationshipStatus"]; existing.owner_id = owner.id; existing.reports_to_id = manager.id if manager else None; existing.route_via_vendor_management = bool(row.get("routeViaVendorManagement")); updated += 1
        else:
            existing = Contact(stakeholder_id=sid or f"SH-{uuid4().hex[:15].upper()}", account_id=account.id, full_name=name, designation=row.get("designation"), practice=row.get("practice"), location=row["location"], email=email, phone=row.get("phone"), relationship_rating=row["relationshipStatus"], owner_id=owner.id, reports_to_id=manager.id if manager else None, route_via_vendor_management=bool(row.get("routeViaVendorManagement")))
            db.add(existing); contacts_all.append(existing); created += 1
    if created or updated: audit(db, user, "Contact import confirmed", "Import", key=str(data.get("fileName", "contact-import")), new={"created": created, "updated": updated, "rejected": len(rejected)}); db.commit()
    else: db.rollback()
    return {"created": created, "updated": updated, "rejected": rejected}


@app.get("/api/reports/dashboard")
def reports_dashboard(user: User = Depends(caller), db: Session = Depends(get_db)):
    india = ZoneInfo("Asia/Kolkata"); now = datetime.now(timezone.utc); today = now.astimezone(india).date()
    cs = visible_contacts(db, user); ids = {c.id for c in cs}
    acts = db.scalars(select(Activity).options(joinedload(Activity.contact), joinedload(Activity.logged_by)).where(Activity.contact_id.in_(ids or ["00000000-0000-0000-0000-000000000000"]) | Activity.related_contact_ids.overlap(list(ids))).order_by(Activity.occurred_at.desc())).unique().all()
    ts = db.scalars(select(FollowUpTask).options(joinedload(FollowUpTask.contact), joinedload(FollowUpTask.owner))).all(); ts = [t for t in ts if (user.role != "User" or t.owner_id == user.id)]
    rs = db.scalars(select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account), joinedload(Requirement.positions))).unique().all(); rs = [r for r in rs if user.role != "User" or r.contact_id in ids]
    week_start = today - timedelta(days=6); start_week = datetime.combine(week_start, datetime.min.time(), india).astimezone(timezone.utc); end_today = datetime.combine(today + timedelta(days=1), datetime.min.time(), india).astimezone(timezone.utc)
    week = [a for a in acts if start_week <= a.occurred_at < end_today]
    overdue = [t for t in ts if t.status != "Completed" and t.due_at.astimezone(india).date() < today]
    open_rs = [r for r in rs if r.status not in ("Closed Won", "Closed Lost")]
    quiet = [c for c in cs if not c.last_activity_at or c.last_activity_at < now - timedelta(days=30)]
    by_person = {}
    for a in week:
        person = a.logged_by.full_name if a.logged_by else "CRM user"; item = by_person.setdefault(person, {"person": person, "calls": 0, "emails": 0, "meetings": 0, "other": 0})
        if a.type == "Call": item["calls"] += 1
        elif a.type == "Email": item["emails"] += 1
        elif a.type.startswith("Meeting"): item["meetings"] += 1
        else: item["other"] += 1
    ratings = [{"status": status, "count": sum(c.relationship_rating == status for c in cs)} for status in DEFAULTS["RelationshipRating"]]
    pipeline = [{"stage": s, "count": sum(c.engagement_stage == s for c in cs), "contacts": [{"id": c.id, "fullName": c.full_name} for c in cs if c.engagement_stage == s]} for s in STAGES]
    rstatuses = [{"status": s, "count": sum(r.status == s for r in rs)} for s in DEFAULTS["RequirementStatus"]]
    by_quality = []
    for c in cs:
        missing = [label for condition, label in [(not c.email, "Email"), (not c.designation, "Designation"), (not c.practice, "Practice"), (not c.owner_id, "Owner")] if condition]
        if missing: by_quality.append({"id": c.id, "fullName": c.full_name, "missing": missing})
    max_date = max([a.occurred_at for a in acts if a.occurred_at.astimezone(india).date() <= today] + [r.date_received for r in rs if r.date_received.astimezone(india).date() <= today], default=None)
    return {"generatedAt": jsonable(now), "weekStart": week_start.isoformat(), "today": today.isoformat(), "latestRecordAt": jsonable(max_date), "summary": {"mappedContacts": len(cs), "meetingsHeld": sum(a.type.startswith("Meeting") and a.occurred_at.astimezone(india).date() <= today for a in acts), "openRequirements": len(open_rs), "openPositions": sum(r.positions_requested for r in open_rs), "overdueFollowUps": len(overdue)}, "relationshipDistribution": ratings, "dataQuality": None if user.role == "User" else {"contactsReviewed": len(cs), "contactsWithGaps": len(by_quality), "completenessPercent": round((len(cs) - len(by_quality)) / len(cs) * 100, 1) if cs else 100, "records": by_quality}, "pipeline": pipeline, "activityByPerson": list(by_person.values()), "weekActivities": [{"id": a.id, "contactId": a.contact_id, "date": a.occurred_at.astimezone(india).date().isoformat(), "loggedBy": a.logged_by.full_name if a.logged_by else "CRM user", "type": a.type, "outcome": a.outcome} for a in week], "overdueTasks": [{"id": t.id, "contactId": t.contact_id, "contact": t.contact.full_name, "title": t.title, "owner": t.owner.full_name, "dueDate": t.due_at.astimezone(india).date().isoformat()} for t in overdue], "requirementsByStatus": rstatuses, "openRequirementsList": [{"id": r.id, "roleTitle": r.role_title, "positions": r.positions_requested, "status": r.status} for r in open_rs], "quietContacts": [{"id": c.id, "fullName": c.full_name, "designation": c.designation, "owner": c.owner.full_name if c.owner else "Unassigned", "lastActivityAt": jsonable(c.last_activity_at.astimezone(india).date()) if c.last_activity_at else None} for c in quiet], "hierarchy": [{"id": c.id, "fullName": c.full_name, "designation": c.designation, "relationshipRating": c.relationship_rating, "reportsToId": c.reports_to_id, "reportsTo": c.reports_to.full_name if c.reports_to else None} for c in cs]}


@app.patch("/api/contacts/{contact_id}/stage")
def update_contact_stage(contact_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    contact = db.scalar(select(Contact).options(joinedload(Contact.account)).where(Contact.id == contact_id))
    if not contact or (user.role == "User" and contact.owner_id != user.id): raise HTTPException(404, "Stakeholder not found.")
    stage = str(data.get("stage", ""))
    if stage not in STAGES: raise HTTPException(400, "Choose an available pipeline stage.")
    before = contact.engagement_stage
    if before == stage: return {"contactId": contact.id, "stage": stage, "changed": False}
    contact.engagement_stage = stage
    db.add(PipelineStageHistory(contact_id=contact.id, from_stage=before, to_stage=stage, changed_by_id=user.id))
    audit(db, user, "Stakeholder pipeline stage changed", "Contact", contact.id, contact.stakeholder_id, old={"stage": before}, new={"stage": stage})
    db.commit()
    return {"contactId": contact.id, "stage": stage, "changed": True}


@app.get("/api/pipeline/history")
def pipeline_history(contactId: str | None = None, user: User = Depends(caller), db: Session = Depends(get_db)):
    query = select(PipelineStageHistory).options(joinedload(PipelineStageHistory.contact), joinedload(PipelineStageHistory.changed_by)).order_by(PipelineStageHistory.changed_at.desc())
    if contactId: query = query.where(PipelineStageHistory.contact_id == contactId)
    if user.role == "User": query = query.join(Contact, PipelineStageHistory.contact_id == Contact.id).where(Contact.owner_id == user.id)
    rows = db.scalars(query.limit(500)).unique().all()
    return [{"id": row.id, "contactId": row.contact_id, "contact": row.contact.full_name, "account": row.contact.account.name, "fromStage": row.from_stage, "toStage": row.to_stage, "changedBy": row.changed_by.full_name if row.changed_by else "Former CRM user", "changedAt": jsonable(row.changed_at), "activityId": row.activity_id} for row in rows]


@app.get("/api/reports/engagement")
def engagement_report(accountId: str | None = None, user: User = Depends(caller), db: Session = Depends(get_db)):
    contacts = visible_contacts(db, user)
    if accountId: contacts = [c for c in contacts if c.account_id == accountId]
    contact_ids = {c.id for c in contacts}
    if not contact_ids: return {"clients": [], "companies": [], "summary": {"activities": 0, "minutes": 0, "meetings": 0, "pendingFollowUps": 0, "completedFollowUps": 0}}
    activities = db.scalars(select(Activity).options(joinedload(Activity.logged_by)).where(Activity.contact_id.in_(contact_ids) | Activity.related_contact_ids.overlap(list(contact_ids))).order_by(Activity.occurred_at.desc())).unique().all()
    tasks = db.scalars(select(FollowUpTask).options(joinedload(FollowUpTask.owner)).where(FollowUpTask.contact_id.in_(contact_ids))).all()
    grouped: dict[str, dict[str, Any]] = {c.id: {"contactId": c.id, "client": c.full_name, "accountId": c.account_id, "company": c.account.name, "owner": c.owner.full_name if c.owner else "Unassigned", "activityCount": 0, "minutes": 0, "meetings": 0, "completedFollowUps": 0, "pendingFollowUps": 0, "lastActivityAt": None} for c in contacts}
    for item in activities:
        for contact_id in {item.contact_id, *(item.related_contact_ids or [])} & contact_ids:
            row = grouped[contact_id]; row["activityCount"] += 1; row["minutes"] += item.duration_minutes or 0
            row["meetings"] += int(item.type.startswith("Meeting"))
            when = item.occurred_at.isoformat()
            if row["lastActivityAt"] is None or when > row["lastActivityAt"]: row["lastActivityAt"] = when
    for task in tasks:
        row = grouped[task.contact_id]
        row["completedFollowUps" if task.status == "Completed" else "pendingFollowUps"] += 1
    clients = sorted(grouped.values(), key=lambda row: (row["minutes"], row["activityCount"]), reverse=True)
    companies: dict[str, dict[str, Any]] = {}
    for row in clients:
        company = companies.setdefault(row["accountId"], {"accountId": row["accountId"], "company": row["company"], "clientCount": 0, "activityCount": 0, "minutes": 0, "meetings": 0, "completedFollowUps": 0, "pendingFollowUps": 0})
        company["clientCount"] += 1
        for key in ("activityCount", "minutes", "meetings", "completedFollowUps", "pendingFollowUps"): company[key] += row[key]
    return {"clients": clients, "companies": sorted(companies.values(), key=lambda row: row["minutes"], reverse=True), "summary": {"activities": sum(row["activityCount"] for row in clients), "minutes": sum(row["minutes"] for row in clients), "meetings": sum(row["meetings"] for row in clients), "pendingFollowUps": sum(row["pendingFollowUps"] for row in clients), "completedFollowUps": sum(row["completedFollowUps"] for row in clients)}}


def csv_response(filename: str, headers: list[str], rows: list[list[Any]], db: Session, user: User):
    output = io.StringIO(); writer = csv.writer(output); writer.writerow(headers)
    for row in rows:
        writer.writerow([("'" + str(value) if isinstance(value, str) and value.lstrip()[:1] in ("=", "+", "-", "@", "\t", "\r") else "" if value is None else value) for value in row])
    audit(db, user, "CRM export downloaded", "Export", key=filename, new={"count": len(rows)}); db.commit()
    return Response(content="\ufeff" + output.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@app.get("/api/exports/contacts.csv")
def export_contacts(user: User = Depends(caller), db: Session = Depends(get_db)):
    rows = visible_contacts(db, user)
    return csv_response("bd-crm-contacts.csv", ["Stakeholder ID", "Full Name", "Account", "Designation", "Practice", "Location", "Relationship Rating", "Owner", "Email", "Phone", "Reports To", "Vendor Route", "Last Activity", "Next Follow-up"], [[c.stakeholder_id, c.full_name, c.account.name, c.designation, c.practice, c.location, c.relationship_rating, c.owner.full_name if c.owner else None, c.email, c.phone, c.reports_to.full_name if c.reports_to else None, "Yes" if c.route_via_vendor_management else "No", c.last_activity_at.date().isoformat() if c.last_activity_at else None, c.next_follow_up_at.date().isoformat() if c.next_follow_up_at else None] for c in rows], db, user)


@app.get("/api/exports/requirements.csv")
def export_requirements(user: User = Depends(caller), db: Session = Depends(get_db)):
    rs = db.scalars(select(Requirement).options(joinedload(Requirement.contact), joinedload(Requirement.account)).order_by(Requirement.date_received.desc())).unique().all(); rs = [r for r in rs if user.role != "User" or r.contact.owner_id == user.id]
    return csv_response("bd-crm-requirements.csv", ["Requirement ID", "Role", "Account", "Stakeholder", "Positions", "Location", "Received", "Status", "Engagement Type", "Potential Revenue", "Expected Bottom Line", "Realised Revenue", "Realised Bottom Line", "Owner"], [[r.requirement_code, r.role_title, r.account.name, r.contact.full_name, r.positions_requested, r.work_location, r.date_received.date().isoformat(), r.status, r.engagement_type, r.potential_revenue, "" if user.role == "User" else r.potential_bottom_line, r.realised_revenue, "" if user.role == "User" else r.realised_bottom_line, r.bd_owner] for r in rs], db, user)


@app.get("/api/exports/activities.csv")
def export_activities(user: User = Depends(caller), db: Session = Depends(get_db)):
    rows = db.scalars(select(Activity).options(joinedload(Activity.contact).joinedload(Contact.account), joinedload(Activity.logged_by)).order_by(Activity.occurred_at.desc())).unique().all()
    if user.role == "User": rows = [a for a in rows if a.contact.owner_id == user.id or user.id in (a.related_contact_ids or [])]
    return csv_response("bd-crm-activities.csv", ["Date", "Contact", "Account", "Type", "Outcome", "Meeting level", "Attendees", "Summary", "Next action", "Logged by"], [[a.occurred_at.date().isoformat(), a.contact.full_name, a.contact.account.name, a.type, a.outcome, a.meeting_level, a.attendees, a.summary, a.next_action, a.logged_by.full_name if a.logged_by else "CRM user"] for a in rows], db, user)


@app.get("/api/exports/follow-ups.csv")
def export_tasks(user: User = Depends(caller), db: Session = Depends(get_db)):
    rows = db.scalars(select(FollowUpTask).options(joinedload(FollowUpTask.contact).joinedload(Contact.account), joinedload(FollowUpTask.owner)).order_by(FollowUpTask.due_at)).unique().all()
    if user.role == "User": rows = [t for t in rows if t.owner_id == user.id]
    return csv_response("bd-crm-follow-ups.csv", ["Due date", "Contact", "Account", "Task", "Owner", "Status"], [[t.due_at.date().isoformat(), t.contact.full_name, t.contact.account.name, t.title, t.owner.full_name, t.status] for t in rows], db, user)


@app.get("/api/exports/accounts.csv")
def export_accounts(user: User = Depends(caller), db: Session = Depends(get_db)):
    accs = db.scalars(select(Account).options(joinedload(Account.contacts), joinedload(Account.requirements).joinedload(Requirement.contact))).unique().all(); rows = []
    for a in accs:
        cs = [c for c in a.contacts if user.role != "User" or c.owner_id == user.id]
        if user.role == "User" and not cs: continue
        rs = [r for r in a.requirements if user.role != "User" or r.contact_id in {c.id for c in cs}]; op = [r for r in rs if r.status not in ("Closed Won", "Closed Lost")]
        rows.append([a.name, a.status, a.description, len(cs), len(rs), sum(r.positions_requested for r in op), sum(float(r.potential_revenue or 0) for r in rs), "" if user.role == "User" else sum(float(r.potential_bottom_line or 0) for r in rs), sum(float(r.realised_revenue or 0) for r in rs), "" if user.role == "User" else sum(float(r.realised_bottom_line or 0) for r in rs)])
    return csv_response("bd-crm-accounts.csv", ["Account", "Status", "Description", "Contacts", "Requirements", "Open positions", "Potential revenue", "Potential bottom line", "Realised revenue", "Realised bottom line"], rows, db, user)


@app.get("/api/exports/reports/dashboard.csv")
def export_dashboard_report(user: User = Depends(caller), db: Session = Depends(get_db)):
    report = reports_dashboard(user, db)
    rows = [["Report metadata", "Last updated", report["generatedAt"], ""]]
    for label, value in report["summary"].items(): rows.append(["Account overview", label, value, ""])
    for item in report["relationshipDistribution"]: rows.append(["Account overview", f"{item['status']} contacts", item["count"], "Relationship rating"])
    for item in report["pipeline"]: rows.append(["Pipeline by stage", item["stage"], item["count"], "; ".join(person["fullName"] for person in item["contacts"])])
    for item in report["activityByPerson"]: rows.append(["Activity this week", item["person"], item["calls"] + item["emails"] + item["meetings"], f"Calls {item['calls']}; emails {item['emails']}; meetings {item['meetings']}"])
    for item in report["overdueTasks"]: rows.append(["Overdue follow-ups", item["title"], item["dueDate"], f"{item['contact']} / {item['owner']}"])
    for item in report["openRequirementsList"]: rows.append(["Open requirements", item["roleTitle"], item["positions"], item["status"]])
    for item in report["quietContacts"]: rows.append(["Contacts gone quiet", item["fullName"], item["lastActivityAt"] or "Never contacted", item["owner"]])
    for item in report["hierarchy"]: rows.append(["Stakeholder hierarchy", item["fullName"], item["relationshipRating"], f"Reports to {item['reportsTo']}" if item["reportsTo"] else "Top of branch"])
    return csv_response("bd-crm-reports.csv", ["Report", "Metric or record", "Value", "Details"], rows, db, user)


# Go-to-market workflows. These endpoints keep the existing recruiting Requirement
# board separate from sales deals and enforce the role split at the API boundary.
GROWTH_ROLES = ("Administrator", "BDLead", "User", "Leader")
WRITER_ROLES = ("Administrator", "BDLead", "User")
MARKETING_ROLES = ("Administrator", "BDLead", "Marketing", "Leader")
GROWTH_STAGES = {
    "Compliance Platform": ["Target", "Reach out", "L1 Discovery", "L2 Demo", "L3 Pilot scope", "Deal / handover"],
    "AI Transformation": ["Target", "Reach out", "L1 Discovery", "L2 Demo", "L3 Pilot scope", "Deal / handover"],
    "AI Foundry": ["Target", "Reach out", "L1 Discovery", "L2 Demo", "L3 Pilot scope", "Deal / handover"],
}


def growth_deal_view(item: Deal, db: Session) -> dict[str, Any]:
    detail = item.compliance_detail
    return {
        "id": item.id, "title": item.title, "accountId": item.account_id,
        "account": item.account.name, "contactId": item.contact_id,
        "contact": item.contact.full_name, "sourceMeetingId": item.source_meeting_id,
        "sourceMeeting": item.source_meeting.summary, "ownerId": item.owner_id,
        "owner": item.owner.full_name, "workflow": item.workflow, "stage": item.stage,
        "estimatedValue": float(item.estimated_value or 0), "expectedCloseMonth": jsonable(item.expected_close_month),
        "status": item.status, "lostReason": item.lost_reason,
        "components": [{"id": c.id, "name": c.component_type, "description": c.description, "value": float(c.value or 0)} for c in item.components],
        "compliance": ({"nbfcSubSegment": detail.nbfc_sub_segment, "painPoints": detail.pain_points, "loanSystems": detail.loan_systems,
                        "modulesOfInterest": detail.modules_of_interest, "sampleDocumentsReceived": detail.sample_documents_received,
                        "sampleDocumentsNote": detail.sample_documents_note, "demoDate": jsonable(detail.demo_date),
                        "demoAttendees": detail.demo_attendees, "pilotScope": detail.pilot_scope} if detail else None),
        "processes": [{"id": p.id, "processArea": p.process_area, "manualSteps": p.manual_steps, "peopleInvolved": p.people_involved,
                       "hoursPerMonth": float(p.hours_per_month or 0), "monthlyCost": float(p.monthly_cost or 0), "currentSystems": p.current_systems} for p in item.assessments],
        "roi": [{"id": r.id, "metricName": r.metric_name, "unit": r.unit, "baselineValue": float(r.baseline_value),
                 "targetValue": float(r.target_value), "actualValue": float(r.actual_value) if r.actual_value is not None else None,
                 "periodMonth": jsonable(r.period_month), "goLiveDate": jsonable(r.go_live_date), "baselineLocked": r.is_baseline_locked,
                 "history": [{"periodMonth": h.period_month.isoformat(), "actualValue": float(h.actual_value)} for h in db.scalars(select(ROIActual).where(ROIActual.metric_id == r.id).order_by(ROIActual.period_month)).all()]} for r in item.roi_metrics],
        "training": [{"id": t.id, "topic": t.topic, "cohortSize": t.cohort_size, "startDate": jsonable(t.start_date),
                      "endDate": jsonable(t.end_date), "completionPercent": float(t.completion_percent or 0), "feedback": t.feedback} for t in item.training_programs],
        "talent": [{"id": t.id, "role": t.role, "numberRequested": t.number_requested, "startDate": jsonable(t.start_date), "status": t.status} for t in item.talent_requests],
    }


def growth_deal_query(db: Session):
    return select(Deal).options(joinedload(Deal.account), joinedload(Deal.contact), joinedload(Deal.source_meeting),
        joinedload(Deal.owner), joinedload(Deal.components), joinedload(Deal.compliance_detail), joinedload(Deal.assessments),
        joinedload(Deal.roi_metrics), joinedload(Deal.training_programs), joinedload(Deal.talent_requests))


@app.get("/api/growth/deals")
def growth_deals(user: User = Depends(caller), db: Session = Depends(get_db)):
    if user.role == "Marketing": raise HTTPException(403, "Marketing users do not have access to deal values.")
    query = growth_deal_query(db).order_by(Deal.updated_at.desc())
    if user.role == "User": query = query.where(Deal.owner_id == user.id)
    return [growth_deal_view(d, db) for d in db.scalars(query).unique().all()]


@app.post("/api/growth/deals", status_code=201)
def growth_create_deal(data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    workflow = str(data.get("workflow", "")); title = str(data.get("title", "")).strip()
    account = db.get(Account, data.get("accountId")); contact = db.get(Contact, data.get("contactId")); meeting = db.get(Activity, data.get("sourceMeetingId"))
    if workflow not in GROWTH_STAGES or not title or not account or not contact or contact.account_id != account.id or not meeting or meeting.contact_id != contact.id:
        raise HTTPException(400, "Choose a valid workflow, opportunity title, linked account, contact, and source meeting.")
    if user.role == "User" and contact.owner_id != user.id: raise HTTPException(403, "You can only create deals for your own contacts.")
    item = Deal(account_id=account.id, contact_id=contact.id, source_meeting_id=meeting.id, owner_id=user.id,
                workflow=workflow, title=title[:180], stage="Target", estimated_value=max(0, float(data.get("estimatedValue", 0) or 0)))
    if workflow not in (account.workflows or []):
        account.workflows = [*(account.workflows or []), workflow]
        audit(db, user, "Account linked to business workflow", "Account", account.id, account.name, old={"workflows": account.workflows[:-1]}, new={"workflows": account.workflows})
    db.add(item); db.flush(); audit(db, user, "Deal created", "Deal", item.id, item.title, new={"workflow": workflow, "account": account.name, "contact": contact.full_name}); db.commit()
    item = db.scalars(growth_deal_query(db).where(Deal.id == item.id)).unique().one(); return growth_deal_view(item, db)


@app.patch("/api/growth/deals/{deal_id}")
def growth_update_deal(deal_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    item = db.get(Deal, deal_id)
    if not item or (user.role == "User" and item.owner_id != user.id): raise HTTPException(404, "Deal not found.")
    before = {"stage": item.stage, "estimatedValue": float(item.estimated_value or 0), "status": item.status}
    stage = str(data.get("stage", item.stage))
    if stage not in GROWTH_STAGES[item.workflow]: raise HTTPException(400, "That stage is not valid for this workflow.")
    if item.workflow == "Compliance Platform" and stage in ("L2 Demo", "L3 Pilot scope", "Deal / handover"):
        detail = db.get(ComplianceDealDetail, item.id)
        if stage == "L2 Demo" and not (detail and (detail.sample_documents_received or (detail.sample_documents_note or "").strip())):
            raise HTTPException(409, "Record that sample documents were received, or add a reason before the demo.")
        if stage in ("L3 Pilot scope", "Deal / handover") and not (detail and (detail.pilot_scope or "").strip()):
            raise HTTPException(409, "Define the pilot scope before moving this opportunity forward.")
    if item.workflow != "Compliance Platform" and stage in ("L3 Pilot scope", "Deal / handover"):
        if not db.scalar(select(ProcessAssessment.id).where(ProcessAssessment.deal_id == item.id)):
            raise HTTPException(409, "Complete an AI process assessment before defining the pilot scope.")
        if not db.scalar(select(ROIMetric.id).where(ROIMetric.deal_id == item.id)):
            raise HTTPException(409, "Add ROI baseline and target measures before defining the pilot scope.")
    item.stage = stage; item.estimated_value = max(0, float(data.get("estimatedValue", item.estimated_value) or 0))
    new_status = str(data.get("status", item.status))
    if new_status not in ("Open", "Won", "Lost"): raise HTTPException(400, "Deal status must be Open, Won, or Lost.")
    if new_status == "Lost" and not str(data.get("lostReason", item.lost_reason) or "").strip(): raise HTTPException(400, "Choose a reason when closing a deal as lost.")
    item.status = new_status; item.lost_reason = data.get("lostReason", item.lost_reason)
    if "compliance" in data:
        body = data["compliance"] or {}; detail = db.get(ComplianceDealDetail, item.id) or ComplianceDealDetail(deal_id=item.id)
        detail.nbfc_sub_segment = body.get("nbfcSubSegment"); detail.pain_points = body.get("painPoints", []); detail.loan_systems = body.get("loanSystems", [])
        detail.modules_of_interest = body.get("modulesOfInterest", []); detail.sample_documents_received = bool(body.get("sampleDocumentsReceived"))
        detail.sample_documents_note = body.get("sampleDocumentsNote"); detail.demo_date = date.fromisoformat(body["demoDate"]) if body.get("demoDate") else None
        detail.demo_attendees = body.get("demoAttendees"); detail.pilot_scope = body.get("pilotScope"); db.add(detail)
    if "components" in data:
        item.components.clear()
        for c in data["components"]:
            item.components.append(DealComponent(component_type=str(c.get("name", "Other"))[:50], description=str(c.get("description", ""))[:250], value=max(0, float(c.get("value", 0) or 0))))
    audit(db, user, "Deal updated", "Deal", item.id, item.title, before, {"stage": item.stage, "estimatedValue": float(item.estimated_value or 0), "status": item.status})
    db.commit(); item = db.scalars(growth_deal_query(db).where(Deal.id == deal_id)).unique().one(); return growth_deal_view(item, db)


@app.post("/api/growth/deals/{deal_id}/assessments", status_code=201)
def growth_add_assessment(deal_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    deal = db.get(Deal, deal_id)
    if not deal or deal.workflow == "Compliance Platform" or (user.role == "User" and deal.owner_id != user.id): raise HTTPException(404, "AI workflow deal not found.")
    if not str(data.get("processArea", "")).strip() or not str(data.get("manualSteps", "")).strip(): raise HTTPException(400, "Process area and current manual steps are required.")
    item = ProcessAssessment(deal_id=deal.id, process_area=str(data["processArea"])[:50], manual_steps=str(data["manualSteps"]), people_involved=max(0, int(data.get("peopleInvolved", 0))), hours_per_month=max(0, float(data.get("hoursPerMonth", 0))), monthly_cost=max(0, float(data.get("monthlyCost", 0))), current_systems=data.get("currentSystems"))
    db.add(item); audit(db, user, "AI process assessment added", "ProcessAssessment", item.id, item.process_area); db.commit()
    return {"id": item.id, "processArea": item.process_area, "manualSteps": item.manual_steps, "peopleInvolved": item.people_involved, "hoursPerMonth": float(item.hours_per_month), "currentSystems": item.current_systems}


@app.post("/api/growth/deals/{deal_id}/roi", status_code=201)
def growth_add_roi(deal_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    deal = db.get(Deal, deal_id)
    if not deal or deal.workflow == "Compliance Platform" or (user.role == "User" and deal.owner_id != user.id): raise HTTPException(404, "AI workflow deal not found.")
    name = str(data.get("metricName", "")).strip(); baseline = float(data.get("baselineValue", 0)); target = float(data.get("targetValue", 0))
    if not name or baseline < 0 or target < 0: raise HTTPException(400, "Provide a metric name and valid non-negative values.")
    item = ROIMetric(deal_id=deal.id, metric_name=name[:100], unit=str(data.get("unit", "value"))[:40], baseline_value=baseline, target_value=target, go_live_date=date.fromisoformat(data["goLiveDate"]) if data.get("goLiveDate") else None)
    db.add(item); audit(db, user, "ROI baseline created", "ROIMetric", item.id, item.metric_name, new={"baseline": baseline, "target": target}); db.commit()
    return {"id": item.id, "metricName": item.metric_name, "unit": item.unit, "baselineValue": baseline, "targetValue": target, "baselineLocked": item.is_baseline_locked}


@app.post("/api/growth/deals/{deal_id}/training", status_code=201)
def growth_add_training(deal_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    deal = db.get(Deal, deal_id)
    if not deal or deal.workflow == "Compliance Platform" or (user.role == "User" and deal.owner_id != user.id): raise HTTPException(404, "AI workflow deal not found.")
    topic = str(data.get("topic", "")).strip(); cohort = int(data.get("cohortSize", 0))
    if not topic or cohort < 0: raise HTTPException(400, "Enter a training topic and a valid cohort size.")
    item = TrainingProgram(deal_id=deal.id, topic=topic[:160], cohort_size=cohort, start_date=date.fromisoformat(data["startDate"]) if data.get("startDate") else None, end_date=date.fromisoformat(data["endDate"]) if data.get("endDate") else None)
    db.add(item); audit(db, user, "Training program added", "TrainingProgram", item.id, item.topic); db.commit()
    return {"id": item.id, "topic": item.topic, "cohortSize": item.cohort_size, "completionPercent": float(item.completion_percent)}


@app.post("/api/growth/deals/{deal_id}/talent", status_code=201)
def growth_add_talent(deal_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    deal = db.get(Deal, deal_id)
    if not deal or deal.workflow == "Compliance Platform" or (user.role == "User" and deal.owner_id != user.id): raise HTTPException(404, "AI workflow deal not found.")
    role_name = str(data.get("role", "")).strip(); count = int(data.get("numberRequested", 1))
    if not role_name or count < 1: raise HTTPException(400, "Enter a talent role and request at least one person.")
    item = TalentRequest(deal_id=deal.id, role=role_name[:160], number_requested=count, start_date=date.fromisoformat(data["startDate"]) if data.get("startDate") else None)
    db.add(item); audit(db, user, "AI Foundry talent request added", "TalentRequest", item.id, item.role, new={"numberRequested": count}); db.commit()
    return {"id": item.id, "role": item.role, "numberRequested": item.number_requested, "status": item.status}


@app.patch("/api/growth/training/{training_id}")
def growth_update_training(training_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    item = db.get(TrainingProgram, training_id); deal = db.get(Deal, item.deal_id) if item else None
    if not item or not deal or (user.role == "User" and deal.owner_id != user.id): raise HTTPException(404, "Training program not found.")
    if "completionPercent" in data:
        progress = float(data["completionPercent"])
        if progress < 0 or progress > 100: raise HTTPException(400, "Training progress must be between 0 and 100%.")
        item.completion_percent = progress
    if "feedback" in data: item.feedback = str(data["feedback"])[:2000] or None
    if "startDate" in data: item.start_date = date.fromisoformat(data["startDate"]) if data["startDate"] else None
    if "endDate" in data: item.end_date = date.fromisoformat(data["endDate"]) if data["endDate"] else None
    audit(db, user, "Training progress updated", "TrainingProgram", item.id, item.topic, new={"completionPercent": float(item.completion_percent or 0), "feedback": item.feedback}); db.commit()
    return {"id": item.id, "completionPercent": float(item.completion_percent or 0), "feedback": item.feedback}


@app.patch("/api/growth/talent/{request_id}")
def growth_update_talent(request_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    item = db.get(TalentRequest, request_id); deal = db.get(Deal, item.deal_id) if item else None
    if not item or not deal or (user.role == "User" and deal.owner_id != user.id): raise HTTPException(404, "Talent request not found.")
    status = str(data.get("status", item.status))
    if status not in ("Requested", "In Progress", "Fulfilled", "Cancelled"): raise HTTPException(400, "Choose a valid talent request status.")
    before = item.status; item.status = status
    audit(db, user, "Talent request status updated", "TalentRequest", item.id, item.role, old=before, new=status); db.commit()
    return {"id": item.id, "status": item.status}


@app.patch("/api/growth/roi/{metric_id}")
def growth_update_roi(metric_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    item = db.get(ROIMetric, metric_id)
    if not item or (user.role == "User" and db.get(Deal, item.deal_id).owner_id != user.id): raise HTTPException(404, "ROI metric not found.")
    if "baselineValue" in data or "targetValue" in data:
        if item.is_baseline_locked: raise HTTPException(409, "The baseline is locked after go-live. Record a monthly actual instead.")
        item.baseline_value = float(data.get("baselineValue", item.baseline_value)); item.target_value = float(data.get("targetValue", item.target_value))
    if data.get("lockBaseline"):
        if not data.get("goLiveDate") and not item.go_live_date: raise HTTPException(400, "Set the go-live date before locking the baseline.")
        item.go_live_date = date.fromisoformat(data["goLiveDate"]) if data.get("goLiveDate") else item.go_live_date; item.is_baseline_locked = True
    if "actualValue" in data:
        if not item.is_baseline_locked: raise HTTPException(409, "Lock the baseline at go-live before entering monthly actuals.")
        actual = float(data["actualValue"])
        if actual < 0: raise HTTPException(400, "Monthly actual cannot be negative.")
        period = date.fromisoformat(str(data.get("periodMonth", date.today().replace(day=1).isoformat())))
        period = period.replace(day=1)
        history = db.scalar(select(ROIActual).where(ROIActual.metric_id == item.id, ROIActual.period_month == period))
        if history is None: history = ROIActual(metric_id=item.id, period_month=period, actual_value=actual, created_by_id=user.id); db.add(history)
        else: history.actual_value = actual; history.created_by_id = user.id
        item.actual_value = actual; item.period_month = period
    audit(db, user, "ROI metric updated", "ROIMetric", item.id, item.metric_name, new={"baseline": float(item.baseline_value), "target": float(item.target_value), "actual": float(item.actual_value) if item.actual_value is not None else None, "baselineLocked": item.is_baseline_locked}); db.commit()
    return {"id": item.id, "baselineLocked": item.is_baseline_locked, "actualValue": float(item.actual_value) if item.actual_value is not None else None}


@app.get("/api/marketing/posts")
def marketing_posts(user: User = Depends(require_roles(*MARKETING_ROLES)), db: Session = Depends(get_db)):
    query = select(MarketingPost).order_by(MarketingPost.scheduled_date)
    if user.role == "Marketing": query = query.where(MarketingPost.owner_id == user.id)
    posts = db.scalars(query).all()
    return [{"id": p.id, "scheduledDate": jsonable(p.scheduled_date), "pillar": p.pillar, "topic": p.topic, "format": p.format, "copy": p.copy, "visualUrl": p.visual_url, "ownerId": p.owner_id, "owner": db.get(User, p.owner_id).full_name, "status": p.status, "reviewComment": p.review_comment, "publishedUrl": p.published_url, "results": [{"daysAfterPublish": r.days_after_publish, "reach": r.reach, "likes": r.likes, "comments": r.comments, "shares": r.shares, "newFollowers": r.new_followers} for r in db.scalars(select(PostResult).where(PostResult.post_id == p.id)).all()]} for p in posts]


@app.post("/api/marketing/posts", status_code=201)
def marketing_create_post(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "Marketing")), db: Session = Depends(get_db)):
    try: scheduled = date.fromisoformat(str(data.get("scheduledDate", "")))
    except ValueError: raise HTTPException(400, "Choose a valid scheduled date.")
    topic = str(data.get("topic", "")).strip()
    if not topic: raise HTTPException(400, "Post topic is required.")
    if scheduled.weekday() not in (0, 2, 4): raise HTTPException(400, "Schedule company LinkedIn posts on Monday, Wednesday, or Friday.")
    item = MarketingPost(scheduled_date=scheduled, pillar=str(data.get("pillar", "General"))[:80], topic=topic[:200], format=str(data.get("format", "Short post"))[:30], copy=str(data.get("copy", "")), visual_url=data.get("visualUrl"), owner_id=user.id, status="Draft")
    db.add(item); audit(db, user, "Marketing post drafted", "MarketingPost", item.id, item.topic); db.commit()
    return {"id": item.id, "scheduledDate": item.scheduled_date.isoformat(), "topic": item.topic, "status": item.status, "owner": user.full_name}


@app.patch("/api/marketing/posts/{post_id}")
def marketing_update_post(post_id: str, data: dict[str, Any], user: User = Depends(require_roles(*MARKETING_ROLES)), db: Session = Depends(get_db)):
    item = db.get(MarketingPost, post_id)
    if not item: raise HTTPException(404, "Marketing post not found.")
    status = str(data.get("status", item.status)); transitions = {"Draft": {"In review"}, "Idea": {"Draft"}, "In review": {"Draft", "Approved"}, "Approved": {"Scheduled", "Draft"}, "Scheduled": {"Published", "Draft"}, "Published": set()}
    if status != item.status and status not in transitions.get(item.status, set()): raise HTTPException(409, "That post status transition is not allowed.")
    if status == "Approved" and user.role not in ("Administrator", "BDLead"): raise HTTPException(403, "Only a BD Lead or Administrator can approve content.")
    if user.role == "Marketing" and item.owner_id != user.id: raise HTTPException(403, "You can only edit your own posts.")
    before = {"status": item.status, "scheduledDate": item.scheduled_date.isoformat()}; item.status = status
    if "reviewComment" in data: item.review_comment = data["reviewComment"]
    if "scheduledDate" in data:
        next_date = date.fromisoformat(data["scheduledDate"])
        if next_date.weekday() not in (0, 2, 4): raise HTTPException(400, "Schedule company LinkedIn posts on Monday, Wednesday, or Friday.")
        item.scheduled_date = next_date
    if "publishedUrl" in data: item.published_url = data["publishedUrl"]
    if status in ("In review", "Approved"): item.approver_id = user.id if status == "Approved" else item.approver_id
    audit(db, user, "Marketing post updated", "MarketingPost", item.id, item.topic, before, {"status": status, "scheduledDate": item.scheduled_date.isoformat()}); db.commit()
    return {"id": item.id, "status": item.status, "scheduledDate": item.scheduled_date.isoformat()}


@app.post("/api/marketing/posts/{post_id}/results", status_code=201)
def marketing_post_results(post_id: str, data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "Marketing")), db: Session = Depends(get_db)):
    post = db.get(MarketingPost, post_id)
    if not post or post.status != "Published": raise HTTPException(409, "Only published posts can have performance results.")
    days = int(data.get("daysAfterPublish", 0))
    if days not in (2, 7): raise HTTPException(400, "Record performance at T+2 or T+7 days.")
    if post.scheduled_date + timedelta(days=days) > datetime.now(ZoneInfo("Asia/Kolkata")).date(): raise HTTPException(409, f"T+{days} results can be entered after the post has been live for {days} days.")
    if user.role == "Marketing" and post.owner_id != user.id: raise HTTPException(403, "You can only update results for your own posts.")
    result = db.scalar(select(PostResult).where(PostResult.post_id == post.id, PostResult.days_after_publish == days))
    if result is None: result = PostResult(post_id=post.id, days_after_publish=days); db.add(result)
    for key, attr in (("reach", "reach"), ("likes", "likes"), ("comments", "comments"), ("shares", "shares"), ("newFollowers", "new_followers")):
        value = int(data.get(key, 0));
        if value < 0: raise HTTPException(400, "Performance values cannot be negative.")
        setattr(result, attr, value)
    audit(db, user, "Marketing results saved", "PostResult", result.id, f"{post.topic} · T+{days}"); db.commit()
    return {"id": result.id, "daysAfterPublish": days}


@app.get("/api/weekly-plans")
def weekly_plans(weekStart: str | None = None, user: User = Depends(require_roles("Administrator", "BDLead", "User", "Leader")), db: Session = Depends(get_db)):
    query = select(WeeklyPlan).order_by(WeeklyPlan.week_start.desc())
    if weekStart: query = query.where(WeeklyPlan.week_start == date.fromisoformat(weekStart))
    if user.role == "User": query = query.where(WeeklyPlan.user_id == user.id)
    return [{"id": p.id, "userId": p.user_id, "owner": db.get(User, p.user_id).full_name, "weekStart": p.week_start.isoformat(), "goals": p.goals, "blockers": p.blockers, "submitted": p.summary_locked_at is not None} for p in db.scalars(query).all()]


@app.put("/api/weekly-plans/mine")
def save_weekly_plan(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead", "User")), db: Session = Depends(get_db)):
    try: week = date.fromisoformat(str(data.get("weekStart", "")))
    except ValueError: raise HTTPException(400, "Choose a valid week start date.")
    item = db.scalar(select(WeeklyPlan).where(WeeklyPlan.user_id == user.id, WeeklyPlan.week_start == week))
    if item is None: item = WeeklyPlan(user_id=user.id, week_start=week); db.add(item)
    if item.summary_locked_at: raise HTTPException(409, "This submitted plan is locked. A BD Lead must reopen it before it can be changed.")
    goals = data.get("goals")
    if not isinstance(goals, dict): raise HTTPException(400, "Goals must be supplied as a structured object.")
    item.goals = goals; item.blockers = str(data.get("blockers", "")) or None
    submitted = bool(data.get("submit"))
    if submitted: item.summary_locked_at = datetime.now(timezone.utc)
    audit(db, user, "Weekly plan submitted" if submitted else "Weekly plan saved", "WeeklyPlan", item.id, week.isoformat(), new={"goals": goals, "blockers": item.blockers}); db.commit()
    return {"id": item.id, "weekStart": week.isoformat(), "submitted": submitted}


@app.patch("/api/weekly-plans/{plan_id}/reopen")
def reopen_weekly_plan(plan_id: str, user: User = Depends(require_roles("Administrator", "BDLead")), db: Session = Depends(get_db)):
    item = db.get(WeeklyPlan, plan_id)
    if item is None: raise HTTPException(404, "Weekly plan not found.")
    if item.summary_locked_at is None: raise HTTPException(409, "This weekly plan is already open for editing.")
    item.summary_locked_at = None
    owner = db.get(User, item.user_id)
    audit(db, user, "Weekly plan reopened", "WeeklyPlan", item.id, item.week_start.isoformat(), old={"submitted": True}, new={"submitted": False, "owner": owner.full_name if owner else None})
    db.commit()
    return {"id": item.id, "weekStart": item.week_start.isoformat(), "submitted": False}


@app.get("/api/outreach/sequences")
def outreach_sequences(user: User = Depends(require_roles(*GROWTH_ROLES)), db: Session = Depends(get_db)):
    rows = db.scalars(select(OutreachSequence).where(OutreachSequence.is_active.is_(True)).order_by(OutreachSequence.workflow, OutreachSequence.name)).all()
    return [{"id": s.id, "name": s.name, "workflow": s.workflow, "steps": [{"stepNumber": step.step_number, "channel": step.activity_type, "daysAfterPrevious": step.days_after_previous, "templateId": step.template_id} for step in db.scalars(select(SequenceStep).where(SequenceStep.sequence_id == s.id).order_by(SequenceStep.step_number)).all()]} for s in rows]


@app.patch("/api/outreach/sequences/{sequence_id}/steps/{step_number}")
def update_outreach_step(sequence_id: str, step_number: int, data: dict[str, Any], user: User = Depends(require_roles("Administrator")), db: Session = Depends(get_db)):
    sequence = db.get(OutreachSequence, sequence_id)
    step = db.scalar(select(SequenceStep).where(SequenceStep.sequence_id == sequence_id, SequenceStep.step_number == step_number))
    channel = str(data.get("channel", "")); days = int(data.get("daysAfterPrevious", -1))
    if not sequence or not step: raise HTTPException(404, "Outreach sequence step not found.")
    if channel not in ("Email", "LinkedIn", "Call", "WhatsApp") or not 0 <= days <= 90: raise HTTPException(400, "Choose a supported touch channel and a delay from 0 to 90 days.")
    old = {"channel": step.activity_type, "daysAfterPrevious": step.days_after_previous}
    step.activity_type = channel; step.days_after_previous = days
    audit(db, user, "Outreach sequence cadence changed", "SequenceStep", step.id, f"{sequence.name} · Step {step_number}", old=old, new={"channel": channel, "daysAfterPrevious": days})
    db.commit()
    return {"sequenceId": sequence.id, "stepNumber": step.step_number, "channel": step.activity_type, "daysAfterPrevious": step.days_after_previous}


@app.get("/api/outreach/templates")
def outreach_templates(workflow: str | None = None, user: User = Depends(require_roles(*GROWTH_ROLES)), db: Session = Depends(get_db)):
    query = select(MessageTemplate).where(MessageTemplate.is_active.is_(True)).order_by(MessageTemplate.workflow, MessageTemplate.sequence_step, MessageTemplate.version.desc())
    if workflow: query = query.where(MessageTemplate.workflow == workflow)
    return [{"id": t.id, "workflow": t.workflow, "channel": t.channel, "step": t.sequence_step, "name": t.name, "subject": t.subject, "body": t.body, "version": t.version} for t in db.scalars(query).all()]


@app.post("/api/outreach/templates", status_code=201)
def create_outreach_template(data: dict[str, Any], user: User = Depends(require_roles("Administrator", "BDLead")), db: Session = Depends(get_db)):
    workflow = str(data.get("workflow", "")); channel = str(data.get("channel", "")); name = str(data.get("name", "")).strip(); body = str(data.get("body", "")).strip(); step = int(data.get("step", 1))
    if workflow not in GROWTH_STAGES or channel not in ("Email", "LinkedIn", "Call", "WhatsApp") or not name or not body or step < 1: raise HTTPException(400, "Enter a supported workflow, channel, template name, step, and message body.")
    latest = db.scalar(select(MessageTemplate).where(MessageTemplate.workflow == workflow, MessageTemplate.name == name, MessageTemplate.is_active.is_(True)).order_by(MessageTemplate.version.desc()))
    version = (latest.version + 1) if latest else 1
    if latest: latest.is_active = False
    item = MessageTemplate(workflow=workflow, channel=channel, sequence_step=step, name=name[:120], subject=str(data.get("subject", ""))[:200] or None, body=body, version=version, updated_by_id=user.id)
    db.add(item); db.flush()
    for sequence_step in db.scalars(select(SequenceStep).join(OutreachSequence, OutreachSequence.id == SequenceStep.sequence_id).where(OutreachSequence.workflow == workflow, SequenceStep.step_number == step)).all():
        sequence_step.template_id = item.id
    audit(db, user, "Outreach template version created", "MessageTemplate", item.id, name, old={"version": latest.version} if latest else None, new={"workflow": workflow, "channel": channel, "step": step, "version": version}); db.commit()
    return {"id": item.id, "workflow": item.workflow, "channel": item.channel, "step": item.sequence_step, "name": item.name, "subject": item.subject, "body": item.body, "version": item.version}


@app.get("/api/outreach/enrollments")
def outreach_enrollments(user: User = Depends(require_roles(*GROWTH_ROLES)), db: Session = Depends(get_db)):
    query = select(SequenceEnrollment).order_by(SequenceEnrollment.started_at.desc())
    if user.role == "User": query = query.where(SequenceEnrollment.owner_id == user.id)
    rows = db.scalars(query).all(); result = []
    for item in rows:
        sequence = db.get(OutreachSequence, item.sequence_id); account = db.get(Account, item.account_id); contact = db.get(Contact, item.contact_id)
        if sequence and account and contact: result.append({"id": item.id, "account": account.name, "contact": contact.full_name, "workflow": sequence.workflow, "status": item.status, "stepNumber": item.next_step_number, "dueAt": jsonable(item.next_due_at), "startedAt": jsonable(item.started_at)})
    return result


@app.post("/api/outreach/enrollments", status_code=201)
def outreach_enroll(data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    sequence = db.get(OutreachSequence, data.get("sequenceId")); contact = db.get(Contact, data.get("contactId")); account = db.get(Account, data.get("accountId"))
    if not sequence or not sequence.is_active or not contact or not account or contact.account_id != account.id: raise HTTPException(400, "Choose an active sequence and a valid matching account and contact.")
    if user.role == "User" and contact.owner_id != user.id: raise HTTPException(403, "You can only enroll your own contacts.")
    if db.scalar(select(SequenceEnrollment.id).where(SequenceEnrollment.account_id == account.id, SequenceEnrollment.status == "Active")): raise HTTPException(409, "This account already has an active outreach sequence.")
    now = datetime.now(timezone.utc)
    item = SequenceEnrollment(sequence_id=sequence.id, account_id=account.id, contact_id=contact.id, owner_id=user.id, started_at=now, next_step_number=1, next_due_at=next_outreach_due(db, now, 0))
    db.add(item); audit(db, user, "Contact enrolled in outreach sequence", "SequenceEnrollment", item.id, contact.full_name, new=sequence.name); db.commit()
    return {"id": item.id, "status": item.status, "stepNumber": item.next_step_number, "dueAt": jsonable(item.next_due_at), "sequence": sequence.name}


@app.patch("/api/outreach/enrollments/{enrollment_id}")
def outreach_update_enrollment(enrollment_id: str, data: dict[str, Any], user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    item = db.get(SequenceEnrollment, enrollment_id)
    if not item or (user.role == "User" and item.owner_id != user.id): raise HTTPException(404, "Outreach enrollment not found.")
    status = str(data.get("status", ""))
    if status not in ("Active", "Paused", "Nurture", "Complete"): raise HTTPException(400, "Choose Active, Paused, Nurture, or Complete.")
    item.status = status
    if status != "Active": item.next_due_at = None
    else:
        step = db.scalar(select(SequenceStep).where(SequenceStep.sequence_id == item.sequence_id, SequenceStep.step_number == item.next_step_number))
        item.next_due_at = next_outreach_due(db, datetime.now(timezone.utc), step.days_after_previous if step else 0)
    audit(db, user, "Outreach sequence status changed", "SequenceEnrollment", item.id, new=status); db.commit()
    return {"id": item.id, "status": item.status, "dueAt": jsonable(item.next_due_at)}


@app.get("/api/outreach/due")
def outreach_due(user: User = Depends(require_roles(*GROWTH_ROLES)), db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc); query = select(SequenceEnrollment).where(SequenceEnrollment.status == "Active", SequenceEnrollment.next_due_at <= now).order_by(SequenceEnrollment.next_due_at)
    if user.role == "User": query = query.where(SequenceEnrollment.owner_id == user.id)
    return [{"id": e.id, "account": db.get(Account, e.account_id).name, "contact": db.get(Contact, e.contact_id).full_name, "dueAt": jsonable(e.next_due_at), "stepNumber": e.next_step_number} for e in db.scalars(query).all()]


@app.post("/api/meetings/{activity_id}/pause-outreach")
def pause_outreach_for_meeting(activity_id: str, user: User = Depends(require_roles(*WRITER_ROLES)), db: Session = Depends(get_db)):
    meeting = db.get(Activity, activity_id)
    if not meeting or not meeting.type.startswith("Meeting"): raise HTTPException(404, "Meeting not found.")
    contact = db.get(Contact, meeting.contact_id)
    if user.role == "User" and contact.owner_id != user.id: raise HTTPException(404, "Meeting not found.")
    rows = db.scalars(select(SequenceEnrollment).where(SequenceEnrollment.account_id == contact.account_id, SequenceEnrollment.status == "Active")).all()
    for enrollment in rows:
        enrollment.status = "Paused"; audit(db, user, "Outreach paused for booked meeting", "SequenceEnrollment", enrollment.id, contact.account.name)
    db.commit(); return {"paused": len(rows)}



