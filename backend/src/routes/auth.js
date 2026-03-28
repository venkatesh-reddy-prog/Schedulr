/**
 * Auth Routes: /api/auth
 * POST /register  — create new user
 * POST /login     — issue JWT
 * POST /refresh   — refresh token
 * POST /google    — Google OAuth (exchange code → profile → JWT)
 */
module.exports = (pool, bcrypt, jwt, JWT_SECRET) => {
  const router = require('express').Router();
  const { OAuth2Client } = require('google-auth-library');
  const googleClientId = process.env.GOOGLE_CLIENT_ID;
  const googleClient = googleClientId ? new OAuth2Client(googleClientId) : null;

  function authRequired(req, res, next) {
    const header = req.headers.authorization;

    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorized: Missing token' });
    }

    const token = header.split(' ')[1];

    try {
      req.user = jwt.verify(token, JWT_SECRET);
      next();
    } catch (err) {
      return res.status(401).json({
        error: err.name === 'TokenExpiredError'
          ? 'Token expired'
          : 'Invalid token',
      });
    }
  }

  // ── REGISTER ────────────────────────────────────────────
  router.post('/register', async (req, res, next) => {
    try {
      const { firstName, lastName, email, password, timezone } = req.body;

      // Input validation
      if (!firstName || !lastName || !email || !password) {
        return res.status(400).json({ error: 'All fields are required' });
      }
      if (password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
      }
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        return res.status(400).json({ error: 'Invalid email address' });
      }

      // Check existing user
      const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
      if (existing.rows.length) {
        return res.status(409).json({ error: 'Email already registered' });
      }

      // Hash password (BCrypt, cost factor 12)
      const passwordHash = await bcrypt.hash(password, 12);

      // Generate unique slug
      const baseSlug = `${firstName}-${lastName}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      let slug = baseSlug, suffix = 0;
      while (true) {
        const s = suffix ? `${baseSlug}-${suffix}` : baseSlug;
        const existing = await pool.query('SELECT id FROM users WHERE slug = $1', [s]);
        if (!existing.rows.length) { slug = s; break; }
        suffix++;
      }

      // Insert user
      const { rows } = await pool.query(`
        INSERT INTO users (first_name, last_name, email, password_hash, timezone, slug)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, first_name, last_name, email, timezone, slug, created_at
      `, [firstName, lastName, email.toLowerCase(), passwordHash, timezone || 'UTC', slug]);

      const user = rows[0];

      // Seed default event types
      await seedDefaultEventTypes(pool, user.id);

      // Seed default availability (Mon-Fri 9-5)
      await seedDefaultAvailability(pool, user.id);

      // Issue JWT
      const token = issueToken(jwt, JWT_SECRET, user);
      res.status(201).json({ token, user: sanitizeUser(user) });

    } catch (e) { next(e); }
  });

  // ── LOGIN ───────────────────────────────────────────────
  router.post('/login', async (req, res, next) => {
    try {
      const { email, password } = req.body;
      if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

      const { rows } = await pool.query(
        'SELECT * FROM users WHERE email = $1', [email.toLowerCase()]
      );
      if (!rows.length) return res.status(401).json({ error: 'Invalid credentials' });

      const user = rows[0];
      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

      const token = issueToken(jwt, JWT_SECRET, user);
      res.json({ token, user: sanitizeUser(user) });

    } catch (e) { next(e); }
  });

  // ── GOOGLE OAUTH ─────────────────────────────────────────
  router.post('/google', async (req, res, next) => {
    try {
      const { idToken } = req.body;
      if (!googleClient) {
        return res.status(503).json({ error: 'Google OAuth is not configured on the server' });
      }
      if (!idToken) {
        return res.status(400).json({ error: 'Google credential is required' });
      }

      const ticket = await googleClient.verifyIdToken({
        idToken,
        audience: googleClientId,
      });
      const payload = ticket.getPayload();
      if (!payload?.email) {
        return res.status(400).json({ error: 'Google account email not available' });
      }

      const email = payload.email.toLowerCase();
      const existingUserResult = await pool.query(
        'SELECT * FROM users WHERE email = $1',
        [email]
      );

      let user = existingUserResult.rows[0];
      if (!user) {
        const firstName = payload.given_name || 'Google';
        const lastName = payload.family_name || 'User';
        const avatarUrl = payload.picture || null;
        const timezone = 'UTC';
        const slug = await generateUniqueSlug(pool, firstName, lastName);

        const insertResult = await pool.query(`
          INSERT INTO users (first_name, last_name, email, timezone, slug, google_id, avatar_url)
          VALUES ($1,$2,$3,$4,$5,$6,$7)
          RETURNING id, first_name, last_name, email, timezone, slug, bio, avatar_url, created_at
        `, [firstName, lastName, email, timezone, slug, payload.sub, avatarUrl]);

        user = insertResult.rows[0];
        await seedDefaultEventTypes(pool, user.id);
        await seedDefaultAvailability(pool, user.id);
      } else {
        const updateResult = await pool.query(`
          UPDATE users
          SET google_id = COALESCE(google_id, $2),
              avatar_url = COALESCE($3, avatar_url)
          WHERE id = $1
          RETURNING id, first_name, last_name, email, timezone, slug, bio, avatar_url, created_at
        `, [user.id, payload.sub, payload.picture || null]);
        user = updateResult.rows[0];
      }

      const token = issueToken(jwt, JWT_SECRET, user);
      res.json({ token, user: sanitizeUser(user) });
    } catch (e) {
      if (e.message && /token used too early|Wrong number of segments|Token used too late|No pem found|Invalid token|malformed/i.test(e.message)) {
        return res.status(401).json({ error: 'Invalid Google credential' });
      }
      next(e);
    }
  });

  // ── REFRESH TOKEN ────────────────────────────────────────
  router.post('/refresh', async (req, res, next) => {
    try {
      const { token } = req.body;
      const decoded = jwt.verify(token, JWT_SECRET);
      const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [decoded.sub]);
      if (!rows.length) return res.status(404).json({ error: 'User not found' });
      const newToken = issueToken(jwt, JWT_SECRET, rows[0]);
      res.json({ token: newToken });
    } catch (e) {
      res.status(401).json({ error: 'Invalid or expired token' });
    }
  });

  router.get('/me', authRequired, async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, first_name, last_name, email, timezone, slug, bio, avatar_url, created_at
         FROM users
         WHERE id = $1 AND is_active = TRUE`,
        [req.user.sub]
      );
      if (!rows.length) return res.status(404).json({ error: 'User not found' });
      res.json({ user: sanitizeUser(rows[0]) });
    } catch (e) { next(e); }
  });

  router.patch('/me', authRequired, async (req, res, next) => {
    try {
      const { firstName, lastName, email, timezone, bio } = req.body;
      const fields = [];
      const values = [req.user.sub];
      let i = 2;

      if (firstName) { fields.push(`first_name = $${i++}`); values.push(firstName.trim()); }
      if (lastName)  { fields.push(`last_name = $${i++}`); values.push(lastName.trim()); }
      if (email)     { fields.push(`email = $${i++}`); values.push(email.trim().toLowerCase()); }
      if (timezone)  { fields.push(`timezone = $${i++}`); values.push(timezone); }
      if (bio !== undefined) { fields.push(`bio = $${i++}`); values.push(bio.trim()); }

      if (!fields.length) {
        return res.status(400).json({ error: 'Nothing to update' });
      }

      const { rows } = await pool.query(
        `UPDATE users
         SET ${fields.join(', ')}
         WHERE id = $1
         RETURNING id, first_name, last_name, email, timezone, slug, bio, avatar_url, created_at`,
        values
      );

      if (!rows.length) return res.status(404).json({ error: 'User not found' });
      res.json({ user: sanitizeUser(rows[0]) });
    } catch (e) {
      if (e.code === '23505') {
        return res.status(409).json({ error: 'Email already registered' });
      }
      next(e);
    }
  });

  return router;
};

