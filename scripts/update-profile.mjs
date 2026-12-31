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
  'HTML', 'CSS', 'PowerShell', 'Shell', 'PLpgSQL', 'Dockerfile', 'Makefile', 'CMake',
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

async function ghFetch(url, options = {}) {
  const headers = {
    'User-Agent': `${USERNAME}-profile-updater`,
    Accept: 'application/vnd.github+json',
    ...options.headers,
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }
  const res = await fetch(url, { ...options, headers });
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

  // Exclude the profile README repo itself so preview server JS never skews real projects.
  const projectRepos = repos.filter((r) => r.name.toLowerCase() !== USERNAME.toLowerCase());

  for (const repo of projectRepos) {
    const langs = await ghFetch(repo.languages_url);
    for (const [lang, amount] of Object.entries(langs)) {
      if (HIDDEN_LANGS.has(lang)) continue;
      bytes[lang] = (bytes[lang] || 0) + Number(amount);
      counts[lang] = (counts[lang] || 0) + 1;
    }
  }

  // Balanced weighting (size^0.5 * repoCount^0.5) so large web repos don't hide systems languages.
  const weighted = Object.entries(bytes).map(([lang, size]) => ({
    lang,
    score: Math.pow(size, 0.5) * Math.pow(counts[lang], 0.5),
  }));

  const totalScore = weighted.reduce((sum, item) => sum + item.score, 0) || 1;
  return weighted
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((item) => ({
      lang: item.lang,
      pct: (item.score / totalScore) * 100,
      color: LANG_COLORS[item.lang] || '#8B949E',
    }));
}

