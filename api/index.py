"""Vercel Python entrypoint. No local database is used in a deployment."""
import os
import uuid
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, urlencode, urlsplit

from backend.app import Handler
from backend.blob_store import BlobStore, UPLOAD_LIMIT


class handler(Handler):
    public_demo = True
    media_limit = UPLOAD_LIMIT

    def send_headers(self, status, kind, length, extra=None):
        extra = dict(extra or {})
        if getattr(self, "new_workspace", None) and status < 400:
            secure = "" if urlsplit("http://" + self.headers.get("Host", "")).hostname in {"localhost", "127.0.0.1"} else "; Secure"
            extra["Set-Cookie"] = f"onfit_demo={self.new_workspace}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=604800{secure}"
        super().send_headers(status, kind, length, extra)

    def dispatch(self, method):
        parts = urlsplit(self.path)
        query = parse_qs(parts.query)
        if "__onfit_path" in query:
            route = query.pop("__onfit_path")[-1]
            self.path = "/api/" + route + ("?" + urlencode(query, doseq=True) if query else "")
        path = urlsplit(self.path).path
        host = self.headers.get("Host", "")
        if not self.allowed_host(host):
            return self.json_response(403, {"error": "허용되지 않은 호스트예요."})
        origin = self.headers.get("Origin")
        if origin and urlsplit(origin).netloc != host:
            return self.json_response(403, {"error": "허용되지 않은 요청 출처예요."})
        configured = bool(os.environ.get("BLOB_STORE_ID") or os.environ.get("BLOB_READ_WRITE_TOKEN"))
        if path == "/api/health" and method == "GET":
            return self.json_response(200 if configured else 503, {"status": "ok" if configured else "storage-not-connected", "mode": "visitor-isolated-demo", "storage": "vercel-private-blob", "uploadMaxBytes": UPLOAD_LIMIT})
        if not configured:
            return self.json_response(503, {"error": "배포용 저장소 연결이 필요해요."})
        try:
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            workspace = cookies["onfit_demo"].value if "onfit_demo" in cookies else ""
            if len(workspace) != 32 or uuid.UUID(workspace).hex != workspace:
                workspace = ""
        except (ValueError, TypeError):
            workspace = ""
        if not workspace:
            if path != "/api/state" or method != "GET":
                return self.json_response(401, {"error": "데모 화면을 먼저 열어 주세요."})
            workspace = self.new_workspace = uuid.uuid4().hex
        self._store = BlobStore(workspace)
        return super().dispatch(method)
