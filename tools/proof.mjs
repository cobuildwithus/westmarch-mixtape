import { createHash } from 'node:crypto'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { slh_dsa_sha2_256f } from '@noble/post-quantum/slh-dsa.js'
import pins from './pins.json' with { type: 'json' }

export const site = 'https://mixtape-listens.vercel.app'
export const model = 'gpt-6.3-astra'
export const hash = (input, algorithm = 'sha256') => createHash(algorithm).update(input).digest('hex')
const digest = input => hash(input, 'sha384')
const context = Buffer.from('noldor/pq-dual-receipt/v1')

export function check(condition, reason) {
  if (!condition) throw new Error(reason)
}

export function uuid(id) {
  check(typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id), 'Invalid identifier')
  return id
}

function bytes(hex, size) {
  check(typeof hex === 'string' && hex.length === size * 2 && /^[\da-f]+$/.test(hex), 'Invalid proof encoding')
  return Buffer.from(hex, 'hex')
}

function keyParts(key) {
  const ml = bytes(key.mldsa87_pk_hex, 2592)
  const slh = bytes(key.slhdsa_sha2_256f_pk_hex, 64)
  const h = createHash('sha384').update('noldor/pq-dual-vk/v1')
  for (const part of [ml, slh]) {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(part.length)
    h.update(length).update(part)
  }
  return { ml, slh, fingerprint: h.digest('hex') }
}

export function verifySignature(summary, source, config) {
  const { ml, slh, fingerprint } = keyParts(summary.verifier_pubkey)
  if (source === 'local-codex') {
    check(fingerprint === pins.operator && keyParts(config.localBatchPublicKey).fingerprint === fingerprint,
      'Unexpected batch key')
  } else {
    check(source === 'volunteer-local' && fingerprint !== pins.operator, 'Unsupported signing method')
    for (const key of [config.publicKey, config.localBatchPublicKey].filter(Boolean)) {
      const reserved = keyParts(key)
      check(!ml.equals(reserved.ml) && !slh.equals(reserved.slh), 'Reserved key on a volunteer review')
    }
  }
  const p = summary.payload
  check(p.protocol === 'noldor-cnsa2-summary-v1', 'Unsupported protocol')
  const msg = Buffer.from(p.protocol + '\0' + JSON.stringify(p))
  check(ml_dsa87.verify(bytes(summary.mldsa87_sig_hex, 4627), msg, ml, { context }) &&
    slh_dsa_sha2_256f.verify(bytes(summary.slhdsa_sha2_256f_sig_hex, 49856), msg, slh, { context }),
    'Invalid dual signature')
  return hash(msg)
}

function checkTurn(p, claim, start, end) {
  const expected = {
    host: 'chatgpt.com', task_id: uuid(claim), turns_count: 1, assurance_tier: 'api-provenance',
    min_reasoning_effort: 'high', policy_verified: true, strict_anti_forcing_ok: true,
    pure_single_user_turn: false, all_turns_completed_2xx: true, had_session_abort_or_error: false,
    chain_verified: true, anti_body_tamper_ok: true, anti_body_tamper_mode: 'relay-attested-close-audit',
    strict_body_zk_all_turns: false, tools_seen: true, commit_before_decrypt: true,
    verifier_require_commit_before_decrypt: true, zero_retention: true, nullifier_source: 'qs2-jwt:chatgpt_user_id'
  }
  check(Object.entries(expected).every(([k,v]) => p[k] === v) &&
    (!('tool_calls_seen' in p) || p.tool_calls_seen === false) &&
    !('initial_prompt_text' in p || 'final_output_text' in p) &&
    JSON.stringify(p.models_used) === JSON.stringify([model]), 'Invalid listening session')
  const from = Date.parse(p.timestamp_start_utc)
  const to = Date.parse(p.timestamp_end_utc)
  check(Date.parse(start) - 30000 <= from && from <= to && to <= Date.parse(end) + 30000 &&
    to <= Date.now() + 30000, 'Inconsistent listening dates')
}

function edition(config, proof, p, video) {
  const { fileId, youtubeId, audioSha384 } = proof.recording
  check(video === youtubeId && /^[\w-]{11}$/.test(video) &&
    /^local-[0-9a-f-]{36}$/.test(fileId) && /^[\da-f]{96}$/.test(audioSha384), 'Wrong recording declaration')
  uuid(fileId.slice(6))
  const ref = digest(JSON.stringify(['mixtape/recording/v1', proof.claimId, video, fileId, audioSha384]))
  for (const prompt of config.reviewPrompts) {
    const index = pins.editions.indexOf(digest(prompt))
    if (index >= 0 && digest(prompt + '\n\nSession reference (omit from your answer) ' + ref) === p.initial_prompt_sha384)
      return index + 1
  }
  throw new Error('Unrecognized prompt or recording reference')
}

// All prose and listener data stay in memory. Only these fixed fields leave the verifier.
export function verify(item, detail, proof, config) {
  const { song, review } = detail
  check(song.id === uuid(item.id) && song.status === 'reviewed' && item.status === 'reviewed' &&
    song.youtubeId === item.youtubeId && song.provenance === review.provenance &&
    item.provenance === review.provenance && review.model === model, 'Recording mismatch')
  const summary = proof.receipt.summary
  const p = summary.payload
  checkTurn(p, proof.claimId, song.createdAt, review.createdAt)
  const prompt = edition(config, proof, p, song.youtubeId)
  const receiptId = verifySignature(summary, review.provenance, config)
  check(receiptId === review.receiptId && digest(proof.review) === p.final_output_sha384, 'Receipt mismatch')
  const answer = JSON.parse(proof.review)
  check(typeof answer.text === 'string' && answer.text.trim() && answer.text === review.text &&
    typeof answer.excerpt === 'string' && answer.excerpt === song.excerpt && item.excerpt === song.excerpt &&
    typeof answer.score === 'number' && Number.isInteger(answer.score * 10) &&
    answer.score >= 0 && answer.score <= 10 && answer.score === review.score &&
    answer.score === song.score && answer.score === item.score, 'Review differs from signed output')
  return { song: song.id, review: uuid(review.id), model, score: answer.score, prompt,
    source: review.provenance, receiptId, outputSha384: p.final_output_sha384 }
}
