const express = require('express');
const session = require('express-session')
const path = require('path');
const dotenv = require('dotenv');
const app = express();
dotenv.config();

// Trust the hosting provider's reverse proxy in production.
if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
}

const PORT = process.env.PORT === undefined
    ? 3000
    : Number(process.env.PORT);
const sessionSecret = process.env.SESSION_SECRET;
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
}

if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be set to a value of at least 32 characters.');
}

if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0) {
    throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
}

if (trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops);
}

const authMiddleware = require('./middleware/authMiddleware');
const requireAdmin = require('./middleware/requireAdmin');



const pool = require('./config/database');

const PgSession = require('connect-pg-simple')(session);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Session configuration

app.use(session({
    store: new PgSession({
        pool: pool,
        tableName: 'user_sessions',
        createTableIfMissing: true
    }),

    secret: sessionSecret,

    resave: false,
    saveUninitialized: false,

    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 1000 * 60 * 60
    }
}));

// Serve CSS files
app.use('/css', express.static(path.join(__dirname, 'public', 'css')));

// Serve JavaScript files
app.use('/js', express.static(path.join(__dirname, 'public', 'js')));

const authRoutes = require('./route/authRoutes');
app.use('/auth', authRoutes);

const locationRoutes = require('./route/locationRoutes');
app.use('/api/profile/location', locationRoutes);

const geocodingRoutes = require('./route/geocodingRoutes');
app.use('/api/geocoding', geocodingRoutes);

const dashboardRoutes = require('./route/dashboardRoutes');
app.use('/api/dashboard', dashboardRoutes);

const weatherRoutes = require('./route/weatherRoutes');
app.use('/api/weather', weatherRoutes);

const reportRoutes = require('./route/reportRoutes');
app.use('/api/reports', reportRoutes);

const adminReportRoutes = require('./route/adminReportRoutes');
app.use('/api/admin/reports', adminReportRoutes);

const routingRoutes = require('./route/routingRoutes');
app.use('/api/routing', routingRoutes);

// Frontend pages
// Login page
app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/forgot-password', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'forgot-password.html'));
});

app.get('/reset-password', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    res.sendFile(path.join(__dirname, 'public', 'reset-password.html'));
});

// Registration page
app.get('/register', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

// OTP verification page
app.get('/verify-otp', (req, res) => {
    if (!req.session.pendingVerificationUserId) {
        return res.redirect('/register');
    }

    res.sendFile(path.join(__dirname, 'public', 'verify-otp.html'));
});

// Protected dashboard
app.get(['/', '/dashboard'], authMiddleware, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

app.get('/location', authMiddleware, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'location.html'));
});

app.get('/admin/reports', authMiddleware, requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin-reports.html'));
});

async function startServer() {
    try {
        const result = await pool.query('SELECT NOW()');

        console.log('PostgreSQL connected!');
        console.log('Database time:', result.rows[0].now);

        app.listen(PORT, () => {
            console.log(`Server running at http://localhost:${PORT}`);
        });

    } catch (error) {
        console.error('Database connection failed:', error);
        process.exit(1);
    }
}

startServer();