// tests/field-guide.test.js - Verify field-guide bindings and diagnostic boundaries.


import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import canonicalize from 'canonicalize'
import { createFieldGuideService } from '../src/field-guide.js'
import { createPrincipleAtlasService } from '../src/principle-atlas.js'
import { validateRepository } from '../src/validator.js'
import { syntheticStudyText, writeSyntheticStudyRepository } from './fixtures/study-repository.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const revision = 'a'.repeat(40)

function copySyntheticRepository(destination) {
  cpSync(root, destination, {
    recursive: true,
    filter(source) {
      const relative = source.startsWith(`${root}/`) ? source.slice(root.length + 1) : ''
      return relative !== '.git' && !relative.startsWith('.git/') && relative !== 'node_modules' && !relative.endsWith('/node_modules') && !relative.startsWith('.local/')
    }
  })
  const modules = process.env.PRINCIPLES_ATLAS_TEST_NODE_MODULES || join(root, 'node_modules')
  if (existsSync(modules)) symlinkSync(modules, join(destination, 'node_modules'), 'dir')
}

function pairIn(repository, { sibling = false } = {}) {
  const validation = validateRepository(repository)
  assert.equal(validation.bag.errorCount, 0, validation.bag.sorted().slice(0, 5).map((item) => `${item.path}: ${item.code}`).join('\n'))
  const documents = validation.state.corpus.documents
  const document = documents.find((candidate) => candidate.frontmatter.status === 'active' && candidate.entries.length >= 2 && (!sibling || documents.some((other) => other.path !== candidate.path && other.frontmatter.domain === candidate.frontmatter.domain)))
  assert.ok(document, 'synthetic repository has an active file with two principles')
  const ids = document.entries.slice(0, 2).map((entry) => entry.id)
  const atlas = createPrincipleAtlasService({ root: repository, ownerRevision: revision })
  const citedLabel = document.entries[0].statement.citationLabels[0]
  const sourceId = document.references.find((reference) => reference.label === citedLabel)?.sourceId
  assert.ok(sourceId, 'selected principle has an exact cited source identity')
  return { ids, corpusRevision: atlas.compare({ entryIds: ids }).corpusRevision, sourceId, document }
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

// A self-consistent saved guide with a valid digest, as an old or foreign writer could have produced.
function resealed(guide, change) {
  const { guideSha256, ...body } = structuredClone(guide)
  change(body)
  return { ...body, guideSha256: createHash('sha256').update(canonicalize(body), 'utf8').digest('hex') }
}

// Edit only one principle title: visible in Context, but not bound by claim-review hashes.
function reviseTitle(repository, documentPath, entryId) {
  const path = join(repository, documentPath)
  const original = readFileSync(path, 'utf8')
  const edited = original.replace(new RegExp(`(### ${entryId} \\S+ [^\\n]+)`), '$1 (synthetic revision)')
  assert.notEqual(edited, original, 'synthetic principle heading is revisable')
  writeFileSync(path, edited)
  const revised = validateRepository(repository).state.corpus.documents.find((document) => document.path === documentPath)
  writeFileSync(path, edited.replace(/(reviewed_content_sha256: )(['"]?)[a-f0-9]{64}\2/, `$1$2${revised.semanticSha256}$2`))
  assert.equal(validateRepository(repository).bag.errorCount, 0, 'revised synthetic title keeps the repository valid')
  return () => writeFileSync(path, original)
}

function reviseReviewedDate(repository, relativePath) {
  const path = join(repository, relativePath)
  const original = readFileSync(path, 'utf8')
  const edited = original.replace(/last_reviewed: '([^']+)'/, (_, date) => `last_reviewed: '${date === '2026-11-02' ? '2026-11-01' : '2026-11-02'}'`)
  assert.notEqual(edited, original, 'synthetic source record has a reviewed date to revise')
  writeFileSync(path, edited)
  return () => writeFileSync(path, original)
}

function request(pair) {
  return {
    task: 'Synthetic review task with two scoped considerations.',
    selectionRationale: 'Both principles affect the requested decision, with different operating conditions.',
    principleIds: pair.ids,
    expectedCorpusRevision: pair.corpusRevision,
    conflictReview: 'Caller reviewed this selected pair; semantic conflict remains a human judgment.',
    conflicts: [{ principleIds: pair.ids, description: 'Speed and completeness can pull in different directions.', resolutionStatus: 'conditional', precedence: 'Use conditional precedence.', rationale: 'The immediate risk determines the order of work.', conditions: 'Escalate urgent risk first; otherwise preserve the complete review path.' }],
    exceptionNotes: [{ principleId: pair.ids[0], exception: 'Defer the slower step during immediate risk.', scope: 'Urgent response only; document and resume review afterward.' }],
    coverageUnknowns: [{ area: 'Unrepresented operating conditions', reason: 'No separate semantic coverage review was supplied.' }]
  }
}

test('field guide is a cold-readable, source-bound standard export and refuses changed corpus input', (t) => {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'principles-field-guide-')))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const corpus = join(temporary, 'corpus')
  copySyntheticRepository(corpus)
  const selected = pairIn(corpus)
  const spec = request(selected)
  const requestPath = join(temporary, 'request.json')
  const guidePath = join(temporary, 'guide.json')
  writeFileSync(requestPath, JSON.stringify(spec))
  const bin = join(root, 'bin/field-guide.js')
  const common = ['--root', corpus, '--owner-revision', revision]
  const create = spawnSync(process.execPath, [bin, 'create', ...common, '--input', requestPath, '--output', guidePath], { cwd: corpus, encoding: 'utf8' })
  assert.equal(create.status, 0, create.stderr)
  const guide = JSON.parse(readFileSync(guidePath, 'utf8'))
  assert.equal(guide.schema, 'principles.field-guide/1')
  assert.equal(guide.context.profile, 'standard')
  assert.equal(guide.context.usage, 'qualified-guidance')
  assert.ok(guide.context.entries.every((entry) => entry.status === 'active' && Array.isArray(entry.why) && Array.isArray(entry.practices) && Array.isArray(entry.applicability)))
  assert.ok(guide.context.entries.every((entry) => entry.source_ids.every((id) => entry.source_inputs.some((source) => source.id === id))))
  assert.equal(guide.conflicts.declared[0].provenance, 'caller-asserted')
  assert.equal(guide.conflicts.declared[0].resolutionStatus, 'conditional')
  assert.equal(guide.exceptions.callerNotes[0].scope, 'Urgent response only; document and resume review afterward.')
  assert.ok(guide.exceptions.authoredApplicability.every((entry) => Array.isArray(entry.claims)))
  assert.equal(guide.comparison.semanticConflicts.startsWith('unknown'), true)
  assert.equal(guide.coverage.semanticCoverage.startsWith('unknown'), true)
  assert.equal(guide.authority.activated, false)

  const coldRead = spawnSync(process.execPath, [bin, 'read', ...common, '--input', guidePath], { cwd: corpus, encoding: 'utf8' })
  assert.equal(coldRead.status, 0, coldRead.stderr)
  assert.equal(JSON.parse(coldRead.stdout).status, 'current')

  const unresolved = request(selected)
  unresolved.conflicts[0] = { ...unresolved.conflicts[0], resolutionStatus: 'unresolved', precedence: null }
  const unresolvedPath = join(temporary, 'unresolved.json')
  writeFileSync(unresolvedPath, JSON.stringify(unresolved))
  const unresolvedCreate = spawnSync(process.execPath, [bin, 'create', ...common, '--input', unresolvedPath], { cwd: corpus, encoding: 'utf8' })
  assert.equal(unresolvedCreate.status, 0, unresolvedCreate.stderr)
  assert.equal(JSON.parse(unresolvedCreate.stdout).conflicts.declared[0].precedence, null)

  const sourcePath = join(corpus, 'sources', `${selected.sourceId}.yaml`)
  const source = readFileSync(sourcePath, 'utf8')
  const changedSource = source.replace(/last_reviewed: '[^']+'/, "last_reviewed: '2026-11-02'")
  assert.notEqual(changedSource, source, 'selected source record has a reviewed date to revise synthetically')
  writeFileSync(sourcePath, changedSource)
  const stale = spawnSync(process.execPath, [bin, 'read', ...common, '--input', guidePath], { cwd: corpus, encoding: 'utf8' })
  assert.equal(stale.status, 2)
  assert.match(stale.stderr, /Stale field guide selection/)

  // A source-title edit breaks the bibliography contract. Validation must also
  // refuse that invalid corpus without returning an apparently current guide.
  writeFileSync(sourcePath, changedSource.replace(/title: ([^\n]+)/, 'title: Synthetic updated source title'))
  const invalid = spawnSync(process.execPath, [bin, 'read', ...common, '--input', guidePath], { cwd: corpus, encoding: 'utf8' })
  assert.equal(invalid.status, 2)
  assert.match(invalid.stderr, /Principles repository does not currently validate/)
})

test('field guide explain diagnoses a saved guide without rewriting it, replacing it, or carrying approval', (t) => {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'principles-field-guide-explain-')))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const corpus = join(temporary, 'corpus')
  copySyntheticRepository(corpus)
  const selected = pairIn(corpus, { sibling: true })
  const sibling = validateRepository(corpus).state.corpus.documents.find((other) => other.path !== selected.document.path && other.frontmatter.domain === selected.document.frontmatter.domain)
  const requestPath = join(temporary, 'request.json')
  const guidePath = join(temporary, 'guide.json')
  writeFileSync(requestPath, JSON.stringify(request(selected)))
  const bin = join(root, 'bin/field-guide.js')
  const common = ['--root', corpus, '--owner-revision', revision]
  const cli = (args, options = {}) => spawnSync(process.execPath, [bin, ...args], { cwd: corpus, encoding: 'utf8', ...options })
  const create = cli(['create', ...common, '--input', requestPath, '--output', guidePath])
  assert.equal(create.status, 0, create.stderr)
  const guideBytes = readFileSync(guidePath)
  const guide = JSON.parse(guideBytes.toString('utf8'))
  const frozen = deepFreeze(structuredClone(guide))
  const service = createFieldGuideService({ root: corpus, ownerRevision: revision })

  // Unchanged control, cold from a file and from stdin; exit 0 only means an explanation exists.
  const control = cli(['explain', ...common, '--input', guidePath])
  assert.equal(control.status, 0, control.stderr)
  const explained = JSON.parse(control.stdout)
  assert.equal(explained.schema, 'principles.field-guide-explanation/1')
  assert.notEqual(explained.schema, guide.schema)
  assert.equal(explained.guideSha256, undefined)
  assert.equal(explained.status, 'current')
  assert.deepEqual(explained.reasons, [])
  assert.equal(explained.savedGuide.guideSha256, guide.guideSha256)
  assert.equal(explained.ownerRevision.changed, false)
  assert.equal(explained.corpusRevision.changed, false)
  assert.equal(explained.diagnosis.corpusDrift.classification, 'none')
  assert.deepEqual(explained.diagnosis.selectedRecords.map((item) => item.state), ['present-active', 'present-active'])
  assert.equal(explained.authority.approved, false)
  assert.equal(explained.authority.activated, false)
  assert.equal(explained.authority.approvalCarriedForward, false)
  assert.equal(explained.retained.callerAsserted.declaredConflicts, 1)
  assert.ok(['Goals', 'Tags', 'source URLs'].every((item) => explained.retained.notRetained.items.includes(item)))
  assert.deepEqual(JSON.parse(cli(['explain', ...common, '--input', '-'], { input: guideBytes }).stdout), explained)
  assert.deepEqual(service.explain(frozen), explained)

  const explanationPath = join(temporary, 'explanation.json')
  assert.equal(cli(['explain', ...common, '--input', guidePath, '--output', explanationPath]).status, 0)
  assert.deepEqual(JSON.parse(readFileSync(explanationPath, 'utf8')), explained)
  const overwrite = cli(['explain', ...common, '--input', guidePath, '--output', explanationPath])
  assert.equal(overwrite.status, 2)
  assert.match(overwrite.stderr, /Refusing to overwrite/)

  // Malformed, oversized, and internally inconsistent input is refused before any diagnosis.
  const malformedPath = join(temporary, 'malformed.json')
  writeFileSync(malformedPath, '{ not json')
  assert.equal(cli(['explain', ...common, '--input', malformedPath]).status, 2)
  const oversizedPath = join(temporary, 'oversized.json')
  writeFileSync(oversizedPath, Buffer.alloc(4_000_001, 0x20))
  const oversized = cli(['explain', ...common, '--input', oversizedPath])
  assert.equal(oversized.status, 2)
  assert.match(oversized.stderr, /exceeds 4000000 bytes/)
  assert.throws(() => service.explain({ ...guide, guideSha256: '0'.repeat(64) }), /digest mismatch/)
  assert.throws(() => service.explain(resealed(guide, (body) => { body.context.entries.pop() })), /Context selection does not match/)
  assert.throws(() => service.explain(resealed(guide, (body) => { body.request.principleIds.reverse() })), /not normalized/)

  // Owner revision alone changed: the same corpus and the same selected Context inputs.
  const ownerOnly = createFieldGuideService({ root: corpus, ownerRevision: 'b'.repeat(40) }).explain(frozen)
  assert.equal(ownerOnly.status, 'changed')
  assert.deepEqual(ownerOnly.reasons, ['owner-revision'])
  assert.deepEqual(ownerOnly.ownerRevision, { saved: revision, current: 'b'.repeat(40), changed: true })
  assert.equal(ownerOnly.corpusRevision.changed, false)
  assert.equal(ownerOnly.diagnosis.contextInputDigest.attribution, 'owner-revision-only')
  assert.equal(ownerOnly.diagnosis.selectedVisibleContent.status, 'equal')
  assert.equal(ownerOnly.diagnosis.boundInputs.status, 'equal')

  // A corpus change outside the selected inputs and derived coverage is reported only as unrelated drift.
  const selectedSources = new Set(guide.context.entries.flatMap((entry) => entry.source_ids))
  const unrelated = validateRepository(corpus).state.sources.find((record) => record.value.status === 'active' && !selectedSources.has(record.value.id))
  assert.ok(unrelated, 'synthetic repository has a source outside the selected principles')
  let restore = reviseReviewedDate(corpus, `sources/${unrelated.value.id}.yaml`)
  const drift = service.explain(frozen)
  assert.equal(drift.status, 'changed')
  assert.deepEqual(drift.reasons, ['unrelated-corpus'])
  assert.equal(drift.corpusRevision.changed, true)
  assert.equal(drift.diagnosis.corpusDrift.classification, 'unrelated-only')
  assert.equal(drift.diagnosis.selectedVisibleContent.status, 'equal')
  assert.equal(drift.diagnosis.boundInputs.status, 'equal')
  assert.equal(drift.diagnosis.derivedCoverage.status, 'equal')
  assert.equal(drift.diagnosis.derivedComparison.status, 'equal')
  assert.throws(() => service.read(frozen), /Stale field guide selection/)
  restore()
  assert.equal(service.explain(frozen).status, 'current')

  // A selected source record's bytes changed while the visible authored content did not.
  restore = reviseReviewedDate(corpus, `sources/${selected.sourceId}.yaml`)
  const boundOnly = service.explain(frozen)
  assert.equal(boundOnly.status, 'changed')
  assert.ok(boundOnly.reasons.includes('selected-bound-inputs'))
  assert.ok(!boundOnly.reasons.includes('selected-visible-content') && !boundOnly.reasons.includes('unrelated-corpus'))
  assert.equal(boundOnly.diagnosis.selectedVisibleContent.status, 'equal')
  assert.ok(boundOnly.diagnosis.boundInputs.paths.changed.items.some((item) => item.path.endsWith(`${selected.sourceId}.yaml`) && item.kind === 'source-record'))
  restore()

  // A sibling file in the selected domain changes derived coverage while the selected Context stays equal: not unrelated.
  restore = reviseTitle(corpus, sibling.path, sibling.entries[0].id)
  const derived = service.explain(frozen)
  assert.equal(derived.status, 'changed')
  assert.deepEqual(derived.reasons, ['derived-coverage'])
  assert.equal(derived.diagnosis.derivedCoverage.changedDomains[0].domainId, selected.document.frontmatter.domain)
  assert.equal(derived.diagnosis.selectedVisibleContent.status, 'equal')
  assert.equal(derived.diagnosis.boundInputs.status, 'equal')
  assert.equal(derived.diagnosis.corpusDrift.classification, 'includes-selected-or-derived-changes')
  restore()

  // Selected visible content changed: the title is named, and the bound file bytes are reported separately.
  restore = reviseTitle(corpus, selected.document.path, selected.ids[0])
  const content = service.explain(frozen)
  assert.equal(content.status, 'changed')
  assert.ok(['selected-visible-content', 'selected-bound-inputs', 'derived-coverage'].every((reason) => content.reasons.includes(reason)))
  assert.ok(!content.reasons.includes('unrelated-corpus'))
  assert.deepEqual(content.diagnosis.selectedVisibleContent.entries, [{ principleId: selected.ids[0], changed: { count: 1, items: ['title'] } }])
  assert.deepEqual(content.diagnosis.boundInputs.entries.map((item) => item.principleId).sort(), [...selected.ids].sort())
  assert.ok(content.diagnosis.boundInputs.paths.changed.items.some((item) => item.path === selected.document.path && item.kind === 'principle-file'))
  restore()

  // A valid corpus where a selected record is gone: stated explicitly, no whole-selection claims, no replacement guide.
  const [kept, gone] = guide.request.principleIds
  const missing = service.explain(resealed(guide, (body) => {
    const swapped = JSON.parse(JSON.stringify(body).replaceAll(gone, 'PRN-ZZZZZZ'))
    for (const key of Object.keys(body)) body[key] = swapped[key]
  }))
  assert.equal(missing.status, 'changed')
  assert.deepEqual(missing.reasons, ['selected-record'])
  assert.equal(missing.diagnosis.availability, 'partial')
  assert.deepEqual(missing.diagnosis.selectedRecords, [{ principleId: kept, state: 'present-active' }, { principleId: 'PRN-ZZZZZZ', state: 'absent' }])
  assert.equal(missing.diagnosis.derivedCoverage.status, 'unavailable')
  assert.equal(missing.diagnosis.boundInputs.paths.status, 'unavailable')
  assert.equal(missing.authority.replacementGuideCreated, false)

  // An invalid corpus yields an explanation, but no selected-record or content facts.
  const sourcePath = join(corpus, 'sources', `${selected.sourceId}.yaml`)
  const source = readFileSync(sourcePath, 'utf8')
  const retitled = source.replace(/title: ([^\n]+)/, 'title: Synthetic updated source title')
  assert.notEqual(retitled, source)
  writeFileSync(sourcePath, retitled)
  const invalid = cli(['explain', ...common, '--input', guidePath])
  assert.equal(invalid.status, 0, invalid.stderr)
  const unreadable = JSON.parse(invalid.stdout)
  assert.equal(unreadable.status, 'invalid-corpus')
  assert.equal(unreadable.reasons, null)
  assert.equal(unreadable.corpusRevision.current, null)
  assert.equal(unreadable.diagnosis.availability, 'unavailable')
  assert.ok(unreadable.diagnosis.validation.errorCount > 0)
  assert.equal(unreadable.diagnosis.selectedRecords, undefined)
  assert.equal(unreadable.diagnosis.boundInputs, undefined)
  assert.equal(unreadable.ownerRevision.changed, false)
  assert.throws(() => service.read(frozen), /does not currently validate/)

  // The saved guide is neither rewritten nor replaced by any explanation above.
  assert.ok(readFileSync(guidePath).equals(guideBytes))
  assert.deepEqual(frozen, guide)
})


