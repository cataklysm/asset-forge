# Optional extraction actions: implementation evidence

Date: 2026-11-29. Branch: `feature/site-extraction-actions`. No merge or push requested for this feature.

## Behavior and checkpoints

| Guarantee | Test evidence |
| --- | --- |
| Optional rules survive schema parsing and profile persistence; old profiles stay valid | `packages/contracts/test/site-import.test.ts`, `apps/desktop/test/site-profile-store.test.ts` |
| Rules apply to detail pages even with an empty legacy XPath | `packages/core/test/site-crawl.test.ts` |
| Selected CSS backgrounds provide original URLs without implicitly scanning children | `apps/desktop/test/site-extraction.test.ts` |
| Click once, wait for the original, skip absent targets, leave video alone, fail missing originals, cancel | `apps/desktop/test/site-file-rules.test.ts` |
| Checkbox controls the click field; incomplete enabled rules cannot be saved; save sends independent rules | `apps/desktop/test/renderer/site-import-dialog.test.tsx` |
| Real Chromium isolated-world click, delayed overlay outside main-content, CSS resolution, mixed media, page guards | `apps/desktop/test/native/site-file-rules-smoke.mjs` |

- RED `f31b61e`: executed new tests before production edits. Contract and persistence tests lost `fileRules`,
  core returned the detail-page URL as a file, CSS original extraction failed, the click flow/cancellation failed,
  and the renderer had no rule controls. These were runtime failures of the requested behavior.
- GREEN `38ad6eb`: the same contract/core targets passed (58 and 54 tests). The desktop targets plus readiness
  regressions passed (42 tests); desktop typechecking passed. Production code adds bounded optional rules,
  data-only XPath actions, original readiness, CSS fallback, and profile editing controls.
- Follow-up checks add delayed click targets, clobbered form methods and injection regressions. Pending clicked
  rules retain their state across temporary document-read failures; polling never replays an ambiguous click.

## Native execution

```powershell
node apps/desktop/test/native/run-site-discovery-smoke.mjs --copy-runtime --entry=apps/desktop/test/native/site-file-rules-smoke.mjs
```

The fixture uses synthetic HTTPS responses in a temporary Electron profile/runtime, not a live website or the
owner's data. It checks final extracted URLs and real page click counters. It also verifies missing originals,
invalid XPath and off-site navigation refusal. No existing app output or user profile is used.

## Security and coverage boundaries

Final validation:

- Complete contracts suite: 356 passed. Complete core suite: 1,245 passed.
- Desktop site tests: 175 passed across 13 files. Renderer suite: 1,396 passed across 88 files.
  After additional recovery, stylesheet and rule-editing regressions, the final focused run passed all 32 tests.
- Native Electron smoke passed again after the pending-state refinement.
- Workspace typechecking, formatting and diff whitespace checks passed. Lint: zero errors, 960 warnings
  in the repository's existing warning-based rules.
- `pnpm audit --prod`: no known vulnerabilities.
- Electron production build passed in a unique TEMP directory. SHA-256 comparison confirmed that
  `apps/desktop/out` stayed unchanged. The existing untracked root concept document also retains its SHA-256.

Expressions are JSON data in the isolated world. Clicks use DOM prototype methods; arbitrary profile JavaScript
is not supported. The IPC schemas bound rule count and XPath lengths, require nonempty enabled click targets,
and preserve existing session, public-address, popup and navigation protections. File URLs still pass the
existing normalization, robots, filtering and import checks. No dependency was added.

The repository has no configured coverage provider for this workflow. Tests provide behavioral evidence;
no numeric line/branch coverage or 80% claim is inferred. Synthetic pages establish the mechanism, not the
behavior of every external site's JavaScript or anti-bot system.
