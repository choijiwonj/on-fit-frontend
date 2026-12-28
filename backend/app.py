"""A single shared demo workspace with transactional SQLite persistence."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import json
import mimetypes
import os
import re
import sqlite3
import uuid
from datetime import date, datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
OUTFITS = [{"id": "lime", "name": "라임", "level": 1, "xp": 0},
           {"id": "blue", "name": "스카이 블루", "level": 2, "xp": 50}]
JSON_LIMIT = 128 * 1024
MEDIA_LIMIT = 50 * 1024 * 1024


class ApiError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def now():
    return datetime.now(timezone.utc).isoformat()


def text(data, key, limit=1000, required=False):
    value = data.get(key, "")
    if not isinstance(value, str) or len(value) > limit:
        raise ApiError(422, f"{key}: 문자열 길이 또는 형식을 확인해 주세요.")
    value = value.strip()
    if required and not value:
        raise ApiError(422, f"{key}: 필수 입력입니다.")
    return value


def growth(state):
    completed = sum(state["exercise"])
    previous = state.get("growthBaseXp", 0)
    xp = previous + completed * 10
    return dict(completed=completed, total=len(state["exercise"]), xp=xp,
                previousXp=previous, goal=50, level=xp // 50 + 1,
                progress=xp % 50, remaining=50 - xp % 50,
                routineComplete=bool(state["exercise"]) and completed == len(state["exercise"]))


def unlock(state):
    previous = state.get("highestCharacterLevel", 1)
    state["highestCharacterLevel"] = max(previous, growth(state)["level"])
    return [item for item in OUTFITS if previous < item["level"] <= state["highestCharacterLevel"]]


def seed_state():
    state = json.loads((Path(__file__).parent / "seed.json").read_text(encoding="utf-8"))
    state["publishedFeedback"] = {"title": state["feedbackTitle"], "text": state["feedback"], "publishedAt": now()}
    state.setdefault("videos", [])
    state.setdefault("coachMemo", "주 4회 운동 습관 만들기")
    unlock(state)
    return state


class Store:
    def __init__(self, database):
        self.database = str(database)
        Path(database).parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS demo_state (
                    id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL,
                    version INTEGER NOT NULL DEFAULT 1
                );
                CREATE TABLE IF NOT EXISTS media (
                    id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
                    data BLOB NOT NULL, created_at TEXT NOT NULL
                );
            """)
            db.execute("INSERT OR IGNORE INTO demo_state(id,payload,version) VALUES(1,?,1)",
                       (json.dumps(seed_state(), ensure_ascii=False),))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.database, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def read(self):
        with self.connect() as db:
            row = db.execute("SELECT payload,version FROM demo_state WHERE id=1").fetchone()
        state = json.loads(row["payload"])
        return {"state": state, "version": row["version"], "growth": growth(state)}

    def mutate(self, operation, expected=None):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT payload,version FROM demo_state WHERE id=1").fetchone()
            if expected is not None and row["version"] != expected:
                raise ApiError(409, "다른 화면에서 데이터가 변경됐어요. 새로고침 후 다시 시도해 주세요.")
            state = json.loads(row["payload"])
            extra = operation(state, MediaLookup(lambda media_id: db.execute("SELECT * FROM media WHERE id=?", (media_id,)).fetchone())) or {}
            version = row["version"] + 1
            db.execute("UPDATE demo_state SET payload=?,version=? WHERE id=1",
                       (json.dumps(state, ensure_ascii=False), version))
        return {"state": state, "version": version, "growth": growth(state), **extra}

    def get_media(self, media_id):
        with self.connect() as db:
            return db.execute("SELECT * FROM media WHERE id=?", (media_id,)).fetchone()

    def put_media(self, media_id, filename, kind, raw):
        with self.connect() as db:
            db.execute("INSERT INTO media VALUES(?,?,?,?,?)", (media_id, filename, kind, raw, now()))


class MediaLookup:
    def __init__(self, getter):
        self.getter = getter

    def media(self, media_id):
        return self.getter(media_id)


