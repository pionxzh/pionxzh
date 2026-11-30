// Generates a GitHub stats card as SVG and prints it to stdout.
// Usage: GITHUB_TOKEN=... node scripts/stats.mjs [login] > stats.svg
// Zero dependencies; needs Node 18+ (global fetch).

const login = process.argv[2] || process.env.STATS_USER || 'pionxzh'
const token = process.env.GITHUB_TOKEN
if (!token) {
  console.error('GITHUB_TOKEN is required')
  process.exit(1)
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-stats-card',
    },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${await res.text()}`)
  const json = await res.json()
  if (json.errors) throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`)
  return json.data.user
}

const USER_QUERY = `
query ($login: String!, $after: String) {
  user(login: $login) {
    name
    login
    createdAt
    followers { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestReviewContributions
    }
    pullRequests { totalCount }
    issues { totalCount }
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      nodes { stargazerCount }
      pageInfo { hasNextPage endCursor }
    }
  }
}`

const REPO = 'repository { nameWithOwner isPrivate owner { login } }'
const CONTRIB_QUERY = `
query ($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      commitContributionsByRepository(maxRepositories: 100) { ${REPO} }
      issueContributionsByRepository(maxRepositories: 100) { ${REPO} }
      pullRequestContributionsByRepository(maxRepositories: 100) { ${REPO} }
      pullRequestReviewContributionsByRepository(maxRepositories: 100) { ${REPO} }
      repositoryContributions(first: 100) { nodes { ${REPO} } }
    }
  }
}`

// Public repos owned by someone else that the user ever contributed to.
// contributionsCollection spans at most one year, so walk year by year since signup.
async function countReposContributedTo(createdAt) {
  const repos = new Set()
  const now = new Date()
  for (let from = new Date(createdAt); from < now; ) {
    const to = new Date(Math.min(from.getTime() + 365 * 864e5, now.getTime()))
    const c = (await gql(CONTRIB_QUERY, { login, from: from.toISOString(), to: to.toISOString() }))
      .contributionsCollection
    const entries = [
      ...c.commitContributionsByRepository,
      ...c.issueContributionsByRepository,
      ...c.pullRequestContributionsByRepository,
      ...c.pullRequestReviewContributionsByRepository,
      ...c.repositoryContributions.nodes,
    ]
    for (const { repository: r } of entries) {
      if (!r.isPrivate && r.owner.login.toLowerCase() !== login.toLowerCase()) repos.add(r.nameWithOwner)
    }
    from = to
  }
  return repos.size
}

async function fetchStats() {
  let after = null
  let stars = 0
  let first
  do {
    const user = await gql(USER_QUERY, { login, after })
    first ??= user
    for (const repo of user.repositories.nodes) stars += repo.stargazerCount
    after = user.repositories.pageInfo.hasNextPage ? user.repositories.pageInfo.endCursor : null
  } while (after)

  return {
    name: first.name || first.login,
    stars,
    commits: first.contributionsCollection.totalCommitContributions,
    reviews: first.contributionsCollection.totalPullRequestReviewContributions,
    prs: first.pullRequests.totalCount,
    issues: first.issues.totalCount,
    followers: first.followers.totalCount,
    contributedTo: await countReposContributedTo(first.createdAt),
  }
}

// Same formula as github-readme-stats (src/calculateRank.js), commits = past year.
// The "percentile" comes from hard-coded medians, not real GitHub-wide data.
function calculateRank({ commits, prs, issues, reviews, stars, followers }) {
  const exp = x => 1 - 2 ** -x
  const logNormal = x => x / (1 + x)
  const parts = [
    [2, exp(commits / 250)],
    [3, exp(prs / 50)],
    [1, exp(issues / 25)],
    [1, exp(reviews / 2)],
    [4, logNormal(stars / 50)],
    [1, logNormal(followers / 10)],
  ]
  const totalWeight = parts.reduce((s, [w]) => s + w, 0)
  const percentile = (1 - parts.reduce((s, [w, v]) => s + w * v, 0) / totalWeight) * 100
  const THRESHOLDS = [1, 12.5, 25, 37.5, 50, 62.5, 75, 87.5, 100]
  const LEVELS = ['S', 'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C']
  return { level: LEVELS[THRESHOLDS.findIndex(t => percentile <= t)], percentile }
}

const escapeXml = s =>
  String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c])

// 4317 -> 4.3k, 143 -> 143 (same style as github-readme-stats)
const fmt = n => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n))