function renderTopLangsSvg(items) {
  const barWidth = 342;
  let offset = 24;
  const rects = items.map((item) => {
    const w = Math.max((item.pct / 100) * barWidth, 1);
    const rect = `    <rect x="${offset.toFixed(1)}" y="62" width="${w.toFixed(1)}" height="8" fill="${item.color}" />`;
    offset += w;
    return rect;
  });

  const mid = Math.ceil(items.length / 2);
  const col1 = items.slice(0, mid);
  const col2 = items.slice(mid);
  const renderCol = (col, xOffset) =>
    col
      .map(
        (item, idx) =>
          `    <g transform="translate(${xOffset}, ${idx * 20})">\n` +
          `      <circle cx="5" cy="5" r="4.2" fill="${item.color}" />\n` +
          `      <text x="15" y="9" class="lang">${escapeHtml(item.lang)} <tspan class="pct">${item.pct.toFixed(1)}%</tspan></text>\n` +
          `    </g>`
      )
      .join('\n');

  const desc = items.map((i) => `${i.lang} ${i.pct.toFixed(1)}%`).join(', ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="195" viewBox="0 0 390 195" fill="none" role="img" aria-labelledby="titleId descId">
  <title id="titleId">Languages Across Public Repos</title>
  <desc id="descId">Weighted by size and repo count (code only): ${escapeHtml(desc)}</desc>
  <style>
    .header { font: 600 17px 'Segoe UI', Ubuntu, -apple-system, sans-serif; fill: #58A6FF; }
    .sub { font: 400 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; fill: #8B949E; }
    .lang { font: 400 11.8px 'Segoe UI', Ubuntu, -apple-system, sans-serif; fill: #C3D1D9; }
    .pct { fill: #8B949E; }
  </style>

  <rect x="0.5" y="0.5" width="389" height="194" rx="6" fill="#0D1117" stroke="#30363D" stroke-opacity="0" />

  <text x="24" y="32" class="header">Languages Across Repos</text>
  <text x="24" y="48" class="sub">balanced by size &amp; repo count (code only)</text>

  <mask id="bar-mask">
    <rect x="24" y="62" width="${barWidth}" height="8" rx="4" fill="#fff" />
  </mask>
  <g mask="url(#bar-mask)">
${rects.join('\n')}
  </g>

  <g transform="translate(24, 88)">
${renderCol(col1, 0)}
${renderCol(col2, 182)}
  </g>
</svg>
`;
}

async function fetchStatsViaGraphql() {
  if (!TOKEN) return null;
  const query = `
    query($login: String!) {
      user(login: $login) {
        name
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
        }
        pullRequests(first: 1) { totalCount }
        issues(first: 1) { totalCount }
        repositoriesContributedTo(first: 1, contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]) { totalCount }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          nodes { stargazerCount }
        }
      }
    }
  `;
  const data = await ghFetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });
  const u = data?.data?.user;
  if (!u) return null;
  const stars = (u.repositories?.nodes || []).reduce((sum, n) => sum + (n.stargazerCount || 0), 0);
  const commits =
    (u.contributionsCollection?.totalCommitContributions || 0) +
    (u.contributionsCollection?.restrictedContributionsCount || 0);
  return {
    name: u.name || USERNAME,
    stars,
    commits,
    prs: u.pullRequests?.totalCount || 0,
    issues: u.issues?.totalCount || 0,
    contributed: u.repositoriesContributedTo?.totalCount || 0,
  };
}

function renderStatsSvg(stats) {
  const rows = [
    { label: 'Total Stars Earned:', value: stats.stars, icon: 'M8 .25a.75.75 0 01.673.418l1.882 3.815 4.21.612a.75.75 0 01.416 1.279l-3.046 2.97.719 4.192a.75.75 0 01-1.088.791L8 12.347l-3.766 1.98a.75.75 0 01-1.088-.79l.72-4.194L.818 6.374a.75.75 0 01.416-1.28l4.21-.611L7.327.668A.75.75 0 018 .25z' },
    { label: 'Total Commits (last year):', value: stats.commits, icon: 'M1.643 3.143L.427 1.927A.25.25 0 000 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 00.177-.427L2.715 4.215a6.5 6.5 0 11-1.18 4.458.75.75 0 10-1.493.154 8.001 8.001 0 101.6-5.684zM7.75 4a.75.75 0 01.75.75v2.992l2.028.812a.75.75 0 01-.557 1.392l-2.5-1A.75.75 0 017 8.25v-3.5A.75.75 0 017.75 4z' },
    { label: 'Total PRs:', value: stats.prs, icon: 'M7.177 3.073L9.573.677A.25.25 0 0110 .854v4.792a.25.25 0 01-.427.177L7.177 3.427a.25.25 0 010-.354zM3.75 2.5a.75.75 0 100 1.5.75.75 0 000-1.5zm-2.25.75a2.25 2.25 0 113 2.122v5.256a2.251 2.251 0 11-1.5 0V5.372A2.25 2.25 0 011.5 3.25zM11 2.5h-1V4h1a1 1 0 011 1v5.628a2.251 2.251 0 101.5 0V5A2.5 2.5 0 0011 2.5zm1 10.25a.75.75 0 111.5 0 .75.75 0 01-1.5 0zM3.75 12a.75.75 0 100 1.5.75.75 0 000-1.5z' },
    { label: 'Total Issues:', value: stats.issues, icon: 'M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM0 8a8 8 0 1116 0A8 8 0 010 8zm9 3a1 1 0 11-2 0 1 1 0 012 0zm-.25-6.25a.75.75 0 00-1.5 0v3.5a.75.75 0 001.5 0v-3.5z' },
    { label: 'Contributed to (last year):', value: stats.contributed, icon: 'M2 2.5A2.5 2.5 0 014.5 0h8.75a.75.75 0 01.75.75v12.5a.75.75 0 01-.75.75h-2.5a.75.75 0 110-1.5h1.75v-2h-8a1 1 0 00-.714 1.7.75.75 0 01-1.072 1.05A2.495 2.495 0 012 11.5v-9zm10.5-1V9h-8c-.356 0-.694.074-1 .208V2.5a1 1 0 011-1h8z' },
  ];

  const rowsMarkup = rows
    .map(
      (r, idx) =>
        `  <g transform="translate(24, ${58 + idx * 25})">\n` +
        `    <svg viewBox="0 0 16 16" width="16" height="16" fill="#58A6FF"><path fill-rule="evenodd" d="${r.icon}"/></svg>\n` +
        `    <text x="25" y="12.5" class="stat">${escapeHtml(r.label)}</text>\n` +
        `    <text x="235" y="12.5" class="stat">${escapeHtml(r.value)}</text>\n` +
        `  </g>`
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="195" viewBox="0 0 390 195" fill="none" role="img" aria-labelledby="titleId descId">
  <title id="titleId">${escapeHtml(stats.name)}'s GitHub Stats</title>
  <desc id="descId">Stars: ${stats.stars}, Commits: ${stats.commits}, PRs: ${stats.prs}, Issues: ${stats.issues}, Contributed: ${stats.contributed}</desc>
  <style>
    .header { font: 600 17px 'Segoe UI', Ubuntu, -apple-system, sans-serif; fill: #58A6FF; }
    .stat { font: 600 13.5px 'Segoe UI', Ubuntu, -apple-system, sans-serif; fill: #C3D1D9; }
  </style>
  <rect x="0.5" y="0.5" width="389" height="194" rx="6" fill="#0D1117" stroke="#30363D" stroke-opacity="0" />
  <text x="24" y="34" class="header">${escapeHtml(stats.name)}'s GitHub Stats</text>
${rowsMarkup}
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

  // 2. Regenerate profile/top-langs.svg (excluding profile README repo and markup/build files)
  const topLangs = await computeTopLanguages(repos);
  await fs.writeFile(path.join(ROOT, 'profile', 'top-langs.svg'), renderTopLangsSvg(topLangs), 'utf-8');

  // 3. Regenerate profile/stats.svg via GitHub GraphQL API when a token is available (no fragile third-party action)
  let statsUpdated = false;
  if (TOKEN) {
    try {
      const stats = await fetchStatsViaGraphql();
      if (stats) {
        await fs.writeFile(path.join(ROOT, 'profile', 'stats.svg'), renderStatsSvg(stats), 'utf-8');
        statsUpdated = true;
      }
    } catch (err) {
      console.warn('Stats SVG GraphQL update skipped:', err.message);
    }
  }

  return {
    changed: true,
    signature,
    repoCount: repos.length,
    statsUpdated,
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
      if (res.statsUpdated) {
        console.log('Updated profile/stats.svg via GraphQL');
      }
    })
    .catch((err) => {
      console.error('Profile update failed:', err.message);
      process.exit(1);
    });
}