def validate_template(data):
    title = text(data, "title", 100, True)
    fields = data.get("fields")
    if not isinstance(fields, list) or not 3 <= len(fields) <= 30:
        raise ApiError(422, "설문 질문은 3~30개까지 등록할 수 있어요.")
    clean, keys = [], set()
    for item in fields:
        if not isinstance(item, dict):
            raise ApiError(422, "질문 형식을 확인해 주세요.")
        key = text(item, "key", 80, True)
        if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]*", key) or key in keys or key in {"id", "status", "consent"}:
            raise ApiError(422, "질문 식별자를 확인해 주세요.")
        if type(item.get("group")) is not int or item["group"] not in (0, 1, 2):
            raise ApiError(422, "질문 그룹을 확인해 주세요.")
        if type(item.get("required", False)) is not bool:
            raise ApiError(422, "필수 여부는 참 또는 거짓이어야 해요.")
        kind = item.get("type", "text")
        if kind not in {"text", "tel", "number", "textarea"}:
            raise ApiError(422, "지원하지 않는 응답 형식이에요.")
        keys.add(key)
        clean.append(dict(key=key, label=text(item, "label", 100, True), group=item["group"],
                          required=key in {"name", "age", "phone"} or item.get("required", False),
                          type=kind, placeholder=text(item, "placeholder", 200)))
    if not {"name", "age", "phone"} <= keys:
        raise ApiError(422, "이름·나이·연락처 질문은 유지해 주세요.")
    return {"title": title, "fields": clean}


def apply_operation(state, db, method, path, data):
    if path == "/api/surveys" and method == "POST":
        if data.get("consent") is not True:
            raise ApiError(422, "개인정보 수집·이용에 동의해 주세요.")
        member = {f["key"]: text(data, f["key"], required=f.get("required", False)) for f in state["template"]["fields"]}
        for key in ("name", "age", "phone"):
            text(member, key, required=True)
        if not member["age"].isdigit() or not 1 <= int(member["age"]) <= 120:
            raise ApiError(422, "나이는 1~120 사이로 입력해 주세요.")
        if not re.fullmatch(r"[0-9+()\s-]{7,25}", member["phone"]):
            raise ApiError(422, "연락처 형식을 확인해 주세요.")
        member.update(id=str(uuid.uuid4()), status="pending", createdAt=now())
        state["members"].append(member)
        return {"member": member}
    match = re.fullmatch(r"/api/members/([^/]+)/register", path)
    if match and method == "POST":
        member = next((m for m in state["members"] if m["id"] == match[1]), None)
        if not member:
            raise ApiError(404, "회원을 찾을 수 없어요.")
        plan = {key: text(data, key, 200, key in {"plan", "duration", "startDate", "trainer"})
                for key in ("plan", "duration", "startDate", "trainer", "locker", "clothing", "memo")}
        if plan["plan"] not in {"헬스 + PT 24회", "PT 20회", "PT 30회", "헬스 이용권"} or plan["duration"] not in {"3개월", "6개월", "12개월"}:
            raise ApiError(422, "이용권과 기간을 확인해 주세요.")
        if plan["trainer"] not in {"박지훈", "김민준", "이하늘", "한지훈"}:
            raise ApiError(422, "담당 트레이너를 확인해 주세요.")
        try:
            date.fromisoformat(plan["startDate"])
        except ValueError:
            raise ApiError(422, "시작일 형식을 확인해 주세요.") from None
        member.update(plan, status="active")
        return {"member": member}
    if path == "/api/survey-template" and method == "PATCH":
        state["template"] = validate_template(data)
        return
    match = re.fullmatch(r"/api/exercises/(\d+)", path)
    if match and method == "PUT":
        index = int(match[1])
        if index >= len(state["exercise"]):
            raise ApiError(404, "운동을 찾을 수 없어요.")
        if type(data.get("completed")) is not bool:
            raise ApiError(422, "completed는 참 또는 거짓이어야 해요.")
        before = growth(state)
        state["exercise"][index] = data["completed"]
        unlocked = unlock(state)
        after = growth(state)
        return {"reward": {"before": before, "after": after, "outfit": state["outfit"], "unlocked": unlocked}
                if after["xp"] > before["xp"] else None}
    if path == "/api/character/outfit" and method == "PUT":
        outfit = next((o for o in OUTFITS if o["id"] == data.get("outfit")), None)
        if not outfit:
            raise ApiError(422, "운동복을 찾을 수 없어요.")
        if state["highestCharacterLevel"] < outfit["level"]:
            raise ApiError(403, f"Lv. {outfit['level']}에 해금되는 운동복이에요.")
        state["outfit"] = outfit["id"]
        return
    if path in {"/api/feedback", "/api/feedback/publish"} and method in {"PATCH", "POST"}:
        if (path == "/api/feedback" and method != "PATCH") or (path.endswith("publish") and method != "POST"):
            raise ApiError(405, "지원하지 않는 메서드예요.")
        title = text(data, "title", 100, True)
        feedback = text(data, "feedback", 5000, path.endswith("publish"))
        if path.endswith("publish") and data.get("reviewed") is not True:
            raise ApiError(422, "검토 확인 후 전달해 주세요.")
        state.update(feedbackTitle=title, feedback=feedback, feedbackSent=path.endswith("publish"))
        if state["feedbackSent"]:
            state["publishedFeedback"] = {"title": title, "text": feedback, "publishedAt": now()}
        return
    if path == "/api/coach-memo" and method == "PATCH":
        state["coachMemo"] = text(data, "memo", 3000)
        return
    if path == "/api/meals" and method == "POST":
        media_id = text(data, "mediaId", 80, True)
        media = db.media(media_id)
        if not media or not media["content_type"].startswith("image/"):
            raise ApiError(422, "식단 사진을 먼저 올려 주세요.")
        meal = dict(id=str(uuid.uuid4()), name=media["filename"], memo=text(data, "memo", 2000),
                    mediaId=media_id, photoUrl=f"/api/media/{media_id}", createdAt=now())
        state["meals"].append(meal)
        return {"meal": meal}
    if path == "/api/videos" and method == "POST":
        ids = data.get("mediaIds")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 10 or any(not isinstance(i, str) for i in ids):
            raise ApiError(422, "영상은 한 번에 1~10개 선택해 주세요.")
        videos = []
        for media_id in dict.fromkeys(ids):
            media = db.media(media_id)
            if not media or not media["content_type"].startswith("video/"):
                raise ApiError(422, "영상 파일을 먼저 올려 주세요.")
            if any(v["mediaId"] == media_id for v in state["videos"]):
                continue
            video = dict(id=str(uuid.uuid4()), mediaId=media_id, name=media["filename"],
                         url=f"/api/media/{media_id}", status="uploaded", createdAt=now())
            state["videos"].append(video)
            videos.append(video)
        return {"videos": videos}
    raise ApiError(404, "API를 찾을 수 없어요.")


