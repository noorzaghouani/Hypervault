'use strict';
// The Express application, without starting it: src/server.js serves it over HTTPS, the tests use it directly.
const express      = require('express');
const path         = require('path');
const helmet       = require('helmet');
const cookieParser = require('cookie-parser');
const cors         = require('cors');
const pool         = require('./config/db');
const { ALLOWED_ORIGINS, APP_HOST, APP_URL } = require('./config/origins');
const { requireAuth }      = require('./middlewares/authMiddleware');
const csrfProtection       = require('./middlewares/csrfMiddleware');
const dashboardController  = require('./controllers/dashboardController');

const app = express();

// ── CORS (HTTPS origins only) ─────────────────────────────────────────────────
app.use(cors({
    origin: ALLOWED_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'CSRF-Token', 'x-csrf-token']
}));

// ── Security headers ──────────────────────────────────────────────────────────
// Everything comes from HyperVault itself: no inline code, no external script, style, font or frame
app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: false,
        directives : {
            defaultSrc    : ["'self'"],
            objectSrc     : ["'none'"],
            baseUri       : ["'self'"],
            formAction    : ["'self'"],
            frameAncestors: ["'self'"]   // the PDF viewer is a frame of the application
        }
    },
    crossOriginEmbedderPolicy: false
}));

// Decrypted data must not stay in the browser cache
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// ── Parsing ───────────────────────────────────────────────────────────────────
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));
app.use((req, res, next) => { req.body ??= {}; next(); });   // Express 5 leaves it undefined without a body
app.use(cookieParser());
app.use(csrfProtection);

// ── CSRF Token endpoint (React fetches this on boot) ─────────────────────────
app.get('/api/csrf-token', (req, res) => {
    res.json({ csrfToken: res.locals.csrfToken });
});

// ── API Routes ────────────────────────────────────────────────────────────────
app.use('/api/auth',      require('./routes/authRoutes'));
app.use('/api/documents', require('./routes/documentRoutes'));
app.use('/api/admin',     require('./routes/adminRoutes'));
app.use('/api/audit',     require('./routes/auditRoutes'));
app.get('/api/dashboard', requireAuth, dashboardController.getDashboard);

// ── Health check (public: says nothing about the accounts) ────────────────────
app.get('/api/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ONLINE' });
    } catch {
        res.status(503).json({ status: 'OFFLINE' });
    }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ── One address ───────────────────────────────────────────────────────────────
// From any other one (localhost, 127.0.0.1…), the phone would say that it has no passkey
app.use((req, res, next) => {
    if (req.hostname === APP_HOST) return next();
    res.redirect(APP_URL + req.originalUrl);
});

// ── Serve React build (production) ────────────────────────────────────────────
const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
app.use(express.static(frontendDist));

app.get('/{*splat}', (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'), (err) => {
        if (err && !res.headersSent) {
            res.status(503).json({ error: 'The interface is not built yet. Run: npm run build' });
        }
    });
});

// ── Global Error Handler ──────────────────────────────────────────────────────
app.use((err, req, res, next) => {
    // Requests that cannot be read (invalid JSON, body too large…) are client errors, not failures
    if (err.status === 413) return res.status(413).json({ error: 'The request is too large.' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Invalid request.' });

    console.error('Unhandled error:', err.message);
    res.status(500).json({ error: 'An unexpected error occurred.' });
});

module.exports = app;
