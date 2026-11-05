// src/retained-research.js - Read explicitly selected native Research artifacts.


import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Read only explicit host-selected regular files, without filesystem discovery
function readJson(path) {
  const exact = resolve(path)
  const stat = lstatSync(exact)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024 || realpathSync(exact) !== exact) throw new Error('Research input must be an exact regular file of at most 16 MiB')
  return JSON.parse(readFileSync(exact, 'utf8'))
}

// Project native validated Study citations into the existing dossier contract
export function createRetainedResearchReader({ owner, readStudy, readNotebooks, ownerRevision }) {
  if (!/^[a-f0-9]{40,64}$/.test(ownerRevision ?? '')) throw new Error('Configure an exact Research owner revision')
  // Resolve a question only inside the configured, natively validated Study
  function questionFor(identity) {
    const study = owner.validateResearchStudy(readStudy())
    if (study.id !== identity.studyId) throw new Error('Research Study identity does not match the configured artifact')
    const question = study.questions.find((item) => item.id === identity.questionId)
    if (!question) throw new Error('Question is not retained in the configured Research Study')
    return { study, question }
  }
  return {
    researchOwnerRevision: ownerRevision,
    // Reopen every displayed occurrence through its native owner
    researchOwnerReader(identity) {
      const { study, question } = questionFor(identity)
      const draft = question.result.draft
      const citations = [...new Set((draft?.answer ?? []).flatMap((row) => row.evidenceIds))].map((id) => {
        const checked = owner.getResearchStudyCitation(study, question.id, id)
        const { evidence, selection } = checked
        let quote = evidence.quote.slice(0, 1200)
        if (/[\uD800-\uDBFF]$/u.test(quote)) quote = quote.slice(0, -1)
        return { id, documentId: evidence.documentId, page: evidence.page, start: evidence.start, end: evidence.end,
          quote, quoteTruncated: quote !== evidence.quote, notebookId: selection.origin.notebookId,
          recordId: selection.origin.recordId, version: selection.origin.version, sourceDigest: selection.origin.sourceDigest,
          sourceTitle: selection.noteVersion?.title ?? selection.document.title }
      })
      // Preserve native source and execution limits in the bounded qualification channel
      const gaps = [...new Set([...(draft?.gaps ?? ['No synthesized answer was retained.']), ...(draft?.limits ?? []), ...(question.result.limits ?? []), ...(question.result.plan?.limits ?? [])])]
      if (gaps.length > 20 || gaps.some((item) => typeof item !== 'string' || item.length > 500)) throw new Error('Research qualifications exceed the dossier bound; nothing was trimmed')
      return { studyId: study.id, studySha256: study.sha256, revision: study.revision, questionId: question.id,
        questionSha256: question.sha256, resultStatus: question.result.status, coverage: draft?.coverage ?? 'insufficient',
        answer: structuredClone(draft?.answer ?? []), gaps, citations,
        provenance: { planDigest: question.planDigest, resultContentSha256: question.result.receipt.contentSha256 } }
    },
    // Compare live origin files without replacing any retained selection
    researchOwnerOriginsReader(identity) {
      const { study, question } = questionFor(identity)
      const checks = owner.checkResearchStudyOrigins(study, readNotebooks())
      const selected = new Set(question.sourceMap.map((item) => item.selectionId))
      const origins = study.selections.filter((item) => selected.has(item.id)).map((selection) => {
        const check = checks.find((item) => item.selectionId === selection.id)
        return { ...check, notebookId: selection.origin.notebookId, recordId: selection.origin.recordId,
          version: selection.origin.version, expectedSourceDigest: selection.origin.sourceDigest,
          currentSourceDigest: check?.currentSourceDigest ?? null }
      })
      return { studyId: study.id, questionId: question.id, questionSha256: question.sha256, origins }
    },
  }
}

// Load a trusted host configuration and refuse drift in the executable owner
export async function loadRetainedResearchReader(configPath) {
  const config = readJson(configPath)
  const keys = ['ownerRoot', 'ownerRevision', 'studyFile', 'notebookFiles']
  if (!config || Object.keys(config).length !== keys.length || keys.some((key) => !Object.hasOwn(config, key)) || !Array.isArray(config.notebookFiles) || config.notebookFiles.length > 8) throw new Error('Research config requires ownerRoot, ownerRevision, studyFile and up to eight notebookFiles')
  const root = realpathSync(resolve(config.ownerRoot))
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  if (git('rev-parse', 'HEAD') !== config.ownerRevision) throw new Error('Research checkout does not match the configured owner revision')
  if (git('status', '--porcelain', '--', 'packages/methods/src')) throw new Error('Research Methods source has uncommitted changes')
  const owner = await import(pathToFileURL(join(root, 'packages/methods/src/index.mjs')).href)
  return createRetainedResearchReader({ owner, ownerRevision: config.ownerRevision,
    readStudy: () => readJson(config.studyFile),
    readNotebooks: () => config.notebookFiles.flatMap((path) => {
      try { return [owner.validateResearchNotebook(readJson(path))] } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
      }
    }) })
}
