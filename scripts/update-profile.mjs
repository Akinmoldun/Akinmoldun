import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const USERNAME = process.env.GITHUB_OWNER || 'Akinmoldun';
const TOKEN = process.env.GITHUB_TOKEN || '';
const ACTIVE_DAYS = Number(process.env.ACTIVE_DAYS) || 30;
const MAX_ACTIVE_REPOS = Number(process.env.MAX_ACTIVE_REPOS) || 3;

const HIDDEN_LANGS = new Set([
  'HTML', 'CSS', 'PowerShell', 'Shell', 'PLpgSQL', 'Dockerfile', 'Makefile',
]);

const LANG_COLORS = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Java: '#b07219',
  Rust: '#dea584',
  Python: '#3572A5',
  Vue: '#41b883',
  Go: '#00ADD8',
  C: '#555555',
  'C++': '#f34b7d',
  'C#': '#178600',
  PHP: '#4F5D95',
  Assembly: '#6E4C13',
  Ruby: '#701516',
  Kotlin: '#A97BFF',
  Swift: '#F05138',
};

const START_MARKER = '<!-- CURRENTLY_WORKING:START -->';
const END_MARKER = '<!-- CURRENTLY_WORKING:END -->';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function ghFetch(url) {
  const headers = {
    'User-Agent': `${USERNAME}-profile-updater`,
    Accept: 'application/vnd.github+json',
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}`);
  }
  return res.json();
}

async function fetchPublicRepos() {
  const repos = await ghFetch(
    `https://api.github.com/users/${encodeURIComponent(USERNAME)}/repos?per_page=100&sort=pushed&type=owner`
  );
  return repos.filter((r) => !r.fork && !r.private);
}

function shortenDesc(text, max = 92) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (!clean || clean.length <= max) return clean;
  const sliced = clean.slice(0, max);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).replace(/[,:;.\-]+$/, '')}…`;
}

function buildActiveSection(repos) {
  const cutoffMs = Date.now() - ACTIVE_DAYS * 24 * 60 * 60 * 1000;

  const active = repos
    .filter((r) => {
      if (r.name.toLowerCase() === USERNAME.toLowerCase()) return false;
      if (r.archived) return false;
      const topics = Array.isArray(r.topics) ? r.topics.map((t) => t.toLowerCase()) : [];
      if (topics.includes('done') || topics.includes('wip-hide')) return false;
      const pushedMs = new Date(r.pushed_at).getTime();
      return !Number.isNaN(pushedMs) && pushedMs >= cutoffMs;
    })
    .sort((a, b) => new Date(b.pushed_at).getTime() - new Date(a.pushed_at).getTime())
    .slice(0, MAX_ACTIVE_REPOS);

  if (active.length === 0) {
    return [
      START_MARKER,
      `No active public repos right now — browse [all repositories](https://github.com/${encodeURIComponent(USERNAME)}?tab=repositories).`,
      END_MARKER,
    ].join('\n');
  }

  const lines = [START_MARKER];
  for (const repo of active) {
    const safeName = escapeHtml(repo.name);
    const safeUrl = `https://github.com/${encodeURIComponent(USERNAME)}/${encodeURIComponent(repo.name)}`;
    const shortDesc = shortenDesc(repo.description);
    const safeDesc = shortDesc ? ` — ${escapeHtml(shortDesc)}` : '';
    const langTag = repo.language ? ` \`${escapeHtml(repo.language)}\`` : '';
    lines.push(`- **[${safeName}](${safeUrl})**${langTag}${safeDesc}`);
  }
  lines.push(END_MARKER);
  return lines.join('\n');
}

async function computeTopLanguages(repos) {
  const bytes = {};
  const counts = {};

  for (const repo of repos) {
    const langs = await ghFetch(repo.languages_url);
    for (const [lang, amount] of Object.entries(langs)) {
      if (HIDDEN_LANGS.has(lang)) continue;
      bytes[lang] = (bytes[lang] || 0) + Number(amount);
      counts[lang] = (counts[lang] || 0) + 1;
    }
  }

  // Balanced weighting (size^0.5 * repoCount^0.5) so large web repos don't hide other languages.
  const weighted = Object.entries(bytes).map(([lang, size]) => ({
    lang,
    score: Math.pow(size, 0.5) * Math.pow(counts[lang], 0.5),
  }));

  const totalScore = weighted.reduce((sum, item) => sum + item.score, 0) || 1;
  return weighted
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((item) => ({
      lang: item.lang,
      pct: (item.score / totalScore) * 100,
      color: LANG_COLORS[item.lang] || '#8B949E',
    }));
}

