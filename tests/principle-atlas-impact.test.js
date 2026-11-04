import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import canonicalize from 'canonicalize'
import { createPrincipleAtlasService } from '../src/principle-atlas.js'
import { validateRepository } from '../src/validator.js'

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const revision = 'a'.repeat(40)
const sha = value => createHash('sha256').update(value).digest('hex')
// Hash retained bytes and modes; do not traverse installed dependencies or Git
function tree(root) {
  return Object.fromEntries(fs.readdirSync(root, { withFileTypes: true }).filter(entry => !['.git', 'node_modules'].includes(entry.name)).flatMap(entry => {
    const path = join(root, entry.name)
    if (entry.isSymbolicLink()) return [[entry.name, 'symlink']]
    if (entry.isDirectory()) return Object.entries(tree(path)).map(([name, hash]) => [`${entry.name}/${name}`, hash])
    return [[entry.name, `${fs.statSync(path).mode & 0o777}:${sha(fs.readFileSync(path))}`]]
  }))
}
// Author an explicit labelled fixture judgment through the native input contract
function input(ids, corpusRevision, extra = {}) {
  return { title: 'Synthetic source-impact decision', reviewer: 'Scripted fixture operator', context: 'Synthetic public-corpus workflow, no human benefit claim.', applicability: 'Only a disposable test.', exceptions: ['Do not apply this fixture as real guidance.'], valueAssumptions: [], tradeoffs: [], judgment: 'Caller-authored synthetic judgment only.', principleIds: ids, expectedCorpusRevision: corpusRevision, ...extra }
}
// Cold-open impact through the supported standalone command
function cli(root, store, sourceId) {
  const child = spawnSync(process.execPath, ['bin/principle-atlas.js', 'decision', 'impact', '--root', root, '--owner-revision', revision, '--store', store, '--source-id', sourceId], { cwd: project, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  return JSON.parse(child.stdout)
}

// Native create/successor and cold CLI reads use a disposable copy of public source corpus
test('exact source impact distinguishes retained basis drift and observed branches without writes', () => {
  const temporary = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'principle-impact-')))
  const root = join(temporary, 'public-corpus'), store = join(temporary, 'journal')
  let originals = new Map()
  try {
    fs.cpSync(project, root, { recursive: true, filter(path) {
      const relative = path.slice(project.length + 1)
      return !['.git', 'node_modules', '.local'].some(name => relative === name || relative.startsWith(`${name}/`))
    } })
    const valid = validateRepository(root)
    assert.equal(valid.bag.errorCount, 0)
    const documents = valid.state.corpus.documents
    let pair
    for (const document of documents) {
      const byLabel = new Map(document.references.map(value => [value.label, value.sourceId]))
      const entries = document.entries.map(entry => ({ id: entry.id, sources: [...new Set(entry.claims.flatMap(claim => claim.citationLabels.map(label => byLabel.get(label)).filter(Boolean)))] }))
      for (const left of entries) for (const right of entries) {
        const shared = left.sources.find(id => right.sources.includes(id))
        if (left.id !== right.id && shared && new Set([...left.sources, ...right.sources]).size > 1) { pair = { ids: [left.id, right.id], sourceId: shared, path: document.path }; break }
      }
      if (pair) break
    }
    assert.ok(pair, 'public corpus supplies exact shared citations with another retained source')
    const writer = createPrincipleAtlasService({ root, store, ownerRevision: revision })
    const compared = writer.compare({ entryIds: pair.ids })
    const created = writer.createDecision({ requestId: randomUUID(), input: input(pair.ids, compared.corpusRevision) })
    assert.equal(created.status, 'confirmed')
    const parentId = created.result.id
    const children = [0, 1].map(number => writer.createSuccessor({ requestId: randomUUID(), input: input(pair.ids, compared.corpusRevision, { predecessorDecisionId: parentId, acknowledgedChangedBasis: false, judgment: `Synthetic branch ${number}; not adoption.` }) }))
    for (const child of children) assert.equal(child.status, 'confirmed')
    const before = tree(store), corpusBefore = tree(root)
    const reports = { initial: cli(root, store, pair.sourceId) }
    assert.equal(reports.initial.matches.length, 3)
    assert.equal(reports.initial.coverage.complete, true)
    assert.equal(reports.initial.matches.find(row => row.decisionId === parentId).lineage.observedPosition, 'branch')
    assert.equal(reports.initial.matches.filter(row => row.lineage.observedPosition === 'tip').length, 2)
    assert.ok(reports.initial.matches.every(row => row.change.categories.join() === 'unchanged'))
    assert.deepEqual(tree(store), before)
    assert.deepEqual(tree(root), corpusBefore)
    const reader = createPrincipleAtlasService({ root, store, ownerRevision: revision, readOnly: true })
    assert.throws(() => reader.decisionImpact({ sourceId: 'source title or alias' }), /exact SRC/ )
    const basis = created.result.versions[0].payload.basis
    const selectedOther = basis.sources.find(value => value.sourceId !== pair.sourceId).sourceId
    const globalOther = valid.state.sources.find(value => !basis.sources.some(source => source.sourceId === value.value.id)).value.id
    // Source metadata edits are local snapshot changes, never a fetched web-content claim
    for (const [name, id, category] of [['global', globalOther, 'global-only'], ['other', selectedOther, 'other-source-record'], ['queried', pair.sourceId, 'source-record']]) {
      const path = join(root, `sources/${id}.yaml`), prior = fs.readFileSync(path)
      originals.set(path, prior)
      const value = parse(prior.toString()); value.last_reviewed = value.last_reviewed === '2026-11-04' ? '2026-11-03' : '2026-11-04'
      fs.writeFileSync(path, stringify(value))
      assert.equal(validateRepository(root).bag.errorCount, 0)
      reports[name] = reader.decisionImpact({ sourceId: pair.sourceId })
      assert.ok(reports[name].matches.every(row => row.change.categories.includes(category)))
      fs.writeFileSync(path, prior); originals.delete(path)
    }
    const path = join(root, pair.path), prior = fs.readFileSync(path); originals.set(path, prior)
    fs.appendFileSync(path, '\n')
    assert.equal(validateRepository(root).bag.errorCount, 0)
    reports.selected = reader.decisionImpact({ sourceId: pair.sourceId })
    assert.ok(reports.selected.matches.every(row => row.change.categories.includes('selected-principle-basis')))
    fs.writeFileSync(path, prior); originals.delete(path)
    assert.equal(reader.readDecision({ decisionId: parentId }).currentness.status, 'current')
    assert.equal(reader.revisit({ decisionId: parentId }).decision.id, parentId)
    reports.followup = {}
    for (const operation of ['read', 'revisit']) {
      const child = spawnSync(process.execPath, ['bin/principle-atlas.js', 'decision', operation, '--root', root, '--owner-revision', revision, '--store', store, '--id', parentId], { cwd: project, encoding: 'utf8' })
      assert.equal(child.status, 0, child.stderr)
      reports.followup[operation] = JSON.parse(child.stdout)
      assert.equal(reports.followup[operation].decision.id, parentId)
    }
    reports.missing = reader.decisionImpact({ sourceId: 'SRC-999999' })
    assert.equal(reports.missing.source.status, 'missing')
    assert.deepEqual(reports.missing.matches, [])
    // A corrupt record is disclosed, and a removed parent is an unresolved exact edge
    const parentPath = join(store, 'decisions', `${parentId}.json`), parentBytes = fs.readFileSync(parentPath)
    fs.writeFileSync(parentPath, '{broken')
    reports.corrupt = reader.decisionImpact({ sourceId: pair.sourceId })
    assert.equal(reports.corrupt.coverage.complete, false)
    assert.ok(reports.corrupt.issues.some(row => row.decisionId === parentId))
    assert.ok(reports.corrupt.matches.every(row => row.lineage.predecessor.status === 'unreadable-parent'))
    fs.unlinkSync(parentPath)
    reports.missingParent = reader.decisionImpact({ sourceId: pair.sourceId })
    assert.ok(reports.missingParent.matches.every(row => row.lineage.predecessor.status === 'missing-parent'))
    assert.equal(reports.missingParent.coverage.storeComplete, true)
    assert.equal(reports.missingParent.coverage.lineageComplete, false)
    assert.equal(reports.missingParent.coverage.complete, false)
    const outside = join(temporary, 'never-read.json')
    fs.writeFileSync(outside, 'not a decision')
    fs.symlinkSync(outside, parentPath)
    reports.unsafe = reader.decisionImpact({ sourceId: pair.sourceId })
    assert.ok(reports.unsafe.issues.some(row => row.decisionId === parentId && /unsafe/.test(row.message)))
    assert.equal(fs.readFileSync(outside, 'utf8'), 'not a decision')
    fs.unlinkSync(parentPath)
    fs.writeFileSync(parentPath, parentBytes, { mode: 0o600 })
    // Resealed synthetic retained history exercises every stored version, not only latest
    const historical = structuredClone(created.result); historical.id = historical.requestId = randomUUID()
    const second = structuredClone(historical.versions[0].payload); second.version = 2
    historical.versions.push({ version: 2, payload: second, sha256: sha(canonicalize(second)) })
    const historicalPath = join(store, 'decisions', `${historical.id}.json`)
    fs.writeFileSync(historicalPath, JSON.stringify(historical), { mode: 0o600 })
    reports.versions = reader.decisionImpact({ sourceId: pair.sourceId })
    assert.deepEqual(reports.versions.matches.filter(row => row.decisionId === historical.id).map(row => row.version), [1, 2])
    fs.unlinkSync(historicalPath)
    // Current invalid/unavailable state never becomes unchanged
    const badSource = join(root, `sources/${pair.sourceId}.yaml`), bytes = fs.readFileSync(badSource); originals.set(badSource, bytes)
    fs.writeFileSync(badSource, 'not valid: [')
    reports.invalid = reader.decisionImpact({ sourceId: pair.sourceId })
    assert.equal(reports.invalid.corpus.status, 'invalid')
    assert.ok(reports.invalid.matches.every(row => row.change.nativeBasisStatus === 'invalid'))
    fs.writeFileSync(badSource, bytes); originals.delete(badSource)
    fs.renameSync(root, `${root}-away`)
    reports.unavailable = reader.decisionImpact({ sourceId: pair.sourceId })
    fs.renameSync(`${root}-away`, root)
    assert.equal(reports.unavailable.corpus.status, 'unavailable')
    assert.ok(reports.unavailable.matches.every(row => row.change.nativeBasisStatus === 'unavailable'))
    // Owner-private read-only permissions and synchronous write guards prove no mutation calls
    for (const path of [store, join(store, 'decisions'), join(store, 'requests')]) fs.chmodSync(path, 0o500)
    const saved = new Map(); const forbidden = ['mkdirSync', 'writeFileSync', 'renameSync', 'unlinkSync']
    try {
      for (const name of forbidden) { saved.set(name, fs[name]); fs[name] = () => { throw new Error(`forbidden write ${name}`) } }
      syncBuiltinESMExports()
      const guarded = createPrincipleAtlasService({ root, store, ownerRevision: revision, readOnly: true })
      assert.equal(guarded.decisionImpact({ sourceId: pair.sourceId }).matches.length, 3)
      for (const operation of ['createDecision', 'createSuccessor', 'recoverMutation']) assert.throws(() => guarded[operation]({ requestId: randomUUID(), input: {} }), /read-only/)
    } finally { for (const [name, value] of saved) fs[name] = value; syncBuiltinESMExports() }
    const recordPaths = fs.readdirSync(join(store, 'decisions')).map(name => join(store, 'decisions', name))
    for (const path of recordPaths) fs.chmodSync(path, 0o400)
    reports.readOnlyCli = cli(root, store, pair.sourceId)
    for (const path of recordPaths) fs.chmodSync(path, 0o600)
    for (const path of [store, join(store, 'decisions'), join(store, 'requests')]) fs.chmodSync(path, 0o700)
    assert.deepEqual(tree(store), before)
    assert.deepEqual(tree(root), corpusBefore)
    assert.equal(validateRepository(root).bag.errorCount, 0)
    if (process.env.PRINCIPLES_IMPACT_EVIDENCE) {
      fs.mkdirSync(process.env.PRINCIPLES_IMPACT_EVIDENCE, { recursive: true })
      fs.writeFileSync(join(process.env.PRINCIPLES_IMPACT_EVIDENCE, 'native-workflow.json'), JSON.stringify({ qualification: 'Disposable public corpus, caller-authored scripted decisions; no human benefit or web truth claim.', pair, created, children, reports, storeBefore: before, storeAfter: tree(store), corpusRestored: true }, null, 2))
    }
  } finally {
    for (const [path, bytes] of originals) if (fs.existsSync(dirname(path))) fs.writeFileSync(path, bytes)
    if (fs.existsSync(`${root}-away`)) fs.renameSync(`${root}-away`, root)
    for (const path of [store, join(store, 'decisions'), join(store, 'requests')]) if (fs.existsSync(path)) fs.chmodSync(path, 0o700)
    fs.rmSync(temporary, { recursive: true, force: true })
  }
})

