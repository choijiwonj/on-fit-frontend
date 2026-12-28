"""Private, immutable per-visitor snapshots for the small public Vercel demo.

Each version is created without overwrite. Competing writes to the same version
cannot silently replace one another. Old snapshots are retained for this demo.
"""
import json
import re

from .app import ApiError, MediaLookup, growth, now, seed_state

UPLOAD_LIMIT = 3 * 1024 * 1024
CONFIG = {"publicDemo": True, "uploadMaxBytes": UPLOAD_LIMIT, "isolatedVisitors": True}


class BlobStore:
    def __init__(self, workspace, client=None):
        if not re.fullmatch(r"[a-f0-9]{32}", workspace):
            raise ApiError(400, "잘못된 데모 식별자예요.")
        if client is None:
            from vercel.blob import sync as client
        self.client = client
        self.prefix = f"onfit/visitors/{workspace}/"

    def _get(self, pathname):
        try:
            return self.client.get_blob(pathname, access="private").body
        except FileNotFoundError:
            return None

    def read(self):
        prefix = self.prefix + "state/"
        paths = [item.pathname for item in self.client.query_blobs(prefix=prefix)
                 if re.fullmatch(re.escape(prefix) + r"\d{9}\.json", item.pathname)]
        if not paths:
            return {"state": seed_state(), "version": 0, "growth": growth(seed_state()), "config": CONFIG}
        raw = self._get(max(paths))
        if raw is None:
            raise ApiError(503, "데모 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.")
        snapshot = json.loads(raw)
        return {**snapshot, "growth": growth(snapshot["state"]), "config": CONFIG}

    def mutate(self, operation, expected=None):
        snapshot = self.read()
        if expected is not None and snapshot["version"] != expected:
            raise ApiError(409, "다른 화면에서 데이터가 변경됐어요. 새로고침 후 다시 시도해 주세요.")
        if snapshot["version"] >= 500:
            raise ApiError(429, "이 방문자의 데모 기록 한도에 도달했어요. 새 브라우저 프로필에서 체험해 주세요.")
        state = snapshot["state"]
        if len(state["members"]) >= 40 or len(state["meals"]) >= 20 or len(state["videos"]) >= 20:
            raise ApiError(429, "데모 저장 한도에 도달했어요. 예시 데이터로 체험해 주세요.")
        extra = operation(state, MediaLookup(self.get_media_metadata)) or {}
        result = {"state": state, "version": snapshot["version"] + 1}
        raw = json.dumps(result, ensure_ascii=False).encode()
        if len(raw) > 160 * 1024:
            raise ApiError(413, "데모 기록이 너무 커요. 입력 내용을 줄여 주세요.")
        pathname = self.prefix + f"state/{result['version']:09d}.json"
        try:
            self.client.put_blob(pathname, raw, access="private", content_type="application/json",
                                 allow_overwrite=False, add_random_suffix=False)
        except Exception as error:
            code = str(getattr(error, "code", "")).lower()
            if getattr(error, "status_code", None) in (409, 412) or "already" in code:
                raise ApiError(409, "동시에 변경된 기록이 있어요. 새로고침 후 다시 시도해 주세요.") from None
            # Some SDK versions classify an existing pathname as a generic 400.
            if getattr(error, "status_code", None) == 400 and self._get(pathname) is not None:
                raise ApiError(409, "동시에 변경된 기록이 있어요. 새로고침 후 다시 시도해 주세요.") from None
            raise
        return {**result, "growth": growth(state), "config": CONFIG, **extra}

    def get_media_metadata(self, media_id):
        if not re.fullmatch(r"[a-f0-9-]{36}", media_id):
            return None
        raw = self._get(self.prefix + f"media/{media_id}.json")
        return json.loads(raw) if raw is not None else None

    def get_media(self, media_id):
        metadata = self.get_media_metadata(media_id)
        if metadata is None:
            return None
        raw = self._get(self.prefix + f"media/{media_id}.bin")
        return {**metadata, "data": raw} if raw is not None else None

    def put_media(self, media_id, filename, kind, raw):
        if len(raw) > UPLOAD_LIMIT:
            raise ApiError(413, "공개 데모에서는 3MB 이하 파일을 선택해 주세요.")
        # The small demo caps total visitor uploads, including unlinked uploads.
        uploads = sum(1 for entry in self.client.query_blobs(prefix=self.prefix + "media/") if entry.pathname.endswith(".json"))
        if uploads >= 25:
            raise ApiError(429, "이 방문자의 데모 파일 저장 한도에 도달했어요.")
        pathname = self.prefix + f"media/{media_id}"
        self.client.put_blob(pathname + ".bin", raw, access="private", content_type=kind, allow_overwrite=False)
        metadata = {"id": media_id, "filename": filename, "content_type": kind, "created_at": now()}
        self.client.put_blob(pathname + ".json", json.dumps(metadata, ensure_ascii=False).encode(),
                             access="private", content_type="application/json", allow_overwrite=False)
