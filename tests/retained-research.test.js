// tests/retained-research.test.js - Check the bounded native reader projection.


import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createRetainedResearchReader } from '../src/retained-research.js'
import { renderEvidenceStatus } from '../src/principle-dossier-cli.js'

// Isolate the adapter contract; real native closure is qualified in the owner journey
test('retained reader reopens exact citations, rereads origins, preserves failures and refuses foreign identities', () => {
  const hash = (value) => createHash('sha256').update(value).digest('hex')
  const selection = { id: 'selection-1', origin: { notebookId: 'notebook-1', recordId: 'record-1', version: null, sourceDigest: hash('source') }, document: { title: 'Synthetic source' } }
  const question = { id: 'question-1', sha256: hash('question'), sourceMap: [{ selectionId: selection.id }], planDigest: hash('plan'), result: { status: 'complete', receipt: { contentSha256: hash('result') }, draft: { coverage: 'partial', answer: [{ text: 'A bounded finding.', evidenceIds: ['citation-1'] }], gaps: ['No independent replication.'] } } }
  const study = { id: 'study-1', sha256: hash('study'), revision: 1, questions: [question], selections: [selection] }
  let notebookAvailable = true
  let citationAvailable = true
  const owner = {
    validateResearchStudy: (value) => structuredClone(value),
    getResearchStudyCitation: () => {
      if (!citationAvailable) throw new Error('Native citation failed exact occurrence check')
      return { selection, evidence: { documentId: 'doc-1', page: 1, start: 0, end: 1202, quote: `${'x'.repeat(1199)}😀x` } }
    },
    checkResearchStudyOrigins: (_, notebooks) => [{ selectionId: selection.id, status: notebooks.length ? 'current' : 'missing', currentSourceDigest: notebooks.length ? selection.origin.sourceDigest : null }],
  }
  const reader = createRetainedResearchReader({ owner, ownerRevision: 'a'.repeat(40), readStudy: () => study, readNotebooks: () => notebookAvailable ? [{}] : [] })
  const identity = { studyId: study.id, questionId: question.id }
  const answer = reader.researchOwnerReader(identity)
  assert.equal(answer.citations[0].quote.length, 1199)
  assert.equal(answer.citations[0].quoteTruncated, true)
  assert.deepEqual(answer.gaps, question.result.draft.gaps)
  assert.equal(reader.researchOwnerOriginsReader(identity).origins[0].status, 'current')
  notebookAvailable = false
  assert.equal(reader.researchOwnerOriginsReader(identity).origins[0].status, 'missing')
  assert.throws(() => reader.researchOwnerReader({ ...identity, studyId: 'foreign' }), /identity/)
  citationAvailable = false
  assert.throws(() => reader.researchOwnerReader(identity), /occurrence/)
  question.result = { status: 'failed', receipt: { contentSha256: hash('failure') }, draft: null }
  const failed = reader.researchOwnerReader(identity)
  assert.equal(failed.resultStatus, 'failed')
  assert.equal(failed.coverage, 'insufficient')
  assert.deepEqual(failed.answer, [])
})

// Distinguish collection changes from changed passages and make uncertainty actionable
test('human evidence summaries keep uncertainty and supporting IDs out of the primary result', () => {
  const base = { id: 'supporting-record-id', proposal: { title: 'Compare only the selected evidence' } }
  const changed = renderEvidenceStatus({ ...base, researchCurrentness: { status: 'changed', sourceChecks: [{ expectedSourceDigest: 'same', currentSourceDigest: 'same' }] } })
  assert.match(changed, /collection changed; the selected saved passages still match/)
  assert.match(changed, /before accepting or activating/)
  assert.doesNotMatch(changed, /supporting-record-id/)
  const unknown = renderEvidenceStatus({ ...base, researchCurrentness: { status: 'unknown' } })
  assert.match(unknown, /could not be checked/)
  assert.match(unknown, /Restore the configured source readers/)
  assert.doesNotMatch(unknown, /still match/)
})
