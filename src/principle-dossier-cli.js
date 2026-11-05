import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPrincipleDossierService } from './principle-dossier.js'
import { loadRetainedResearchReader } from './retained-research.js'

const commands = new Set(['list', 'show', 'evidence-status', 'prepare-successor', 'propose-successor', 'propose', 'revise', 'review', 'adopt', 'activate', 'retire', 'recover'])
const commonOptions = new Set(['--root', '--store', '--targets', '--research-config'])

function validateOptions(args, command) {
  const commandOptions = command === 'evidence-status' ? ['--id', '--version', '--format']
    : command === 'show' ? ['--id', '--version']
    : command === 'prepare-successor' ? ['--input']
    : command === 'recover' ? ['--request-id']
      : ['--request-id', '--input']
  const allowed = new Set([...commonOptions, ...(command === 'list' ? [] : commandOptions)])
  const seen = new Set()
  for (let index = 1; index < args.length; index += 1) {
    const name = args[index]
    if (!name.startsWith('--') || !allowed.has(name)) throw new Error(`Unknown option or argument ${name}`)
    if (seen.has(name)) throw new Error(`Duplicate option ${name}`)
    seen.add(name)
    const value = args[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`)
    index += 1
  }
}

function option(args, name, fallback = null) {
  const index = args.indexOf(name)
  if (index < 0) return fallback
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`)
  return value
}

function jsonInput(path) {
  const text = path === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(path), 'utf8')
  return JSON.parse(text)
}

function usage() {
  return `Review a saved proposal and check whether its research evidence changed.
A dossier is the saved proposal, its evidence and its decision history.

principle-dossier COMMAND --root ROOT --store STORE --targets TARGETS.json [options]

Read and check:
  list                               List saved proposals
  show --id UUID [--version N]        Reopen an exact saved version
  evidence-status --id UUID [--version N] [--format text|json]
                                     Explain evidence changes and the next action
  prepare-successor --input FILE|-   Prepare a replacement for review, without saving it

Save an explicit action (each needs --request-id UUID --input FILE|-):
  propose | revise                   Save a proposal or a new version
  propose-successor                  Save a prepared replacement, keeping the earlier version
  review                             Record accept, revise or reject and the declared reviewer
  adopt                              Create a draft in a new approved guidance file
  activate                           Activate exactly human-accepted guidance
  retire                             Retire exact active guidance with explicit review
  recover --request-id UUID          Check the original action; never replay an unknown effect

Inputs and output:
  ROOT holds shared guidance files. STORE holds private proposals and history outside ROOT.
  TARGETS.json lists allowed draft-file destinations; [] permits proposal-only work.
  --research-config FILE selects exact native Research code, a saved Study (a source
  selection and its answers), and current Notebooks (saved source collections).
  Without it, supplied evidence is caller-declared and currentness is unverified.
  Action input is a JSON file, or stdin with --input -. Saved action output is JSON.
  Evidence checks default to a practical text summary. --format json retains IDs and digests.

Limits and failures:
  Checking evidence never approves or activates guidance. Study practice is optional.
  Reads require an existing store and create no files. Changed or missing evidence
  blocks review/adoption/activation until it is reassessed. Source identity is not truth.
  Reuse the original request ID after a lost reply. Changed input under that ID refuses.
  Exit: 0 completed read or confirmed action; 1 rejected/fenced; 2 invalid input/config;
  3 unknown outcome. An evidence check can complete while reporting a review blocker.

See docs/retained-research.md for config and successor examples.
`
}

