# Standalone principle dossier CLI

`principle-dossier` exposes the existing native dossier service for local review workflows. It reads and writes the same dossier records and request journal used by other service callers. It does not create a server or run a model.

Every command takes an explicit repository root, dossier store, and host-configured adoption targets:

```sh
principle-dossier list --root /path/to/principles --store /private/dossiers --targets /private/targets.json
principle-dossier show --root /path/to/principles --store /private/dossiers --targets /private/targets.json --id UUID
principle-dossier propose --root /path/to/principles --store /private/dossiers --targets /private/targets.json --request-id UUID --input proposal.json
```

`--targets` names adoption destinations as a JSON array, for example `[ { "id": "teaching-classroom", "path": "domains/teaching/classroom.md" } ]`. The store must be an absolute directory outside the Principles repository. Keep it private; proposal records include retained Research content.

`list` prints current dossier summaries. `show --id UUID [--version N]` reads an exact retained dossier version. The mutation commands `propose`, `revise`, `review`, `adopt`, `activate`, and `retire` accept JSON input through `--input FILE` or standard input with `--input -`. Their input fields match the corresponding methods in `createPrincipleDossierService`; the service remains the schema and policy authority. Proposals should include the retained Research answer object. The service labels caller supplied answers `caller_asserted` unless a configured Research owner reader verifies them.

Use optional `--research-config FILE` to connect the [retained native Research reader](retained-research.md).
`evidence-status --id UUID [--version N]` compares the frozen answer and its current source origins.
This check defaults to an ordinary-language result and next action. Add `--format json` for
exact versions, digests and supporting IDs. Existing commands retain their JSON output. A changed source collection is distinguished
from a changed selected passage. A completed check may still report a blocker to review.
`prepare-successor --input FILE|-` accepts an exact predecessor and an optional explicit new
Research question identity. `propose-successor --request-id UUID --input FILE|-` accepts
`{"preparation": PREPARED_OBJECT, "proposal": REVIEWED_PROPOSAL}` and rechecks that preparation
before dispatch. These commands expose the existing native successor lifecycle.

`list`, `show`, `evidence-status`, and `prepare-successor` require an existing store and construct a
read-only service. They create no directories or journal. The API equivalent is
`createPrincipleDossierService({root, store, readOnly: true, ...readers})`; mutation and recovery
are fenced. Default writable callers remain compatible.

The command's help explains its purpose, file inputs, output formats, limits and recovery behavior
at the point of use. Selecting guidance for a task does not require later Study practice. Study is
optional and starts only when separately requested.

An owner-integrated API caller can use `prepareResearchSuccessor({ id, version, versionSha256 })` when an exact retained dossier's Research question, answer, citation, or source binding changes. It requires configured Research answer and source-origin readers, an owner-verified predecessor, an exact changed basis, and current source origins; unchanged, missing, changed-again, or unknown bindings refuse preparation. The returned packet contains the exact predecessor link, new owner-verified Research answer, deterministic binding-change summary, a proposal draft preserving the predecessor's critique references, separately qualified historical critique anchors, and a preparation digest. This call is read-only. The caller edits/reconciles the draft and then explicitly invokes `proposePreparedResearchSuccessor({ preparation, proposal, requestId })`. That action recomputes the owner-backed preparation, refuses source or answer drift, and delegates to the existing request-fenced `propose` path; retrying an already dispatched exact request recovers its recorded outcome before checking later drift. Review, adoption and activation remain separate human-gated operations. The standalone CLI does not configure exact Research answer/source-origin readers, so it intentionally has no `prepare-successor` command and must not be used to claim currentness.

Every mutation requires a caller-chosen UUID `--request-id`. Reusing an ID with different input is rejected. `recover --request-id UUID` reconciles that exact journal entry; if it was absent, the service durably records `not_seen` and that ID cannot be used for a later mutation. An `unknown` result means the service could not prove completion and did not replay the action. Recover that same ID after checking the owner state.

Review requires an explicit disposition, reviewer, support outcome, and acknowledgements of counterevidence, limits, and any value assumptions. The service records review identity as caller asserted and only permits human acceptance to support activation. Activation remains bound to the exact accepted version and review event. Adoption must use one configured target matching the proposal placement. Retirement requires exact active-version and canonical file digests, and the existing service applies its retirement safeguards.

Mutation review preserves an explicitly supplied `reviewerKind: "agent"`. Omitting the field retains
the historical human declaration default. Neither declaration authenticates the actor. An agent
review cannot support activation. Adoption currently creates absent targets only. An existing
corpus file must use its canonical content update workflow instead of being overwritten.

Every command requires an explicit `--root`. Unknown and duplicate options are errors. Exit codes are 0 for confirmed or read-only success, 1 for rejected or fenced mutations (including a `not_seen` recovery), 2 for invalid CLI input or configuration, and 3 for an `unknown` mutation or recovery outcome. Mutation output is JSON so callers can preserve request IDs and review evidence.