// Create a fully validated disposable owner without reading personal corpus data
function singleSyntheticGuide(t) {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'principles-explain-controls-')))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const fixture = writeSyntheticStudyRepository(join(temporary, 'corpus'))
  for (const name of ['README.md', '.gitignore', '.node-version', 'package.json', 'package-lock.json']) cpSync(join(root, name), join(fixture.root, name))
  mkdirSync(join(fixture.root, 'scripts'))
  cpSync(join(root, 'scripts/README.md'), join(fixture.root, 'scripts/README.md'))
  assert.equal(validateRepository(fixture.root).bag.errorCount, 0)
  const atlas = createPrincipleAtlasService({ root: fixture.root, ownerRevision: revision })
  const service = createFieldGuideService({ root: fixture.root, ownerRevision: revision })
  const guide = service.create({ task: 'Synthetic diagnostic control.', selectionRationale: 'One synthetic principle.', principleIds: [fixture.principleId], expectedCorpusRevision: atlas.show({ entryId: fixture.principleId }).corpusRevision, conflictReview: 'No cross-principle comparison requested.', conflicts: [], exceptionNotes: [], coverageUnknowns: [] })
  return { ...fixture, temporary, service, atlas, guide: deepFreeze(guide) }
}

test('explain never reports current for a strict-read refusal or accepts an unsupported Context schema', { timeout: 60000 }, (t) => {
  const f = singleSyntheticGuide(t)
  const altered = resealed(f.guide, (body) => { body.exceptions.authoredApplicability = [] })
  assert.throws(() => f.service.read(altered), /Stale field guide:/)
  const explained = f.service.explain(altered)
  assert.equal(explained.status, 'changed')
  assert.ok(explained.reasons.includes('guide-residual'))
  const unclassified = resealed(f.guide, (body) => { body.comparison.foreignField = true })
  assert.throws(() => f.service.read(unclassified), /Stale field guide:/)
  assert.deepEqual(f.service.explain(unclassified).reasons, ['unexplained-guide-difference'])
  for (const edit of [(body) => { body.context.schema_version = 3 }, (body) => { body.context.profile = 'minimal' }, (body) => { body.context.inputs[0].sha256 = 'not-a-hash' }]) {
    assert.throws(() => f.service.explain(resealed(f.guide, edit)), /Context selection does not match/)
  }
  const atlasClaim = f.atlas.show({ entryId: f.principleId }).entry.statement
  assert.notEqual(atlasClaim.claimSha256, f.guide.context.entries[0].statement.claim_sha256)
  const current = f.service.explain(f.guide)
  assert.equal(current.status, 'current')
  assert.match(current.comparisonBasis, /before citation namespaces are appended/)
  assert.match(current.savedGuide.provenance, /not authenticated/)
})

