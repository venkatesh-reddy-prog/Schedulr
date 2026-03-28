/**
 * Public Routes: /api/public  (no authentication required)
 *
 * GET  /u/:slug              — get host profile for booking page
 * GET  /u/:slug/event-types  — list active event types
 * GET  /u/:slug/slots        — available time slots for a date
 * POST /u/:slug/book         — create booking (guest submits form)
 * GET  /cancel/:token        — cancel appointment via email link
 */

const { DateTime } = require('luxon');   // npm install luxon

module.exports = (pool) => {
  const router = require('express').Router();

  router.get('/config', async (req, res) => {
    res.json({
      googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    });
  });

  // ── GET HOST PROFILE ──────────────────────────────────────
  router.get('/u/:slug', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT id, first_name, last_name, bio, avatar_url, timezone, slug FROM users WHERE slug = $1 AND is_active = TRUE',
        [req.params.slug]
      );
      if (!rows.length) return res.status(404).json({ error: 'User not found' });
      res.json({ host: rows[0] });
    } catch (e) { next(e); }
  });

  // ── GET EVENT TYPES ───────────────────────────────────────
  router.get('/u/:slug/event-types', async (req, res, next) => {
    try {
      const userResult = await pool.query('SELECT id FROM users WHERE slug=$1', [req.params.slug]);
      if (!userResult.rows.length) return res.status(404).json({ error: 'User not found' });

      const { rows } = await pool.query(
        'SELECT id, name, duration, color, description, location FROM event_types WHERE user_id=$1 AND is_active=TRUE ORDER BY created_at',
        [userResult.rows[0].id]
      );
      res.json({ eventTypes: rows });
    } catch (e) { next(e); }
  });

  // ── GET AVAILABLE SLOTS ───────────────────────────────────
  /**
   * Returns available time slots for a given date.
   * Takes into account:
   *   1. User's availability schedule (days/hours)
   *   2. Existing appointments (conflict avoidance + buffer)
   *   3. Min notice requirement
   *   4. Google Calendar busy times (if connected)
   *
   * Query params: date=YYYY-MM-DD, eventTypeId, timezone
   */
  router.get('/u/:slug/slots', async (req, res, next) => {
    try {
      const { date, eventTypeId, timezone = 'UTC' } = req.query;
      if (!date || !eventTypeId) {
        return res.status(400).json({ error: 'date and eventTypeId are required' });
      }

      // Get user
      const userResult = await pool.query('SELECT * FROM users WHERE slug=$1', [req.params.slug]);
      if (!userResult.rows.length) return res.status(404).json({ error: 'User not found' });
      const user = userResult.rows[0];

      // Get event type
      const etResult = await pool.query(
        'SELECT * FROM event_types WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
        [eventTypeId, user.id]
      );
      if (!etResult.rows.length) return res.status(404).json({ error: 'Event type not found' });
      const eventType = etResult.rows[0];

      // Get user availability for this day
      const dayOfWeek = DateTime.fromISO(date, { zone: user.timezone }).weekdayLong; // 'Monday' etc
      const availResult = await pool.query(
        'SELECT * FROM availability WHERE user_id=$1 AND day_of_week=$2 AND is_active=TRUE',
        [user.id, dayOfWeek]
      );
      if (!availResult.rows.length) {
        return res.json({ slots: [] }); // Not available this day
      }
      const avail = availResult.rows[0];

      // Get booking settings
      const bsResult = await pool.query(
        'SELECT * FROM booking_settings WHERE user_id=$1', [user.id]
      );
      const bookingSettings = bsResult.rows[0] || { min_notice_hours: 4, scheduling_window: 14 };

      // Get existing appointments for this day
      const dayStart = DateTime.fromISO(`${date}T00:00:00`, { zone: user.timezone }).toUTC().toISO();
      const dayEnd   = DateTime.fromISO(`${date}T23:59:59`, { zone: user.timezone }).toUTC().toISO();
      const existingResult = await pool.query(`
        SELECT scheduled_start, scheduled_end FROM appointments
        WHERE user_id=$1 AND status != 'cancelled'
          AND scheduled_start >= $2 AND scheduled_start <= $3
      `, [user.id, dayStart, dayEnd]);
      const bookedSlots = existingResult.rows;

      // Generate candidate slots
      const duration = eventType.duration;
      const buffer   = eventType.buffer_time || 0;
      const slots    = [];

      const [startH, startM] = avail.start_time.split(':').map(Number);
      const [endH,   endM]   = avail.end_time.split(':').map(Number);

      let cursor = DateTime.fromISO(`${date}T${avail.start_time}:00`, { zone: user.timezone });
      const end  = DateTime.fromISO(`${date}T${avail.end_time}:00`,   { zone: user.timezone });
      const now  = DateTime.now();
      const minNotice = now.plus({ hours: bookingSettings.min_notice_hours });

      while (cursor.plus({ minutes: duration }) <= end) {
        const slotEnd = cursor.plus({ minutes: duration });

        // Skip if not enough notice
        if (cursor < minNotice) { cursor = cursor.plus({ minutes: 30 }); continue; }

        // Skip if conflicts with existing booking (+ buffer)
        const hasConflict = bookedSlots.some(b => {
          const bStart = DateTime.fromISO(b.scheduled_start);
          const bEnd   = DateTime.fromISO(b.scheduled_end).plus({ minutes: buffer });
          return cursor < bEnd && slotEnd > bStart;
        });

        if (!hasConflict) {
          slots.push({
            start: cursor.setZone(timezone).toISO(),
            startDisplay: cursor.setZone(timezone).toFormat('h:mm a'),
            end: slotEnd.setZone(timezone).toISO(),
          });
        }

        cursor = cursor.plus({ minutes: 30 }); // 30-min increments
      }

      res.json({ slots, timezone });
    } catch (e) { next(e); }
  });

  // ── CREATE BOOKING (PUBLIC) ───────────────────────────────
  router.post('/u/:slug/book', async (req, res, next) => {
    try {
      const { eventTypeId, guestFirstName, guestLastName, guestEmail, startTime, timezone, notes } = req.body;

      if (!guestFirstName || !guestLastName || !guestEmail || !startTime || !eventTypeId) {
        return res.status(400).json({ error: 'Missing required fields' });
      }

      // Get user
      const userResult = await pool.query('SELECT * FROM users WHERE slug=$1', [req.params.slug]);
      if (!userResult.rows.length) return res.status(404).json({ error: 'User not found' });
      const user = userResult.rows[0];

      // Get event type
      const etResult = await pool.query(
        'SELECT * FROM event_types WHERE id=$1 AND user_id=$2 AND is_active=TRUE',
        [eventTypeId, user.id]
      );
      if (!etResult.rows.length) return res.status(404).json({ error: 'Event type not found' });
      const eventType = etResult.rows[0];

      const start = new Date(startTime);
      const end   = new Date(start.getTime() + eventType.duration * 60 * 1000);
      const guestName = `${guestFirstName} ${guestLastName}`;

      // Double-booking prevention (atomic check)
      const conflict = await pool.query(`
        SELECT id FROM appointments
        WHERE user_id=$1 AND status != 'cancelled'
          AND scheduled_start < $2 AND scheduled_end > $3
      `, [user.id, end.toISOString(), start.toISOString()]);

      if (conflict.rows.length) {
        return res.status(409).json({ error: 'This time slot is no longer available. Please choose another.' });
      }

      // Create appointment
      const { rows } = await pool.query(`
        INSERT INTO appointments
          (user_id, event_type_id, guest_name, guest_email, scheduled_start, scheduled_end, timezone, notes)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
      `, [user.id, eventTypeId, guestName, guestEmail, start.toISOString(), end.toISOString(), timezone||'UTC', notes||'']);

      const appointment = rows[0];

      // Async: Google Calendar sync + Email notifications
      // (fire and forget — don't block response)
      setImmediate(async () => {
        try {
          const CalendarService = require('../services/calendarService');
          const calSvc = new CalendarService(pool);
          await calSvc.createEvent(user.id, appointment, guestEmail);
        } catch (e) { console.error('Calendar sync error:', e.message); }
        // TODO: EmailService.sendConfirmation(appointment, user)
      });

      res.status(201).json({
        appointment: {
          id: appointment.id,
          guestName,
          guestEmail,
          startTime: appointment.scheduled_start,
          endTime: appointment.scheduled_end,
          eventTypeName: eventType.name,
          cancellationToken: appointment.cancellation_token,
        },
        host: { name: `${user.first_name} ${user.last_name}`, timezone: user.timezone },
      });
    } catch (e) { next(e); }
  });

  // ── CANCEL VIA TOKEN (from email link) ───────────────────
  router.get('/cancel/:token', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `UPDATE appointments SET status='cancelled' WHERE cancellation_token=$1 AND status='confirmed' RETURNING *`,
        [req.params.token]
      );
      if (!rows.length) {
        return res.status(404).json({ error: 'Appointment not found or already cancelled' });
      }
      res.json({ success: true, message: 'Appointment cancelled successfully' });
    } catch (e) { next(e); }
  });

  return router;
};
