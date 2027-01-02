"""Reading photos out of camera emails."""

from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

import pytest

from src.photos.email_photo import read_photos

JPEG = b"\xff\xd8\xff\xe0 not a real picture, but it starts like one"


def email(date="Fri, 01 Jan 2027 17:30:00 -0700", **attachment):
    message = EmailMessage()
    message["From"] = "Trail camera <camera@rian.internal>"
    if date:
        message["Date"] = date
    message.set_content("Motion detected")
    if attachment:
        message.add_attachment(attachment["data"], maintype=attachment.get("maintype", "image"),
                               subtype=attachment.get("subtype", "jpeg"), filename="a.jpg")
    return message.as_bytes()


def test_reads_image_sender_and_time():
    [photo] = read_photos(email(data=JPEG))
    assert photo.image == JPEG
    assert photo.sender == "camera@rian.internal"
    assert photo.sent_at == datetime(2027, 1, 1, 17, 30, tzinfo=timezone(timedelta(hours=-7)))


def test_a_jpeg_sent_as_a_generic_file_is_found():
    assert read_photos(email(data=JPEG, maintype="application", subtype="octet-stream"))


def test_ignores_parts_that_only_claim_to_be_jpeg():
    assert read_photos(email(data=b"\x89PNG\r\n")) == []
    assert read_photos(email()) == []


@pytest.mark.parametrize("date", [None, "yesterday-ish"])
def test_time_is_unknown_without_a_usable_date(date):
    [photo] = read_photos(email(date=date, data=JPEG))
    assert photo.sent_at is None


def test_date_without_a_zone_is_utc():
    [photo] = read_photos(email(date="Fri, 01 Jan 2027 17:30:00 -0000", data=JPEG))
    assert photo.sent_at == datetime(2027, 1, 1, 17, 30, tzinfo=timezone.utc)
