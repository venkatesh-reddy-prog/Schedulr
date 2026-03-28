/**
 * Event Type Routes: /api/event-types
 */
module.exports = (pool) => {
  const router = require('express').Router();

  router.get('/', async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, name, duration, color, description, location, buffer_time, is_active, created_at
         FROM event_types
         WHERE user_id = $1 AND is_active = TRUE
         ORDER BY created_at ASC`,
        [req.user.sub]
      );
      res.json({ eventTypes: rows });
    } catch (e) { next(e); }
  });

  router.post('/', async (req, res, next) => {
    try {
      const { name, duration = 30, color = '#7C6CFC', description = '', location = '', bufferTime = 0 } = req.body;

      if (!name || !name.trim()) {
        return res.status(400).json({ error: 'Event type name is required' });
      }

      const { rows } = await pool.query(
        `INSERT INTO event_types (user_id, name, duration, color, description, location, buffer_time)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, name, duration, color, description, location, buffer_time, is_active, created_at`,
        [req.user.sub, name.trim(), duration, color, description.trim(), location.trim(), bufferTime]
      );

      res.status(201).json({ eventType: rows[0] });
    } catch (e) { next(e); }
  });

  router.patch('/:id', async (req, res, next) => {
    try {
      const { name, duration, color, description, location, bufferTime, isActive } = req.body;
      const fields = [];
      const values = [req.params.id, req.user.sub];
      let i = 3;

      if (name !== undefined) { fields.push(`name = $${i++}`); values.push(name.trim()); }
      if (duration !== undefined) { fields.push(`duration = $${i++}`); values.push(duration); }
      if (color !== undefined) { fields.push(`color = $${i++}`); values.push(color); }
      if (description !== undefined) { fields.push(`description = $${i++}`); values.push(description.trim()); }
      if (location !== undefined) { fields.push(`location = $${i++}`); values.push(location.trim()); }
      if (bufferTime !== undefined) { fields.push(`buffer_time = $${i++}`); values.push(bufferTime); }
      if (isActive !== undefined) { fields.push(`is_active = $${i++}`); values.push(isActive); }

      if (!fields.length) {
        return res.status(400).json({ error: 'Nothing to update' });
      }

      const { rows } = await pool.query(
        `UPDATE event_types
         SET ${fields.join(', ')}
         WHERE id = $1 AND user_id = $2
         RETURNING id, name, duration, color, description, location, buffer_time, is_active, created_at`,
        values
      );

      if (!rows.length) return res.status(404).json({ error: 'Event type not found' });
      res.json({ eventType: rows[0] });
    } catch (e) { next(e); }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const result = await pool.query(
        `UPDATE event_types
         SET is_active = FALSE
         WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.user.sub]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Event type not found' });
      res.json({ success: true });
    } catch (e) { next(e); }
  });

  return router;
};
