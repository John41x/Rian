"""Settings, read from the environment and .env."""

import warnings

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_JWT_SECRET_KEY = "rian-dev-jwt-secret-change-in-production"
DEFAULT_ADMIN_PASSWORD = "rian_admin_secret"
MIN_JWT_SECRET_LENGTH = 32


class Settings(BaseSettings):
    ENVIRONMENT: str = "development"

    POSTGRES_HOST: str = "127.0.0.1"
    POSTGRES_PORT: int = 5434
    POSTGRES_DB: str = "rian"
    POSTGRES_USER: str = "rian"
    POSTGRES_PASSWORD: str = "rian_secret_password"
    DATABASE_URL: str | None = None  # overrides the POSTGRES_ settings

    # Comma-separated origins allowed to call the API from another site.
    CORS_ORIGINS: str = ""

    JWT_SECRET_KEY: str = DEFAULT_JWT_SECRET_KEY
    JWT_ACCESS_TOKEN_EXPIRE_HOURS: int = 24
    FIRST_SUPERUSER: str = "admin@rian.internal"
    FIRST_SUPERUSER_PASSWORD: str = DEFAULT_ADMIN_PASSWORD

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @model_validator(mode="after")
    def _check_secrets(self) -> "Settings":
        short = len(self.JWT_SECRET_KEY) < MIN_JWT_SECRET_LENGTH
        if self.ENVIRONMENT.strip().lower() != "production":
            if short:
                warnings.warn("JWT_SECRET_KEY is shorter than 32 bytes; use a longer secret "
                              "outside local tests", UserWarning, stacklevel=2)
            return self
        if short or self.JWT_SECRET_KEY == DEFAULT_JWT_SECRET_KEY:
            raise ValueError("JWT_SECRET_KEY must be overridden with a secret of at least "
                             "32 characters when ENVIRONMENT=production")
        if self.FIRST_SUPERUSER_PASSWORD in ("", DEFAULT_ADMIN_PASSWORD):
            raise ValueError("FIRST_SUPERUSER_PASSWORD must be overridden "
                             "when ENVIRONMENT=production")
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def database_url(self) -> str:
        if self.DATABASE_URL:
            return self.DATABASE_URL
        return (f"postgresql+asyncpg://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}"
                f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}")


settings = Settings()
