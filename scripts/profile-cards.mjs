// Builds dist/stats.svg, dist/langs.svg and dist/activity.svg for the profile README.
// Runs in GitHub Actions (see .github/workflows/profile-cards.yml) with the
// workflow's GITHUB_TOKEN. No dependencies: Node 20+ only.
//
// Local test with saved data:  node scripts/profile-cards.mjs --mock data.json

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const LOGIN = process.env.GH_LOGIN || "SafdarAliRajpura";
const EXCLUDE_REPOS = new Set((process.env.EXCLUDE_REPOS ?? LOGIN).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
const EXCLUDE_LANGS = new Set((process.env.EXCLUDE_LANGS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
const OUT = "dist";

const QUERY = `query($login: String!) {
  user(login: $login) {
    id
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, first: 100) {
      totalCount
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const ACTIVITY_QUERY = `query($login: String!, $id: ID!) {
  user(login: $login) {
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, first: 8, orderBy: { field: PUSHED_AT, direction: DESC }) {
      nodes {
        name
        defaultBranchRef {
          target {
            ... on Commit {
              history(first: 12, author: { id: $id }) { nodes { messageHeadline committedDate associatedPullRequests(first: 1) { totalCount } } }
            }
          }
        }
      }
    }
    pullRequests(first: 10, states: MERGED, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { title mergedAt repository { name isPrivate } }
    }
  }
}`;

async function gql(query, variables) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not set");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-cards" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL error: ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

async function load() {
  const i = process.argv.indexOf("--mock");
  if (i !== -1) return JSON.parse(readFileSync(process.argv[i + 1], "utf8"));
  const data = await gql(QUERY, { login: LOGIN });
  const act = await gql(ACTIVITY_QUERY, { login: LOGIN, id: data.user.id });
  return { ...data, activity: act.user };
}

function summarise(data) {
  const user = data.user;
  const repos = user.repositories.nodes.filter((r) => !EXCLUDE_REPOS.has(r.name.toLowerCase()));
  const stars = repos.reduce((n, r) => n + r.stargazerCount, 0);

  const langs = new Map();
  for (const r of repos) {
    for (const { size, node } of r.languages.edges) {
      if (EXCLUDE_LANGS.has(node.name.toLowerCase())) continue;
      const cur = langs.get(node.name) ?? { name: node.name, color: node.color || "#8b949e", size: 0 };
      cur.size += size;
      langs.set(node.name, cur);
    }
  }
  const total = [...langs.values()].reduce((n, l) => n + l.size, 0) || 1;
  const top = [...langs.values()].sort((a, b) => b.size - a.size).slice(0, 6).map((l) => ({ ...l, pct: (100 * l.size) / total }));

  const cc = user.contributionsCollection;
  const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays).sort((a, b) => a.date.localeCompare(b.date));
  let longest = 0, run = 0;
  for (const d of days) {
    run = d.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // today may simply not have a contribution yet, so it doesn't break the streak
  let current = 0;
  let k = days.length - 1;
  if (k >= 0 && days[k].contributionCount === 0) k--;
  for (; k >= 0 && days[k].contributionCount > 0; k--) current++;

  return {
    contributions: cc.contributionCalendar.totalContributions,
    commits: cc.totalCommitContributions,
    prs: cc.totalPullRequestContributions,
    current,
    longest,
    repos: repos.length,
    stars,
    top,
  };
}

// ---------------------------------------------------------------- drawing

const SANS = "'Segoe UI', 'Inter', -apple-system, 'Helvetica Neue', Arial, sans-serif";
const MONO = "'Cascadia Code', 'Consolas', 'SFMono-Regular', 'Menlo', 'DejaVu Sans Mono', monospace";
const W = 480, H = 260;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (n) => n.toLocaleString("en-US");
const updated = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

function frame({ label, title, body, extraDefs = "", extraCss = "" }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d1117"/><stop offset="1" stop-color="#131a2a"/></linearGradient>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#22d3ee"/><stop offset="0.5" stop-color="#a78bfa"/><stop offset="1" stop-color="#f472b6"/></linearGradient>
    <clipPath id="frame"><rect width="${W}" height="${H}" rx="18"/></clipPath>
    ${extraDefs}
    <style>
      .ti { font: 800 20px ${SANS}; fill: #f0f6fc; letter-spacing: -0.2px; }
      .up { font: 500 12px ${MONO}; fill: #6e7681; }
      .lb { font: 500 15px ${SANS}; fill: #8b949e; }
      .vl { font: 700 16px ${SANS}; fill: #f0f6fc; }
      .rise { animation: rise 0.7s ease-out both; }
      @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
      @media (prefers-reduced-motion: reduce) { .rise { animation: none; } }
      ${extraCss}
    </style>
  </defs>
  <g clip-path="url(#frame)"><rect width="${W}" height="${H}" fill="url(#bg)"/><rect width="${W}" height="3" fill="url(#g)"/></g>
  <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="17.5" fill="none" stroke="#30363d" stroke-width="1.5"/>
  <text class="ti" x="28" y="44">${esc(title)}</text>
  <text class="up" x="${W - 28}" y="43" text-anchor="end">updated ${esc(updated)}</text>
${body}
</svg>
`;
}

const ICONS = {
  flame: (c) => `<path d="M0 -9 C 5 -4 7 0 6 4 C 5 8 2 9 0 9 C -2 9 -5 8 -6 4 C -7 0 -3 -2 -2 -6 C -1 -3 1 -2 1 -2 C 1 -5 0 -7 0 -9 Z" fill="${c}"/>`,
  trophy: (c) => `<path d="M-6 -8 H6 V-2 C6 2 3 4 0 4 C-3 4 -6 2 -6 -2 Z M-2 4 H2 V7 H4.5 V9 H-4.5 V7 H-2 Z" fill="${c}"/><path d="M-6 -6 H-9 V-3 C-9 -1 -7 0 -6 0 M6 -6 H9 V-3 C9 -1 7 0 6 0" fill="none" stroke="${c}" stroke-width="1.6"/>`,
  commit: (c) => `<line x1="-10" y1="0" x2="10" y2="0" stroke="${c}" stroke-width="2"/><circle r="4.5" fill="#0d1117" stroke="${c}" stroke-width="2.2"/>`,
  pr: (c) => `<circle cx="-5" cy="-6" r="2.6" fill="none" stroke="${c}" stroke-width="1.8"/><circle cx="-5" cy="7" r="2.6" fill="none" stroke="${c}" stroke-width="1.8"/><circle cx="5" cy="7" r="2.6" fill="none" stroke="${c}" stroke-width="1.8"/><path d="M-5 -3.4 V4.4 M5 4.4 V-2 C5 -5 3 -6 0 -6 H-1" fill="none" stroke="${c}" stroke-width="1.8"/>`,
};

function statsCard(s) {
  const R = 60, cx = 112, cy = 154, C = 2 * Math.PI * R;
  const rows = [
    ["flame", "#f472b6", "Current streak", `${fmt(s.current)} ${s.current === 1 ? "day" : "days"}`],
    ["trophy", "#e3b341", "Longest streak", `${fmt(s.longest)} ${s.longest === 1 ? "day" : "days"}`],
    ["commit", "#22d3ee", "Commits (last year)", fmt(s.commits)],
    ["pr", "#a78bfa", "Pull requests (last year)", fmt(s.prs)],
  ];
  const body = `
  <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#21262d" stroke-width="10"/>
  <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="url(#g)" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="0" transform="rotate(-90 ${cx} ${cy})">
    <animate attributeName="stroke-dashoffset" from="${C.toFixed(1)}" to="0" dur="1.6s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.3 0 0.2 1"/>
  </circle>
  <g transform="translate(${cx} ${cy})">
    <g>
      <animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="8s" repeatCount="indefinite"/>
      <circle cx="0" cy="${-R}" r="4" fill="#f0f6fc"/>
    </g>
  </g>
  <text x="${cx}" y="${cy + 2}" text-anchor="middle" style="font: 800 28px ${SANS}; fill: #f0f6fc;">${fmt(s.contributions)}</text>
  <text x="${cx}" y="${cy + 20}" text-anchor="middle" style="font: 500 11.5px ${SANS}; fill: #8b949e;">contributions</text>
  <text x="${cx}" y="${cy + 34}" text-anchor="middle" style="font: 500 11.5px ${SANS}; fill: #8b949e;">in the last year</text>
  ${rows
    .map(([ic, col, label, val], i) => {
      const y = 96 + i * 38;
      return `<g class="rise" style="animation-delay: ${0.25 + i * 0.15}s">
    <g transform="translate(212 ${y - 5})">${ICONS[ic](col)}</g>
    <text class="lb" x="232" y="${y}">${esc(label)}</text>
    <text class="vl" x="${W - 28}" y="${y}" text-anchor="end">${esc(val)}</text>
  </g>`;
    })
    .join("\n  ")}`;
  const label = `GitHub stats: ${s.contributions} contributions in the last year, current streak ${s.current} days, longest streak ${s.longest} days, ${s.commits} commits and ${s.prs} pull requests in the last year.`;
  return frame({ label, title: "GitHub at a glance", body });
}

const SHORT = { "Jupyter Notebook": "Jupyter", "Dockerfile": "Docker" };
const shortName = (n) => SHORT[n] ?? (n.length > 13 ? `${n.slice(0, 12)}…` : n);

function langsCard(s) {
  const x0 = 160, x1 = W - 82, bw = x1 - x0;
  const max = Math.max(...s.top.map((l) => l.pct), 1);
  const body = s.top.length
    ? s.top
        .map((l, i) => {
          const y = 88 + i * 29;
          const w = Math.max(4, (bw * l.pct) / max);
          return `<g class="rise" style="animation-delay: ${0.1 + i * 0.12}s">
    <circle cx="34" cy="${y - 5}" r="5" fill="${l.color}"/>
    <text class="lb" x="48" y="${y}" style="fill: #c9d1d9">${esc(shortName(l.name))}</text>
    <rect x="${x0}" y="${y - 10}" width="${bw}" height="8" rx="4" fill="#21262d"/>
    <rect x="${x0}" y="${y - 10}" width="${w.toFixed(1)}" height="8" rx="4" fill="${l.color}">
      <set attributeName="width" to="0" begin="0s"/>
      <animate attributeName="width" from="0" to="${w.toFixed(1)}" dur="1.2s" begin="${(0.3 + i * 0.12).toFixed(2)}s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.3 0 0.2 1"/>
    </rect>
    <text class="vl" x="${W - 28}" y="${y}" text-anchor="end" style="font-size: 14px">${l.pct.toFixed(1)}%</text>
  </g>`;
        })
        .join("\n  ")
    : `<text class="lb" x="28" y="140">No public code yet</text>`;
  // with only a few languages there's room for the overall mix as one bar
  let mix = "";
  if (s.top.length && s.top.length <= 4) {
    const full = W - 56;
    const sum = s.top.reduce((n, l) => n + l.pct, 0);
    let x = 28;
    const segs = s.top.map((l) => {
      const w = (full * l.pct) / sum;
      const seg = `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="10" fill="${l.color}"/>`;
      x += w;
      return seg;
    }).join("");
    mix = `
  <clipPath id="mixclip"><rect x="28" y="0" width="${full}" height="10" rx="5"><set attributeName="width" to="0" begin="0s"/><animate attributeName="width" from="0" to="${full}" dur="1.4s" begin="0.6s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.3 0 0.2 1"/></rect></clipPath>
  <g transform="translate(0 200)"><rect x="28" y="0" width="${full}" height="10" rx="5" fill="#21262d"/><g clip-path="url(#mixclip)">${segs}</g></g>
  <text class="up" x="28" y="234">across ${s.repos} public ${s.repos === 1 ? "repo" : "repos"}</text>`;
  }
  const label = `Most used languages across public repositories: ${s.top.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(", ")}.`;
  return frame({ label, title: "Most used languages", body: body + mix });
}

// ---------------------------------------------------------------- recent activity

// "docs: Shorter README; move…" and the PR "Shorter README; move…" are the same change
const norm = (t) => t.replace(/^\w+(\([^)]*\))?!?:\s*/, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 28);

