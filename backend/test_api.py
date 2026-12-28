import concurrent.futures
import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path

from backend.app import ROOT, Handler, Store, create_server


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.database = Path(self.temp.name) / "demo.sqlite3"
        self.server = create_server(self.database, port=0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def call(self, method, path, data=None, headers=None, raw=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        headers = dict(headers or {})
        if data is not None:
            raw = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
        connection.request(method, path, body=raw, headers=headers)
        response = connection.getresponse()
        status, kind, body = response.status, response.getheader("Content-Type", ""), response.read()
        connection.close()
        return status, json.loads(body) if "application/json" in kind else body

    def test_health_seed_and_database_persistence(self):
        self.assertEqual(self.call("GET", "/api/health")[0], 200)
        status, data = self.call("GET", "/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(data["growth"]["xp"], 40)
        self.assertEqual(len(data["state"]["members"]), 7)
        self.call("PATCH", "/api/coach-memo", {"memo": "서버에 저장한 메모"})
        self.assertEqual(Store(self.database).read()["state"]["coachMemo"], "서버에 저장한 메모")

    def test_survey_registration_and_validation(self):
        survey = dict(name="테스트회원", age="29", phone="010-0000-0000", goal="체력 개선", consent=True)
        self.assertEqual(self.call("POST", "/api/surveys", {**survey, "consent": False})[0], 422)
        self.assertEqual(self.call("POST", "/api/surveys", {**survey, "age": "-1"})[0], 422)
        status, result = self.call("POST", "/api/surveys", {**survey, "id": "injected", "status": "active"})
        self.assertEqual(status, 201)
        member = result["member"]
        self.assertNotEqual(member["id"], "injected")
        self.assertEqual(member["status"], "pending")
        plan = dict(plan="PT 20회", duration="3개월", startDate="2026-12-21", trainer="박지훈")
        status, result = self.call("POST", f"/api/members/{member['id']}/register", plan)
        self.assertEqual(status, 200)
        self.assertEqual(result["member"]["status"], "active")
        self.assertEqual(self.call("GET", f"/api/members/{member['id']}")[1]["member"]["plan"], "PT 20회")

    def test_template_updates_validate_and_apply_to_surveys(self):
        template = self.call("GET", "/api/survey-template")[1]["template"]
        template["title"] = "수정한 설문"
        template["fields"].append(dict(key="custom_test", label="추가 질문", group=2, required=True))
        self.assertEqual(self.call("PATCH", "/api/survey-template", template)[0], 200)
        data = dict(name="테스트", age="28", phone="010-0000-0000", goal="근력", consent=True)
        self.assertEqual(self.call("POST", "/api/surveys", data)[0], 422)
        self.assertEqual(self.call("POST", "/api/surveys", {**data, "custom_test": "응답"})[0], 201)
        self.assertEqual(self.call("PATCH", "/api/survey-template", {**template, "fields": []})[0], 422)

    def test_exercise_xp_unlock_idempotency_and_undo(self):
        self.assertEqual(self.call("PUT", "/api/character/outfit", {"outfit": "blue"})[0], 403)
        self.assertEqual(self.call("PUT", "/api/exercises/2", {"completed": "yes"})[0], 422)
        status, result = self.call("PUT", "/api/exercises/2", {"completed": True, "growthBaseXp": 99999})
        self.assertEqual(status, 200)
        self.assertEqual(result["growth"]["xp"], 50)
        self.assertEqual(result["reward"]["unlocked"][0]["id"], "blue")
        duplicate = self.call("PUT", "/api/exercises/2", {"completed": True})[1]
        self.assertEqual(duplicate["growth"]["xp"], 50)
        self.assertIsNone(duplicate["reward"])
        self.assertEqual(self.call("PUT", "/api/character/outfit", {"outfit": "blue"})[0], 200)
        self.call("PUT", "/api/exercises/2", {"completed": False})
        restored = Store(self.database).read()["state"]
        self.assertEqual(restored["highestCharacterLevel"], 2)
        self.assertEqual(restored["outfit"], "blue")

    def test_concurrent_writes_reject_stale_version(self):
        version = self.call("GET", "/api/state")[1]["version"]
        def update(_):
            return self.call("PUT", "/api/exercises/2", {"completed": True}, {"If-Match": str(version)})[0]
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
            statuses = sorted(executor.map(update, range(2)))
        self.assertEqual(statuses, [200, 409])
        self.assertEqual(self.call("GET", "/api/state")[1]["growth"]["xp"], 50)

    def test_feedback_draft_requires_review_and_preserves_publication(self):
        published = self.call("GET", "/api/feedback")[1]["published"]
        draft = {"title": "수정한 스쿼트", "feedback": "검토 전 초안"}
        self.assertEqual(self.call("PATCH", "/api/feedback", draft)[0], 200)
        self.assertEqual(self.call("GET", "/api/feedback")[1]["published"], published)
        self.assertEqual(self.call("POST", "/api/feedback/publish", {**draft, "reviewed": False})[0], 422)
        self.assertEqual(self.call("POST", "/api/feedback/publish", {**draft, "reviewed": True})[0], 200)
        self.assertEqual(self.call("GET", "/api/feedback")[1]["published"]["text"], "검토 전 초안")

    def test_media_upload_meal_retrieval_and_video_ranges(self):
        png = (ROOT / "assets/characters/lime.png").read_bytes()
        status, result = self.call("POST", "/api/media", raw=png, headers={"Content-Type": "image/png", "X-Filename": "meal.png"})
        self.assertEqual(status, 201)
        media = result["media"]
        self.assertEqual(self.call("GET", media["url"])[1], png)
        self.assertEqual(self.call("POST", "/api/meals", {"mediaId": media["id"], "memo": "점심"})[0], 201)
        self.assertEqual(self.call("GET", "/api/meals")[1]["meals"][0]["photoUrl"], media["url"])
        self.assertEqual(self.call("POST", "/api/videos", {"mediaIds": [media["id"]]})[0], 422)
        raw_video = b"\x00\x00\x00\x18ftypisom" + b"\0" * 30
        video = self.call("POST", "/api/media", raw=raw_video, headers={"X-Filename": "workout.mp4"})[1]["media"]
        self.assertEqual(self.call("POST", "/api/videos", {"mediaIds": [video["id"]]})[0], 201)
        status, body = self.call("GET", video["url"], headers={"Range": "bytes=0-11"})
        self.assertEqual(status, 206)
        self.assertEqual(body, raw_video[:12])
        self.assertEqual(self.call("POST", "/api/media", raw=b"<svg></svg>", headers={"X-Filename": "fake.png"})[0], 415)

    def test_malformed_requests_and_private_files(self):
        self.assertEqual(self.call("POST", "/api/surveys", raw=b"{bad", headers={"Content-Type": "application/json"})[0], 400)
        self.assertEqual(self.call("POST", "/api/surveys", data={"name": "x"}, headers={"Origin": "https://example.com"})[0], 403)
        self.assertEqual(self.call("GET", "/api/state", headers={"Host": "example.com"})[0], 403)
        for path in ("/.git/config", "/backend/app.py", "/.data/onfit.sqlite3", "/src/../../README.md"):
            self.assertEqual(self.call("GET", path)[0], 404, path)
        self.assertEqual(self.call("GET", "/")[0], 200)
        self.assertEqual(self.call("GET", "/src/api.js")[0], 200)


if __name__ == "__main__":
    unittest.main()
