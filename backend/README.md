# Backend Setup

This folder contains the Express API for Schedulr.

## Prerequisites

- Node.js
- PostgreSQL

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create your environment file:

```bash
cp .env.example .env
```

PowerShell alternative:

```powershell
Copy-Item .env.example .env
```

3. Create the database and load the schema:

```bash
psql -U postgres -c "CREATE DATABASE schedulr"
psql -d schedulr -f src/schema.sql
```

4. Start the server:

```bash
npm start
```

The API runs on `http://localhost:3001` by default.

## Important Files

- `src/server.js`: app bootstrap and middleware
- `src/routes/`: auth, booking, event type, public, and settings routes
- `src/services/calendarService.js`: Google Calendar integration
- `src/schema.sql`: PostgreSQL schema
- `.env.example`: required environment variables
