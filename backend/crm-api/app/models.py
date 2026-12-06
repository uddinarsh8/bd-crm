from datetime import date, datetime, timezone
from uuid import uuid4

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, LargeBinary, Numeric, String, Text, UniqueConstraint, Uuid, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def new_id() -> str:
    return str(uuid4())


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String, unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String)
    password_hash: Mapped[str] = mapped_column(String)
    role: Mapped[str] = mapped_column(String, default="User")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=True)
    failed_login_attempts: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_activity_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    token_version: Mapped[int] = mapped_column(Integer, default=0)
    password_reset_token_hash: Mapped[str | None] = mapped_column(String)
    password_reset_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Account(Base):
    __tablename__ = "accounts"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(160), unique=True)
    status: Mapped[str] = mapped_column(String, default="Active")
    description: Mapped[str | None] = mapped_column(Text)
    segment: Mapped[str | None] = mapped_column(String(100))
    sub_segment: Mapped[str | None] = mapped_column(String(100))
    city: Mapped[str | None] = mapped_column(String(100))
    company_size: Mapped[str | None] = mapped_column(String(100))
    aum: Mapped[float | None] = mapped_column(Numeric)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    workflows: Mapped[list[dict]] = mapped_column(JSONB, default=list)
    comments: Mapped[str | None] = mapped_column(Text)
    contacts: Mapped[list["Contact"]] = relationship(back_populates="account")
    requirements: Mapped[list["Requirement"]] = relationship(back_populates="account")


class Contact(Base):
    __tablename__ = "contacts"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    stakeholder_id: Mapped[str] = mapped_column(String, unique=True, index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="RESTRICT"), index=True)
    full_name: Mapped[str] = mapped_column(String)
    designation: Mapped[str | None] = mapped_column(String)
    practice: Mapped[str | None] = mapped_column(String)
    location: Mapped[str | None] = mapped_column(String)
    email: Mapped[str | None] = mapped_column(String, index=True)
    phone: Mapped[str | None] = mapped_column(String)
    linkedin_url: Mapped[str | None] = mapped_column(String)
    source: Mapped[str | None] = mapped_column(String(100))
    relationship_rating: Mapped[str] = mapped_column(String, default="Cold")
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    reports_to_id: Mapped[str | None] = mapped_column(ForeignKey("contacts.id", ondelete="RESTRICT"))
    route_via_vendor_management: Mapped[bool] = mapped_column(Boolean, default=False)
    last_activity_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_discussion: Mapped[str | None] = mapped_column(Text)
    next_action: Mapped[str | None] = mapped_column(Text)
    next_follow_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    engagement_stage: Mapped[str] = mapped_column(String, default="Mapped")
    expected_annual_value: Mapped[float | None] = mapped_column(Numeric)
    annual_target: Mapped[float | None] = mapped_column(Numeric)
    notes: Mapped[str | None] = mapped_column(Text)
    account: Mapped[Account] = relationship(back_populates="contacts")
    owner: Mapped[User | None] = relationship(foreign_keys=[owner_id])
    reports_to: Mapped["Contact | None"] = relationship(remote_side="Contact.id")
    activities: Mapped[list["Activity"]] = relationship(back_populates="contact")
    requirements: Mapped[list["Requirement"]] = relationship(back_populates="contact")


class Activity(Base):
    __tablename__ = "activities"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="RESTRICT"), index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="RESTRICT"), index=True)
    related_contact_ids: Mapped[list[str]] = mapped_column(ARRAY(Uuid(as_uuid=False)), default=list)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    duration_minutes: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(24), default="Completed")
    assigned_to_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    type: Mapped[str] = mapped_column(String(40))
    outcome: Mapped[str | None] = mapped_column(String)
    meeting_level: Mapped[str | None] = mapped_column(String)
    attendees: Mapped[str | None] = mapped_column(Text)
    summary: Mapped[str] = mapped_column(String(250))
    next_action: Mapped[str | None] = mapped_column(Text)
    next_action_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    next_action_owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    logged_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    contact: Mapped[Contact] = relationship(back_populates="activities")
    logged_by: Mapped[User | None] = relationship(foreign_keys=[logged_by_id])
    next_action_owner: Mapped[User | None] = relationship(foreign_keys=[next_action_owner_id])
    assigned_to: Mapped[User | None] = relationship(foreign_keys=[assigned_to_id])
    participants: Mapped[list["ActivityParticipant"]] = relationship(back_populates="activity", cascade="all, delete-orphan")