// Octicons (MIT, github/primer), 16x16
const ICONS = {
  star: 'M8 .25a.75.75 0 01.673.418l1.882 3.815 4.21.612a.75.75 0 01.416 1.279l-3.046 2.97.719 4.192a.75.75 0 01-1.088.791L8 12.347l-3.766 1.98a.75.75 0 01-1.088-.79l.72-4.194L.818 6.374a.75.75 0 01.416-1.28l4.21-.611L7.327.668A.75.75 0 018 .25zm0 2.445L6.615 5.5a.75.75 0 01-.564.41l-3.097.45 2.24 2.184a.75.75 0 01.216.664l-.528 3.084 2.769-1.456a.75.75 0 01.698 0l2.77 1.456-.53-3.084a.75.75 0 01.216-.664l2.24-2.183-3.096-.45a.75.75 0 01-.564-.41L8 2.694v.001z',
  history: 'M1.643 3.143L.427 1.927A.25.25 0 000 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 00.177-.427L2.715 4.215a6.5 6.5 0 11-1.18 4.458.75.75 0 10-1.493.154 8.001 8.001 0 101.6-5.684zM7.75 4a.75.75 0 01.75.75v2.992l2.028.812a.75.75 0 01-.557 1.392l-2.5-1A.75.75 0 017 8.25v-3.5A.75.75 0 017.75 4z',
  pr: 'M7.177 3.073L9.573.677A.25.25 0 0110 .854v4.792a.25.25 0 01-.427.177L7.177 3.427a.25.25 0 010-.354zM3.75 2.5a.75.75 0 100 1.5.75.75 0 000-1.5zm-2.25.75a2.25 2.25 0 113 2.122v5.256a2.251 2.251 0 11-1.5 0V5.372A2.25 2.25 0 011.5 3.25zM11 2.5h-1V4h1a1 1 0 011 1v5.628a2.251 2.251 0 101.5 0V5A2.5 2.5 0 0011 2.5zm1 10.25a.75.75 0 111.5 0 .75.75 0 01-1.5 0zM3.75 12a.75.75 0 100 1.5.75.75 0 000-1.5z',
  issue: 'M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM0 8a8 8 0 1116 0A8 8 0 010 8zm9 3a1 1 0 11-2 0 1 1 0 012 0zm-.25-6.25a.75.75 0 00-1.5 0v3.5a.75.75 0 001.5 0v-3.5z',
  repo: 'M2 2.5A2.5 2.5 0 014.5 0h8.75a.75.75 0 01.75.75v12.5a.75.75 0 01-.75.75h-2.5a.75.75 0 110-1.5h1.75v-2h-8a1 1 0 00-.714 1.7.75.75 0 01-1.072 1.05A2.495 2.495 0 012 11.5v-9zm10.5-1V9h-8c-.356 0-.694.074-1 .208V2.5a1 1 0 011-1h8zM5 12.25v3.25a.25.25 0 00.4.2l1.45-1.087a.25.25 0 01.3 0L8.6 15.7a.25.25 0 00.4-.2v-3.25a.25.25 0 00-.25-.25h-3.5a.25.25 0 00-.25.25z',
}

function render(stats) {
  const rank = calculateRank(stats)
  const rows = [
    ['star', 'Total Stars', stats.stars],
    ['history', 'Commits (past year)', stats.commits],
    ['pr', 'Total PRs', stats.prs],
    ['issue', 'Total Issues', stats.issues],
    ['repo', 'Repos Contributed To', stats.contributedTo],
  ]
  const width = 467
  const padX = 25
  const top = 72
  const rowH = 26
  const height = top + (rows.length - 1) * rowH + 30
  const valueX = 300

  // Rank ring, vertically centred on the rows
  const r = 40
  const cx = width - padX - r - 12
  const cy = Math.round((top - 13 + top + (rows.length - 1) * rowH) / 2)
  const circumference = 2 * Math.PI * r
  const offset = (circumference * rank.percentile) / 100

  const rowSvg = rows
    .map(([icon, label, value], i) => {
      const y = top + i * rowH
      return `
  <g class="stagger" style="animation-delay: ${450 + i * 150}ms">
    <svg class="icon" x="${padX}" y="${y - 13}" width="16" height="16" viewBox="0 0 16 16"><path fill-rule="evenodd" d="${ICONS[icon]}"/></svg>
    <text class="label" x="${padX + 26}" y="${y}">${escapeXml(label)}</text>
    <text class="value" x="${valueX}" y="${y}" text-anchor="end">${fmt(value)}</text>
  </g>`
    })
    .join('')

  const summary = rows.map(([, l, v]) => `${l}: ${v}`).join(', ')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
  <title id="title">${escapeXml(stats.name)}'s GitHub Stats, Rank: ${rank.level}</title>
  <desc id="desc">${escapeXml(summary)}</desc>
  <style>
    :root { --bg: #ffffff; --border: #d0d7de; --text: #1f2328; --accent: #0969da; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #0d1117; --border: #3d444d; --text: #f0f6fc; --accent: #4493f8; }
    }
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif; }
    .card { fill: var(--bg); stroke: var(--border); }
    .title { fill: var(--accent); font-size: 18px; font-weight: 600; animation: fadeIn 0.8s ease-in-out backwards; }
    .label { fill: var(--text); font-size: 14px; }
    .value { fill: var(--text); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .icon { fill: var(--accent); }
    .stagger { animation: fadeIn 0.3s ease-in-out backwards; }
    .ring-rim { stroke: var(--accent); fill: none; stroke-width: 6; opacity: 0.2; }
    .ring {
      stroke: var(--accent); fill: none; stroke-width: 6; stroke-linecap: round; opacity: 0.8;
      stroke-dasharray: ${circumference.toFixed(2)};
      animation: ringFill 1s ease-in-out backwards;
    }
    .rank { fill: var(--text); font-size: 24px; font-weight: 800; animation: scaleIn 0.3s ease-in-out backwards; }
    @keyframes ringFill { from { stroke-dashoffset: ${circumference.toFixed(2)}; } }
    @keyframes scaleIn { from { transform: scale(0); } }
    @keyframes fadeIn { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
  </style>
  <rect class="card" x="0.5" y="0.5" rx="6" width="${width - 1}" height="${height - 1}"/>
  <text class="title" x="${padX}" y="38">${escapeXml(stats.name)}'s GitHub Stats</text>${rowSvg}
  <circle class="ring-rim" cx="${cx}" cy="${cy}" r="${r}"/>
  <circle class="ring" cx="${cx}" cy="${cy}" r="${r}" transform="rotate(-90 ${cx} ${cy})" stroke-dashoffset="${offset.toFixed(2)}"/>
  <g transform="translate(${cx} ${cy})">
    <text class="rank" x="0" y="0" text-anchor="middle" dominant-baseline="central">${rank.level}</text>
  </g>
</svg>
`
}

try {
  process.stdout.write(render(await fetchStats()))
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
