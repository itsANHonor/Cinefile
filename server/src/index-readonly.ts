import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import path from 'path';
import rateLimit from 'express-rate-limit';
import { setupDatabase } from './database';
import { APP_VERSION } from './version';
import { requirePublicCollectionOrAuth } from './middleware/auth.middleware';

// Import read-only routes
import mediaReadOnlyRoutes from './routes/media-readonly.routes';
import physicalItemsReadOnlyRoutes from './routes/physical-items-readonly.routes';
import settingsReadOnlyRoutes from './routes/settings-readonly.routes';
import seriesReadOnlyRoutes from './routes/series-readonly.routes';
import importExportReadOnlyRoutes from './routes/import-export-readonly.routes';
import statisticsRoutes from './routes/statistics.routes';
import historyReadOnlyRoutes from './routes/history-readonly.routes';
import libraryReadOnlyRoutes from './routes/library-readonly.routes';
import letterboxdReadOnlyRoutes from './routes/letterboxd-readonly.routes';
import { getOrCreateShelfThumbnail, SHELF_THUMB_WIDTH } from './services/thumbnail.service';

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');

if (process.env.TRUST_PROXY) {
  const proxyVal =
    process.env.TRUST_PROXY === 'true'
      ? 1
      : process.env.TRUST_PROXY === 'false'
        ? false
        : Number.isNaN(Number(process.env.TRUST_PROXY))
          ? process.env.TRUST_PROXY
          : Number(process.env.TRUST_PROXY);
  app.set('trust proxy', proxyVal);
}

// Baseline HTTP security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Rate limiting middleware
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
});

// CORS configuration - restrict to allowed origin for security
const corsOptions = {
  origin: process.env.ALLOWED_ORIGIN || 'http://localhost:3005', // Default to frontend URL
  credentials: false,
  optionsSuccessStatus: 200,
};

// Middleware
app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb' })); // Limit JSON payload size
app.use(express.urlencoded({ extended: true, limit: '1mb' })); // Limit URL-encoded payload size

// Initialize database
setupDatabase();

// Serve uploaded files statically with security options
const uploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '../uploads');
app.use(
  '/uploads',
  express.static(uploadDir, {
    dotfiles: 'deny', // Deny access to dotfiles
    index: false, // Disable directory indexing
    setHeaders: (res) => {
      // Set security headers for uploaded files
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    },
  }),
);

// Disk-cached shelf LOD thumbnail endpoint (WebGL-safe CORS + immutable cache)
app.get('/api/uploads/thumb/:filename', async (req, res) => {
  try {
    const widthParam = req.query.w !== undefined ? Number(req.query.w) : SHELF_THUMB_WIDTH;
    const width = Number.isFinite(widthParam) ? widthParam : SHELF_THUMB_WIDTH;
    const thumb = await getOrCreateShelfThumbnail(req.params.filename, width);
    if (!thumb) {
      return res.status(404).json({ error: 'Thumbnail not found' });
    }
    res.setHeader('Content-Type', thumb.contentType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.sendFile(thumb.path);
  } catch (err) {
    console.error('Error generating shelf thumbnail:', err);
    res.status(500).json({ error: 'Failed to generate thumbnail' });
  }
});

// Apply rate limiting to all API routes
app.use('/api', apiLimiter);

// API Routes
app.get('/api', (req, res) => {
  res.json({ message: 'Hello World from Cinefile API! (Read-Only Mode)' });
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    mode: 'readonly',
    timestamp: new Date().toISOString(),
    version: APP_VERSION,
  });
});

app.use('/api/settings', settingsReadOnlyRoutes);
app.use('/api/import-export', importExportReadOnlyRoutes);
app.use('/api/media', requirePublicCollectionOrAuth, mediaReadOnlyRoutes);
app.use('/api/physical-items', requirePublicCollectionOrAuth, physicalItemsReadOnlyRoutes);
app.use('/api/series', requirePublicCollectionOrAuth, seriesReadOnlyRoutes);
app.use('/api/statistics', requirePublicCollectionOrAuth, statisticsRoutes);
app.use('/api/history', requirePublicCollectionOrAuth, historyReadOnlyRoutes);
app.use('/api/library', requirePublicCollectionOrAuth, libraryReadOnlyRoutes);
app.use('/api/letterboxd', requirePublicCollectionOrAuth, letterboxdReadOnlyRoutes);

// Serve static frontend files (React build)
// This must come AFTER API routes so API routes take precedence
const publicDir = path.join(__dirname, '../public');
app.use(express.static(publicDir));

// SPA fallback - serve index.html for all other routes
// This handles client-side routing for React Router
app.get('*', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`🎬 Cinefile server running on port ${PORT} (Read-Only Mode)`);
  console.log(`📱 API available at http://localhost:${PORT}/api`);
});