function renderTopLangsSvg(items) {
  const barWidth = 332;
  let offset = 24;
  const rects = items.map((item) => {
    const w = Math.max((item.pct / 100) * barWidth, 1);
    const rect = `    <rect x="${offset.toFixed(1)}" y="64" width="${w.toFixed(1)}" height="8" fill="${item.color}" />`;
    offset += w;
    return rect;
  });

  const col1 = items.slice(0, 4);
  const col2 = items.slice(4, 8);
  const renderCol = (col, xOffset) =>
    col
      .map(
        (item, idx) =>
          `    <g transform="translate(${xOffset}, ${idx * 24})">\n` +
          `      <circle cx="5" cy="5" r="4.5" fill="${item.color}" />\n` +
          `      <text x="16" y="9" class="lang">${escapeHtml(item.lang)} <tspan class="pct">${item.pct.toFixed(1)}%</tspan></text>\n` +
          `    </g>`
      )
      .join('\n');

  const desc = items.map((i) => `${i.lang} ${i.pct.toFixed(1)}%`).join(', ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="195" viewBox="0 0 380 195" fill="none" role="img" aria-labelledby="titleId descId">
  <title id="titleId">Languages Across Public Repos</title>
  <desc id="descId">Weighted by size and repo count (code only): ${escapeHtml(desc)}</desc>
  <style>
    .header { font: 600 17px 'Segoe UI', Ubuntu, -apple-system, sans-serif; fill: #58A6FF; }
    .sub { font: 400 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: #8B949E; }
    .lang { font: 400 12px 'Segoe UI', Ubuntu, -apple-system, sans-serif; fill: #C3D1D9; }
    .pct { fill: #8B949E; }
  </style>

  <rect x="0.5" y="0.5" width="379" height="194" rx="6" fill="#0D1117" stroke="#30363D" stroke-opacity="0" />

  <text x="24" y="34" class="header">Languages Across Repos</text>
  <text x="24" y="50" class="sub">balanced by size &amp; repo count (code only)</text>

  <mask id="bar-mask">
    <rect x="24" y="64" width="${barWidth}" height="8" rx="4" fill="#fff" />
  </mask>
  <g mask="url(#bar-mask)">
${rects.join('\n')}
  </g>

  <g transform="translate(24, 96)">
${renderCol(col1, 0)}
${renderCol(col2, 178)}
  </g>
</svg>
`;
}

export async function updateProfile({ lastSignature = null } = {}) {
  const repos = await fetchPublicRepos();
  const signature = repos
    .map((r) => `${r.name}:${r.pushed_at}:${r.archived}:${r.description || ''}:${r.language || ''}:${(r.topics || []).join(',')}`)
    .sort()
    .join('|');

  if (lastSignature && signature === lastSignature) {
    return { changed: false, signature, repoCount: repos.length };
  }

  // 1. Update README.md active repos block
  const readmePath = path.join(ROOT, 'README.md');
  const readme = await fs.readFile(readmePath, 'utf-8');
  const startIdx = readme.indexOf(START_MARKER);
  const endIdx = readme.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error('Could not find CURRENTLY_WORKING markers in README.md');
  }

  const block = buildActiveSection(repos);
  const updatedReadme =
    readme.slice(0, startIdx) + block + readme.slice(endIdx + END_MARKER.length);
  if (updatedReadme !== readme) {
    await fs.writeFile(readmePath, updatedReadme, 'utf-8');
  }

  // 2. Regenerate profile/top-langs.svg
  const topLangs = await computeTopLanguages(repos);
  const svgPath = path.join(ROOT, 'profile', 'top-langs.svg');
  await fs.writeFile(svgPath, renderTopLangsSvg(topLangs), 'utf-8');

  return {
    changed: true,
    signature,
    repoCount: repos.length,
    topLangs: topLangs.map((l) => `${l.lang} ${l.pct.toFixed(1)}%`),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  updateProfile()
    .then((res) => {
      console.log(`Fetched ${res.repoCount} public non-fork repos for ${USERNAME}`);
      console.log('Updated README.md CURRENTLY_WORKING section');
      if (res.topLangs) {
        console.log('Updated profile/top-langs.svg:', res.topLangs.join(', '));
      }
    })
    .catch((err) => {
      console.error('Profile update failed:', err.message);
      process.exit(1);
    });
}
