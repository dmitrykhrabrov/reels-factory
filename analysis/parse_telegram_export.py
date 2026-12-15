"""Разбор Telegram-экспорта канала как источника шаблонов.

Запуск:
    python analysis/parse_telegram_export.py
Ожидается экспорт:
    C:\\Users\\khrabrov\\Downloads\\Telegram Desktop\\ChatExport_2026-12-15
"""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path

from lxml import html

EXPORT = Path(
    r"C:\Users\khrabrov\Downloads\Telegram Desktop\ChatExport_2026-12-15"
)
HTML_PATH = EXPORT / "messages.html"
OUT_DIR = Path(__file__).resolve().parent / "out"


def text_of(message) -> str:
    parts = message.xpath('.//div[contains(@class,"text")]//text()')
    return re.sub(r"\s+", " ", " ".join(parts)).strip()


def date_of(message) -> str:
    values = message.xpath('.//div[contains(@class,"date")]/@title')
    return values[0] if values else ""


def hashtags_of(message) -> list[str]:
    tags: list[str] = []
    for anchor in message.xpath(".//a[@onclick]"):
        onclick = anchor.get("onclick") or ""
        if "ShowHashtag" not in onclick:
            continue
        match = re.search(r'ShowHashtag\(["\']([^"\']+)["\']\)', onclick)
        if match:
            tags.append("#" + match.group(1).lower())
    return sorted(set(tags))


def has_original_hashtag(message) -> bool:
    return "#оригинал" in hashtags_of(message)


def media_of(message) -> dict:
    videos = []
    for anchor in message.xpath('.//a[contains(@class,"video_file_wrap")]'):
        duration = " ".join(
            message.xpath(
                './/div[contains(@class,"video_duration")]//text()'
            )
        ).strip()
        videos.append({"path": anchor.get("href"), "duration": duration})

    files = []
    for media in message.xpath('.//div[contains(@class,"media_file")]'):
        title = " ".join(
            media.xpath('.//div[contains(@class,"title")]//text()')
        ).strip()
        description = " ".join(
            media.xpath('.//div[contains(@class,"description")]//text()')
        ).strip()
        size = " ".join(
            media.xpath('.//div[contains(@class,"status")]//text()')
        ).strip()
        files.append(
            {"name": title, "description": description, "size": size}
        )

    return {"videos": videos, "files": files}


def clean_description(text: str) -> str:
    value = text
    for phrase in (
        "МЕМЫ ДЛЯ REELS",
        "файл ниже",
        "оригинал ниже",
        "оригинал выше",
        "ссылка на звук",
    ):
        value = value.replace(phrase, " ")
    value = re.sub(r"https?://\S+", " ", value)
    value = re.sub(r"#\S+", " ", value)
    value = re.sub(r"\s+", " ", value)
    return value.strip()


def message_number(message) -> int:
    value = message.get("id") or "message0"
    match = re.search(r"(\d+)$", value)
    return int(match.group(1)) if match else 0


def main() -> None:
    document = html.parse(str(HTML_PATH)).getroot()
    messages = document.xpath(
        '//div[contains(concat(" ", normalize-space(@class), " "), " message ") '
        'and contains(concat(" ", normalize-space(@class), " "), " default ")]'
    )

    starts = []
    originals = []
    excluded = []
    for message in messages:
        text = text_of(message)
        lowered = text.lower()
        if not has_original_hashtag(message):
            continue

        starts.append(message)
        if "ниже" in lowered or "выше" in lowered:
            excluded.append(
                {
                    "id": message.get("id"),
                    "date": date_of(message),
                    "reason": "указатель ниже/выше",
                    "text": clean_description(text),
                    "media": media_of(message),
                }
            )
            continue

        media = media_of(message)
        if not media["videos"] and not media["files"]:
            excluded.append(
                {
                    "id": message.get("id"),
                    "date": date_of(message),
                    "reason": "нет медиа",
                    "text": clean_description(text),
                    "media": media,
                }
            )
            continue

        originals.append(
            {
                "id": message.get("id"),
                "number": message_number(message),
                "date": date_of(message),
                "description_raw": text,
                "description": clean_description(text),
                "hashtags": hashtags_of(message),
                "media": media,
                "source_url": "https://t.me/reels_memes/" + str(message_number(message)),
            }
        )

    originals.sort(key=lambda item: item["number"])
    excluded.sort(key=lambda item: int(re.search(r"\d+", item["id"]).group()))

    for item in originals:
        if item["media"]["videos"]:
            item["file_status"] = "available_video"
            item["file_name"] = item["media"]["videos"][0]["path"].split("/")[-1]
        elif item["media"]["files"]:
            item["file_status"] = "not_included"
            item["file_name"] = item["media"]["files"][0]["name"]
        else:
            item["file_status"] = "no_media"
            item["file_name"] = ""

    available = [
        item
        for item in originals
        if item["media"]["videos"]
    ]
    not_included = [
        item
        for item in originals
        if item["media"]["files"]
    ]

    available_videos = []
    for item in available:
        for video in item["media"]["videos"]:
            path = EXPORT / video["path"]
            available_videos.append(
                {
                    "id": item["id"],
                    "number": item["number"],
                    "description": item["description"],
                    "path": video["path"],
                    "duration": video["duration"],
                    "exists": path.exists(),
                    "size_bytes": path.stat().st_size if path.exists() else None,
                }
            )

    summary = {
        "channel": "REELS | МЕМЫ | ШАБЛОНЫ CAPCUT",
        "export": str(EXPORT),
        "messages_total": len(messages),
        "messages_with_original_hashtag": len(starts),
        "excluded_pointer_or_empty": len(excluded),
        "originals": len(originals),
        "originals_with_video_file": len(available),
        "originals_with_file_not_included": len(not_included),
        "available_originals": available_videos,
        "sample_first_20": originals[:20],
        "hashtag_counts": {
            "#оригинал": sum(
                1 for message in messages if has_original_hashtag(message)
            ),
            "#greenscreen": sum(
                1
                for message in messages
                if "#greenscreen" in hashtags_of(message)
            ),
            "#шаблонcapcut": sum(
                1
                for message in messages
                if "#шаблонcapcut" in hashtags_of(message)
            ),
        },
        "capcut_links": sorted(
            {
                anchor.get("href")
                for message in messages
                for anchor in message.xpath('.//a[@href]')
                if "capcut" in (anchor.get("href") or "").lower()
            }
        ),
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "telegram_export_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (OUT_DIR / "telegram_templates_sample.json").write_text(
        json.dumps(originals[:20], ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    (OUT_DIR / "telegram_templates_catalog.json").write_text(
        json.dumps(originals, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    with (OUT_DIR / "telegram_templates_catalog.csv").open(
        "w", encoding="utf-8-sig", newline=""
    ) as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "id",
                "number",
                "date",
                "file_name",
                "file_status",
                "description",
                "hashtags",
                "source_url",
            ],
        )
        writer.writeheader()
        for item in originals:
            writer.writerow(
                {
                    "id": item["id"],
                    "number": item["number"],
                    "date": item["date"],
                    "file_name": item["file_name"],
                    "file_status": item["file_status"],
                    "description": item["description"],
                    "hashtags": " ".join(item["hashtags"]),
                    "source_url": item["source_url"],
                }
            )
    print(json.dumps({k: v for k, v in summary.items() if k not in ("sample_first_20", "available_originals")}, ensure_ascii=False, indent=2))
    print("available_originals:")
    for item in available_videos:
        print(" ", item["id"], item["path"], item["duration"], item["exists"])


if __name__ == "__main__":
    main()
