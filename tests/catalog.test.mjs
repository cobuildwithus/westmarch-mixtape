import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_256f } from '@noble/post-quantum/slh-dsa.js'
import { addRecords, render, resultId } from '../tools/catalog.mjs'
import { hash, model, verifySignature } from '../tools/proof.mjs'
import { validateBundle, confirmRelease } from '../tools/publish.mjs'
import { readFileSync } from 'node:fs'

function sample() {
  return {song: randomUUID(), review: randomUUID(), model, score: 6.1, prompt: 7,
    source: 'volunteer-local', receiptId: hash(randomUUID()), outputSha384: hash(randomUUID(),'sha384')}
}

test('same recording has the same Westmarch node and locked input across imports', () => {
  const a = sample(), b = sample()
  assert.deepEqual(render([a,b],'demo'),render([b,a],'demo'))
  const files = render([a],'demo')
  const id = resultId(a.song)
  assert.match(id,/^n_[0-7][0-9a-hjkmnp-tv-z]{25}$/)
  const prefix = 'work/' + id.slice(2,4) + '/' + id + '/'
  const [lock] = JSON.parse(files.get(prefix+'inputs.lock'))
  assert.equal(hash(files.get('input-blobs/'+lock.sha256)),lock.sha256)
  assert.equal(JSON.parse(files.get(prefix+'entry.yaml')).meta.song, a.song)
})

test('an earlier edition stays excluded when a different response replaces it on the same song', () => {
  const first = sample()
  const legacy = Array.from({length:6}, (_,i)=>({...first,prompt:i+1}))
  const fresh = { ...sample(), song: first.song }
  assert.deepEqual(addRecords([],legacy),[])
  assert.deepEqual(addRecords([],legacy.concat(fresh)), [fresh])
  assert.throws(()=>render(legacy, 'demo'))
  assert.throws(()=>addRecords([fresh],legacy))
  assert.throws(()=>addRecords([],[{...first,prompt:0}]))
  assert.throws(()=>addRecords([],[{...first,prompt:8}]))
})

test('zero reviews has a valid index and cannot erase results during sync', () => {
  const files = render(addRecords([], []), 'demo')
  assert.deepEqual(JSON.parse(files.get('index.json')), [])
  assert.equal(files.size, 2)
  assert.throws(()=>addRecords([sample()], []))
})

test('only the last catalog on the old scale may transition to an empty frontier', () => {
  const frontier = JSON.parse(readFileSync('frontier.json','utf8'))
  const root = {id:frontier.nodeId,parent:'westmarch',gitSha:'e'.repeat(40)}
  const catalog = {frontier,entries:[root]}
  const node = {id:frontier.nodeId,gitSha:'ba31d8e86739fccf420cb1541228ba84b7763a81',childrenCount:12}
  const prior = new Map(Array.from({length:12},()=>[resultId(randomUUID()),'b'.repeat(40)]))
  validateBundle(catalog,{node},root.gitSha,prior,0)
  assert.throws(()=>validateBundle(catalog,{node:{...node,gitSha:'f'.repeat(40)}},root.gitSha,prior,0))
  assert.throws(()=>validateBundle(catalog,{node:{...node,childrenCount:11}},root.gitSha,prior,0))
  validateBundle(catalog,{node:{...node,gitSha:root.gitSha,childrenCount:0}},root.gitSha,new Map(),0)
})

test('a missing result, replayed proof or edited score stops the batch', () => {
  const a = sample(), b = sample()
  assert.throws(()=>addRecords([a],[b]))
  assert.throws(()=>addRecords([],[a,a]))
  assert.throws(()=>addRecords([a],[{...a,score:5.2}]))
  assert.throws(()=>render([a,{...b,receiptId:a.receiptId}],'demo'))
  assert.throws(()=>render([{...a,score:12}],'demo'))
  assert.throws(()=>render([{...a,song:'../'}],'demo'))
})

test('only the fixed public fields can enter a shard', () => {
  for (const key of ['audio','reviewBody','account','email','names','listener','key','session']) {
    assert.throws(()=>render([{...sample(),[key]:'dummy'}], 'demo'))
  }
})

test('both Noldor signatures bind the payload and a fresh key cannot claim batch ownership', () => {
  const ml = ml_dsa87.keygen(), slh = slh_dsa_sha2_256f.keygen()
  const toHex = data => Buffer.from(data).toString('hex')
  const payload = {protocol:'noldor-cnsa2-summary-v1',test:randomUUID()}
  const msg = Buffer.from(payload.protocol + '\0' + JSON.stringify(payload))
  const options = {context: Buffer.from('noldor/pq-dual-receipt/v1')}
  const summary = {payload,verifier_pubkey:{
    mldsa87_pk_hex:toHex(ml.publicKey), slhdsa_sha2_256f_pk_hex:toHex(slh.publicKey)},
    mldsa87_sig_hex:toHex(ml_dsa87.sign(msg,ml.secretKey,options)),
    slhdsa_sha2_256f_sig_hex:toHex(slh_dsa_sha2_256f.sign(msg,slh.secretKey,options))}
  const check = value => verifySignature(value,'volunteer-local',{})
  assert.equal(check(summary),hash(msg))
  assert.throws(()=>verifySignature(summary,'local-codex',{localBatchPublicKey:summary.verifier_pubkey}))
  assert.throws(()=>check({...summary,payload:{...payload,test:randomUUID()}}))
  for (const key of ['mldsa87_sig_hex','slhdsa_sha2_256f_sig_hex']) {
    const signature = summary[key]
    assert.throws(()=>check({...summary,[key]:(signature[0]==='0'?'1':'0')+signature.slice(1)}))
  }
})

test('publication waits for the new revision and matching count, then stops retrying', async () => {
  const pages = [
    { node: {gitSha: 'old', childrenCount: 4} },
    { node: {gitSha: 'new', childrenCount: 2} },
    { node: {gitSha: 'new', childrenCount: 4} }
  ]
  const pause = async () => {}
  await confirmRelease('new',4,async () => pages.shift(),pause)
  assert.equal(pages.length,0)
  await assert.rejects(confirmRelease('new',4,async () => ({node: {gitSha:'old',childrenCount:4}}),pause))
})

test('a new frontier cannot drop existing nodes or replace another repository', () => {
  const frontier = JSON.parse(readFileSync('frontier.json','utf8'))
  const root = {id:'mixtape',parent:'westmarch',gitSha:'a'.repeat(40)}
  const node = {id:resultId(randomUUID()),parent:'mixtape',kind:'result',frontierSlug:'mixtape',gitSha:'b'.repeat(40)}
  const bundle = {frontier,entries:[root,node]}
  const current = {node:{id:'mixtape',gitSha:null,childrenCount:0}}
  const check = (state,old=new Map())=>validateBundle(bundle,state,root.gitSha,old,1)
  check(current)
  assert.throws(()=>check({...current,repoUrl:'https://example.invalid/other'}))
  assert.throws(()=>check({node:{...current.node,childrenCount:1}}))
  const prior = {node:{...current.node,childrenCount:1,gitSha:'c'.repeat(40)}}
  assert.throws(()=>check(prior))
  assert.throws(()=>check(prior,new Map([[node.id,'d'.repeat(40)]])))
  check(prior,new Map([[node.id,node.gitSha]]))
})
