// src/field-guide.js - Bind task guidance and explain retained local input changes.


import { createHash } from 'node:crypto'
import canonicalize from 'canonicalize'
import { buildContext } from './context.js'
import { createPrincipleAtlasService } from './principle-atlas.js'
import { validateRepository } from './validator.js'

const PRINCIPLE_ID = /^PRN-[A-Z0-9]{6}$/
const OWNER_REVISION = /^[a-f0-9]{40,64}$/
const SHA256 = /^[a-f0-9]{64}$/
const MAX_SELECTED = 8
const MAX_TEXT = 4000
const MAX_LISTED = 32
const EXPLANATION_SCHEMA = 'principles.field-guide-explanation/1'
const GUIDE_KEYS = ['schema', 'owner', 'ownerRevision', 'corpusRevision', 'request', 'context', 'selection', 'comparison', 'conflicts', 'exceptions', 'coverage', 'authority']
const CONTEXT_CONTRACT = ['schema_version', 'usage', 'profile', 'omitted_sections', 'filters']
// Keep authored visible fields separate from input bindings and their metadata
const VISIBLE_FIELDS = ['title', 'statement', 'why', 'practices', 'applicability', 'references']
const NOT_RETAINED = ['historical source records', 'source URLs', 'source aliases', 'Goals', 'Tags']
const SELECTION_INCOMPLETE = { status: 'unavailable', reason: 'The saved selection no longer resolves to active principles, so no whole-selection comparison is supported and no replacement is built.' }

// Bind the complete saved body using canonical JSON
function digest(value) {
  const text = canonicalize(value)
  if (typeof text !== 'string') throw new Error('Field guide cannot be canonically serialized.')
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

// Normalize bounded caller declarations without changing their meaning
function text(value, label, limit = MAX_TEXT) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error(`${label} must be non-empty text of at most ${limit} characters.`)
  return value.trim()
}

// Refuse missing and unknown contract fields
function exactObject(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key)) || keys.some((key) => !Object.hasOwn(value, key))) throw new Error(`${label} fields must be exactly: ${keys.join(', ')}.`)
}

// Require an explicit selection, current revision and caller review declarations
function validateInput(input) {
  exactObject(input, ['task', 'selectionRationale', 'principleIds', 'expectedCorpusRevision', 'conflictReview', 'conflicts', 'exceptionNotes', 'coverageUnknowns'], 'Field guide request')
  const task = text(input.task, 'Task')
  const selectionRationale = text(input.selectionRationale, 'Selection rationale')
  const conflictReview = text(input.conflictReview, 'Conflict review declaration')
  if (!Array.isArray(input.principleIds) || input.principleIds.length < 1 || input.principleIds.length > MAX_SELECTED || new Set(input.principleIds).size !== input.principleIds.length || input.principleIds.some((id) => typeof id !== 'string' || !PRINCIPLE_ID.test(id))) throw new Error(`Select 1 to ${MAX_SELECTED} unique canonical principle IDs.`)
  if (!/^[a-f0-9]{64}$/.test(input.expectedCorpusRevision ?? '')) throw new Error('An exact current Atlas corpus revision is required.')
  if (!Array.isArray(input.conflicts) || input.conflicts.length > 32) throw new Error('Conflicts must be a bounded array of caller-authored declarations.')
  const selected = new Set(input.principleIds)
  const conflicts = input.conflicts.map((item) => {
    exactObject(item, ['principleIds', 'description', 'resolutionStatus', 'precedence', 'rationale', 'conditions'], 'Conflict declaration')
    if (!Array.isArray(item.principleIds) || item.principleIds.length < 2 || item.principleIds.length > MAX_SELECTED || new Set(item.principleIds).size !== item.principleIds.length || item.principleIds.some((id) => !selected.has(id))) throw new Error('Each declared conflict must name at least two selected principles.')
    if (!['conditional', 'precedence-recorded', 'unresolved'].includes(item.resolutionStatus)) throw new Error('Conflict resolutionStatus must be conditional, precedence-recorded, or unresolved.')
    if (item.resolutionStatus === 'unresolved' && item.precedence !== null) throw new Error('Unresolved conflicts must leave precedence undecided.')
    return {
      principleIds: [...item.principleIds].sort(),
      description: text(item.description, 'Conflict description'),
      resolutionStatus: item.resolutionStatus,
      precedence: item.resolutionStatus === 'unresolved' ? null : text(item.precedence, 'Caller-declared precedence'),
      rationale: text(item.rationale, 'Precedence rationale'),
      conditions: text(item.conditions, 'Conflict conditions')
    }
  })
  if (!Array.isArray(input.exceptionNotes) || input.exceptionNotes.length > 64) throw new Error('Exception notes must be a bounded array.')
  const exceptionNotes = input.exceptionNotes.map((item) => {
    exactObject(item, ['principleId', 'exception', 'scope'], 'Exception note')
    if (!selected.has(item.principleId)) throw new Error('Exception notes must refer to a selected principle.')
    return { principleId: item.principleId, exception: text(item.exception, 'Exception'), scope: text(item.scope, 'Exception scope') }
  })
  if (!Array.isArray(input.coverageUnknowns) || input.coverageUnknowns.length > 64) throw new Error('Coverage unknowns must be a bounded array.')
  const coverageUnknowns = input.coverageUnknowns.map((item) => {
    exactObject(item, ['area', 'reason'], 'Coverage unknown')
    return { area: text(item.area, 'Unknown coverage area'), reason: text(item.reason, 'Unknown coverage reason') }
  })
  return {
    task,
    selectionRationale,
    principleIds: [...input.principleIds].sort(),
    expectedCorpusRevision: input.expectedCorpusRevision,
    conflictReview,
    conflicts,
    exceptionNotes,
    coverageUnknowns
  }
}

