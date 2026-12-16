'use strict';
const express      = require('express');
const path         = require('path');
const helmet       = require('helmet');
const cookieParser = require('cookie-parser');
const cors         = require('cors');
const pool         = require('./config/db');
const { ALLOWED_ORIGINS, APP_HOST, APP_URL } = require('./config/origins');
const { requireAuth }      = require('./middlewares/authMiddleware');
const { csrfProtection, giveToken } = require('./middlewares/csrfMiddleware');
const { apiLimiter }       = require('./middlewares/rateLimiters');
const dashboardController  = require('./controllers/dashboardController');
const AuditService         = require('./services/auditService');
const { reportError }      = require('./services/logFiles');
const Refusal              = require('./services/refusal');

const app = express();

app.use(cors({
    origin: ALLOWED_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token']
}));

app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: false,
        directives : {
            defaultSrc    : ["'self'"],
            objectSrc     : ["'none'"],
            baseUri       : ["'none'"],
            formAction    : ["'self'"],
            frameAncestors: ["'self'"]
        }
    },
    crossOriginEmbedderPolicy: false
}));

app.use((req, res, next) => { res.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(), payment=(), usb=()'); next(); });

app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));
app.use((req, res, next) => { req.body ??= {}; next(); });
app.use(cookieParser());
app.use('/api', apiLimiter);
app.use(csrfProtection);

app.get('/api/csrf-token', giveToken);

app.use('/api/auth',      require('./routes/authRoutes'));
app.use('/api/documents', require('./routes/documentRoutes'));
app.use('/api/admin',     require('./routes/adminRoutes'));
app.use('/api/audit',     require('./routes/auditRoutes'));
app.get('/api/dashboard', requireAuth, dashboardController.getDashboard);

app.get('/api/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ONLINE' });
    } catch {
        res.status(503).json({ status: 'OFFLINE' });
    }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

app.use((req, res, next) => {
    if (req.hostname === APP_HOST) return next();
    res.redirect(APP_URL + req.originalUrl);
});

const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
app.use(express.static(frontendDist));

app.get('/{*splat}', (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'), (err) => {
        if (err && !res.headersSent) {
            res.status(503).json({ error: 'The interface is not built yet. Run: npm run build' });
        }
    });
});

app.use(async (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof Refusal) return res.status(err.status).json({ error: err.message });

    if (err.status >= 400 && err.status < 500) {
        await AuditService.recordOnce(req, 'INVALID_REQUEST', { reason: err.type || 'unreadable' }).catch(() => {});
        return res.status(err.status).json({ error: err.status === 413 ? 'The request is too large.' : 'Invalid request.' });
    }

    await reportError(`${req.method} ${req.path}`, err);
    if (err.fatal) return res.status(503).json({ error: 'The service is temporarily unavailable. Please try again in a moment.' });
    res.status(500).json({ error: 'An unexpected error occurred.' });
});

module.exports = app;
