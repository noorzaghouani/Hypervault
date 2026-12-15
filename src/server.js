'use strict';
require('dotenv').config();

const express      = require('express');
const https        = require('https');
const path         = require('path');
const fs           = require('fs');
const helmet       = require('helmet');
const cookieParser = require('cookie-parser');
const cors         = require('cors');
const pool         = require('./config/db');
const { ALLOWED_ORIGINS }  = require('./config/origins');
const { requireAuth }      = require('./middlewares/authMiddleware');
const csrfProtection       = require('./middlewares/csrfMiddleware');
const dashboardController  = require('./controllers/dashboardController');
const SessionModel         = require('./models/sessionModel');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── CORS (HTTPS origins only) ─────────────────────────────────────────────────
app.use(cors({
    origin: ALLOWED_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'CSRF-Token', 'x-csrf-token']
}));

// ── Security & parsing ────────────────────────────────────────────────────────
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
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

// ── Dashboard endpoint ────────────────────────────────────────────────────────
app.get('/api/dashboard', requireAuth, dashboardController.getDashboard);

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
    try {
        const [users] = await pool.query('SELECT COUNT(*) AS total FROM users');
        const [roles] = await pool.query('SELECT role, COUNT(*) AS count FROM users GROUP BY role');
        res.json({ status: 'ONLINE', application: 'HyperVault Security Portal', database: 'CONNECTED', total_users: users[0].total, roles });
    } catch {
        res.status(500).json({ status: 'ERROR', database: 'DISCONNECTED' });
    }
});

// ── Serve React build (production) ────────────────────────────────────────────
const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
const indexPath    = path.join(frontendDist, 'index.html');
app.use(express.static(frontendDist));

app.get('/{*splat}', (req, res) => {
    res.sendFile(indexPath, (err) => {
        if (err && !res.headersSent) {
            res.json({ status: 'HyperVault API running', hint: 'Build React app with: cd frontend && npm run build' });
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

// ── Start (HTTPS only) ────────────────────────────────────────────────────────
const certPath = path.join(__dirname, '..', 'certs', 'cert.pem');
const keyPath  = path.join(__dirname, '..', 'certs', 'key.pem');

if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
    console.error('❌ certs/cert.pem and certs/key.pem are required: HyperVault only runs over HTTPS.');
    process.exit(1);
}

const server = https.createServer({
    key : fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath)
}, app);

server.listen(PORT, async () => {
    console.log(`\n🛡️  HYPERVAULT [HTTPS] → https://hypervault.com:${PORT}`);
    console.log(`🛡️  Alternative Access  → https://localhost:${PORT}\n`);
    try {
        const [upToDate] = await pool.query("SHOW COLUMNS FROM documents LIKE 'metadata_enc'");
        console.log('✅ MySQL connected.\n');
        if (upToDate.length === 0) {
            console.error('❌ The database must be updated first. Run: node scripts/migrate.js');
            process.exit(1);
        }
        const purged = await SessionModel.cleanupExpired();
        if (purged > 0) console.log(`🧹 Purged ${purged} expired session(s).\n`);
    } catch (err) {
        console.error('❌ MySQL failed:', err.message);
    }
});