// Compare retained structured values without depending on object key order
const same = (left, right) => canonicalize(left) === canonicalize(right)

// Bound diagnostic lists while retaining their complete counts
function listed(items) {
  return { count: items.length, items: items.slice(0, MAX_LISTED) }
}

// Name changed fields and array positions within the retained projection
function changedLocators(before, after, keys) {
  const found = []
  for (const key of keys) {
    if (same(before[key], after[key])) continue
    if (Array.isArray(before[key]) && Array.isArray(after[key])) {
      for (let index = 0; index < Math.max(before[key].length, after[key].length); index += 1) if (!same(before[key][index], after[key][index])) found.push(`${key}[${index}]`)
    } else found.push(key)
  }
  return found
}

// Compare exact input paths and hashes without reconstructing old records
function diffInputs(before, after, kindOf) {
  const was = new Map(before.map((item) => [item.path, item.sha256]))
  const now = new Map(after.map((item) => [item.path, item.sha256]))
  const added = [...now.keys()].filter((path) => !was.has(path)).sort().map((path) => ({ path, kind: kindOf(path), currentSha256: now.get(path) }))
  const removed = [...was.keys()].filter((path) => !now.has(path)).sort().map((path) => ({ path, kind: kindOf(path), savedSha256: was.get(path) }))
  const changed = [...was.keys()].filter((path) => now.has(path) && now.get(path) !== was.get(path)).sort().map((path) => ({ path, kind: kindOf(path), savedSha256: was.get(path), currentSha256: now.get(path) }))
  return { status: added.length || removed.length || changed.length ? 'changed' : 'equal', added: listed(added), removed: listed(removed), changed: listed(changed) }
}

// Reject unsupported or inconsistent saved envelopes before reading current state
function readSavedGuide(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.schema !== 'principles.field-guide/1' || !SHA256.test(saved.guideSha256 ?? '')) throw new Error('Unsupported or malformed field guide.')
  const { guideSha256, ...body } = saved
  if (digest(body) !== guideSha256) throw new Error('Field guide digest mismatch.')
  exactObject(body, GUIDE_KEYS, 'Saved field guide')
  if (body.owner !== 'principles-ai' || !OWNER_REVISION.test(body.ownerRevision ?? '') || !SHA256.test(body.corpusRevision ?? '')) throw new Error('Saved field guide owner or revision identity is malformed.')
  let request
  try { request = validateInput(body.request) } catch (error) { throw new Error(`Saved field guide request is invalid: ${error.message}`) }
  if (!same(request, body.request) || request.expectedCorpusRevision !== body.corpusRevision) throw new Error('Saved field guide request is not normalized or does not match its corpus revision.')
  const { context } = body
  const ids = request.principleIds
  if (!context || typeof context !== 'object' || context.schema_version !== 2 || context.usage !== 'qualified-guidance' || context.profile !== 'standard' || context.source_revision !== body.ownerRevision || !SHA256.test(context.input_sha256 ?? '') ||
    !same(context.omitted_sections, ['goals', 'tags', 'sources', 'evidence']) || !same(context.filters?.files, []) ||
    !Array.isArray(context.entries) || !same(context.entries.map((entry) => entry?.id), ids) || !same(context.filters?.principles, ids) || !same(body.selection?.principleIds, ids) ||
    !Array.isArray(context.inputs) || context.inputs.some((item) => typeof item?.path !== 'string' || !SHA256.test(item?.sha256 ?? '')) || new Set(context.inputs.map((item) => item.path)).size !== context.inputs.length ||
    !Array.isArray(body.coverage?.domains) || body.coverage.domains.some((item) => typeof item?.domainId !== 'string') || !body.comparison || typeof body.comparison !== 'object') {
    throw new Error('Saved field guide Context selection does not match its request.')
  }
  return { body, request, guideSha256 }
}

