"""Read the photos, sender and time out of a raw email from a camera."""

from dataclasses import dataclass
from datetime import datetime, timezone
from email import message_from_bytes, policy
from email.utils import parseaddr

JPEG_START = b"\xff\xd8"


@dataclass
class EmailPhoto:
    image: bytes
    sender: str
    sent_at: datetime | None  # from the Date header; None if the email has no usable one


def read_photos(raw_email: bytes) -> list[EmailPhoto]:
    """One entry per JPEG. Parts are judged by their content, not their name or type."""
    message = message_from_bytes(raw_email, policy=policy.default)
    sender = parseaddr(message.get("From", ""))[1]
    date = message.get("Date")
    sent_at = date.datetime if date else None
    # A "-0000" zone parses without one, and means the time is in UTC.
    if sent_at and sent_at.tzinfo is None:
        sent_at = sent_at.replace(tzinfo=timezone.utc)

    parts = (part.get_payload(decode=True) for part in message.walk() if not part.is_multipart())
    return [EmailPhoto(data, sender, sent_at)
            for data in parts if data and data.startswith(JPEG_START)]
