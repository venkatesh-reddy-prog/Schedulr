# Schedulr — Scheduling Platform Submission
## Problem: Build a Calendly-like scheduling platform in 7 days

---

## 1. Tech Stack & Justification

| Layer        | Technology           | Why                                                                                              |
|--------------|----------------------|--------------------------------------------------------------------------------------------------|
| Frontend     | Vanilla HTML/CSS/JS  | Zero build complexity; instant preview; deployable as single file; no dependency hell            |
| Backend API  | Node.js + Express    | Fast I/O for scheduling queries; huge npm ecosystem; easy Google API integration                 |
| Database     | PostgreSQL           | ACID compliance critical for double-booking prevention; excellent datetime/timezone handling      |
| Auth         | JWT (7d expiry)      | Stateless; mobile-friendly; easy to implement refresh flow                                       |
| Passwords    | BCrypt (cost=12)     | Industry standard; slow enough to resist brute-force attacks                                     |
| Cal Sync     | Google Calendar API  | Most-used calendar; official SDK; supports Meet link generation                                  |
| Time Zones   | Luxon (backend)      | Best-in-class timezone library for Node; immutable DateTime objects                              |
| Deployment   | (recommended) Vercel + Railway | Fast CI/CD; free tier adequate for MVP; PostgreSQL on Railway                    |

---

## 2. Architecture Overview

```
┌─────────────────────────────────────────────────────┐
│                   Client Browser                     │
│  HTML/CSS/JS  ←→  LocalStorage (offline state)      │
└──────────────────────┬──────────────────────────────┘
                       │ HTTPS / REST API
┌──────────────────────▼──────────────────────────────┐
│              Express API Server (Node.js)            │
│                                                      │
│   /api/auth       → JWT auth (register/login)        │
│   /api/users      → profile management               │
│   /api/event-types→ booking page configuration       │
│   /api/appointments→ scheduling + conflict check     │
│   /api/availability→ weekly schedule settings        │
│   /api/analytics  → usage stats                      │
│   /api/public     → public booking (no auth)         │
└───────┬──────────────────┬───────────────────────────┘
        │                  │
┌───────▼────────┐  ┌──────▼──────────────────────────┐
│  PostgreSQL DB │  │  External Services               │
│                │  │  • Google Calendar API (OAuth2)  │
│  users         │  │  • SMTP / SendGrid (email)       │
│  event_types   │  │  • Zoom API (optional)           │
│  appointments  │  └─────────────────────────────────┘
│  availability  │
│  audit_log     │
└────────────────┘
```

---

## 3. Key Features Implemented

### Authentication & Security
- JWT authentication with 7-day expiry + refresh token support
- BCrypt password hashing (cost factor 12)
- Input validation on all endpoints (email regex, password length)
- SQL parameterized queries — no SQL injection possible
- CORS configured to allow only trusted frontend origin

### Scheduling Core
- **Availability Engine**: Users set weekly recurring schedules (Mon-Fri 9-5 by default)
- **Conflict Detection**: Atomic SQL check prevents double-booking race conditions
- **Buffer Time**: Configurable post-meeting buffer (0, 5, 10, 15 minutes)
- **Minimum Notice**: Configurable minimum advance booking window (1hr, 4hr, 1 day, 2 days)
- **Scheduling Window**: How far ahead guests can book (1 week to 2 months)

### Timezone Support
- All timestamps stored as UTC in PostgreSQL (`TIMESTAMPTZ`)
- Luxon used server-side to convert availability windows to UTC for comparison
- Guest booking page shows times in guest's local timezone (detected via browser)
- Guests can manually override timezone in booking UI
- Display conversion handled client-side with `Intl.DateTimeFormat`

### Calendar Integration
- Google Calendar OAuth2 flow (access + refresh tokens stored securely)
- Automatic token refresh using googleapis SDK's event emitter
- Creates calendar events with attendees + Google Meet link generation
- Sends calendar invites to both host and guest
- Stores `google_event_id` for future update/delete operations
- Calendar sync is async (fire-and-forget) — does not block booking response

### Booking Flow (Public)
- Host shares a link: `schedulr.app/u/{slug}`
- Guest selects event type → date → time slot → submits contact details
- 4-step progressive UI with step progress indicator
- Cancellation via unique token in confirmation email

### Event Types
- Multiple event types per user (15-min, 30-min, 60-min etc.)
- Custom name, color, description, location/meeting link
- Individual shareable links per event type

---

## 4. Database Design