test('explain distinguishes a valid inactive or missing selection from invalid and unavailable owners', { timeout: 60000 }, (t) => {
  const f = singleSyntheticGuide(t)
  const saved = JSON.stringify(f.guide)
  writeFileSync(f.file, syntheticStudyText)
  assert.equal(validateRepository(f.root).bag.errorCount, 0)
  const inactive = f.service.explain(f.guide)
  assert.equal(inactive.status, 'changed')
  assert.deepEqual(inactive.diagnosis.selectedRecords, [{ principleId: f.principleId, state: 'present-inactive', lifecycle: 'draft' }])
  rmSync(f.file)
  assert.equal(validateRepository(f.root).bag.errorCount, 0)
  assert.deepEqual(f.service.explain(f.guide).diagnosis.selectedRecords, [{ principleId: f.principleId, state: 'absent' }])
  f.activate()
  const offline = `${f.root}-offline`
  renameSync(f.root, offline)
  const unavailable = f.service.explain(f.guide)
  assert.equal(unavailable.status, 'owner-state-unavailable')
  assert.equal(unavailable.diagnosis.selectedRecords, undefined)
  assert.equal(JSON.stringify(unavailable).includes(f.root), false)
  renameSync(offline, f.root)
  writeFileSync(f.file, 'invalid corpus\n')
  assert.ok(validateRepository(f.root).bag.errorCount > 0)
  const invalid = f.service.explain(f.guide)
  assert.equal(invalid.status, 'invalid-corpus')
  assert.equal(invalid.diagnosis.selectedRecords, undefined)
  assert.equal(JSON.stringify(f.guide), saved)
})


