// Reads public GitHub data for the configured user and saves it to profile/data/github.json.
// Needs GITHUB_TOKEN. Without it, prints a message and exits cleanly (render.mjs then uses sample data).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(here, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('fetch: no GITHUB_TOKEN set, skipping. Cards will use sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GraphQL error: ${JSON.stringify(json.errors ?? json)}`);
  return json.data;
}

const USER_QUERY = `
query($login: String!) {
  user(login: $login) {
    login name
    followers { totalCount }
    pullRequests { totalCount }
    issues { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const REPO_QUERY = `
query($login: String!, $after: String) {
  user(login: $login) {
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100, after: $after) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        name stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
      }
    }
  }
}`;

const login = config.username;
const u = (await gql(USER_QUERY, { login })).user;
if (!u) throw new Error(`User ${login} not found`);

const repos = [];
let after = null, repoTotal = 0;
do {
  const r = (await gql(REPO_QUERY, { login, after })).user.repositories;
  repoTotal = r.totalCount;
  repos.push(...r.nodes);
  after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (after);

const languages = {};
for (const repo of repos) for (const e of repo.languages.edges) {
  languages[e.node.name] ??= { size: 0, color: e.node.color };
  languages[e.node.name].size += e.size;
}

const cc = u.contributionsCollection;
const days = cc.contributionCalendar.weeks.flatMap(w => w.contributionDays).map(d => ({ date: d.date, count: d.contributionCount }));

const data = {
  fetchedAt: new Date().toISOString(),
  login: u.login,
  name: u.name,
  followers: u.followers.totalCount,
  stats: {
    commits: cc.totalCommitContributions,          // last 12 months
    pullRequests: u.pullRequests.totalCount,       // all time
    issues: u.issues.totalCount,                   // all time
    stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
    repos: repoTotal,
  },
  totalContributions: cc.contributionCalendar.totalContributions,
  calendar: days,
  languages,
};

await mkdir(join(here, 'data'), { recursive: true });
await writeFile(join(here, 'data', 'github.json'), JSON.stringify(data, null, 2));
console.log(`fetch: saved ${days.length} days, ${repos.length} repos, ${Object.keys(languages).length} languages.`);

// Avatar fallback for the header portrait (used only when profile/photo.jpg is missing).
try {
  const res = await fetch(`https://github.com/${login}.png?size=400`);
  if (res.ok) {
    await writeFile(join(here, 'data', 'avatar.png'), Buffer.from(await res.arrayBuffer()));
    console.log('fetch: saved avatar.');
  }
} catch (e) {
  console.log('fetch: could not download avatar:', e.message);
}
