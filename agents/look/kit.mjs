#!/usr/bin/env node
/**
 * Files for the look reviewers (README.md): the Marville references, blind packets for the judges,
 * and the tally of their answers.
 *
 *     node agents/look/kit.mjs refs
 *     node agents/look/kit.mjs packets --shots shots/ab --out review
 *     node agents/look/kit.mjs tally --packets review --answers review/answer-1.txt,review/answer-2.txt,review/answer-3.txt
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { packet, parseAnswer, tally, tallyMarkdown, unblind, verdict } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CACHE = join(HERE, 'cache')
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'))

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    shots: { type: 'string' },
    out: { type: 'string' },
    packets: { type: 'string' },
    answers: { type: 'string' },
    aims: { type: 'string', default: '' },
    judges: { type: 'string', default: '3' },
    seed: { type: 'string' },
    help: { type: 'boolean', short: 'h' }
  }
})

const USAGE = `Usage: node agents/look/kit.mjs <command> [options]

  refs                                         fetch the Marville references to agents/look/cache/
  packets --shots DIR --out DIR [--judges 3] [--seed N]
                                               blind packets, one per judge. DIR is the output of
                                               "shots.mjs ab" (pairs of the changed shots) or of
                                               "shots.mjs shoot" (single shots, for a baseline)
  tally --packets DIR --answers A,B,C [--aims SHOT,SHOT]
                                               unblind the judges' answers, count the votes, apply the merge rule`

const references = () => readJson(join(HERE, 'references.json')).references
const cached = (r) => join(CACHE, `${r.id.split(':').pop()}.jpg`)

async function refs() {
  mkdirSync(CACHE, { recursive: true })
  for (const r of references()) {
    const file = cached(r)
    if (existsSync(file)) {
      console.log(`${r.id}: cached`)
      continue
    }
    // The museum's resized copy first, then its original; the server often cuts a transfer short, so try again.
    const urls = [r.image, r.image.replace('/styles/pm_diaporama_zoom/public/', '/')]
    let body
    for (const url of urls) {
      for (let attempt = 0; attempt < 3 && !body; attempt++) {
        try {
          const res = await fetch(url, { headers: { 'user-agent': 'rue-par-rue look review' } })
          const got = res.ok ? Buffer.from(await res.arrayBuffer()) : null
          // A whole JPEG ends with FF D9; a cut transfer does not.
          if (got && got.length > 1000 && got[got.length - 2] === 0xff && got[got.length - 1] === 0xd9) body = got
        } catch {}
      }
      if (body) break
    }
    if (!body) throw new Error(`${r.id}: could not fetch ${r.image}`)
    writeFileSync(file, body)
    console.log(`${r.id}: fetched (${r.title})`)
  }
}

function packets() {
  const dir = args.shots
  const pairs = existsSync(join(dir, 'changes.json'))
  const meta = readJson(join(pairs ? join(dir, 'after') : dir, 'meta.json'))
  const roles = Object.fromEntries(meta.shots.map((s) => [s.id, s.role]))
  let shots
  if (pairs) {
    const changes = readJson(join(dir, 'changes.json'))
    shots = changes.changed.filter((id) => ['target', 'guard'].includes(roles[id]))
  } else shots = meta.shots.filter((s) => s.role !== 'walk').map((s) => s.id)
  if (!shots.length) {
    console.log('No target or guard shot changed: nothing for the judges.')
    return
  }
  const judgeRefs = references().filter((r) => r.judge)
  for (const r of judgeRefs) if (!existsSync(cached(r))) throw new Error(`Reference ${r.id} is not fetched: run "node agents/look/kit.mjs refs" first.`)
  const out = args.out
  const seed = args.seed ? Number(args.seed) : Math.floor(Math.random() * 2 ** 31)
  mkdirSync(join(out, 'keys'), { recursive: true })
  writeFileSync(join(out, 'keys', 'roles.json'), JSON.stringify({ seed, pairs, roles }, null, 1) + '\n')
  for (let j = 1; j <= Number(args.judges); j++) {
    const key = packet(shots, seed + j * 7919, pairs)
    const jd = join(out, `judge-${j}`)
    mkdirSync(jd, { recursive: true })
    for (const it of key.items)
      for (const label of ['A', 'B']) {
        if (!it[label]) continue
        const from = pairs ? join(dir, it[label], `${it.shot}.png`) : join(dir, `${it.shot}.png`)
        copyFileSync(from, join(jd, `${it.item}-${label}.png`))
      }
    judgeRefs.forEach((r, i) => copyFileSync(cached(r), join(jd, `reference-${i + 1}.jpg`)))
    // What the judge may read: item names and file names, nothing that says which build or which shot.
    writeFileSync(
      join(jd, 'items.json'),
      JSON.stringify({ mode: pairs ? 'pairs' : 'single', references: judgeRefs.map((_, i) => `reference-${i + 1}.jpg`), items: key.items.map((it) => ({ item: it.item, files: ['A', 'B'].filter((l) => it[l]).map((l) => `${it.item}-${l}.png`) })) }, null, 1) + '\n'
    )
    writeFileSync(join(out, 'keys', `judge-${j}.json`), JSON.stringify(key, null, 1) + '\n')
  }
  console.log(`${args.judges} packets of ${shots.length} ${pairs ? 'pairs' : 'shots'} in ${resolve(out)} (seed ${seed}). Give each judge only its judge-N folder.`)
}

function tallyCommand() {
  const dir = args.packets
  const { roles } = readJson(join(dir, 'keys', 'roles.json'))
  const files = args.answers.split(',').map((f) => f.trim()).filter(Boolean)
  const judged = files.map((f, i) => unblind(parseAnswer(readFileSync(f, 'utf8')), readJson(join(dir, 'keys', `judge-${i + 1}.json`))))
  const rows = tally(judged, roles)
  const aims = args.aims.split(',').map((s) => s.trim()).filter(Boolean)
  const v = rows.some((r) => r.after) ? verdict(rows, aims) : null
  writeFileSync(join(dir, 'tally.json'), JSON.stringify({ judges: files.length, verdict: v, rows }, null, 1) + '\n')
  writeFileSync(join(dir, 'tally.md'), tallyMarkdown(rows))
  console.log(tallyMarkdown(rows))
  if (v) {
    console.log(v.pass ? 'Judges: PASS' : 'Judges: FAIL')
    console.log(`  wins: ${v.wins.join(', ') || 'none'}`)
    console.log(`  losses: ${v.losses.join(', ') || 'none'}`)
    if (v.missed.length) console.log(`  aimed at but not won: ${v.missed.join(', ')}`)
    if (v.newDefects.length) console.log(`  new defects: ${v.newDefects.join('; ')}`)
    return v.pass ? 0 : 1
  }
  return 0
}

async function main() {
  const command = positionals[0]
  if (args.help || !command) {
    console.log(USAGE)
    return 0
  }
  const need = (...names) => {
    for (const n of names) if (!args[n]) throw new Error(`${command} needs --${n}`)
  }
  if (command === 'refs') return (await refs(), 0)
  if (command === 'packets') return (need('shots', 'out'), packets(), 0)
  if (command === 'tally') return (need('packets', 'answers'), tallyCommand())
  throw new Error(`Unknown command "${command}"\n\n${USAGE}`)
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err.message)
    process.exit(2)
  }
)
