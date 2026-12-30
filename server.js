import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { updateProfile } from './scripts/update-profile.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

marked.setOptions({ gfm: true, breaks: false });

const SANITIZE_OPTIONS = {
  allowedTags: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'p', 'br', 'hr',
    'strong', 'b', 'em', 'i', 'sub', 'sup', 'code', 'pre', 'blockquote',
    'ul', 'ol', 'li',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'a', 'img', 'div', 'span',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'align'],
    p: ['align'],
    div: ['align'],
    th: ['align', 'width', 'valign'],
    td: ['align', 'width', 'valign'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }, true),
  },
};

const readmePath = path.join(__dirname, 'README.md');
const indexPath = path.join(__dirname, 'preview', 'index.html');

let readmeCache = { mtimeMs: 0, raw: '', html: '', lineCount: 0 };
let templateCache = { mtimeMs: 0, content: '' };

const SYNC_INTERVAL_MS = 5 * 60 * 1000;
let lastSyncAt = 0;
let lastSignature = null;
let syncInFlight = null;

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function runSync({ force = false } = {}) {
  if (syncInFlight) return syncInFlight;
  if (!force && Date.now() - lastSyncAt < SYNC_INTERVAL_MS) {
    return { skipped: true };
  }
  lastSyncAt = Date.now();
  syncInFlight = updateProfile({ lastSignature: force ? null : lastSignature })
    .then((res) => {
      if (res?.signature) lastSignature = res.signature;
      return res;
    })
    .catch((err) => {
      console.warn('GitHub sync skipped:', err.message);
      return { error: err.message };
    })
    .finally(() => {
      syncInFlight = null;
    });
  return syncInFlight;
}

async function getReadmeData() {
  const stat = await fs.stat(readmePath);
  if (readmeCache.mtimeMs !== stat.mtimeMs) {
    const raw = await fs.readFile(readmePath, 'utf-8');
    const unsafeHtml = await marked.parse(raw);
    const html = sanitizeHtml(unsafeHtml, SANITIZE_OPTIONS);
    readmeCache = {
      mtimeMs: stat.mtimeMs,
      raw,
      html,
      lineCount: raw.split('\n').length,
    };
  }
  return readmeCache;
}

async function getTemplate() {
  const stat = await fs.stat(indexPath);
  if (templateCache.mtimeMs !== stat.mtimeMs) {
    const content = await fs.readFile(indexPath, 'utf-8');
    templateCache = { mtimeMs: stat.mtimeMs, content };
  }
  return templateCache.content;
}

// Serve profile SVG assets with short cache so live sync updates appear promptly
app.use(
  '/profile',
  express.static(path.join(__dirname, 'profile'), {
    maxAge: '1m',
    etag: true,
  })
);

app.get('/api/readme', async (_req, res) => {
  try {
    const { raw, html } = await getReadmeData();
    res.json({ raw, html });
  } catch (err) {
    console.error('Failed to read README.md:', err);
    res.status(500).json({ error: 'Unable to load README.md' });
  }
});

app.post('/api/sync', async (_req, res) => {
  try {
    const result = await runSync({ force: true });
    if (result?.error) {
      return res.status(502).json({ error: result.error });
    }
    const { raw, html, lineCount } = await getReadmeData();
    res.json({ raw, html, lineCount, changed: Boolean(result?.changed), syncedAt: Date.now() });
  } catch (err) {
    console.error('Manual sync failed:', err);
    res.status(500).json({ error: 'Sync failed' });
  }
});

// Server-side render README directly into the initial HTML for instant paint
app.use(async (_req, res) => {
  try {
    // Kick off background sync without blocking the initial page response
    runSync({ force: false });
    const [template, data] = await Promise.all([getTemplate(), getReadmeData()]);
    const rendered = template
      .replace('<!-- SSR_README_HTML -->', data.html)
      .replace('<!-- SSR_README_RAW -->', escapeHtml(data.raw))
      .replace('<!-- SSR_RAW_META -->', `${data.lineCount} lines · Markdown`);
    res.type('html').send(rendered);
  } catch (err) {
    console.error('Failed to render preview:', err);
    res.status(500).type('text').send('Unable to render README preview.');
  }
});

app.listen(PORT, HOST, () => {
  console.log(`README preview running at http://${HOST}:${PORT}`);
});
