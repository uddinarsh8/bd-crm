from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    database_url: str = "postgresql+psycopg://bdcrm_app:replace-me@localhost:5432/bdcrm"
    jwt_secret: str = "change-this-to-a-random-secret-of-at-least-32-bytes"
    jwt_issuer: str = "bd-crm"
    jwt_audience: str = "bd-crm-web"
    frontend_base_url: str = "http://localhost:5173"
    allowed_origins: str = "http://localhost:5173"
    bootstrap_key: str = ""
    cron_secret: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    ai_service_url: str = ""
    ai_service_shared_key: str = ""
    candidate_document_encryption_key: str = ""
    create_schema_on_start: bool = False

    @field_validator("database_url", mode="before")
    @classmethod
    def use_psycopg3_driver(cls, value: str) -> str:
        # Managed Postgres providers commonly issue a plain postgres:// URL.
        # This service installs psycopg v3, so make SQLAlchemy select that driver.
        if isinstance(value, str) and value.startswith("postgres://"):
            return "postgresql+psycopg://" + value.removeprefix("postgres://")
        if isinstance(value, str) and value.startswith("postgresql://"):
            return "postgresql+psycopg://" + value.removeprefix("postgresql://")
        return value

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


settings = Settings()
