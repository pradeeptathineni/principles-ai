# Task-specific field guides

`field-guide` exports disposable, read-only guidance for one task from exact active Principles IDs.
It reuses the native validator and Atlas owner, then calls the accepted Context `standard` export
contract. Standard context retains each selected principle's full rationale, practices, authored
applicability, namespaced citations, source IDs, source-input hashes, corpus file revision, and
selection digest. Draft principles are refused. Selection never activates corpus content.

Create a JSON request with an exact current `expectedCorpusRevision` obtained from
`principle-atlas compare` for two or more selected IDs or `principle-atlas show` for one. Then export outside the
corpus:

```sh
principle-atlas compare --root /path/to/principles --owner-revision <owner-revision> \
  --entry-ids PRN-000001,PRN-000002
field-guide create --root /path/to/principles --owner-revision <owner-revision> \
  --input request.json --output /tmp/task-guide.json
field-guide read --root /path/to/principles --owner-revision <owner-revision> \
  --input /tmp/task-guide.json
```

The request format is explicit and closed; this example records caller assertions rather than a
machine conflict verdict:

```json
{
  "task": "Review a recovery-path change.",
  "selectionRationale": "These two principles cover recovery and operator burden.",
  "principleIds": ["PRN-000001", "PRN-000002"],
  "expectedCorpusRevision": "<64-hex-digest-from-atlas>",
  "conflictReview": "Reviewed the selected comparison; precedence remains conditional.",
  "conflicts": [{
    "principleIds": ["PRN-000001", "PRN-000002"],
    "description": "Fast recovery may conflict with preserving forensic context.",
    "resolutionStatus": "conditional",
    "precedence": "Contain immediate harm before restoring full service.",
    "rationale": "Urgent service impact changes the acceptable order.",
    "conditions": "Preserve evidence first when no urgent impact is present."
  }],
  "exceptionNotes": [{
    "principleId": "PRN-000001",
    "exception": "Use the fast path for active harm.",
    "scope": "Active harm only; record the decision and revisit evidence afterward."
  }],
  "coverageUnknowns": [{
    "area": "Unrepresented deployment types",
    "reason": "No separate semantic coverage review was supplied."
  }]
}
```

The request contains `task`, `selectionRationale`, `principleIds`, `expectedCorpusRevision`,
`conflictReview`, `conflicts`, `exceptionNotes`, and `coverageUnknowns`. Each conflict is caller-
authored with selected principle IDs, a description, a status of `conditional`, `precedence-recorded`,
or `unresolved`, precedence, rationale, and conditions. An unresolved conflict uses
`null` precedence and retains the reason it remains unresolved. These
fields are retained as caller assertions; Atlas reports structural comparison signals only and does
not infer semantic conflicts, contradiction, or precedence. Canonical applicability claims and
scoped caller exception notes remain visible. The guide reports domain file/lifecycle inventory,
while semantic coverage remains `unknown` and caller-declared gaps remain explicit.

The `principles.field-guide/1` record includes the full Context `standard` payload, exact owner and
corpus revisions, a digest over the guide, caller rationale, conflict/exception declarations, and
coverage limits. `read` cold-validates the digest, rebuilds against current canonical state, and
refuses if the corpus or bound inputs changed. Output files must be new paths outside the corpus;
stdout is also supported. This export grants no approval, activation, installation, or universal
truth claim. A current owner revision string is caller-declared; it is not authenticated as Git
state, and external source content is not fetched or refreshed.

## Explain a saved guide

`read` answers only whether a saved guide is still current. `explain` is a diagnostic-only companion
for a guide that `read` refuses. It never replaces the guide, rewrites its bytes, repairs it, or
carries any approval forward.

```sh
field-guide explain --root /path/to/principles --owner-revision <owner-revision> \
  --input /tmp/task-guide.json --output /tmp/task-guide-explanation.json
```

`--input` accepts a file or `-` for stdin and rejects input above 4,000,000 bytes before parsing.
Piped stdin is read as chunks arrive, including input larger than a pipe buffer.
`--output` follows the same rules as `create`: a new path outside the corpus, or stdout. Exit `0`
means an explanation was produced, not that the guide is current; read `status`. Exit `2` means the
input was malformed, oversized, internally inconsistent, or the command could not run.

Before any diagnosis the saved record must be a `principles.field-guide/1` guide whose
`guideSha256` matches its body, whose request is in normalized form and matches its corpus
revision, and whose standard Context selection matches that request. The explanation has its own
schema, `principles.field-guide-explanation/1`; it is not a guide, and its `authority` states
`approved`, `activated`, and `approvalCarriedForward` as `false`.

`status` is one of:

- `current`: nothing differs and the unchanged strict `read` succeeds. Strict `read` remains the
  gate for using the guide.
- `changed`: the current corpus validates and `reasons` names what differs.
- `invalid-corpus`: the current corpus does not validate. Only the validation error count and the
  first six error findings are reported; no selected-record, content, or input facts are produced.
- `owner-state-unavailable`: current owner state could not be read consistently. Nothing about the
  corpus is reported.

`ownerRevision` and `corpusRevision` always show the saved value and, when readable, the current
one. `reasons` is a subset of the following, in this order:

- `owner-revision`: the configured owner revision string differs. The Context input digest
  includes it, and `contextInputDigest.attribution` says `owner-revision-only` when nothing else
  differs.
- `selected-record`: a selected principle is `absent` or `present-inactive` in the valid current
  corpus. Entries that remain active are still compared by ID, but whole-selection facts (bound
  input paths, coverage, comparison) are `unavailable`; no replacement selection is built.
- `selected-visible-content`: authored title, statement, Why, Practices, Applicability, or
  reference entries differ, named by field and index.
- `selected-bound-inputs`: lifecycle, review metadata, file or source identity, or recorded input
  hashes differ, named per entry and per bound path with its kind (`principle-file`,
  `source-record`, or `evidence-or-evaluator-record`). Visible content can be equal while bound
  bytes differ.
- `context-contract`: the Context schema version, usage, profile, omitted sections, or filters
  differ.
- `derived-coverage` and `derived-comparison`: the saved domain inventory or structural comparison
  signals differ from a fresh derivation, for example when a sibling file in the selected domain
  changed. This is never reported as unrelated.
- `guide-residual`, `context-other-fields`, and `unexplained-guide-difference`: some other saved
  guide or Context field differs from what this owner would write, which this slice does not
  attribute further.
- `unrelated-corpus`: the corpus revision differs, and selected Context inputs and content and the
  saved coverage and comparison are all equal. It is reported only in that case, and alongside
  `owner-revision` only.

The comparison reads the current corpus through the same standard Context projection used by
`create`; it compares the saved and rebuilt Context projections only. Entries are matched by ID and
bound inputs by path. Atlas claim hashes are never used: the Context `claim_sha256` covers
normalized text before citation namespaces are appended and differs from Atlas `claimSha256`.

The standard Context does not retain full historical source records, source URLs, aliases, Goals,
or Tags. The explanation labels them `notRetained` and does not reconstruct them from current
records. A saved self-digest establishes internal consistency, not authenticated historical
provenance. The caller-asserted task, rationale, and conflict review are echoed with counts of
declared conflicts, exception notes, and coverage unknowns, marked as historical caller assertions;
their full text remains in the saved guide. Lists of changed locators, domains, and paths are bounded.

Currentness here is a point-in-time local input binding. It is not source truth, entailment,
external source currency, or human benefit, and the owner revision remains an unauthenticated
caller declaration. A deeper semantic diff of changed content is outside this slice.
