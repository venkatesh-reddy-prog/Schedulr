/**
 * Schedulr Backend — Express + JWT API
 * =====================================
 * Tech Stack: Node.js + Express + PostgreSQL (pg) + JWT
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const morgan = require('morgan');
const { Pool } = require('pg');

const app = express();

// ─── CONFIG ────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  console.error('❌ JWT_SECRET is missing in environment variables');
  process.exit(1);
}

// ─── DATABASE ─────────────────────────────────────────────
const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || 'postgresql://localhost:5432/schedulr',
  ssl: process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: false }
    : false,
});

// Test DB connection on startup
pool.connect()
  .then(client => {
    console.log('✅ Connected to PostgreSQL');
    client.release();
  })
  .catch(err => {
    console.error('❌ Database connection failed:', err.message);
    process.exit(1);
  });

// ─── MIDDLEWARE ───────────────────────────────────────────
app.use(helmet());
app.use(morgan('dev'));

app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
}));

app.use(express.json());

// Custom logger (optional)
try {
  app.use(require('./middleware/requestLogger'));
} catch (e) {
  console.warn('⚠️ requestLogger middleware not found, skipping...');
}

// ─── AUTH MIDDLEWARE ──────────────────────────────────────
function authRequired(req, res, next) {
  const header = req.headers.authorization;

  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing token' });
  }

  const token = header.split(' ')[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({
      error: err.name === 'TokenExpiredError'
        ? 'Token expired'
        : 'Invalid token',
    });
  }
}

// ─── ROUTES ───────────────────────────────────────────────
app.use(
  '/api/auth',
  require('./routes/auth')(pool, bcrypt, jwt, JWT_SECRET)
);

app.use(
  '/api/appointments',
  authRequired,
  require('./routes/appointments')(pool)
);

app.use(
  '/api/event-types',
  authRequired,
  require('./routes/eventTypes')(pool)
);

app.use(
  '/api/settings',
  authRequired,
  require('./routes/settings')(pool)
);

app.use(
  '/api/public',
  require('./routes/public')(pool) // no auth
);

// ─── HEALTH CHECK ─────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// ─── 404 HANDLER ──────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ─── GLOBAL ERROR HANDLER ─────────────────────────────────
app.use((err, req, res, next) => {
  console.error('🔥 Error:', err);

  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error',
  });
});

// ─── SERVER START ─────────────────────────────────────────
const server = app.listen(PORT, () => {
  console.log(`🚀 Schedulr API running on port ${PORT}`);
});

// ─── GRACEFUL SHUTDOWN ────────────────────────────────────
process.on('SIGINT', async () => {
  console.log('\n🛑 Shutting down server...');
  await pool.end();
  server.close(() => {
    console.log('✅ Server closed');
    process.exit(0);
  });
});

process.on('SIGTERM', async () => {
  console.log('\n🛑 SIGTERM received...');
  await pool.end();
  server.close(() => {
    console.log('✅ Server terminated');
    process.exit(0);
  });
});

module.exports = app;
