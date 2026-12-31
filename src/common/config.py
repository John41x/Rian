import warnings
from typing import Optional

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_JWT_SECRET_KEY = "rian-dev-jwt-secret-change-in-production"
DEFAULT_ADMIN_PASSWORD = "rian_admin_secret"
_MIN_PROD_JWT_SECRET_LEN = 32


class Settings(BaseSettings):
    ENVIRONMENT: str = "development"

    # Database
    POSTGRES_HOST: str = "127.0.0.1"
    POSTGRES_PORT: int = 5434
    POSTGRES_DB: str = "rian"
    POSTGRES_USER: str = "rian"
    POSTGRES_PASSWORD: str = "rian_secret_password"
    DATABASE_URL: Optional[str] = None
    DATABASE_SYNC_URL: Optional[str] = None

    # CORS (comma-separated origins)
    CORS_ORIGINS: str = "http://localhost:8000,http://127.0.0.1:8000"

    # Ingestion & CV
    SMTP_HOST: str = "0.0.0.0"
    SMTP_PORT: int = 2525
    SMTP_AUTH_USERNAME: Optional[str] = None
    SMTP_AUTH_PASSWORD: Optional[str] = None
    SMTP_ALLOW_ANONYMOUS_DEV: bool = False
    WEBHOOK_SECRET: Optional[str] = None
    CONFIDENCE_THRESHOLD: float = 0.45
    STORAGE_ROOT: str = "./data/snapshots"

    # Twilio Alerts
    TWILIO_ACCOUNT_SID: str = "mock_sid"
    TWILIO_AUTH_TOKEN: str = "mock_token"
    TWILIO_FROM_NUMBER: str = "+15555555555"
    DISPATCH_PHONE_NUMBERS: str = "+15555555556"

    # Cursor-on-Target (CoT) UDP broadcast
    COT_MOCK_MODE: bool = True

    # Domain profile: ranch_livestock | industrial_terminal | critical_infrastructure
    OPERATION_PROFILE: str = "ranch_livestock"

    # Mapbox
    MAPBOX_ACCESS_TOKEN: Optional[str] = None

    # LLM Tactical Copilot
    OPENAI_API_KEY: Optional[str] = None
    ANTHROPIC_API_KEY: Optional[str] = None
    DEEPSEEK_API_KEY: Optional[str] = None
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com"
    LLM_MODEL: str = "deepseek-chat"

    # JWT authentication
    JWT_SECRET_KEY: str = DEFAULT_JWT_SECRET_KEY
    JWT_ACCESS_TOKEN_EXPIRE_HOURS: int = 24
    FIRST_SUPERUSER: str = "admin@rian.internal"
    FIRST_SUPERUSER_PASSWORD: str = DEFAULT_ADMIN_PASSWORD

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    @model_validator(mode="after")
    def _validate_jwt_and_secrets(self) -> "Settings":
        if self.ENVIRONMENT.strip().lower() != "production":
            if not self.JWT_SECRET_KEY or len(self.JWT_SECRET_KEY) < _MIN_PROD_JWT_SECRET_LEN:
                warnings.warn(
                    "JWT_SECRET_KEY is shorter than 32 bytes; use a longer secret outside local tests",
                    UserWarning,
                    stacklevel=2,
                )
            return self
        if (
            not self.JWT_SECRET_KEY
            or self.JWT_SECRET_KEY == DEFAULT_JWT_SECRET_KEY
            or len(self.JWT_SECRET_KEY) < _MIN_PROD_JWT_SECRET_LEN
        ):
            raise ValueError(
                "JWT_SECRET_KEY must be overridden with a secret of at least "
                f"{_MIN_PROD_JWT_SECRET_LEN} characters when ENVIRONMENT=production"
            )
        if (
            not self.FIRST_SUPERUSER_PASSWORD
            or self.FIRST_SUPERUSER_PASSWORD == DEFAULT_ADMIN_PASSWORD
        ):
            raise ValueError(
                "FIRST_SUPERUSER_PASSWORD must be overridden when ENVIRONMENT=production"
            )
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def async_database_url(self) -> str:
        if self.DATABASE_URL:
            return self.DATABASE_URL
        return (
            f"postgresql+asyncpg://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}"
            f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )

    @property
    def sync_database_url(self) -> str:
        if self.DATABASE_SYNC_URL:
            return self.DATABASE_SYNC_URL
        return (
            f"postgresql://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}"
            f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
        )


settings = Settings()