// Explain the actual comparison without turning identity checks into approval
export function renderEvidenceStatus(value) {
  const state = value.researchCurrentness
  const selectedStillMatches = state.sourceChecks?.length && state.sourceChecks.every((item) => item.expectedSourceDigest === item.currentSourceDigest)
  const descriptions = {
    unchanged: ['The saved answer and its source bindings still match.', 'Review the proposal and its limits before deciding whether to use it.'],
    changed: [selectedStillMatches ? 'A source collection changed; the selected saved passages still match.' : 'The saved answer or its source bindings changed.', 'Review a newly retained answer before accepting or activating this guidance.'],
    missing: ['An original source is missing from the configured evidence.', 'Restore source access or prepare fresh evidence before continuing review.'],
    unknown: ['Current evidence could not be checked.', 'Restore the configured source readers, then check again before deciding.'],
    caller_asserted: ['The supplied evidence has not been confirmed by its native owner.', 'Configure the retained Research reader to check its current source bindings.'],
  }
  const [description, next] = descriptions[state.status] ?? descriptions.unknown
  return `Proposal: ${value.proposal.title}\nEvidence: ${description}\nNext: ${next}\n\nThe saved proposal remains readable. This check does not approve or activate it.\nUse --format json for exact versions, source checks and supporting record IDs.\n`
}

function mutationExitCode(result) {
  if (result.status === 'confirmed') return 0
  if (result.status === 'unknown') return 3
  if (result.status === 'rejected' || result.status === 'not_seen') return 1
  return 2
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

export async function main(args) {
  if (args.length === 0 || ['-h', '--help', 'help'].includes(args[0])) {
    process.stdout.write(usage())
    return 0
  }
  try {
    const [command] = args
    if (!commands.has(command)) throw new Error(`Unknown dossier command: ${command}`)
    validateOptions(args, command)
    const root = option(args, '--root')
    if (!root) throw new Error('Dossier commands require explicit --root')
    const store = option(args, '--store')
    const targetsPath = option(args, '--targets')
    if (!store || !targetsPath) throw new Error('Dossier commands require --store and --targets')
    const targets = jsonInput(targetsPath)
    if (!Array.isArray(targets)) throw new Error('--targets must contain a JSON array')
    const researchConfig = option(args, '--research-config')
    const reader = researchConfig ? await loadRetainedResearchReader(researchConfig) : {}
    const service = createPrincipleDossierService({ root, store, adoptionTargets: targets, ...reader, readOnly: ['list', 'show', 'evidence-status', 'prepare-successor'].includes(command) })
    if (command === 'list') {
      const rows = readdirSync(store, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /^[a-f0-9-]{36}\.json$/.test(entry.name))
        .map((entry) => service.read(entry.name.slice(0, -5)))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((record) => ({ id: record.id, version: record.version, status: record.status, title: record.proposal.title, versionSha256: record.versionSha256 }))
      emit(rows)
      return 0
    }
    if (['show', 'evidence-status'].includes(command)) {
      const id = option(args, '--id')
      if (!id) throw new Error('show requires --id UUID')
      const versionText = option(args, '--version')
      const version = versionText === null ? undefined : Number(versionText)
      if (versionText !== null && (!Number.isSafeInteger(version) || version < 1)) throw new Error('--version must be a positive integer')
      const format = option(args, '--format', command === 'evidence-status' ? 'text' : 'json')
      if (!['text', 'json'].includes(format)) throw new Error('--format must be text or json')
      const result = command === 'show' ? service.read(id, version) : await service.evidenceStatus({ id, version })
      if (format === 'text') process.stdout.write(renderEvidenceStatus(result))
      else emit(result)
      return 0
    }
    if (command === 'prepare-successor') {
      const inputPath = option(args, '--input')
      if (!inputPath) throw new Error('prepare-successor requires --input FILE|-')
      emit(await service.prepareResearchSuccessor(jsonInput(inputPath)))
      return 0
    }
    const requestId = option(args, '--request-id')
    if (!requestId) throw new Error(`${command} requires --request-id UUID`)
    if (command === 'recover') {
      const result = service.recoverMutation({ requestId })
      emit(result)
      return mutationExitCode(result)
    }
    const inputPath = option(args, '--input')
    if (!inputPath) throw new Error(`${command} requires --input FILE|-`)
    const input = jsonInput(inputPath)
    const result = command === 'propose-successor'
      ? await service.proposePreparedResearchSuccessor({ ...input, requestId })
      : await service.mutate({ requestId, operation: command, input })
    emit(result)
    return mutationExitCode(result)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    return 2
  }
}