test('explain CLI bounds stdin and preserves the saved guide across a separate fresh replacement', { timeout: 90000 }, (t) => {
  const f = singleSyntheticGuide(t)
  const path = join(f.temporary, 'saved-guide.json')
  const bytes = Buffer.from(JSON.stringify(f.guide))
  writeFileSync(path, bytes)
  const bin = join(root, 'bin/field-guide.js')
  const common = ['--root', f.root, '--owner-revision', revision]
  const cli = (command, args = [], input) => spawnSync(process.execPath, [bin, command, ...common, ...args], { encoding: 'utf8', input, timeout: 20000 })
  const oversized = cli('explain', ['--input', '-'], Buffer.alloc(4_000_001, 0x20))
  assert.equal(oversized.status, 2, oversized.error?.message)
  assert.match(oversized.stderr, /exceeds 4000000 bytes/)
  assert.equal(oversized.stdout, '')
  const inside = join(f.root, 'explanation.json')
  assert.equal(cli('explain', ['--input', path, '--output', inside]).status, 2)
  assert.equal(existsSync(inside), false)
  const output = join(f.temporary, 'explanation.json')
  const written = cli('explain', ['--input', path, '--output', output])
  assert.equal(written.status, 0, written.stderr)
  assert.equal(statSync(output).mode & 0o777, 0o600)
  assert.equal(cli('read', ['--input', output]).status, 2)
  const source = join(f.root, 'sources/SRC-000001.yaml')
  const before = readFileSync(source, 'utf8')
  const after = before.replace(/last_reviewed: [^\n]+/, "last_reviewed: '2026-11-02'")
  assert.notEqual(after, before)
  writeFileSync(source, after)
  assert.equal(validateRepository(f.root).bag.errorCount, 0)
  assert.throws(() => f.service.read(f.guide), /Stale field guide selection/)
  assert.equal(f.service.explain(f.guide).status, 'changed')
  assert.throws(() => f.service.create(f.guide.request), /Stale field guide selection/)
  const fresh = f.service.create({ ...f.guide.request, task: 'A separate reviewed synthetic task.', selectionRationale: 'Caller supplied a fresh synthetic rationale after source review.', conflictReview: 'Caller supplied a new explicit review declaration.', expectedCorpusRevision: f.atlas.show({ entryId: f.principleId }).corpusRevision })
  assert.equal(f.service.read(fresh).status, 'current')
  assert.equal(f.service.explain(fresh).status, 'current')
  assert.throws(() => f.service.read(f.guide), /Stale field guide selection/)
  assert.deepEqual(readFileSync(path), bytes)
})


// An omitted Goal changes the file binding without becoming retained visible guidance
test('explain separates an omitted Goal edit from selected visible content', { timeout: 60000 }, (t) => {
  const f = singleSyntheticGuide(t)
  const original = JSON.stringify(f.guide)
  const changed = syntheticStudyText.replace('Learn to record verification evidence.', 'Learn to preserve verification evidence.')
  assert.notEqual(changed, syntheticStudyText)
  f.activate(changed)
  assert.equal(validateRepository(f.root).bag.errorCount, 0)
  const report = f.service.explain(f.guide)
  assert.equal(report.status, 'changed')
  assert.equal(report.diagnosis.selectedVisibleContent.status, 'equal')
  assert.equal(report.diagnosis.boundInputs.status, 'changed')
  assert.ok(report.reasons.includes('selected-bound-inputs'))
  assert.ok(!report.reasons.includes('selected-visible-content'))
  assert.ok(!report.reasons.includes('unrelated-corpus'))
  assert.ok(report.retained.notRetained.items.includes('Goals'))
  assert.throws(() => f.service.read(f.guide), /Stale field guide selection/)
  assert.equal(JSON.stringify(f.guide), original)
})