class ActivityParticipant(Base):
    __tablename__ = "activity_participants"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    activity_id: Mapped[str] = mapped_column(ForeignKey("activities.id", ondelete="CASCADE"), index=True)
    contact_id: Mapped[str | None] = mapped_column(ForeignKey("contacts.id", ondelete="SET NULL"), index=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    external_name: Mapped[str | None] = mapped_column(String(160))
    participant_type: Mapped[str] = mapped_column(String(30), default="Attendee")
    activity: Mapped[Activity] = relationship(back_populates="participants")
    contact: Mapped[Contact | None] = relationship()
    user: Mapped[User | None] = relationship()


class AccountComment(Base):
    __tablename__ = "account_comments"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class PipelineStageHistory(Base):
    __tablename__ = "pipeline_stage_history"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="CASCADE"), index=True)
    from_stage: Mapped[str | None] = mapped_column(String(40))
    to_stage: Mapped[str] = mapped_column(String(40))
    changed_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    activity_id: Mapped[str | None] = mapped_column(ForeignKey("activities.id", ondelete="SET NULL"), index=True)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    contact: Mapped[Contact] = relationship()
    changed_by: Mapped[User | None] = relationship()


class FollowUpTask(Base):
    __tablename__ = "tasks"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="RESTRICT"), index=True)
    title: Mapped[str] = mapped_column(Text)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), index=True)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String, default="Pending")
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    contact: Mapped[Contact] = relationship()
    owner: Mapped[User] = relationship()


class Requirement(Base):
    __tablename__ = "requirements"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    requirement_code: Mapped[str] = mapped_column(String, unique=True, index=True)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="RESTRICT"), index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="RESTRICT"), index=True)
    source_meeting_id: Mapped[str | None] = mapped_column(ForeignKey("activities.id", ondelete="RESTRICT"), nullable=True)
    role_title: Mapped[str] = mapped_column(String(160))
    skills: Mapped[str | None] = mapped_column(Text)
    positions_requested: Mapped[int] = mapped_column(Integer)
    experience_range: Mapped[str | None] = mapped_column(String)
    work_location: Mapped[str | None] = mapped_column(String)
    bd_owner: Mapped[str | None] = mapped_column(String)
    date_received: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    engagement_type: Mapped[str] = mapped_column(String(30), default="Contract")
    monthly_bill_rate: Mapped[float | None] = mapped_column(Numeric)
    contract_months: Mapped[int | None] = mapped_column(Integer)
    fee_per_hire: Mapped[float | None] = mapped_column(Numeric)
    project_value: Mapped[float | None] = mapped_column(Numeric)
    expected_margin_percent: Mapped[float | None] = mapped_column(Numeric)
    potential_revenue: Mapped[float] = mapped_column(Numeric, default=0)
    potential_bottom_line: Mapped[float] = mapped_column(Numeric, default=0)
    realised_revenue: Mapped[float] = mapped_column(Numeric, default=0)
    realised_bottom_line: Mapped[float] = mapped_column(Numeric, default=0)
    status: Mapped[str] = mapped_column(String, default="New")
    requirement_type: Mapped[str] = mapped_column(String(24), default="Staffing")
    business_needs: Mapped[str | None] = mapped_column(Text)
    commercial_expectations: Mapped[str | None] = mapped_column(Text)
    technical_stack: Mapped[list[str]] = mapped_column(JSONB, default=list)
    technical_specifications: Mapped[str | None] = mapped_column(Text)
    technical_deliverables: Mapped[str | None] = mapped_column(Text)
    summary: Mapped[str] = mapped_column(String(250))
    contact: Mapped[Contact] = relationship(back_populates="requirements")
    account: Mapped[Account] = relationship(back_populates="requirements")
    source_meeting: Mapped[Activity] = relationship()
    positions: Mapped[list["Position"]] = relationship(back_populates="requirement", cascade="all, delete-orphan")
    candidate_links: Mapped[list["RequirementCandidate"]] = relationship(back_populates="requirement", cascade="all, delete-orphan")


