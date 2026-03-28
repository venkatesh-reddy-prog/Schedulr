/**
 * Appointments Routes: /api/appointments
 *
 * GET    /          — list user's appointments
 * POST   /          — create appointment (used by booking page)
 * GET    /:id       — get single appointment
 * PATCH  /:id       — update (reschedule / cancel)
 * DELETE /:id       — delete
 */

module.exports = (pool) => {
  const router = require('express').Router();

  // ── LIST ─────────────────────────────────────────────────
  router.get('/', async (req, res, next) => {
    try {
      const { status, from, to, limit = 50, offset = 0 } = req.query;
      let query = `
        SELECT a.*, e.name as event_type_name, e.color, e.duration
        FROM appointments a
        LEFT JOIN event_types e ON a.event_type_id = e.id
        WHERE a.user_id = $1
      `;
      const params = [req.user.sub];
      let i = 2;
      if (status) { query += ` AND a.status = $${i++}`; params.push(status); }
      if (from)   { query += ` AND a.scheduled_start >= $${i++}`; params.push(from); }
      if (to)     { query += ` AND a.scheduled_start <= $${i++}`; params.push(to); }
      query += ` ORDER BY a.scheduled_start ASC LIMIT $${i++} OFFSET $${i}`;
      params.push(parseInt(limit), parseInt(offset));

      const { rows } = await pool.query(query, params);
      res.json({ appointments: rows });
    } catch (e) { next(e); }
  });

  // ── CREATE ───────────────────────────────────────────────
  router.post('/', async (req, res, next) => {
    try {
      const { eventTypeId, guestName, guestEmail, startTime, timezone, notes } = req.body;

      if (!guestName || !guestEmail || !startTime) {
        return res.status(400).json({ error: 'guestName, guestEmail, and startTime are required' });
      }

      // Validate event type belongs to this user
      const etResult = await pool.query(
        'SELECT * FROM event_types WHERE id = $1 AND user_id = $2 AND is_active = TRUE',
        [eventTypeId, req.user.sub]
      );
      if (!etResult.rows.length) {
        return res.status(404).json({ error: 'Event type not found' });
      }
      const eventType = etResult.rows[0];

      const start = new Date(startTime);
      const end   = new Date(start.getTime() + eventType.duration * 60 * 1000);

      // Conflict detection — check for overlapping appointments (with buffer)
      const bufferMs = (eventType.buffer_time || 0) * 60 * 1000;
      const conflictResult = await pool.query(`
        SELECT id FROM appointments
        WHERE user_id = $1 AND status != 'cancelled'
          AND scheduled_start < $2 AND scheduled_end > $3
      `, [req.user.sub, new Date(end.getTime() + bufferMs), start]);

      if (conflictResult.rows.length) {
        return res.status(409).json({ error: 'This time slot is already booked' });
      }

      // Create appointment
      const { rows } = await pool.query(`
        INSERT INTO appointments
          (user_id, event_type_id, guest_name, guest_email, scheduled_start, scheduled_end, timezone, notes)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        RETURNING *
      `, [req.user.sub, eventTypeId, guestName, guestEmail, start.toISOString(), end.toISOString(),
          timezone || 'UTC', notes || '']);

      // TODO: Trigger Google Calendar sync (see calendarService.js)
      // await calendarService.createEvent(req.user.sub, rows[0]);

      // TODO: Send confirmation email (see emailService.js)
      // await emailService.sendBookingConfirmation(rows[0]);

      res.status(201).json({ appointment: rows[0] });
    } catch (e) { next(e); }
  });

  // ── GET ONE ──────────────────────────────────────────────
  router.get('/:id', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT a.*, e.name as event_type_name, e.color, e.duration
         FROM appointments a LEFT JOIN event_types e ON a.event_type_id = e.id
         WHERE a.id = $1 AND a.user_id = $2`,
        [req.params.id, req.user.sub]
      );
      if (!rows.length) return res.status(404).json({ error: 'Appointment not found' });
      res.json({ appointment: rows[0] });
    } catch (e) { next(e); }
  });

  // ── UPDATE / RESCHEDULE / CANCEL ─────────────────────────
  router.patch('/:id', async (req, res, next) => {
    try {
      const { status, notes, startTime } = req.body;
      const fields = [], params = [req.params.id, req.user.sub];
      let i = 3;
      if (status)    { fields.push(`status = $${i++}`);    params.push(status); }
      if (notes)     { fields.push(`notes = $${i++}`);     params.push(notes); }
      if (startTime) { fields.push(`scheduled_start = $${i++}`); params.push(startTime); }
      if (!fields.length) return res.status(400).json({ error: 'Nothing to update' });

      const { rows } = await pool.query(
        `UPDATE appointments SET ${fields.join(',')} WHERE id = $1 AND user_id = $2 RETURNING *`,
        params
      );
      if (!rows.length) return res.status(404).json({ error: 'Appointment not found' });
      res.json({ appointment: rows[0] });
    } catch (e) { next(e); }
  });

  // ── DELETE ───────────────────────────────────────────────
  router.delete('/:id', async (req, res, next) => {
    try {
      const result = await pool.query(
        'DELETE FROM appointments WHERE id = $1 AND user_id = $2',
        [req.params.id, req.user.sub]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Appointment not found' });
      res.json({ success: true });
    } catch (e) { next(e); }
  });

  return router;
};
