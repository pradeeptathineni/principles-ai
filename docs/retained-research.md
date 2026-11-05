# Read retained Research before deciding

The standalone dossier CLI can read exact native Research Study and Notebook files through an
explicit host configuration. Research remains the validator and source owner. Principles owns
the proposal and review lifecycle. No model, source acquisition, Deep server or second Research
store is required.

Keep this configuration and the selected files outside the public repository:

```json
{
  "ownerRoot": "/absolute/path/to/research-ai",
  "ownerRevision": "FULL_RESEARCH_COMMIT",
  "studyFile": "/private/selected-study.json",
  "notebookFiles": ["/private/current-notebook.json"]
}
```

The host deliberately selects executable Research code. The loader checks its Git HEAD and
refuses saved changes under `packages/methods/src` before importing that checkout's native
entry point. This is a local source pin check, not package or runtime admission by another owner.
Files are explicit regular paths with bounded size. The loader performs no filesystem discovery.
Missing Notebook files become missing origins. Malformed or inaccessible evidence becomes unknown
through the dossier service. Neither status becomes current.

```sh
node bin/principle-dossier.js evidence-status --root CORPUS --store PRIVATE_DOSSIERS \
  --targets TARGETS.json --research-config RESEARCH.json --id DOSSIER_UUID
```

Native Study validation checks the retained closure. Citation reopening checks each occurrence
against its original selected page. The adapter preserves native identities, revision types,
result and plan digests, answer and coverage. It includes distinct native draft, execution and
plan limits in the dossier's existing `gaps` qualification channel. Qualification overflow refuses
without trimming. The retained Study remains the complete original source, including failures
and material not selected into the answer. Quotes over the dossier display bound are explicitly
marked truncated, with original offsets retained. This projection differs from receiving adapters
that omit execution limits, so compare the exact supplied artifact, not just its owner revision.

Origin checks use the current configured Notebooks on every invocation. Native Research can
report a changed Notebook while its selected historical record still matches. Preserve its
`detail` and both digests. This is a conservative review trigger, not proof that the selected
passage changed. Source acquisition, citation occurrence and artifact identity do not establish
entailment, source suitability, independence, truth or human acceptance.

## Reassess with a new question

Research question results are immutable. A wider source selection or refreshed answer must use
a new retained question. Prepare against both exact identities:

```json
{
  "id": "PREDECESSOR_DOSSIER_UUID",
  "version": 1,
  "versionSha256": "EXACT_PREDECESSOR_DIGEST",
  "successorResearch": {
    "studyId": "study:RETAINED_STUDY_UUID",
    "questionId": "study-question:NEW_QUESTION_UUID"
  }
}
```

```sh
node bin/principle-dossier.js prepare-successor --root CORPUS --store PRIVATE_DOSSIERS \
  --targets TARGETS.json --research-config RESEARCH.json --input predecessor.json
```

The CLI reader selects one Study file, which can retain both questions. API callers may configure
native readers for several Studies. The preparation retains the exact predecessor and new answer,
its chosen successor identity, citation differences and current origin checks. An explicit new
answer can be considered while the predecessor remains unchanged. Newness does not favor it:
the resulting proposal still needs independent review and a human lifecycle choice. Without an
explicit successor identity, historical same-question reader behavior remains supported. It
cannot fabricate a fresh native result when only the origin Notebook changed.

`propose-successor` reopens the selected new identity before its first dispatch. A changed basis
refuses. An existing request UUID recovers its bound input first, including after later source
drift. Changed payloads under that UUID refuse. Unknown outcomes are never redispatched. Earlier
proposals, decisions and sources stay readable. Missing predecessor origins require review rather
than an automatic successor.

Existing [field-guide explanations](field-guides.md) and [Atlas source-impact inspection](principle-atlas.md)
diagnose local canonical descendants separately. A current canonical guide or Study snapshot does
not imply its external Research evidence is current. Read dossier `evidence-status` alongside them.
No automatic activation, retirement, personal practice or learned-knowledge claim follows.