def media_type(raw):
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        return "image/webp"
    if len(raw) >= 12 and raw[4:8] == b"ftyp":
        return "video/mp4"
    if raw.startswith(b"\x1aE\xdf\xa3"):
        return "video/webm"
    raise ApiError(415, "PNG·JPEG·GIF·WebP 사진 또는 MP4·WebM 영상을 선택해 주세요.")


class Handler(BaseHTTPRequestHandler):
    server_version = "OnFitDemo/1.0"

    @property
    def store(self):
        return self._store if hasattr(self, "_store") else self.server.store

    def allowed_host(self, host):
        hostname = urlsplit("http://" + host).hostname
        allowed = {"localhost", "127.0.0.1", "::1"}
        if getattr(self, "public_demo", False):
            allowed.update(os.environ.get(key, "") for key in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"))
            allowed.update(os.environ.get("ONFIT_ALLOWED_HOSTS", "").split(","))
        return hostname in allowed

    def send_headers(self, status, kind, length, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()

    def json_response(self, status, data):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_headers(status, "application/json; charset=utf-8", len(raw))
        self.wfile.write(raw)

    def body(self, limit):
        try:
            length = int(self.headers.get("Content-Length", "-1"))
        except ValueError:
            raise ApiError(400, "잘못된 요청 길이예요.") from None
        if not 0 <= length <= limit:
            raise ApiError(413 if length > limit else 411, "파일 또는 요청 크기를 확인해 주세요.")
        data = self.rfile.read(length)
        if len(data) != length:
            raise ApiError(400, "요청을 끝까지 받지 못했어요.")
        return data

    def expected_version(self):
        value = self.headers.get("If-Match")
        if value is None:
            return None
        if not re.fullmatch(r'"?\d+"?', value):
            raise ApiError(400, "버전 형식이 잘못됐어요.")
        return int(value.strip('"'))

    def dispatch(self, method):
        try:
            host = self.headers.get("Host", "")
            if not self.allowed_host(host):
                raise ApiError(403, "로컬 데모에서만 사용할 수 있어요.")
            origin = self.headers.get("Origin")
            if origin and urlsplit(origin).netloc != host:
                raise ApiError(403, "허용되지 않은 요청 출처예요.")
            path = unquote(urlsplit(self.path).path)
            if method == "GET":
                return self.get(path)
            if path == "/api/media" and method == "POST":
                return self.upload()
            if not path.startswith("/api/"):
                raise ApiError(404, "경로를 찾을 수 없어요.")
            if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                raise ApiError(415, "application/json 요청이 필요해요.")
            try:
                data = json.loads(self.body(JSON_LIMIT))
            except (ValueError, UnicodeDecodeError):
                raise ApiError(400, "JSON 형식을 확인해 주세요.") from None
            if not isinstance(data, dict):
                raise ApiError(422, "JSON 객체가 필요해요.")
            result = self.store.mutate(lambda s, db: apply_operation(s, db, method, path, data), self.expected_version())
            self.json_response(201 if method == "POST" and path in {"/api/surveys", "/api/meals", "/api/videos"} else 200, result)
        except ApiError as exc:
            self.json_response(exc.status, {"error": exc.message})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            self.log_error("Request failed: %s", type(exc).__name__)
            self.json_response(500, {"error": "서버 처리 중 오류가 발생했어요."})

    def get(self, path):
        if path == "/api/health":
            return self.json_response(200, {"status": "ok", "mode": "shared-local-demo", "storage": "sqlite"})
        if path == "/api/state":
            return self.json_response(200, self.store.read())
        snapshot = None
        if path in {"/api/members", "/api/survey-template", "/api/character", "/api/meals", "/api/videos", "/api/feedback"} or path.startswith("/api/members/"):
            snapshot = self.store.read()
            state = snapshot["state"]
            if path == "/api/members":
                query = parse_qs(urlsplit(self.path).query)
                members = state["members"]
                if query.get("status"):
                    members = [m for m in members if m["status"] == query["status"][0]]
                return self.json_response(200, {"members": members})
            if path.startswith("/api/members/"):
                member = next((m for m in state["members"] if m["id"] == path.rsplit("/", 1)[1]), None)
                if not member:
                    raise ApiError(404, "회원을 찾을 수 없어요.")
                return self.json_response(200, {"member": member})
            key = {"/api/survey-template": "template", "/api/meals": "meals", "/api/videos": "videos"}.get(path)
            if key:
                return self.json_response(200, {key: state[key]})
            if path == "/api/feedback":
                return self.json_response(200, {"published": state["publishedFeedback"], "draft": {"title": state["feedbackTitle"], "text": state["feedback"]}})
            return self.json_response(200, {"growth": snapshot["growth"], "outfit": state["outfit"], "outfits": [{**o, "unlocked": state["highestCharacterLevel"] >= o["level"]} for o in OUTFITS]})
        match = re.fullmatch(r"/api/media/([a-f0-9-]{36})", path)
        if match:
            media = self.store.get_media(match[1])
            if not media:
                raise ApiError(404, "파일을 찾을 수 없어요.")
            raw = media["data"]
            extra = {"Accept-Ranges": "bytes", "Content-Disposition": "inline"}
            status = 200
            byte_range = self.headers.get("Range")
            if byte_range:
                m = re.fullmatch(r"bytes=(\d+)-(\d*)", byte_range)
                if not m:
                    raise ApiError(416, "지원하지 않는 파일 범위예요.")
                start, end = int(m[1]), min(int(m[2]) if m[2] else len(raw) - 1, len(raw) - 1)
                if start > end:
                    raise ApiError(416, "파일 범위를 확인해 주세요.")
                extra["Content-Range"] = f"bytes {start}-{end}/{len(raw)}"
                raw, status = raw[start:end + 1], 206
            self.send_headers(status, media["content_type"], len(raw), extra)
            return self.wfile.write(raw)
        if path.startswith("/api/"):
            raise ApiError(404, "API를 찾을 수 없어요.")
        target = (ROOT / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
        allowed = target == ROOT / "index.html" or target.is_relative_to(ROOT / "src") or target.is_relative_to(ROOT / "assets")
        if not allowed or not target.is_file():
            raise ApiError(404, "파일을 찾을 수 없어요.")
        raw = target.read_bytes()
        kind = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}.get(target.suffix, mimetypes.guess_type(str(target))[0] or "application/octet-stream")
        self.send_headers(200, kind + ("; charset=utf-8" if kind.startswith("text/") else ""), len(raw))
        self.wfile.write(raw)

    def upload(self):
        raw = self.body(getattr(self, "media_limit", MEDIA_LIMIT))
        kind = media_type(raw)
        if kind.startswith("image/") and len(raw) > 10 * 1024 * 1024:
            raise ApiError(413, "사진은 10MB 이하로 올려 주세요.")
        filename = unquote(self.headers.get("X-Filename", "upload"))
        filename = filename.replace("\\", "/").rsplit("/", 1)[-1]
        if not filename or len(filename) > 200 or any(ord(c) < 32 for c in filename):
            raise ApiError(422, "파일 이름을 확인해 주세요.")
        media_id = str(uuid.uuid4())
        self.store.put_media(media_id, filename, kind, raw)
        self.json_response(201, {"media": {"id": media_id, "name": filename, "contentType": kind, "size": len(raw), "url": f"/api/media/{media_id}"}})

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_PATCH(self):
        self.dispatch("PATCH")


def create_server(database, port=8000, host="127.0.0.1"):
    server = ThreadingHTTPServer((host, port), Handler)
    server.store = Store(database)
    return server


def main():
    parser = argparse.ArgumentParser(description="ON-FIT Python/SQLite local demo")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--database", type=Path, default=ROOT / ".data" / "onfit.sqlite3")
    args = parser.parse_args()
    server = create_server(args.database, args.port)
    print(f"ON-FIT demo: http://127.0.0.1:{server.server_port} (SQLite: {args.database})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