class Candidate(Base):
    __tablename__ = "candidates"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    full_name: Mapped[str] = mapped_column(String(160), index=True)
    email: Mapped[str | None] = mapped_column(String(254), index=True)
    phone: Mapped[str | None] = mapped_column(String(40))
    designation: Mapped[str | None] = mapped_column(String(160))
    skills: Mapped[list[str]] = mapped_column(JSONB, default=list)
    experience_years: Mapped[float | None] = mapped_column(Numeric)
    location: Mapped[str | None] = mapped_column(String(100))
    source: Mapped[str | None] = mapped_column(String(100))
    notes: Mapped[str | None] = mapped_column(Text)
    resume_file_name: Mapped[str | None] = mapped_column(String(255))
    resume_content_type: Mapped[str | None] = mapped_column(String(100))
    resume_data: Mapped[bytes | None] = mapped_column(LargeBinary)
    created_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class RequirementCandidate(Base):
    __tablename__ = "requirement_candidates"
    __table_args__ = (UniqueConstraint("requirement_id", "candidate_id", "cycle_number", name="uq_req_candidate_cycle"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    requirement_id: Mapped[str] = mapped_column(ForeignKey("requirements.id", ondelete="CASCADE"), index=True)
    candidate_id: Mapped[str] = mapped_column(ForeignKey("candidates.id", ondelete="RESTRICT"), index=True)
    cycle_number: Mapped[int] = mapped_column(Integer, default=1)
    stage: Mapped[str] = mapped_column(String(40), default="Added", index=True)
    status: Mapped[str] = mapped_column(String(30), default="In Process", index=True)
    selection_locked: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    requirement: Mapped[Requirement] = relationship(back_populates="candidate_links")
    candidate: Mapped[Candidate] = relationship()
    stage_history: Mapped[list["CandidateStageHistory"]] = relationship(back_populates="application", cascade="all, delete-orphan", order_by="CandidateStageHistory.changed_at")


class CandidateStageHistory(Base):
    __tablename__ = "candidate_stage_history"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    application_id: Mapped[str] = mapped_column(ForeignKey("requirement_candidates.id", ondelete="CASCADE"), index=True)
    stage: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(30))
    feedback: Mapped[str | None] = mapped_column(Text)
    interview_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    interviewer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    changed_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    application: Mapped[RequirementCandidate] = relationship(back_populates="stage_history")


class CandidateActivity(Base):
    __tablename__ = "candidate_activities"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    candidate_id: Mapped[str] = mapped_column(ForeignKey("candidates.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[str | None] = mapped_column(ForeignKey("requirement_candidates.id", ondelete="SET NULL"), index=True)
    type: Mapped[str] = mapped_column(String(40))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    duration_minutes: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(24), default="Completed")
    summary: Mapped[str] = mapped_column(String(500))
    next_action: Mapped[str | None] = mapped_column(Text)
    next_action_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    assigned_to_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    logged_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    candidate: Mapped[Candidate] = relationship()
    application: Mapped[RequirementCandidate | None] = relationship()
    assigned_to: Mapped[User | None] = relationship(foreign_keys=[assigned_to_id])
    logged_by: Mapped[User | None] = relationship(foreign_keys=[logged_by_id])


class CandidateBackgroundCheck(Base):
    __tablename__ = "candidate_background_checks"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    candidate_id: Mapped[str] = mapped_column(ForeignKey("candidates.id", ondelete="CASCADE"), unique=True, index=True)
    check_type: Mapped[str] = mapped_column(String(60), default="Full background verification")
    status: Mapped[str] = mapped_column(String(24), default="Not started", index=True)
    provider: Mapped[str | None] = mapped_column(String(160))
    initiated_at: Mapped[date | None] = mapped_column(Date)
    completed_at: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(String(1000))
    updated_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    candidate: Mapped[Candidate] = relationship()


class CandidatePrivateDocument(Base):
    __tablename__ = "candidate_private_documents"
    __table_args__ = (UniqueConstraint("candidate_id", "category", name="uq_candidate_private_document_category"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    candidate_id: Mapped[str] = mapped_column(ForeignKey("candidates.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(16))
    document_type: Mapped[str | None] = mapped_column(String(80))
    file_name: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100))
    encrypted_data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    uploaded_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    candidate: Mapped[Candidate] = relationship()


class Position(Base):
    __tablename__ = "positions"
    __table_args__ = (UniqueConstraint("requirement_id", "position_number"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    requirement_id: Mapped[str] = mapped_column(ForeignKey("requirements.id", ondelete="CASCADE"))
    position_number: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String, default="Open")
    candidate_name: Mapped[str | None] = mapped_column(String)
    joining_date: Mapped[date | None] = mapped_column(Date)
    actual_bill_rate_or_fee: Mapped[float | None] = mapped_column(Numeric)
    actual_margin_percent: Mapped[float | None] = mapped_column(Numeric)
    requirement: Mapped[Requirement] = relationship(back_populates="positions")


class DropdownValue(Base):
    __tablename__ = "dropdown_values"
    __table_args__ = (UniqueConstraint("category", "value"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    category: Mapped[str] = mapped_column(String)
    value: Mapped[str] = mapped_column(String)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(String)
    entity_type: Mapped[str] = mapped_column(String)
    record_id: Mapped[str | None] = mapped_column(Uuid(as_uuid=False))
    record_key: Mapped[str | None] = mapped_column(String)
    old_value: Mapped[dict | None] = mapped_column(JSONB)
    new_value: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NotificationSetting(Base):
    __tablename__ = "notification_settings"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    weekly_report_recipients: Mapped[str] = mapped_column(Text, default="")


class NotificationRun(Base):
    __tablename__ = "notification_runs"
    __table_args__ = (UniqueConstraint("kind", "run_date"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    kind: Mapped[str] = mapped_column(String)
    run_date: Mapped[date] = mapped_column(Date)
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class SavedContactView(Base):
    __tablename__ = "saved_contact_views"
    __table_args__ = (UniqueConstraint("user_id", "name"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String)
    base_view: Mapped[str] = mapped_column(String)
    query: Mapped[str] = mapped_column(Text, default="")
    rating_filter: Mapped[str] = mapped_column(String, default="")
    sort: Mapped[str] = mapped_column(String)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class RecentContact(Base):
    __tablename__ = "recent_contacts"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="CASCADE"), primary_key=True)
    viewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class Deal(Base):
    __tablename__ = "deals"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="RESTRICT"), index=True)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="RESTRICT"), index=True)
    source_meeting_id: Mapped[str] = mapped_column(ForeignKey("activities.id", ondelete="RESTRICT"), index=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), index=True)
    workflow: Mapped[str] = mapped_column(String(40), index=True)
    title: Mapped[str] = mapped_column(String(180))
    stage: Mapped[str] = mapped_column(String(40), default="Discovery", index=True)
    estimated_value: Mapped[float] = mapped_column(Numeric, default=0)
    expected_close_month: Mapped[date | None] = mapped_column(Date)
    lost_reason: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20), default="Open", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    account: Mapped[Account] = relationship()
    contact: Mapped[Contact] = relationship()
    source_meeting: Mapped[Activity] = relationship()
    owner: Mapped[User] = relationship()
    components: Mapped[list["DealComponent"]] = relationship(back_populates="deal", cascade="all, delete-orphan")
    compliance_detail: Mapped["ComplianceDealDetail | None"] = relationship(back_populates="deal", cascade="all, delete-orphan", uselist=False)
    assessments: Mapped[list["ProcessAssessment"]] = relationship(back_populates="deal", cascade="all, delete-orphan")
    roi_metrics: Mapped[list["ROIMetric"]] = relationship(back_populates="deal", cascade="all, delete-orphan")
    training_programs: Mapped[list["TrainingProgram"]] = relationship(back_populates="deal", cascade="all, delete-orphan")
    talent_requests: Mapped[list["TalentRequest"]] = relationship(back_populates="deal", cascade="all, delete-orphan")


class DealComponent(Base):
    __tablename__ = "deal_components"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    deal_id: Mapped[str] = mapped_column(ForeignKey("deals.id", ondelete="CASCADE"), index=True)
    component_type: Mapped[str] = mapped_column(String(50))
    description: Mapped[str] = mapped_column(String(250), default="")
    value: Mapped[float] = mapped_column(Numeric, default=0)
    deal: Mapped[Deal] = relationship(back_populates="components")


class ComplianceDealDetail(Base):
    __tablename__ = "compliance_deal_details"
    deal_id: Mapped[str] = mapped_column(ForeignKey("deals.id", ondelete="CASCADE"), primary_key=True)
    nbfc_sub_segment: Mapped[str | None] = mapped_column(String(100))
    pain_points: Mapped[list[str]] = mapped_column(JSONB, default=list)
    loan_systems: Mapped[list[str]] = mapped_column(JSONB, default=list)
    modules_of_interest: Mapped[list[str]] = mapped_column(JSONB, default=list)
    sample_documents_received: Mapped[bool] = mapped_column(Boolean, default=False)
    sample_documents_note: Mapped[str | None] = mapped_column(Text)
    demo_date: Mapped[date | None] = mapped_column(Date)
    demo_attendees: Mapped[str | None] = mapped_column(Text)
    pilot_scope: Mapped[str | None] = mapped_column(Text)
    deal: Mapped[Deal] = relationship(back_populates="compliance_detail")


class ProcessAssessment(Base):
    __tablename__ = "process_assessments"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    deal_id: Mapped[str] = mapped_column(ForeignKey("deals.id", ondelete="CASCADE"), index=True)
    process_area: Mapped[str] = mapped_column(String(50))
    manual_steps: Mapped[str] = mapped_column(Text)
    people_involved: Mapped[int] = mapped_column(Integer, default=0)
    hours_per_month: Mapped[float] = mapped_column(Numeric, default=0)
    monthly_cost: Mapped[float] = mapped_column(Numeric, default=0)
    current_systems: Mapped[str | None] = mapped_column(Text)
    deal: Mapped[Deal] = relationship(back_populates="assessments")


class ROIMetric(Base):
    __tablename__ = "roi_metrics"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    deal_id: Mapped[str] = mapped_column(ForeignKey("deals.id", ondelete="CASCADE"), index=True)
    metric_name: Mapped[str] = mapped_column(String(100))
    unit: Mapped[str] = mapped_column(String(40))
    baseline_value: Mapped[float] = mapped_column(Numeric)
    target_value: Mapped[float] = mapped_column(Numeric)
    actual_value: Mapped[float | None] = mapped_column(Numeric)
    period_month: Mapped[date | None] = mapped_column(Date)
    go_live_date: Mapped[date | None] = mapped_column(Date)
    is_baseline_locked: Mapped[bool] = mapped_column(Boolean, default=False)
    deal: Mapped[Deal] = relationship(back_populates="roi_metrics")


class ROIActual(Base):
    __tablename__ = "roi_actuals"
    __table_args__ = (UniqueConstraint("metric_id", "period_month"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    metric_id: Mapped[str] = mapped_column(ForeignKey("roi_metrics.id", ondelete="CASCADE"), index=True)
    period_month: Mapped[date] = mapped_column(Date)
    actual_value: Mapped[float] = mapped_column(Numeric)
    created_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class TrainingProgram(Base):
    __tablename__ = "training_programs"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    deal_id: Mapped[str] = mapped_column(ForeignKey("deals.id", ondelete="CASCADE"), index=True)
    topic: Mapped[str] = mapped_column(String(160))
    cohort_size: Mapped[int] = mapped_column(Integer, default=0)
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    completion_percent: Mapped[float] = mapped_column(Numeric, default=0)
    feedback: Mapped[str | None] = mapped_column(Text)
    deal: Mapped[Deal] = relationship(back_populates="training_programs")


class TalentRequest(Base):
    __tablename__ = "talent_requests"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    deal_id: Mapped[str] = mapped_column(ForeignKey("deals.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(160))
    number_requested: Mapped[int] = mapped_column(Integer, default=1)
    start_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(40), default="Requested")
    deal: Mapped[Deal] = relationship(back_populates="talent_requests")


class OutreachSequence(Base):
    __tablename__ = "outreach_sequences"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    workflow: Mapped[str] = mapped_column(String(40), index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class SequenceStep(Base):
    __tablename__ = "sequence_steps"
    __table_args__ = (UniqueConstraint("sequence_id", "step_number"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    sequence_id: Mapped[str] = mapped_column(ForeignKey("outreach_sequences.id", ondelete="CASCADE"), index=True)
    step_number: Mapped[int] = mapped_column(Integer)
    activity_type: Mapped[str] = mapped_column(String(40))
    days_after_previous: Mapped[int] = mapped_column(Integer, default=0)
    template_id: Mapped[str | None] = mapped_column(ForeignKey("message_templates.id", ondelete="SET NULL"))


class SequenceEnrollment(Base):
    __tablename__ = "sequence_enrollments"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    sequence_id: Mapped[str] = mapped_column(ForeignKey("outreach_sequences.id", ondelete="RESTRICT"), index=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="RESTRICT"), index=True)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="RESTRICT"), index=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    status: Mapped[str] = mapped_column(String(20), default="Active", index=True)
    next_step_number: Mapped[int] = mapped_column(Integer, default=1)
    next_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)


class MessageTemplate(Base):
    __tablename__ = "message_templates"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    workflow: Mapped[str] = mapped_column(String(40), index=True)
    channel: Mapped[str] = mapped_column(String(30))
    sequence_step: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(120))
    subject: Mapped[str | None] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, default=1)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class MarketingPost(Base):
    __tablename__ = "marketing_posts"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    scheduled_date: Mapped[date] = mapped_column(Date, index=True)
    pillar: Mapped[str] = mapped_column(String(80))
    topic: Mapped[str] = mapped_column(String(200))
    format: Mapped[str] = mapped_column(String(30), default="Image")
    copy: Mapped[str] = mapped_column(Text, default="")
    visual_url: Mapped[str | None] = mapped_column(String)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), index=True)
    approver_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(30), default="Idea", index=True)
    review_comment: Mapped[str | None] = mapped_column(Text)
    published_url: Mapped[str | None] = mapped_column(String)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class PostResult(Base):
    __tablename__ = "post_results"
    __table_args__ = (UniqueConstraint("post_id", "days_after_publish"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    post_id: Mapped[str] = mapped_column(ForeignKey("marketing_posts.id", ondelete="CASCADE"), index=True)
    days_after_publish: Mapped[int] = mapped_column(Integer)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    reach: Mapped[int] = mapped_column(Integer, default=0)
    likes: Mapped[int] = mapped_column(Integer, default=0)
    comments: Mapped[int] = mapped_column(Integer, default=0)
    shares: Mapped[int] = mapped_column(Integer, default=0)
    new_followers: Mapped[int] = mapped_column(Integer, default=0)


class WeeklyPlan(Base):
    __tablename__ = "weekly_plans"
    __table_args__ = (UniqueConstraint("user_id", "week_start"),)
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    week_start: Mapped[date] = mapped_column(Date)
    goals: Mapped[dict] = mapped_column(JSONB, default=dict)
    blockers: Mapped[str | None] = mapped_column(Text)
    summary_locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class OutreachTouch(Base):
    __tablename__ = "outreach_touches"
    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True, default=new_id)
    account_id: Mapped[str] = mapped_column(ForeignKey("accounts.id", ondelete="RESTRICT"), index=True)
    contact_id: Mapped[str] = mapped_column(ForeignKey("contacts.id", ondelete="RESTRICT"), index=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), index=True)
    activity_type: Mapped[str] = mapped_column(String(40))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    outcome: Mapped[str] = mapped_column(String(80))
    activity_id: Mapped[str | None] = mapped_column(ForeignKey("activities.id", ondelete="SET NULL"))
    enrollment_id: Mapped[str | None] = mapped_column(ForeignKey("sequence_enrollments.id", ondelete="SET NULL"), index=True)