// ─── HELPERS ────────────────────────────────────────────────
function issueToken(jwt, secret, user) {
  return jwt.sign(
    { sub: user.id, email: user.email },
    secret,
    { expiresIn: '7d' }
  );
}

function sanitizeUser(u) {
  const { password_hash, ...safe } = u;
  return safe;
}

async function seedDefaultEventTypes(pool, userId) {
  const types = [
    ['Quick Chat', 15, '#34D399', '15-minute check-in', 'Google Meet'],
    ['Discovery Call', 30, '#7C6CFC', '30-minute intro meeting', 'Zoom'],
    ['Deep Dive', 60, '#FBBF24', '60-minute in-depth session', 'Google Meet'],
  ];
  for (const [name, duration, color, description, location] of types) {
    await pool.query(`
      INSERT INTO event_types (user_id, name, duration, color, description, location)
      VALUES ($1,$2,$3,$4,$5,$6)
    `, [userId, name, duration, color, description, location]);
  }
}

async function seedDefaultAvailability(pool, userId) {
  const days = ['Monday','Tuesday','Wednesday','Thursday','Friday'];
  for (const day of days) {
    await pool.query(`
      INSERT INTO availability (user_id, day_of_week, start_time, end_time, is_active)
      VALUES ($1,$2,'09:00','17:00',true)
    `, [userId, day]);
  }
  for (const day of ['Saturday','Sunday']) {
    await pool.query(`
      INSERT INTO availability (user_id, day_of_week, start_time, end_time, is_active)
      VALUES ($1,$2,'09:00','17:00',false)
    `, [userId, day]);
  }
}

async function generateUniqueSlug(pool, firstName, lastName) {
  const baseSlug = `${firstName}-${lastName}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  let slug = baseSlug;
  let suffix = 0;

  while (true) {
    const candidate = suffix ? `${baseSlug}-${suffix}` : baseSlug;
    const existing = await pool.query('SELECT id FROM users WHERE slug = $1', [candidate]);
    if (!existing.rows.length) {
      slug = candidate;
      break;
    }
    suffix++;
  }

  return slug;
}
