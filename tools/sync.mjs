import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, lstatSync } from 'node:fs'
import { dirname } from 'node:path'
import { addRecords, render } from './catalog.mjs'
import { check, site, uuid, verify } from './proof.mjs'

async function read(path, limit = 512 * 1024) {
  const response = await fetch(site + '/api/mixtape' + path,
    { redirect:'error', signal:AbortSignal.timeout(20000), headers:{accept:'application/json'} })
  check(response.ok && response.body && response.headers.get('content-type')?.includes('application/json'),
    'Public board unavailable')
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    check(size <= limit, 'Public response too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function fetchRows() {
  const [snapshot, config] = await Promise.all([read('?fresh=1', 16*1024*1024), read('/verifier')])
  const items = snapshot.songs.filter(item => item.status === 'reviewed')
  check(snapshot.configured && items.length === snapshot.reviewedCount && items.length > 0,
    'Incomplete or empty board')
  const rows = []
  for (let start = 0; start < items.length; start += 3) {
    const group = items.slice(start, start + 3)
    rows.push(...await Promise.all(group.map(async item => {
      const detail = await read('/songs/' + uuid(item.id) + '?revision=' + Date.now())
      const proof = await read('/reviews/' + uuid(detail.review.id) + '/receipt?revision=' + Date.now())
      return verify(item, detail, proof, config)
    })))
  }
  return rows
}

function walk(dir) {
  const result = []
  if (!existsSync(dir)) return result
  check(lstatSync(dir).isDirectory(), 'Expected a plain directory')
  for (const entry of readdirSync(dir, {withFileTypes:true})) {
    const name = dir + '/' + entry.name
    if (entry.isDirectory()) result.push(...walk(name))
    else {
      check(entry.isFile(), 'Unexpected file type in generated catalog')
      result.push(name)
    }
  }
  return result
}

function compare(files) {
  for (const file of [...walk('work'),...walk('input-blobs')]) {
    check(files.has(file), 'Unexpected file in generated catalog')
  }
  for (const [file, text] of files) {
    check(existsSync(file) && lstatSync(file).isFile() && readFileSync(file,'utf8') === text,
      'Public index and archived files disagree')
  }
}

async function main(mode) {
  check(['--sync','--check','--audit'].includes(mode), 'Use --sync, --check or --audit')
  const replay = readFileSync('tools/replay.py','utf8')
  const initial = !existsSync('index.json')
  const prior = initial ? [] : JSON.parse(readFileSync('index.json','utf8'))
  if (initial) check(mode === '--sync' && !walk('work').length && !walk('input-blobs').length &&
    !existsSync('CATALOG.md'), 'Missing initial catalog')
  else {
    check(prior.length > 0, 'Empty catalog')
    compare(render(prior,replay))
  }
  if (mode === '--check') {
    console.log('Consistent local records',prior.length)
    return
  }
  const next = addRecords(prior,await fetchRows())
  check(next.length > 0, 'No eligible public results')
  const files = render(next,replay)
  if (mode === '--sync') {
    // No filesystem changes until every signature and existing entry has passed.
    for (const [file,text] of files) {
      if (existsSync(file) && readFileSync(file,'utf8') === text) continue
      mkdirSync(dirname(file),{recursive:true})
      writeFileSync(file,text,{flag:file === 'index.json' || file === 'CATALOG.md' ? 'w' : 'wx'})
    }
    compare(files)
  }
  console.log('Verified signed reviews',next.length,'previously archived',prior.length)
}

main(process.argv[2]).catch(e => {
  // JSON parsing errors may contain arbitrary remote text.
  console.error(e?.constructor === Error ? e.message : 'Catalog verification failed')
  process.exitCode = 1
})
