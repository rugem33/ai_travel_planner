# AI Travel Planner Platform

[![CI](https://github.com/rugem33/web_tp/actions/workflows/ci.yml/badge.svg)](https://github.com/rugem33/web_tp/actions/workflows/ci.yml)

This repository contains the groundwork for an AI-driven travel itinerary planning platform. The stack aligns with the following requirements:

- **Database:** PostgreSQL
- **Backend Server:** Node.js with Express
- **Caching / API management:** Redis (Dockerized)
- **Deployment:** Docker (development and production ready)
- **Flight search:** Amadeus Travel API
- **Hotel search:** Google Places API (Amadeus는 공항 좌표 조회에만 사용)
- **Attractions:** Google Maps Places API
- **Restaurants:** Google Maps Places API
- **Itinerary generation:** Google Gemini API
- **Secrets management:** Environment variables via `.env`

> **Note:** Attractions, restaurants, and hotel discovery share the same `GOOGLE_MAPS_API_KEY` configuration.

## Project Structure

```mermaid
flowchart LR
    subgraph Client["브라우저/정적 프런트엔드 (frontend/)"]
        HTML["HTML 페이지 (index, flights, hotels 등)"]
        JS["스크립트 (script.js, auth.js 등)"]
    end

    subgraph Backend["Express API 서버 (backend/src)"]
        App["app.js - CORS/쿠키/바디 파서 - 정적 파일 서빙 - /api 라우팅"]
        Routes["routes/index.js\ntravel / forex / auth / itinerary"]
        Controllers["controllers/ (여행/환율/인증/일정)"]
    end

    subgraph Services["외부 서비스/내부 자원"]
        Amadeus["Amadeus 항공 API"]
        Google["Google Places API (호텔/관광지/음식점)"]
        Gemini["Google Gemini API (일정 생성)"]
        Postgres["PostgreSQL (사용자/일정 DB)"]
        Redis["Redis (토큰/일정 캐시)"]
    end

    Client -->|"정적 자산 요청 HTML/CSS/JS"| App
    Client -->|"AJAX 요청 /api/*"| Routes
    Routes --> Controllers
    Controllers -->|데이터/토큰 조회| Redis
    Controllers -->|영속 데이터| Postgres
    Controllers -->|항공/숙소/관광지/음식점| Amadeus & Google
    Controllers -->|AI 일정 생성| Gemini
```


```
web_tp/
├── README.md
├── docker-compose.yml
├── backups/
├── backend/
│   ├── Dockerfile
│   ├── package.json
│   ├── .env.example
│   ├── .env.development
│   └── src/
│       ├── app.js
│       ├── server.js
│       ├── config/
│       │   └── env.js
│       ├── controllers/
│       │   ├── forex-controller.js
│       │   └── travel-controller.js
│       ├── routes/
│       │   ├── index.js
│       │   └── travel.js
│       ├── services/
│       │   ├── amadeus/
│       │   │   └── index.js
│       │   ├── forex/
│       │   │   └── index.js
│       │   └── google/
│       │       ├── places.js
│       │       └── itinerary.js
│       └── utils/
│           ├── postgres.js
│           └── redis.js
└── frontend/
    ├── index.html
    ├── flights.html
    ├── hotels.html
    ├── attractions.html
    ├── restaurants.html
    ├── itinerary-create.html
    ├── itinerary-output.html
    ├── share.html
    ├── mypage.html
    ├── login.html
    ├── signup.html
    ├── styles.css
    └── script.js
```


## Windows line endings

Windows users who previously cloned this repository should re-clone or run `git reset --hard` after pulling these changes so that shell scripts pick up the enforced LF line endings from `.gitattributes`.

## Getting Started

1. **Environment variables**

   - Copy `backend/.env.example` to `.env` and set production secrets.
   - Provide a value for `GOOGLE_MAPS_API_KEY`; the same key powers attraction, restaurant, and hotel searches.
   - For Docker Compose, copy `backend/.env.example` to `backend/.env.development` and fill in your own keys (this file is git-ignored).

2. **Dockerized development stack**

   ```bash
   docker compose up --build
   ```

   Services included:

   - `backend`: Node.js Express API with hot reload (`npm run dev`). The container now waits for PostgreSQL to report as ready via `backend/scripts/wait-for-postgres.sh` before starting the dev server (tune with `POSTGRES_WAIT_TIMEOUT` / `POSTGRES_WAIT_INTERVAL`).
   - `postgres`: PostgreSQL database with persisted volume `postgres_data`.
   - `redis`: Redis cache with persisted volume `redis_data`.

   Once the containers are healthy you can open the static frontend that is served by Express:

   - `http://localhost:4000/` renders `frontend/index.html`.
   - Other pages are available through their filenames, for example `http://localhost:4000/login.html` or `http://localhost:4000/itinerary-create.html`.

   All asset requests (JavaScript, CSS, images) are automatically routed through the backend container, so no separate static web server is required during development.


3. **Manual backend setup (optional)**

   ```bash
   cd backend
   npm install
   cp .env.example .env
   npm run dev
   ```

4. **API Endpoints**

   | Endpoint | Method | Description |
   | --- | --- | --- |
   | `/health` | GET | Service health check |
   | `/api/travel/flights` | GET | Search flights via Amadeus |
| `/api/travel/hotels` | GET | Search hotels via Google Places (lodging) |
   | `/api/travel/attractions` | GET | Query nearby attractions via Google Places |
   | `/api/travel/restaurants` | GET | Query nearby restaurants via Google Places |
   | `/api/travel/itinerary` | POST | Generate an itinerary using OpenAI |

5. **Additional Tasks**

   - Implement persistence logic for storing itineraries to PostgreSQL.
   - Extend controllers with validation and error handling middleware.
   - Integrate authentication for user-specific itineraries.
   - Connect frontend pages to backend endpoints.
   - Add unit/integration tests.

## 실행 및 개발 환경 셋업 요약

> **목표:** 새로운 개발자가 빠르게 환경을 준비하고 서비스를 실행할 수 있도록 필요한 프로그램과 명령어를 정리했습니다.

### 필수 프로그램

- **Docker 20+ / Docker Desktop**: 애플리케이션, PostgreSQL, Redis를 한 번에 실행하기 위해 사용합니다.
- **Docker Compose v2**: `docker compose` 명령으로 멀티 컨테이너를 오케스트레이션합니다.
- **Node.js 20.x & npm 10+**: 로컬에서 백엔드를 직접 실행하거나 린트 스크립트를 돌릴 때 필요합니다.
- (선택) **psql, redis-cli**: 데이터베이스 및 캐시 상태를 점검하거나 초기화를 수행할 때 사용합니다.

### 환경 변수 준비

```bash
cp backend/.env.example backend/.env
# `GOOGLE_MAPS_API_KEY`를 포함해 필요한 값을 backend/.env에 채워 넣습니다. (숙소/관광지/음식점 검색 모두 동일 키 사용)
```

### Docker 기반 실행

```bash
# 최초 실행 또는 이미지/의존성 변경 시
docker compose up --build
docker compose up -d --build

# 컨테이너 중지
docker compose down

# 데이터 볼륨까지 초기화해야 할 때
docker compose down -v

# 도커 기반으로 docker compose up --build 후 localhost:4000/index.html로 접속하여 테스트
```

### 로컬(Node) 기반 실행

```bash
cd backend
npm install
npm run dev   # 개발용 (nodemon)
npm start     # 운영 모드 시뮬레이션
npm run lint  # 코드 스타일 검사
```

### 유용한 점검 명령어

```bash
# PostgreSQL 접속 (Docker 사용 시)
docker compose exec postgres psql -U postgres

# Redis CLI 접속
docker compose exec redis redis-cli

# 백엔드 컨테이너 로그 확인
docker compose logs -f backend
```

### db 및 redis 데이터 복원
```bash
# db :
# 1. 기존 데이터 초기화 (주의: 현재 DB 데이터가 모두 삭제됩니다)
docker compose exec -T postgres psql -U travel_user -d travel_db -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"

# 2. 백업 파일로 복구
Get-Content "backups/postgres_backup_20251212_054145.sql" | docker compose exec -T postgres psql -U travel_user -d travel_db


# redis:
# 1. Redis 서비스 중지
docker compose stop redis

# 2. 백업 파일을 컨테이너 내부로 복사 (덮어쓰기)
# 주의: 컨테이너 이름(web_tp-redis-1)은 'docker compose ps'로 확인된 이름입니다.
docker compose cp "backups/redis_backup_20251212_054145.rdb" web_tp-redis-1:/data/dump.rdb

# 3. Redis 서비스 재시작
docker compose start redis
```
## Notes

- The Amadeus API currently points to the **test** environment; update to production endpoints when ready.
- Hotel discovery now relies on Google Places (lodging), while Amadeus is still used for flight search and airport coordinate resolution.
- Google Places integration powers attractions, restaurant searches, and hotel lookup.
- Redis is used both for caching Amadeus tokens and can be extended for other caching needs.
- All secrets must be stored in environment variables and **never committed to source control**.
 - Set `DEBUG_AMADEUS=1` to log detailed Amadeus API errors (status and body excerpt) for troubleshooting.
