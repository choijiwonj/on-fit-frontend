import concurrent.futures
import http.client
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from types import SimpleNamespace
from unittest.mock import patch

from api.index import handler
from backend.app import ApiError, apply_operation
from backend.blob_store import BlobStore, UPLOAD_LIMIT


class Conflict(Exception):
    status_code = 409
    code = "blob_already_exists"


class FakeBlob:
    def __init__(self):
        self.data = {}
        self.lock = threading.Lock()

    def query_blobs(self, prefix):
        with self.lock:
            return [SimpleNamespace(pathname=key) for key in self.data if key.startswith(prefix)]

    def get_blob(self, pathname, **kwargs):
        with self.lock:
            if pathname not in self.data:
                raise FileNotFoundError(pathname)
            return SimpleNamespace(body=self.data[pathname])

    def put_blob(self, pathname, body, **kwargs):
        with self.lock:
            if pathname in self.data and not kwargs.get("allow_overwrite"):
                raise Conflict()
            self.data[pathname] = body


class BlobStoreTests(unittest.TestCase):
    def setUp(self):
        self.blob = FakeBlob()
        self.store = BlobStore("a" * 32, self.blob)

    def test_immutable_snapshots_and_restart_persistence(self):
        self.assertEqual(self.store.read()["version"], 0)
        def update(state, lookup):
            state["coachMemo"] = "방문자의 메모"
        self.store.mutate(update, expected=0)
        restored = BlobStore("a" * 32, self.blob).read()
        self.assertEqual(restored["state"]["coachMemo"], "방문자의 메모")
        self.assertEqual(restored["version"], 1)
        self.store.mutate(update, expected=1)
        self.assertEqual(len(self.blob.query_blobs(self.store.prefix + "state/")), 2)

    def test_visitors_and_media_are_isolated(self):
        other = BlobStore("b" * 32, self.blob)
        media_id = "12345678-1234-1234-1234-123456789012"
        self.store.put_media(media_id, "meal.png", "image/png", b"image")
        self.assertEqual(self.store.get_media(media_id)["data"], b"image")
        self.assertIsNone(other.get_media(media_id))
        self.store.mutate(lambda state, lookup: state.update(coachMemo="private demo memo"))
        self.assertNotEqual(other.read()["state"]["coachMemo"], "private demo memo")

    def test_exercise_domain_logic_and_stale_requests(self):
        result = self.store.mutate(lambda s, db: apply_operation(s, db, "PUT", "/api/exercises/2", {"completed": True}), 0)
        self.assertEqual(result["growth"]["xp"], 50)
        self.assertEqual(result["reward"]["unlocked"][0]["id"], "blue")
        with self.assertRaises(ApiError) as stale:
            self.store.mutate(lambda s, db: None, 0)
        self.assertEqual(stale.exception.status, 409)

    def test_concurrent_snapshot_creation_cannot_overwrite(self):
        barrier = threading.Barrier(2)
        def update(_):
            def operation(state, db):
                barrier.wait(timeout=5)
                state["coachMemo"] = "concurrent"
            try:
                self.store.mutate(operation, 0)
                return 200
            except ApiError as error:
                return error.status
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(update, range(2))), [200, 409])
        self.assertEqual(self.store.read()["version"], 1)

    def test_cloud_file_limit(self):
        with self.assertRaises(ApiError) as large:
            self.store.put_media("12345678-1234-1234-1234-123456789012", "big.mp4", "video/mp4", b"x" * (UPLOAD_LIMIT + 1))
        self.assertEqual(large.exception.status, 413)


class CloudHandlerTests(unittest.TestCase):
    def setUp(self):
        self.blob = FakeBlob()
        self.patch_store = patch("api.index.BlobStore", side_effect=lambda workspace: BlobStore(workspace, self.blob))
        self.patch_env = patch.dict("os.environ", {"BLOB_STORE_ID": "test-store"})
        self.patch_store.start()
        self.patch_env.start()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.patch_store.stop()
        self.patch_env.stop()

    def call(self, method, route, data=None, cookie=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port)
        headers = {"Content-Type": "application/json"}
        if cookie:
            headers["Cookie"] = cookie
        conn.request(method, route, json.dumps(data) if data is not None else None, headers)
        response = conn.getresponse()
        status, body, set_cookie = response.status, json.loads(response.read()), response.getheader("Set-Cookie")
        conn.close()
        return status, body, set_cookie

    def test_rewrite_cookie_and_persistence(self):
        status, body, cookie = self.call("GET", "/api/index?__onfit_path=state")
        self.assertEqual(status, 200)
        self.assertIn("HttpOnly", cookie)
        self.assertTrue(body["config"]["publicDemo"])
        cookie = cookie.split(";", 1)[0]
        status, updated, _ = self.call("PUT", "/api/index?__onfit_path=exercises%2F2", {"completed": True}, cookie)
        self.assertEqual(status, 200)
        self.assertEqual(updated["growth"]["level"], 2)
        self.assertEqual(self.call("GET", "/api/state", cookie=cookie)[1]["growth"]["xp"], 50)
        self.assertEqual(self.call("GET", "/api/state")[1]["growth"]["xp"], 40)
        self.assertEqual(self.call("PUT", "/api/exercises/2", {"completed": True})[0], 401)


if __name__ == "__main__":
    unittest.main()
