"""Singleton background worker for scheduled BD CRM email notifications."""

from datetime import datetime, time, timedelta, timezone
import logging
import time as sleep_time
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from app.database import SessionLocal
from app.main import send_email
from app.models import Activity, Account, Contact, FollowUpTask, NotificationRun, NotificationSetting, Requirement, User
from app.settings import settings

log = logging.getLogger("bdcrm.notifications")
INDIA = ZoneInfo("Asia/Kolkata")


def run_daily_task_reminders(db, today):
    if not settings.smtp_host or not settings.smtp_from:
        return 0
    end_of_today_utc = datetime.combine(today + timedelta(days=1), time.min, tzinfo=INDIA).astimezone(timezone.utc)
    tasks = db.scalars(
        select(FollowUpTask)
        .where(FollowUpTask.status != "Completed", FollowUpTask.due_at < end_of_today_utc)
        .order_by(FollowUpTask.owner_id, FollowUpTask.due_at)
    ).all()
    by_owner = {}
    for task in tasks:
        by_owner.setdefault(task.owner_id, []).append(task)

    start_of_today_utc = datetime.combine(today, time.min, tzinfo=INDIA).astimezone(timezone.utc)
    recent_activities = db.scalars(
        select(Activity)
        .where(Activity.occurred_at >= start_of_today_utc, Activity.occurred_at < end_of_today_utc)
        .order_by(Activity.logged_by_id, Activity.occurred_at.desc())
    ).all()
    activities_by_owner = {}
    for activity in recent_activities:
        if activity.logged_by_id:
            activities_by_owner.setdefault(activity.logged_by_id, []).append(activity)

    sent = 0
    for owner_id in set(by_owner) | set(activities_by_owner):
        owner_tasks = by_owner.get(owner_id, [])
        owner_activities = activities_by_owner.get(owner_id, [])
        run_kind = f"daily-tasks:{owner_id}"
        if db.scalar(select(NotificationRun.id).where(NotificationRun.kind == run_kind, NotificationRun.run_date == today)):
            continue
        owner = db.get(User, owner_id)
        if not owner or not owner.is_active:
            continue
        task_lines = [f"- {task.title} — due {task.due_at.astimezone(INDIA).date().isoformat()} (contact: {task.contact.full_name})" for task in owner_tasks]
        activity_lines = [f"- {activity.type}: {activity.summary} (contact: {activity.contact.full_name})" for activity in owner_activities]
        sections = []
        if task_lines:
            sections.append("Follow-ups due today or overdue:\n" + "\n".join(task_lines))
        if activity_lines:
            sections.append("Activities logged today:\n" + "\n".join(activity_lines))
        body = "Your BD CRM daily summary:\n\n" + "\n\n".join(sections) + "\n\nOpen BD CRM to review your work."
        try:
            if send_email(owner.email, "Your BD CRM daily summary", body):
                db.add(NotificationRun(kind=run_kind, run_date=today)); db.commit(); sent += 1
        except Exception:
            db.rollback()
            log.exception("Could not send daily follow-up email to user %s", owner_id)
    return sent


def run_weekly_leadership_report(db, today):
    if today.weekday() != 0 or not settings.smtp_host or not settings.smtp_from:
        return 0
    run_kind = "weekly-leadership-report"
    if db.scalar(select(NotificationRun.id).where(NotificationRun.kind == run_kind, NotificationRun.run_date == today)):
        return 0
    setting = db.get(NotificationSetting, 1)
    recipients = [email.strip() for email in (setting.weekly_report_recipients if setting else "").replace(",", ";").split(";") if email.strip()]
    if not recipients:
        return 0

    open_requirements = db.scalar(select(func.count(Requirement.id)).where(Requirement.status.not_in(["Closed Won", "Closed Lost"]))) or 0
    open_positions = db.scalar(select(func.coalesce(func.sum(Requirement.positions_requested), 0)).where(Requirement.status.not_in(["Closed Won", "Closed Lost"]))) or 0
    overdue = db.scalar(select(func.count(FollowUpTask.id)).where(FollowUpTask.status != "Completed", FollowUpTask.due_at < datetime.combine(today, time.min, tzinfo=INDIA).astimezone(timezone.utc))) or 0
    contacts = db.scalar(select(func.count(Contact.id))) or 0
    accounts = db.scalar(select(func.count(Account.id))) or 0
    week_start = datetime.combine(today - timedelta(days=7), time.min, tzinfo=INDIA).astimezone(timezone.utc)
    activity_count = db.scalar(select(func.count(Activity.id)).where(Activity.occurred_at >= week_start)) or 0
    body = (
        f"BD CRM weekly summary for the week ending {today.isoformat()} (India time)\n\n"
        f"Accounts: {accounts}\nStakeholders: {contacts}\n"
        f"Activities logged in the last 7 days: {activity_count}\n"
        f"Open requirements: {open_requirements}\nPositions requested on open requirements: {open_positions}\n"
        f"Overdue follow-ups: {overdue}\n\nOpen BD CRM Reports for details."
    )
    delivered = 0
    for recipient in recipients:
        try:
            delivered += bool(send_email(recipient, "BD CRM weekly leadership summary", body))
        except Exception:
            log.exception("Could not send weekly leadership report to %s", recipient)
    if delivered:
        db.add(NotificationRun(kind=run_kind, run_date=today)); db.commit()
    return delivered


def run_due_notifications():
    now = datetime.now(INDIA)
    if now.hour < 9:
        return
    today = now.date()
    with SessionLocal() as db:
        try:
            run_daily_task_reminders(db, today)
            run_weekly_leadership_report(db, today)
        except Exception:
            db.rollback()
            log.exception("Scheduled BD CRM notifications failed")


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    log.info("BD CRM notification worker started; checks run every minute after 09:00 Asia/Kolkata")
    while True:
        run_due_notifications()
        sleep_time.sleep(60)


if __name__ == "__main__":
    main()
