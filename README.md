# Schedulr

Schedulr is a Calendly-style scheduling platform with a static frontend and a Node.js/PostgreSQL backend. Hosts can publish bookable event types, guests can reserve time slots, and optional Google Calendar sync can create matching calendar events.

## Repo Overview

- `index.html`: single-file frontend for the booking and host flows
- `backend/`: Express API, PostgreSQL integration, and Google Calendar sync
- `backend/src/schema.sql`: database schema for local setup
- `docs/SUBMISSION.md`: architecture and submission notes

## Running The Project

### Frontend

There is no root `package.json` because the frontend is plain HTML, CSS, and JavaScript.

- Quickest option: open `index.html` directly in a browser
- Local server option: run `npx serve .` from the repo root and open the reported URL

### Backend

1. Go to `backend/`
2. Install dependencies with `npm install`
3. Copy `.env.example` to `.env` and fill in the values you need
4. Create the PostgreSQL database
5. Run `psql -d schedulr -f src/schema.sql`
6. Start the API with `npm start`

The API defaults to port `3001` and exposes a health check at `/health`.

## Environment Variables

The backend expects these variables:

- `DATABASE_URL`
- `JWT_SECRET`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI`
- `FRONTEND_URL`
- `PORT`
- `NODE_ENV`

See `backend/.env.example` for a starter template.
