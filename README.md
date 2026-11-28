# api

A small task tracking service backed by Postgres. Set `DATABASE_URL` to the Postgres connection string. The service listens on `PORT` (default 3000), connects to the database in the background (retrying every 2s for up to 2 minutes) and creates the `tasks` table if needed. Until the database is ready, data routes and `/health` return 503.

Task shape: `{ "id": 1, "title": "...", "status": "todo|in_progress|done", "created_at": "ISO timestamp" }`

Start: `npm install && npm start`

## Endpoints

### GET /
Returns service description and endpoint list.

    curl http://localhost:3000/

### GET /health
Returns 200 `{ "ok": true }` when ready, otherwise 503.

    curl http://localhost:3000/health

### GET /tasks
Returns an array of tasks.

    curl http://localhost:3000/tasks

### POST /tasks
Body: `{ "title": "string", "status": "todo|in_progress|done" }` (status optional, defaults to todo). Returns 201 with the created task; 400 on invalid input.

    curl -X POST http://localhost:3000/tasks -H 'Content-Type: application/json' -d '{"title":"Write docs","status":"todo"}'

### PATCH /tasks/{id}
Body: `{ "status": "todo|in_progress|done" }`. Returns the updated task; 400 on invalid input, 404 if not found.

    curl -X PATCH http://localhost:3000/tasks/1 -H 'Content-Type: application/json' -d '{"status":"done"}'
