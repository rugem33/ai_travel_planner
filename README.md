# AI Travel Planner Platform

This repository contains the groundwork for an AI-driven travel itinerary planning platform. The stack aligns with the following requirements:

- **Database:** PostgreSQL
- **Backend Server:** Node.js with Express
- **Caching / API management:** Redis (Dockerized)
- **Deployment:** Docker (development and production ready)
- **Flight search:** Amadeus Travel API
- **Hotel search:** Amadeus Hotels API
- **Attractions:** Google Maps Places API
- **Restaurants:** Tabelog API (planned integration)
- **Itinerary generation:** OpenAI API
- **Secrets management:** Environment variables via `.env`

## Project Structure

```
web_tp/
├── README.md
├── docker-compose.yml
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
│       │   └── travel-controller.js
│       ├── routes/
│       │   ├── index.js
│       │   └── travel.js
│       ├── services/
│       │   ├── amadeus/
│       │   │   └── index.js
│       │   ├── google/
│       │   │   └── places.js
│       │   ├── openai/
│       │   │   └── itinerary.js
│       │   └── tabelog/
│       │       └── restaurants.js
│       └── utils/
│           ├── postgres.js
│           └── redis.js
└── frontend/
    └── ... (existing static assets)
```

## Getting Started

1. **Environment variables**

   - Copy `backend/.env.example` to `.env` and set production secrets.
   - Development values are provided in `backend/.env.development` and are automatically loaded when running with Docker Compose.

2. **Dockerized development stack**

   ```bash
   docker compose up --build
   ```

   Services included:

   - `backend`: Node.js Express API with hot reload (`npm run dev`).
   - `postgres`: PostgreSQL database with persisted volume `postgres_data`.
   - `redis`: Redis cache with persisted volume `redis_data`.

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
   | `/api/travel/hotels` | GET | Search hotels via Amadeus |
   | `/api/travel/attractions` | GET | Query nearby attractions via Google Places |
   | `/api/travel/restaurants` | GET | (Planned) Tabelog restaurant search |
   | `/api/travel/itinerary` | POST | Generate an itinerary using OpenAI |

5. **Additional Tasks**

   - Implement persistence logic for storing itineraries to PostgreSQL.
   - Extend controllers with validation and error handling middleware.
   - Integrate authentication for user-specific itineraries.
   - Connect frontend pages to backend endpoints.
   - Add unit/integration tests.

## Notes

- The Amadeus API currently points to the **test** environment; update to production endpoints when ready.
- Tabelog integration is scaffolded and requires API key provisioning.
- Redis is used both for caching Amadeus tokens and can be extended for other caching needs.
- All secrets must be stored in environment variables and **never committed to source control**.
