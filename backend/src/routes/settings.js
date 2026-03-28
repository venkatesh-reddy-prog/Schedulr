/**
 * Settings Routes: /api/settings
 *
 * GET /availability
 * PUT /availability
 */
module.exports = (pool) => {
  const router = require('express').Router();

  router.get('/availability', async (req, res, next) => {
    try {
      const [availabilityResult, bookingSettingsResult] = await Promise.all([
        pool.query(
          `SELECT day_of_week, start_time::text, end_time::text, is_active
           FROM availability
           WHERE user_id = $1
           ORDER BY
             CASE day_of_week
               WHEN 'Monday' THEN 1
               WHEN 'Tuesday' THEN 2
               WHEN 'Wednesday' THEN 3
               WHEN 'Thursday' THEN 4
               WHEN 'Friday' THEN 5
               WHEN 'Saturday' THEN 6
               WHEN 'Sunday' THEN 7
             END`,
          [req.user.sub]
        ),
        pool.query(
          `SELECT min_notice_hours, scheduling_window, require_approval
           FROM booking_settings
           WHERE user_id = $1`,
          [req.user.sub]
        ),
      ]);

      res.json({
        availability: availabilityResult.rows,
        bookingSettings: bookingSettingsResult.rows[0] || {
          min_notice_hours: 4,
          scheduling_window: 14,
          require_approval: false,
        },
      });
    } catch (e) { next(e); }
  });

  router.put('/availability', async (req, res, next) => {
    const client = await pool.connect();

    try {
      const { availability, bookingSettings } = req.body;

      if (!Array.isArray(availability) || !availability.length) {
        return res.status(400).json({ error: 'Availability is required' });
      }

      await client.query('BEGIN');

      for (const day of availability) {
        const {
          dayOfWeek,
          startTime = '09:00',
          endTime = '17:00',
          isActive = false,
        } = day;

        await client.query(
          `INSERT INTO availability (user_id, day_of_week, start_time, end_time, is_active)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (user_id, day_of_week)
           DO UPDATE SET
             start_time = EXCLUDED.start_time,
             end_time = EXCLUDED.end_time,
             is_active = EXCLUDED.is_active`,
          [req.user.sub, dayOfWeek, startTime, endTime, isActive]
        );
      }

      const minNoticeHours = bookingSettings?.minNoticeHours ?? 4;
      const schedulingWindow = bookingSettings?.schedulingWindow ?? 14;
      const requireApproval = bookingSettings?.requireApproval ?? false;

      await client.query(
        `INSERT INTO booking_settings (user_id, min_notice_hours, scheduling_window, require_approval)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (user_id)
         DO UPDATE SET
           min_notice_hours = EXCLUDED.min_notice_hours,
           scheduling_window = EXCLUDED.scheduling_window,
           require_approval = EXCLUDED.require_approval`,
        [req.user.sub, minNoticeHours, schedulingWindow, requireApproval]
      );

      await client.query('COMMIT');
      res.json({ success: true });
    } catch (e) {
      await client.query('ROLLBACK');
      next(e);
    } finally {
      client.release();
    }
  });

  return router;
};