function recentActivity(data, limit = 6) {
  const a = data.activity;
  if (!a) return [];
  const items = [];
  const prTitles = new Set();
  const prMerges = new Map();
  for (const p of a.pullRequests.nodes) {
    if (!p.mergedAt || p.repository.isPrivate || EXCLUDE_REPOS.has(p.repository.name.toLowerCase())) continue;
    prTitles.add(`${p.repository.name}\n${norm(p.title)}`);
    if (!prMerges.has(p.repository.name)) prMerges.set(p.repository.name, []);
    prMerges.get(p.repository.name).push(Date.parse(p.mergedAt));
    items.push({ kind: "pr", repo: p.repository.name, text: p.title, date: p.mergedAt });
  }
  for (const r of a.repositories.nodes) {
    if (EXCLUDE_REPOS.has(r.name.toLowerCase())) continue;
    for (const c of r.defaultBranchRef?.target?.history?.nodes ?? []) {
      if (/^Merge (pull request|branch|remote)/i.test(c.messageHeadline)) continue;
      if (prTitles.has(`${r.name}\n${norm(c.messageHeadline)}`)) continue;
      // commits that came in through a pull request are already shown as that PR
      if (c.associatedPullRequests?.totalCount > 0 || /\(#\d+\)$/.test(c.messageHeadline)) continue;
      // a commit made shortly before a PR merged in the same repo almost always belongs to it
      const t = Date.parse(c.committedDate);
      if ((prMerges.get(r.name) ?? []).some((m) => m >= t && m - t <= 6 * 3600000)) continue;
      items.push({ kind: "commit", repo: r.name, text: c.messageHeadline, date: c.committedDate });
    }
  }
  items.sort((x, y) => y.date.localeCompare(x.date));
  // keep some variety: at most 3 rows from any one repo
  const perRepo = new Map();
  const out = [];
  for (const it of items) {
    const n = perRepo.get(it.repo) ?? 0;
    if (n >= 3) continue;
    perRepo.set(it.repo, n + 1);
    out.push(it);
    if (out.length === limit) break;
  }
  return out;
}

// count calendar days in India time, so a run just after midnight says "yesterday"
const istDay = (t) => Math.floor((t + 5.5 * 3600000) / 86400000);

function ago(iso) {
  const d = istDay(Date.now()) - istDay(Date.parse(iso));
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 7) return `${Math.floor(d)} days ago`;
  if (d < 30) { const w = Math.floor(d / 7); return w === 1 ? "1 week ago" : `${w} weeks ago`; }
  if (d < 365) { const m = Math.floor(d / 30); return m === 1 ? "1 month ago" : `${m} months ago`; }
  const y = Math.floor(d / 365);
  return y === 1 ? "1 year ago" : `${y} years ago`;
}

const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

function activityCard(items) {
  const AW = 1200, top = 104, step = 52;
  const AH = Math.max(top + Math.max(items.length, 1) * step - 4, 200);
  const rows = items.map((it, i) => {
    const y = top + i * step;
    const pr = it.kind === "pr";
    const col = pr ? "#a78bfa" : "#22d3ee";
    const repo = clip(it.repo, 28);
    const pw = repo.length * 9.1 + 26;
    const dot = pr
      ? `<circle cx="48" cy="${y - 6}" r="8" fill="${col}"/><path d="M44.5 ${y - 6} L47 ${y - 3.5} L51.5 ${y - 9}" fill="none" stroke="#0d1117" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<circle cx="48" cy="${y - 6}" r="7" fill="#0d1117" stroke="${col}" stroke-width="3"/>`;
    const pulse = i === 0
      ? `<circle cx="48" cy="${y - 6}" r="8" fill="none" stroke="${col}" stroke-width="2"><animate attributeName="r" values="8;16" dur="2s" repeatCount="indefinite"/><animate attributeName="opacity" values="0.7;0" dur="2s" repeatCount="indefinite"/></circle>`
      : "";
    return `<g class="rise" style="animation-delay: ${(0.2 + i * 0.12).toFixed(2)}s">
    ${pulse}${dot}
    <rect x="76" y="${y - 22}" width="${pw.toFixed(0)}" height="30" rx="15" fill="#161b22" stroke="#30363d"/>
    <text class="rp" x="${(76 + pw / 2).toFixed(0)}" y="${y - 2}" text-anchor="middle">${esc(repo)}</text>
    <text class="ms" x="374" y="${y - 1}">${pr ? `<tspan fill="${col}" font-weight="700">Merged PR</tspan><tspan fill="#6e7681" dx="9">·</tspan><tspan dx="9">${esc(clip(it.text, 58))}</tspan>` : esc(clip(it.text, 68))}</text>
    <text class="ag" x="${AW - 32}" y="${y - 1}" text-anchor="end">${esc(ago(it.date))}</text>
  </g>`;
  }).join("\n  ");
  const lineEnd = top + (items.length - 1) * step - 6;
  const timeline = items.length > 1
    ? `<line x1="48" y1="${top - 6}" x2="48" y2="${lineEnd}" stroke="#30363d" stroke-width="2" stroke-dasharray="${lineEnd - top + 6}" stroke-dashoffset="0"><animate attributeName="stroke-dashoffset" from="${lineEnd - top + 6}" to="0" dur="1.2s" fill="freeze"/></line>`
    : "";
  const body = items.length ? `${timeline}\n  ${rows}` : `<text class="ms" x="32" y="130">No public activity yet</text>`;
  const label = `Recent activity: ${items.map((it) => `${it.kind === "pr" ? "merged PR" : "commit"} in ${it.repo}: ${it.text} (${ago(it.date)})`).join("; ")}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${AW}" height="${AH}" viewBox="0 0 ${AW} ${AH}" role="img" aria-label="${esc(label)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d1117"/><stop offset="1" stop-color="#131a2a"/></linearGradient>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#22d3ee"/><stop offset="0.5" stop-color="#a78bfa"/><stop offset="1" stop-color="#f472b6"/></linearGradient>
    <clipPath id="frame"><rect width="${AW}" height="${AH}" rx="18"/></clipPath>
    <style>
      .ti { font: 800 24px ${SANS}; fill: #f0f6fc; letter-spacing: -0.2px; }
      .up { font: 500 14px ${MONO}; fill: #6e7681; }
      .rp { font: 500 15px ${MONO}; fill: #c9d1d9; }
      .ms { font: 400 18px ${SANS}; fill: #c9d1d9; }
      .ag { font: 500 15px ${MONO}; fill: #8b949e; }
      .rise { animation: rise 0.7s ease-out both; }
      @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
      @media (prefers-reduced-motion: reduce) { .rise { animation: none; } }
    </style>
  </defs>
  <g clip-path="url(#frame)"><rect width="${AW}" height="${AH}" fill="url(#bg)"/><rect width="${AW}" height="3" fill="url(#g)"/></g>
  <rect x="0.75" y="0.75" width="${AW - 1.5}" height="${AH - 1.5}" rx="17.5" fill="none" stroke="#30363d" stroke-width="1.5"/>
  <text class="ti" x="32" y="52">Recent activity</text>
  <text class="up" x="${AW - 32}" y="51" text-anchor="end">updated ${esc(updated)}</text>
  ${body}
</svg>
`;
}

const data = await load();
const s = summarise(data);
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/stats.svg`, statsCard(s));
writeFileSync(`${OUT}/langs.svg`, langsCard(s));
const recent = recentActivity(data);
writeFileSync(`${OUT}/activity.svg`, activityCard(recent));
console.log(JSON.stringify({ ...s, top: s.top.map((l) => `${l.name} ${l.pct.toFixed(1)}%`), recent: recent.map((r) => `${r.kind} ${r.repo}: ${r.text}`) }));
