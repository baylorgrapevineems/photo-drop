const express = require('express');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const path = require('path');
const { put, list, del } = require('@vercel/blob');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const COOKIE_SECRET = process.env.COOKIE_SECRET || 'photo-drop-cookie-secret-change-me';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  }
});

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser(COOKIE_SECRET));
app.use(express.static(path.join(__dirname, 'public')));

// ── Public: upload ────────────────────────────────────────────────────────────

app.post('/upload', (req, res) => {
  upload.array('photos', 30)(req, res, async (err) => {
    if (err instanceof multer.MulterError || err) {
      return res.status(400).json({ error: err.message });
    }
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No files received' });
    }
    try {
      await Promise.all(req.files.map(file => {
        const ts = Date.now();
        const rand = Math.round(Math.random() * 1e6);
        const ext = path.extname(file.originalname).toLowerCase();
        const base = path.basename(file.originalname, ext)
          .replace(/[^a-z0-9_\-]/gi, '_')
          .slice(0, 40);
        const filename = `${ts}-${rand}-${base}${ext}`;
        return put(filename, file.buffer, { access: 'public', contentType: file.mimetype });
      }));
      res.json({ uploaded: req.files.length });
    } catch (e) {
      res.status(500).json({ error: 'Storage error: ' + e.message });
    }
  });
});

// ── Admin auth (stateless signed cookie — works across serverless instances) ──

app.post('/admin/login', (req, res) => {
  if (req.body.password === ADMIN_PASSWORD) {
    res.cookie('admin_auth', 'ok', {
      signed: true,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000,
      sameSite: 'strict'
    });
    res.json({ ok: true });
  } else {
    res.status(401).json({ error: 'Wrong password' });
  }
});

app.post('/admin/logout', (req, res) => {
  res.clearCookie('admin_auth');
  res.json({ ok: true });
});

function requireAdmin(req, res, next) {
  if (req.signedCookies.admin_auth === 'ok') return next();
  res.status(401).json({ error: 'Not authenticated' });
}

// ── Admin: photo management ───────────────────────────────────────────────────

async function listAllBlobs() {
  const blobs = [];
  let cursor;
  do {
    const result = await list({ cursor, limit: 1000 });
    blobs.push(...result.blobs);
    cursor = result.cursor;
  } while (cursor);
  return blobs;
}

app.get('/admin/photos', requireAdmin, async (req, res) => {
  try {
    const blobs = await listAllBlobs();
    const photos = blobs
      .map(b => ({
        name: path.basename(b.pathname),
        url: b.url,
        downloadUrl: b.downloadUrl,
        size: b.size,
        uploaded: b.uploadedAt
      }))
      .sort((a, b) => new Date(b.uploaded) - new Date(a.uploaded));
    res.json(photos);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/admin/photos', requireAdmin, async (req, res) => {
  const { url } = req.body;
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'url required' });
  }
  try {
    await del(url);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Export for Vercel; also listen when run directly
module.exports = app;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Photo Drop running → http://localhost:${PORT}`);
    console.log(`Admin panel       → http://localhost:${PORT}/admin.html`);
    console.log(`Admin password    → ${ADMIN_PASSWORD}`);
  });
}
