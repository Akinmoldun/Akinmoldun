import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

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

app.get('/api/readme', async (_req, res) => {
  try {
    const readmePath = path.join(__dirname, 'README.md');
    const raw = await fs.readFile(readmePath, 'utf-8');
    const unsafeHtml = await marked.parse(raw);
    const html = sanitizeHtml(unsafeHtml, SANITIZE_OPTIONS);
    res.json({ raw, html });
  } catch (err) {
    console.error('Failed to read README.md:', err);
    res.status(500).json({ error: 'Unable to load README.md' });
  }
});

// Serve GitHub profile SVG assets referenced by README.md
app.use('/profile', express.static(path.join(__dirname, 'profile')));
const ROOT_SVGS = new Set(['marquee.svg', 'stack-now.svg', 'stack-next.svg']);
app.get('/:asset.svg', (req, res, next) => {
  const filename = `${req.params.asset}.svg`;
  if (!ROOT_SVGS.has(filename)) return next();
  res.sendFile(path.join(__dirname, filename));
});

app.use(express.static(path.join(__dirname, 'preview')));

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, 'preview', 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`README preview running at http://${HOST}:${PORT}`);
});