### Key Design Decisions
- **UUIDs as primary keys**: Prevents enumeration attacks; safe to expose in URLs
- **Soft deletes via status**: Appointments use `status` field (confirmed/cancelled/completed) rather than hard delete — preserves audit trail
- **Cancellation token**: Separate UUID column allows guests to cancel via email link without authentication
- **`updated_at` trigger**: Automatic timestamp updates via PostgreSQL trigger
- **Composite unique constraint**: `(user_id, day_of_week)` on availability prevents duplicate day entries

### Schema Highlights
```sql
-- Prevents race-condition double booking:
SELECT id FROM appointments
WHERE user_id=$1 AND status != 'cancelled'
  AND scheduled_start < $end AND scheduled_end > $start
-- (atomic — runs in same transaction as INSERT)

-- All times stored as UTC:
scheduled_start TIMESTAMPTZ NOT NULL
```

---

## 5. Assumptions Made

1. **Google account not mandatory**: Users can register with email/password. Google Calendar is an optional integration.
2. **Single-host booking**: Each booking link belongs to one host. Team/round-robin scheduling is out of scope for this MVP.
3. **30-minute slot increments**: Time slots are generated in 30-minute intervals regardless of event duration (common Calendly behavior).
4. **Weekday-only default availability**: Seeded with Mon-Fri 9am-5pm. Users can enable weekends manually.
5. **No payment processing**: Out of scope for this MVP (future enhancement).
6. **Email notifications**: Architecture includes hooks for email (SendGrid/SMTP) but not implemented in this submission — UI shows success messages instead.
7. **Guest doesn't need account**: The public booking flow requires no registration, following Calendly's model.
8. **Timezone from browser**: Guest's timezone is auto-detected via `Intl.DateTimeFormat().resolvedOptions().timeZone`.

---

## 6. Challenges & Solutions

| Challenge | Solution |
|-----------|----------|
| Double-booking race condition | Atomic conflict check in same DB transaction before INSERT |
| Timezone confusion for guests | Store UTC, display in local timezone; let guests override |
| Calendar sync failures blocking UX | Async/fire-and-forget sync — booking succeeds even if Google API is down |
| Token refresh without logout | googleapis SDK auto-refreshes and stores new token via event emitter |
| Slug uniqueness | Auto-increment suffix (`alex-chen-2`) if base slug taken |

---

## 7. Security Considerations

- **No raw SQL**: All queries use parameterized placeholders (`$1`, `$2`)
- **BCrypt cost factor 12**: ~200ms hash time — adequate against brute force
- **JWT expiry**: 7-day tokens reduce risk vs. long-lived sessions; refresh flow implemented
- **Input sanitization**: Email regex, length checks, field presence checks on all inputs
- **CORS**: Restricted to configured frontend origin only
- **Rate limiting**: (Recommended addition) `express-rate-limit` on auth endpoints
- **Helmet.js**: (Recommended addition) HTTP security headers
- **Cancellation tokens**: UUID-based, not guessable, one-time use semantics

---

## 8. Tools & AI Usage

| Tool | Usage |
|------|-------|
| **ChatGPT / Claude** | Used for initial architecture brainstorming, timezone handling approach, and code review of the conflict detection logic |
| **Google Calendar API Docs** | Referenced for OAuth2 flow, event schema, and conference data (Meet link) generation |
| **Luxon docs** | DateTime arithmetic and timezone conversion patterns |
| **pptxgenjs** | Slide deck generation for this presentation |
| **PostgreSQL docs** | TIMESTAMPTZ behavior, UUID extension, trigger syntax |

---

## 9. Future Enhancements (Roadmap)

1. **Zoom/Google Meet auto-link generation** per booking
2. **Email notifications** (confirmation, reminder 24h before, cancellation)
3. **AI-based scheduling** — suggest optimal meeting times based on past patterns
4. **Payment integration** — Stripe for paid consultations
5. **Outlook Calendar sync** — Microsoft OAuth + Graph API
6. **Team scheduling** — round-robin, collective availability
7. **Webhook support** — notify third-party apps on booking events
8. **Mobile app** — React Native wrapper
9. **Custom domain** — `meetings.yourcompany.com`
10. **Analytics enhancement** — busiest hours heatmap, no-show tracking

---

## 10. Setup Instructions

```bash
# 1. Clone and install
git clone https://github.com/yourname/schedulr
cd schedulr/backend && npm install

# 2. Configure environment
cp .env.example .env
# Fill in: DATABASE_URL, JWT_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET

# 3. Initialize database
psql -U postgres -c "CREATE DATABASE schedulr"
psql -d schedulr -f src/schema.sql

# 4. Start backend
node src/server.js   # or: npm run dev (with nodemon)

# 5. Open frontend
# Simply open frontend/index.html in browser
# OR serve via: npx serve frontend/
```

---

## Submission By
Scheduling Platform Project | Web-Based Calendly Clone
Built within 7-day constraint with production-grade architecture considerations.
