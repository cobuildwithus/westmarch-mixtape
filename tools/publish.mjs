import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { signVerdict } from './sign-verdict.mjs'
import { check } from './proof.mjs'

const origin = 'https://westmarch.org'
const api = origin + '/api/v2/'
const git = (...args) => execFileSync('git',args,{ encoding:'utf8', stdio:['ignore','pipe','ignore'] }).trim()
const read = file => JSON.parse(readFileSync(file, 'utf8'))

export function validateBundle(bundle, current, commit, previous, count) {
  const {frontier,entries} = bundle
  check(frontier.slug === 'mixtape' && frontier.nodeId === 'mixtape' &&
    frontier.repoUrl === 'https://github.com/cobuildwithus/westmarch-mixtape' &&
    (!current.repoUrl || current.repoUrl === frontier.repoUrl), 'Unexpected frontier repository')
  check(current.node.id === 'mixtape' && entries.length === count + 1 && count >= 0 &&
    entries[0].gitSha === commit && entries[0].id === 'mixtape' && entries[0].parent === 'westmarch' &&
    entries.slice(1).every(e => e.parent === 'mixtape' && e.frontierSlug === 'mixtape' && e.kind === 'result'),
    'Incomplete frontier')
  check(Buffer.byteLength(JSON.stringify(bundle)) < 2 * 1024 * 1024, 'Tree exceeds publisher request limit')
  if (!current.node.gitSha) {
    check(current.node.childrenCount === 0, 'Cannot replace an existing tree without its revision')
    return
  }
  check(previous.size === current.node.childrenCount, 'Unexpected remote result count')
  // The scale transition can retire only the exact catalog approved for reset.
  if (count === 0 && current.node.gitSha === 'ba31d8e86739fccf420cb1541228ba84b7763a81' &&
      previous.size === 12) return
  const revisions = new Map(entries.map(e => [e.id,e.gitSha]))
  for (const [id, sha] of previous) check(revisions.get(id) === sha, 'An existing result would change')
}

const request = async (url, init = {}) => {
  const response = await fetch(url, { ...init, redirect:'error', signal:AbortSignal.timeout(125000) })
  check(response.ok, 'Publication request failed with HTTP ' + response.status)
  return response.json()
}

// The node endpoint can return a cached generation for up to 35 seconds.
// Use a unique query for every read and wait for the just-published revision.
export async function readRoot() {
  const url = api + 'nodes/mixtape?skipBoard=1&read=' + crypto.randomUUID()
  return request(url, {cache:'no-store'})
}

export async function confirmRelease(head, count, readCurrent=readRoot,
  pause=ms => new Promise(done => setTimeout(done,ms))) {
  for (const ms of [0, 400, 1200, 3000, 6000]) {
    if (ms) await pause(ms)
    const root = await readCurrent()
    if (root.node.gitSha === head && root.node.childrenCount === count) return
  }
  throw Error('Live revision confirmation timed out')
}

async function publish() {
  const env = process.env
  check(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === 'cobuildwithus/westmarch-mixtape' &&
    env.GITHUB_REF === 'refs/heads/main' && ['schedule','workflow_dispatch','push'].includes(env.GITHUB_EVENT_NAME),
    'Publication is limited to the production workflow')
  const head = git('rev-parse','HEAD')
  check(head === env.RELEASE_REVISION && !git('status','--porcelain'), 'Expected a clean release revision')
  const bundle = JSON.parse(execFileSync('python3',['-I','tools/check-entries.py','--bundle'],
    {encoding:'utf8',maxBuffer:4*1024*1024}))
  const current = await readRoot()
  const base = current.node.gitSha
  const previous = new Map()
  if (base) {
    check(/^[a-f0-9]{40}$/.test(base), 'Unexpected remote revision')
    git('merge-base','--is-ancestor',base,head)
    for (const line of git('ls-tree','-rd',base,'--','work/').split('\n')) {
      const m = line.match(/^040000 tree ([a-f0-9]{40})\twork\/[a-z0-9]{2}\/(n_[a-z0-9]{26})$/)
      if (m) previous.set(m[2],m[1])
    }
  }
  const count = read('index.json').length
  validateBundle(bundle,current,head,previous,count)
  const oidcURL = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL)
  oidcURL.searchParams.set('audience',origin)
  const oidc = await request(oidcURL, { headers:{authorization:'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN} })
  check(typeof oidc.value === 'string' && oidc.value.length > 0, 'GitHub did not issue a publisher identity')
  const post = (path, body) => request(api + path, {method:'POST', body:JSON.stringify(body),
    headers:{authorization:'Bearer ' + oidc.value,'content-type':'application/json'}})
  const jobs = env.RUNNER_TEMP + '/jobs'
  const signing = env.WESTMARCH_V2_VERIFIER_SIGNING_KEY
  const files = readdirSync(jobs).filter(f => f.endsWith('.json'))
  check(files.length === count, 'Missing offline replay')
  const revisions = new Map(bundle.entries.slice(1).map(e => [e.id,e.gitSha]))
  for (const file of files) {
    const report = read(jobs + '/' + file)
    const id = report.job.entry.id
    check(file === id + '.json' && report.commitSha === head && report.verdict.outcome === 'pass' &&
      report.gitSha === revisions.get(id), 'Replay did not pass for this revision')
    if (signing && (!previous.has(id) || env.GITHUB_EVENT_NAME === 'workflow_dispatch')) {
      await post('receipts',signVerdict(report,signing))
    }
  }
  await post('tree/publish',bundle)
  await confirmRelease(head, count)
  console.log('Published',count,'results.',signing ? 'Replay signer enabled.' : 'Public records only.')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publish().catch(() => { console.error('Publication stopped. Check the revision, replay and publisher setup.'); process.exitCode = 1 })
}
