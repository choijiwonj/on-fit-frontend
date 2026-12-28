# Python 데모 API

Python 3.10 이상, 표준 라이브러리만 사용합니다. 별도 pip 설치가 필요 없습니다.

```sh
python -m backend
```

기본 주소는 http://127.0.0.1:8000 입니다. 프론트엔드도 같은 서버에서 제공합니다.

Vercel 공개 데모는 `api/index.py`에서 동일한 Python API를 실행합니다. 로컬 SQLite 대신 연결된 **비공개 Vercel Blob**에 방문자별 변경 불가능한 버전 스냅샷과 파일을 저장합니다. 임시 함수 디스크에는 데이터를 저장하지 않습니다. 방문자 쿠키는 HttpOnly/SameSite/Secure이며, 방문자마다 회원·식단·성장 기록이 분리됩니다. 로그인 시스템을 대신하는 기능은 아니므로 실제 개인정보는 입력하지 마세요.

배포판은 파일당 3MB, 방문자당 파일 25개·변경 버전 500개로 데모 한도를 둡니다. 과거 스냅샷은 그대로 보관하며, 새 버전 객체를 덮어쓰기 없이 생성해 동시 수정 충돌을 감지합니다. SDK 목록 API에서 방문자 접두사 아래 최신 버전을 찾는 소규모 데모용 구현입니다. 트래픽이 커지면 관계형 DB와 파일 수명 주기 정책으로 전환하세요.

```sh
python -m backend --port 8001 --database .data/other-demo.sqlite3
python -m unittest backend.test_api -v
python -m unittest backend.test_cloud -v
```

한 개의 공유 데모 워크스페이스입니다. 회원/코치/관장 전환은 데모 UI이며 로그인·권한 검사가 아닙니다. 실제 회원 개인정보를 넣거나 외부에 공개하는 용도가 아닙니다. 기본으로 로컬 루프백 주소에만 바인딩합니다. 실제 AI, 이메일, 결제, 예약 변경은 구현하지 않습니다.

## API

요청과 응답은 JSON입니다. 변경 응답에는 `state`, `version`, `growth`를 반환합니다. `If-Match: <version>` 헤더를 전달하면 다른 화면에서 데이터가 바뀌었을 때 `409`로 알려 줍니다. 프론트엔드는 변경 요청을 순서대로 보내고 이 버전을 사용합니다.

| 메서드 | 경로 | 요청/동작 |
| --- | --- | --- |
| GET | `/api/health` | 서버 상태 |
| GET | `/api/state` | 공유 데모 상태와 버전 |
| GET | `/api/members?status=pending` | 회원 목록, 선택적 상태 필터 |
| GET | `/api/members/{id}` | 회원 상세 |
| POST | `/api/surveys` | 설문 응답 + `consent: true`, 서버에서 회원 ID 발급 |
| POST | `/api/members/{id}/register` | `plan`, `duration`, `startDate`, `trainer`, 선택적 `locker`, `clothing`, `memo` |
| GET/PATCH | `/api/survey-template` | `title`, `fields` 설문 양식 조회/수정 |
| PUT | `/api/exercises/{0~2}` | `completed: true/false`, XP 및 해금 반영 |
| GET | `/api/character` | 성장, 착용 운동복, 운동복별 해금 상태 |
| PUT | `/api/character/outfit` | `outfit: "lime"/"blue"`, 서버에서 잠금 검사 |
| PATCH | `/api/coach-memo` | `memo` 코치 관리 메모 |
| GET | `/api/feedback` | 전달본과 작성 중 초안 |
| PATCH | `/api/feedback` | `title`, `feedback` 초안 저장, 기존 전달본 유지 |
| POST | `/api/feedback/publish` | `title`, `feedback`, `reviewed: true` 검토 후 전달 |
| POST | `/api/media` | 원본 파일을 요청 본문으로 업로드, `X-Filename`은 URL 인코딩 파일명 |
| GET | `/api/media/{id}` | 저장 파일, 영상은 단일 byte Range 지원 |
| GET/POST | `/api/meals` | 식단 목록 / `mediaId`, `memo` 식단 사진 연결 |
| GET/POST | `/api/videos` | 수업 영상 목록 / `mediaIds` 영상 연결 |

식단 사진 업로드 예시:

```sh
curl -X POST http://127.0.0.1:8000/api/media -H "Content-Type: image/png" -H "X-Filename: lunch.png" --data-binary @lunch.png
```

반환된 `media.id`로 `POST /api/meals`를 호출합니다. 사진은 PNG/JPEG/GIF/WebP 최대 10MB, 영상은 MP4/WebM 최대 50MB입니다. 확장자 대신 파일 헤더를 확인하며 정밀 디코딩·악성 파일 검사·영상 분석은 하지 않습니다. 영상은 한 번에 10개까지 연결합니다.

## 저장과 데모 규칙

- `.data/onfit.sqlite3`에 상태와 업로드 파일을 저장합니다. 이 파일과 임시 DB는 Git에서 제외합니다.
- `demo_state`는 공유 데모의 JSON 상태와 버전을 보관하고, `media`는 파일 메타데이터와 바이너리를 보관합니다. 상태 변경은 SQLite 트랜잭션으로 처리합니다.
- `seed.json`은 최초 실행용 더미 데이터입니다. 기존 DB가 있으면 더미 데이터를 덮어쓰지 않습니다.
- 운동 완료는 토글 상태를 저장하며 같은 완료 요청을 반복해도 XP가 중복 적립되지 않습니다. 운동 1개 10 XP, 50 XP마다 레벨 상승, 스카이 블루는 Lv. 2에 해금됩니다. 최고 달성 레벨을 저장하므로 완료 취소 후에도 운동복을 유지합니다.
- 상태 API에는 초안도 포함됩니다. 실제 서비스에서는 인증과 역할별 응답/접근 제어를 추가해야 합니다. 현재는 신뢰하는 사용자가 로컬에서 확인하는 단일 공유 데모입니다.
- 앱 파일만 정적으로 제공하며 DB·Git 설정·백엔드 소스는 HTTP로 제공하지 않습니다.
