import { check, hash, site, model, uuid } from './proof.mjs'
import pins from './pins.json' with { type: 'json' }

const alphabet = '0123456789abcdefghjkmnpqrstvwxyz'
export function resultId(song) {
  let n = BigInt('0x' + hash('mixtape/song/' + uuid(song)).slice(0, 32))
  let code = ''
  for (let i=0; i<26; i++, n /= 32n) code = alphabet[Number(n % 32n)] + code
  return 'n_' + code
}

export const format = value => JSON.stringify(value, null, 2) + '\n'
const compare = (a, b) => a.song < b.song ? -1 : a.song > b.song ? 1 : 0

// Scores from the earlier scales cannot be compared with this catalog.
const firstPublicEdition = 7

export function validate(row) {
  const {song, review, score, prompt, source, receiptId, outputSha384} = row
  uuid(song)
  uuid(review)
  check(row.model === model && typeof score === 'number' && Number.isInteger(score * 10) && score >= 0 && score <= 10 &&
    Number.isSafeInteger(prompt) && prompt >= firstPublicEdition && prompt <= pins.editions.length &&
    ['local-codex', 'volunteer-local'].includes(source) && typeof receiptId === 'string' && /^[0-9a-f]{64}$/.test(receiptId) &&
    typeof outputSha384 === 'string' && /^[0-9a-f]{96}$/.test(outputSha384), 'Invalid public record')
  check(format(row) === format({song, review, model, score, prompt, source, receiptId, outputSha384}), 'Unexpected field or field order')
}

export function addRecords(previous, current) {
  const rows = new Map()
  for (const row of current) {
    if (Number.isSafeInteger(row.prompt) && row.prompt > 0 && row.prompt < firstPublicEdition) continue
    validate(row)
    check(!rows.has(row.song), 'Repeated recording')
    rows.set(row.song, row)
  }
  for (const old of previous) {
    check(format(rows.get(old.song)) === format(old), 'Published record removed or changed. Review manually.')
  }
  return [...rows.values()].sort(compare)
}

export function render(records, replay) {
  const files = new Map()
  const rows = [...records].sort(compare)
  for (const field of ['song','review','receiptId']) {
    check(new Set(rows.map(r => r[field])).size === rows.length, 'Reused recording, review or receipt')
  }
  const table = ['# Listening catalog', '',
    'Each link opens a review and its original proof. The prompt number identifies which scoring instructions the model received.',
    '', '| Recording | Score out of 10 | Prompt | Proof |', '| --- | ---: | ---: | --- |']
  for (const row of rows) {
    validate(row)
    const {song, review, source, score, prompt} = row
    const id = resultId(song)
    const path = 'work/' + id.slice(2,4) + '/' + id + '/'
    check(!files.has(path + 'entry.yaml'), 'Node collision')
    const data = format(row)
    const digest = hash(data)
    const blob = 'input-blobs/' + digest
    const label = source === 'local-codex' ? 'Batch key' : 'Volunteer key'
    const page = site + '/song/' + song
    const evidence = site + '/api/songstruck/reviews/' + review + '/receipt'
    const ref = song.slice(0,8)
    const title = 'Recording ' + ref + ' scored ' + score.toFixed(1) + '/10'
    files.set(blob, data)
    files.set(path + 'entry.yaml', format({
      id, parent:'mixtape', kind:'result', title, shortLabel:ref, tags:['music'],
      targets:['uri:mixtape:' + song], meta:row, run:{cmd:['python3','-I','/work/run.py']}
    }))
    files.set(path + 'inputs.lock',format([{archiveId:'https',sha256:digest,
      canonicalId:'https://raw.githubusercontent.com/cobuildwithus/westmarch-mixtape/main/' + blob}]))
    files.set(path + 'run.py',replay)
    files.set(path + 'README.md', 'The model gave [this recording](' + page + ') ' + score.toFixed(1) +
      ' out of 10. The [original proof](' + evidence + ') uses a ' + label.toLowerCase() +
      '. Offline replay checks the archived score. Audio identity remains unconfirmed.\n')
    table.push('| [' + ref + '](' + page + ') | ' + score.toFixed(1) + ' | ' + prompt + ' | [' + label + '](' + evidence + ') |')
  }
  files.set('index.json',format(rows))
  files.set('CATALOG.md',table.join('\n') + '\n')
  return files
}
