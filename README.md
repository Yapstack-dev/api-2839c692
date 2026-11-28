# api

A small task tracking service backed by Postgres with a Redis cache. Set `DATABASE_URL` (Postgres) and `REDIS_URL` (Redis). The service listens on `PORT` (default 3000), connects to both in the background (retrying every 2s for up to 2 minutes) and creates the `tasks` table if needed. `/health` returns 503 until both are ready.

Caching: `GET /tasks` is cached in Redis for 10 seconds. `POST /tasks` and `PATCH /tasks/{id}` invalidate the cache. A longer-lived copy of the last tasks list is kept in Redis (24h) and served when Postgres is unreachable or not ready (response header `X-Cache: stale`). If no cached copy exists, data routes return 503. Redis errors never fail a request; the cache is simply skipped.

Task shape: `{ "id": 1, "title": "...", "status": "todo|in_progress|done", "created_at": "ISO timestamp" }`

Start: `npm install && npm start`

## Endpoints

### GET /
Returns service description and endpoint list.

    curl http://localhost:3000/

### GET /health
Returns 200 `{ "ok": true }` when Postgres and Redis are ready, otherwise 503.

    curl http://localhost:3000/health

### GET /tasks
Returns an array of tasks (from cache when fresh, from Postgres otherwise, from the stale cache if Postgres is down).

    curl http://localhost:3000/tasks

### POST /tasks
Body: `{ "title": "string", "status": "todo|in_progress|done" }` (status optional, defaults to todo). Returns 201 with the created task; 400 on invalid input; 503 if the database is not ready.

    curl -X POST http://localhost:3000/tasks -H 'Content-Type: application/json' -d '{"title":"Write docs","status":"todo"}'

### PATCH /tasks/{id}
Body: `{ "status": "todo|in_progress|done" }`. Returns the updated task; 400 on invalid input, 404 if not found, 503 if the database is not ready.

    curl -X PATCH http://localhost:3000/tasks/1 -H 'Content-Type: application/json' -d '{"status":"done"}'
