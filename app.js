const express      = require('express');
const path         = require('path');
const dotenv       = require('dotenv');
const mongoose     = require('mongoose');
const cookieParser = require('cookie-parser');

dotenv.config();
const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());

function sanitizeDBError(err) {
  const raw = err && err.message ? String(err.message) : 'Unknown database error';
  const sanitized = raw.replace(/(mongodb(?:\+srv)?:\/\/)[^\s]+@/gi, '$1***:***@');
  return err && err.code ? `${err.code}: ${sanitized}` : sanitized;
}

const cached = global._mongooseCache || (global._mongooseCache = { conn: null, promise: null });

async function connectDB() {
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (cached.conn && mongoose.connection.readyState !== 1) {
    cached.conn = null;
    cached.promise = null;
  }

  const mongoUri = process.env.MONGO_URI ? process.env.MONGO_URI.trim() : '';
  if (!mongoUri) {
    throw new Error('MONGO_URI environment variable is not set.');
  }
  if (!mongoUri.startsWith('mongodb://') && !mongoUri.startsWith('mongodb+srv://')) {
    throw new Error('MONGO_URI must start with mongodb:// or mongodb+srv://.');
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(mongoUri, {
        bufferCommands: false,
        serverSelectionTimeoutMS: 5000,
      })
      .then((m) => {
        console.log('✅ MongoDB connected!');
        return m;
      })
      .catch((err) => {
        cached.promise = null;
        cached.conn = null;
        throw err;
      });
  }

  try {
    cached.conn = await cached.promise;
  } catch (err) {
    cached.promise = null;
    cached.conn = null;
    throw err;
  }

  return cached.conn;
}

const ensureDB = async (req, res, next) => {
  try {
    await connectDB();
    return next();
  } catch (err) {
    console.error('❌ DB Error:', sanitizeDBError(err));
    const fullPath = `${req.baseUrl}${req.path}`.replace(/\/+$/, '');
    if (req.method === 'POST' && fullPath === '/auth/register') {
      return res.status(503).render('register', {
        title: 'Register — ExpenseIQ',
        error: 'Database connection unavailable. Please try again later.',
      });
    }
    if (req.method === 'POST' && fullPath === '/auth/login') {
      return res.status(503).render('login', {
        title: 'Login — ExpenseIQ',
        error: 'Database connection unavailable. Please try again later.',
        success: null,
      });
    }
    return res.status(503).send('Database connection unavailable. Please try again later.');
  }
};

const authRoutes        = require('./routes/authRoutes');
const transactionRoutes = require('./routes/transactionRoutes');
const budgetRoutes      = require('./routes/budgetRoutes');
const reportRoutes      = require('./routes/reportRoutes');
const profileRoutes     = require('./routes/profileRoutes');

const protect               = require('./middleware/authMiddleware');
const transactionController = require('./controllers/transactionController');
const profileController     = require('./controllers/profileController');

app.get('/', (req, res) => res.render('home', { title: 'ExpenseIQ' }));
app.use('/auth', (req, res, next) => {
  const routePath = req.path.replace(/\/+$/, '');
  if (req.method === 'POST' && (routePath === '/login' || routePath === '/register')) {
    return ensureDB(req, res, next);
  }
  return next();
}, authRoutes);
app.get('/dashboard', ensureDB, protect, transactionController.getDashboard);
app.use('/transactions', ensureDB, transactionRoutes);
app.use('/budget', ensureDB, budgetRoutes);
app.use('/reports', ensureDB, reportRoutes);
app.use('/profile', ensureDB, profileRoutes);
app.get('/settings', ensureDB, protect, profileController.getSettings);

app.use((req, res) => {
  res.status(404).send(`
    <div style="font-family:sans-serif;background:#080d1a;color:#eef2ff;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center;">
      <div style="font-size:60px;">💸</div>
      <h1>404 — Page Not Found</h1>
      <a href="/dashboard" style="color:#00c896;">← Back to Dashboard</a>
    </div>
  `);
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  connectDB().catch((err) => {
    console.error('❌ DB Error:', sanitizeDBError(err));
  });
  app.listen(PORT, () => {
    console.log('');
    console.log('  🚀  ExpenseIQ is running!');
    console.log('');
    console.log(`  🏠  Home         →  http://localhost:${PORT}/`);
    console.log(`  🔐  Login        →  http://localhost:${PORT}/auth/login`);
    console.log(`  📊  Dashboard    →  http://localhost:${PORT}/dashboard`);
    console.log(`  👤  Profile      →  http://localhost:${PORT}/profile`);
    console.log(`  ⚙️   Settings     →  http://localhost:${PORT}/settings`);
    console.log('');
  });
}

module.exports = app;