// Constructor refusals do not initialize missing stores or follow unsafe directories
test('read-only stores refuse unsafe paths and create no folders or journals', () => {
  const temporary = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'principle-impact-path-')))
  try {
    const missing = join(temporary, 'missing')
    assert.throws(() => createPrincipleAtlasService({ root: project, store: missing, ownerRevision: revision, readOnly: true }))
    assert.equal(fs.existsSync(missing), false)
    const store = join(temporary, 'existing'); fs.mkdirSync(store, { mode: 0o700 }); fs.mkdirSync(join(store, 'decisions'), { mode: 0o700 })
    const reader = createPrincipleAtlasService({ root: project, store, ownerRevision: revision, readOnly: true })
    assert.equal(fs.existsSync(join(store, 'requests')), false)
    assert.throws(() => reader.recoverMutation({ requestId: randomUUID() }), /read-only/)
    assert.equal(fs.existsSync(join(store, 'requests')), false)
    fs.rmdirSync(join(store, 'decisions')); fs.symlinkSync(project, join(store, 'decisions'), 'dir')
    assert.throws(() => createPrincipleAtlasService({ root: project, store, ownerRevision: revision, readOnly: true }), /exact private/)
  } finally { fs.rmSync(temporary, { recursive: true, force: true }) }
})