// Keep derived guide operations read-only against the configured Principles owner
export function createFieldGuideService({ root, ownerRevision, sourceRoot } = {}) {
  if (!OWNER_REVISION.test(ownerRevision ?? '')) throw new Error('Configure the exact immutable Principles owner revision.')
  const atlas = createPrincipleAtlasService({ root, ownerRevision, sourceRoot })

  // Share the same standard Context projection across create, read and explain
  function standardContext(validation, principleIds) {
    return buildContext({
      documents: validation.state.corpus.documents,
      entryById: validation.state.corpus.entryById,
      sourceById: validation.state.sourceById,
      evidenceByEntryId: validation.state.evidenceByEntryId,
      evaluatorConfigs: validation.state.evaluatorConfigs,
      profile: 'standard',
      principleIds,
      revision: ownerRevision
    })
  }

  // Rebuild structural coverage and comparison at the captured corpus revision
  function deriveCoverage(input, corpusRevision, domains) {
    const coverage = domains.map((domainId) => {
      const result = atlas.domainCoverage({ domainId, expectedCorpusRevision: corpusRevision })
      if (result.basisStatus !== 'current') throw new Error('Principles corpus changed while reading domain coverage.')
      const domain = result.domains.find((item) => item.domain.id === domainId)
      return { domainId, structural: domain, semantic: { status: 'unknown', qualification: 'File presence and active lifecycle do not establish semantic adequacy.' } }
    })
    const compared = input.principleIds.length > 1 ? atlas.compare({ entryIds: input.principleIds }) : null
    if (compared && compared.corpusRevision !== corpusRevision) throw new Error('Principles corpus changed while comparing selected entries.')
    const comparison = compared ? {
      structuralSignals: compared.structuralSignals,
      qualification: compared.qualification,
      semanticConflicts: 'unknown; Atlas does not infer conflicts or precedence'
    } : {
      structuralSignals: [],
      qualification: 'One principle selected; no comparison performed.',
      semanticConflicts: 'unknown; no comparison performed'
    }
    return { coverage, comparison }
  }

  // Retain caller assertions separately from canonical guidance and authority
  function assemble(input, corpusRevision, context, { coverage, comparison }) {
    return {
      schema: 'principles.field-guide/1',
      owner: 'principles-ai',
      ownerRevision,
      corpusRevision,
      request: input,
      context,
      selection: {
        principleIds: input.principleIds,
        rationale: input.selectionRationale,
        status: 'caller-selected; not approval or activation'
      },
      comparison,
      conflicts: {
        review: input.conflictReview,
        declared: input.conflicts.map((item) => ({ ...item, provenance: 'caller-asserted' })),
        completeness: 'unknown; undeclared or unrecognized conflicts may remain'
      },
      exceptions: {
        authoredApplicability: context.entries.map((entry) => ({ principleId: entry.id, claims: entry.applicability })),
        callerNotes: input.exceptionNotes.map((item) => ({ ...item, provenance: 'caller-asserted' }))
      },
      coverage: {
        domains: coverage,
        unknowns: input.coverageUnknowns,
        semanticCoverage: 'unknown; this export does not assess completeness or sufficiency'
      },
      authority: {
        purpose: 'read-only task-specific guidance export',
        approved: false,
        activated: false,
        universalTruthClaim: false,
        qualification: 'Selection, conflict notes, and exception notes are caller-authored input. Sources and citations are retained identities, not proof of truth, entailment, fitness, or current external content.'
      }
    }
  }

  // Recheck active selections and corpus consistency before exporting guidance
  function build(request) {
    const input = validateInput(request)
    const current = atlas.domainCoverage({ expectedCorpusRevision: input.expectedCorpusRevision })
    if (current.basisStatus !== 'current') throw new Error(`Stale field guide selection: expected corpus ${input.expectedCorpusRevision}, found ${current.corpusRevision}.`)
    const validation = validateRepository(root)
    if (validation.bag.errorCount) throw new Error(`Principles repository does not currently validate: ${validation.bag.sorted().slice(0, 6).map((item) => `${item.path} ${item.code}`).join('; ')}`)

    const selectedEntries = input.principleIds.map((id) => {
      const shown = atlas.show({ entryId: id })
      if (shown.corpusRevision !== current.corpusRevision) throw new Error('Principles corpus changed while preparing the field guide.')
      if (shown.entry.lifecycle !== 'active') throw new Error(`Field guides require active principles; ${id} is ${shown.entry.lifecycle}.`)
      return shown.entry
    })
    const context = standardContext(validation, input.principleIds)
    if (context.entries.some((entry) => entry.status !== 'active')) throw new Error('Context selection includes a non-active principle.')
    if (atlas.domainCoverage({ expectedCorpusRevision: current.corpusRevision }).basisStatus !== 'current') throw new Error('Principles corpus changed while preparing the field guide.')

    const domains = [...new Set(selectedEntries.map((entry) => entry.domain.id))].sort()
    const body = assemble(input, current.corpusRevision, context, deriveCoverage(input, current.corpusRevision, domains))
    return { ...body, guideSha256: digest(body) }
  }

  // Preserve the strict digest and current-input gate for saved guidance
  function read(guide) {
    if (!guide || guide.schema !== 'principles.field-guide/1' || typeof guide.guideSha256 !== 'string') throw new Error('Unsupported or malformed field guide.')
    const { guideSha256, ...body } = guide
    if (digest(body) !== guideSha256) throw new Error('Field guide digest mismatch.')
    const currentGuide = build(guide.request)
    if (currentGuide.guideSha256 !== guideSha256) throw new Error('Stale field guide: canonical corpus, source, selection, or guide inputs changed.')
    return { status: 'current', guide: currentGuide, qualification: 'Currentness binds local declared inputs. It does not authenticate ownerRevision or establish external source currency.' }
  }

  // Diagnose without replacing a guide, activating guidance or relaxing strict read
  function explain(saved) {
    const { body, request, guideSha256 } = readSavedGuide(saved)
    const owner = { saved: body.ownerRevision, current: ownerRevision, changed: body.ownerRevision !== ownerRevision }
    const report = (status, currentCorpus, reasons, diagnosis) => ({
      schema: EXPLANATION_SCHEMA,
      owner: 'principles-ai',
      status,
      savedGuide: { schema: body.schema, guideSha256, principleIds: request.principleIds, provenance: 'Self-consistent saved guide digest only; not authenticated historical provenance or approval.' },
      ownerRevision: owner,
      corpusRevision: { saved: body.corpusRevision, current: currentCorpus, changed: currentCorpus === null ? null : currentCorpus !== body.corpusRevision },
      reasons,
      diagnosis,
      comparisonBasis: 'Only the saved and a freshly rebuilt standard Context projection are compared: entries by ID, bound inputs by path. Context claim_sha256 hashes normalized text before citation namespaces are appended and differs from Atlas claimSha256, which is never used here.',
      retained: {
        callerAsserted: {
          provenance: 'Caller-asserted when the guide was created; historical, not re-reviewed, not approved, and not carried forward. Full declarations remain only in the saved guide bytes.',
          task: request.task,
          selectionRationale: request.selectionRationale,
          conflictReview: request.conflictReview,
          declaredConflicts: request.conflicts.length,
          exceptionNotes: request.exceptionNotes.length,
          coverageUnknowns: request.coverageUnknowns.length
        },
        notRetained: {
          items: NOT_RETAINED,
          omittedByStandardContext: Array.isArray(body.context.omitted_sections) ? body.context.omitted_sections.filter((item) => typeof item === 'string').slice(0, 8) : null,
          qualification: 'The standard Context retains source IDs, statuses, paths, input hashes, and bibliography titles. These historical facts were not retained and are not reconstructed from current records.'
        }
      },
      authority: {
        purpose: 'diagnostic-only explanation of a saved field guide',
        approved: false,
        activated: false,
        approvalCarriedForward: false,
        replacementGuideCreated: false,
        qualification: 'This explanation is not a guide and grants no authority. Exit status or this report does not replace strict field-guide read, which remains the gate for using a saved guide.'
      },
      qualification: 'Currentness is a point-in-time local input binding. It is not source truth, entailment, external currency, or human benefit. The owner revision string is caller-declared and unauthenticated.'
    })
    const unavailable = (reason, extra = {}) => ({ availability: 'unavailable', reason, ...extra })

    // Bracket the projection snapshot and the later derived reads
    let corpusRevision
    let initialReadFailed = false
    try { corpusRevision = atlas.domainCoverage().corpusRevision } catch { initialReadFailed = true }
    let validation
    try {
      validation = validateRepository(root)
    } catch (error) {
      return report('owner-state-unavailable', null, null, unavailable('The current Principles owner state could not be read; no corpus facts are reported.'))
    }
    if (validation.bag.errorCount) {
      const findings = validation.bag.sorted().filter((item) => item.severity === 'error').slice(0, 6).map((item) => ({ path: item.path, code: item.code }))
      return report('invalid-corpus', null, null, unavailable('The current Principles corpus does not validate; no selected-record, content, or input facts are reported.', { validation: { errorCount: validation.bag.errorCount, findings } }))
    }

    if (initialReadFailed) return report('owner-state-unavailable', null, null, unavailable('The current Principles owner state could not be read consistently; no corpus facts are reported.'))
    try {
      const entryById = validation.state.corpus.entryById
      const records = request.principleIds.map((principleId) => {
        const found = entryById.get(principleId)
        const lifecycle = found?.document.frontmatter.status
        return { principleId, state: !found ? 'absent' : lifecycle === 'active' ? 'present-active' : 'present-inactive', ...(found && lifecycle !== 'active' ? { lifecycle } : {}) }
      })
      const available = records.filter((item) => item.state === 'present-active').map((item) => item.principleId)
      const complete = available.length === records.length
      const context = available.length ? standardContext(validation, available) : { entries: [] }

      const savedEntries = new Map(body.context.entries.map((entry) => [entry.id, entry]))
      const currentEntries = new Map(context.entries.map((entry) => [entry.id, entry]))
      const visible = []
      const bound = []
      for (const id of available) {
        const before = savedEntries.get(id)
        const after = currentEntries.get(id)
        const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => key !== 'id')
        const visibleChanged = changedLocators(before, after, keys.filter((key) => VISIBLE_FIELDS.includes(key)))
        const boundChanged = changedLocators(before, after, keys.filter((key) => !VISIBLE_FIELDS.includes(key)))
        if (visibleChanged.length) visible.push({ principleId: id, changed: listed(visibleChanged) })
        if (boundChanged.length) bound.push({ principleId: id, changed: listed(boundChanged) })
      }

      const reasons = []
      if (owner.changed) reasons.push('owner-revision')
      if (!complete) reasons.push('selected-record')
      if (visible.length) reasons.push('selected-visible-content')
      let diagnosis = {
        availability: complete ? 'complete' : 'partial',
        selectedRecords: records,
        selectedVisibleContent: { status: visible.length ? 'changed' : complete ? 'equal' : 'equal-for-compared-entries', comparedEntries: available.length, entries: visible }
      }
      const corpusRevisionChanged = corpusRevision !== body.corpusRevision
      if (complete) {
        const entries = [...savedEntries.values(), ...context.entries]
        const filePaths = new Set(entries.map((entry) => entry.file_path))
        const sourcePaths = new Set(entries.flatMap((entry) => Array.isArray(entry.source_inputs) ? entry.source_inputs.map((item) => item?.path) : []))
        const kindOf = (path) => filePaths.has(path) ? 'principle-file' : sourcePaths.has(path) ? 'source-record' : 'evidence-or-evaluator-record'
        const boundPaths = diffInputs(body.context.inputs, context.inputs, kindOf)
        const contractChanged = CONTEXT_CONTRACT.filter((key) => !same(body.context[key], context[key]))

        const domains = [...new Set(available.map((id) => entryById.get(id).document.frontmatter.domain))].sort()
        const derived = deriveCoverage(request, corpusRevision, domains)
        const savedCoverage = new Map(body.coverage.domains.map((item) => [item.domainId, item]))
        const currentCoverage = new Map(derived.coverage.map((item) => [item.domainId, item]))
        const coverageChanged = [...currentCoverage.keys()].filter((id) => savedCoverage.has(id) && !same(savedCoverage.get(id), currentCoverage.get(id))).sort().map((domainId) => ({ domainId, changedParts: ['structural', 'semantic'].filter((part) => !same(savedCoverage.get(domainId)[part], currentCoverage.get(domainId)[part])) }))
        const coverageAdded = [...currentCoverage.keys()].filter((id) => !savedCoverage.has(id)).sort()
        const coverageRemoved = [...savedCoverage.keys()].filter((id) => !currentCoverage.has(id)).sort()
        const coverageStatus = coverageChanged.length || coverageAdded.length || coverageRemoved.length ? 'changed' : 'equal'
        const comparisonChanged = ['structuralSignals', 'qualification', 'semanticConflicts'].filter((key) => !same(body.comparison[key], derived.comparison[key]))

        // Compare remaining caller-derived fields against the current writer
        const residual = (guide) => {
          const { expectedCorpusRevision, ...rest } = guide.request
          return { schema: guide.schema, owner: guide.owner, request: rest, selection: guide.selection, conflicts: guide.conflicts, authority: guide.authority, callerNotes: guide.exceptions?.callerNotes, authoredApplicability: guide.exceptions?.authoredApplicability, unknowns: guide.coverage?.unknowns, semanticCoverage: guide.coverage?.semanticCoverage }
        }
        const residualDiffers = !same(residual(body), residual(assemble(request, corpusRevision, context, derived)))
        const withoutOwnerDigest = ({ source_revision, input_sha256, ...rest }) => rest
        const contextDiffers = !same(withoutOwnerDigest(body.context), withoutOwnerDigest(context))
        const inputsEqual = boundPaths.status === 'equal' && !bound.length
        const digestChanged = body.context.input_sha256 !== context.input_sha256
        const attribution = !digestChanged ? 'unchanged' : !inputsEqual ? 'bound-inputs-changed' : owner.changed ? 'owner-revision-only' : 'unattributed'
        const contextOther = !visible.length && inputsEqual && !contractChanged.length && (contextDiffers || attribution === 'unattributed')

        if (!inputsEqual) reasons.push('selected-bound-inputs')
        if (contractChanged.length) reasons.push('context-contract')
        if (coverageStatus === 'changed') reasons.push('derived-coverage')
        if (comparisonChanged.length) reasons.push('derived-comparison')
        if (residualDiffers) reasons.push('guide-residual')
        if (contextOther) reasons.push('context-other-fields')
        if (corpusRevisionChanged && reasons.every((reason) => reason === 'owner-revision')) reasons.push('unrelated-corpus')

        diagnosis = {
          ...diagnosis,
          boundInputs: { status: inputsEqual ? 'equal' : 'changed', entries: bound, paths: boundPaths },
          contextContract: { status: contractChanged.length ? 'changed' : 'equal', changed: contractChanged },
          contextInputDigest: { saved: body.context.input_sha256 ?? null, current: context.input_sha256, changed: digestChanged, attribution },
          derivedCoverage: { status: coverageStatus, changedDomains: coverageChanged, addedDomains: coverageAdded, removedDomains: coverageRemoved },
          derivedComparison: { status: comparisonChanged.length ? 'changed' : 'equal', changed: comparisonChanged },
          guideResidual: { status: residualDiffers ? 'differs' : 'equal' },
          corpusDrift: { corpusRevisionChanged, classification: !corpusRevisionChanged ? 'none' : reasons.includes('unrelated-corpus') ? 'unrelated-only' : 'includes-selected-or-derived-changes' }
        }
      } else {
        if (bound.length) reasons.push('selected-bound-inputs')
        diagnosis = {
          ...diagnosis,
          boundInputs: { status: bound.length ? 'changed' : 'equal-for-compared-entries', entries: bound, paths: SELECTION_INCOMPLETE },
          contextContract: SELECTION_INCOMPLETE,
          contextInputDigest: SELECTION_INCOMPLETE,
          derivedCoverage: SELECTION_INCOMPLETE,
          derivedComparison: SELECTION_INCOMPLETE,
          guideResidual: SELECTION_INCOMPLETE,
          corpusDrift: { corpusRevisionChanged, classification: corpusRevisionChanged ? 'includes-selected-or-derived-changes' : 'none' }
        }
      }
      // Require strict read before reporting current
      if (!reasons.length) {
        try { read(saved) } catch { reasons.push('unexplained-guide-difference') }
      }
      if (atlas.domainCoverage({ expectedCorpusRevision: corpusRevision }).basisStatus !== 'current') throw new Error('Principles corpus changed while explaining the saved field guide.')
      return report(reasons.length ? 'changed' : 'current', corpusRevision, reasons, diagnosis)
    } catch (error) {
      return report('owner-state-unavailable', null, null, unavailable('Current Principles owner state could not be read consistently; no corpus facts are reported.'))
    }
  }

  return { create: build, read, explain }
}
