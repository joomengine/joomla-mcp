# Changelog

All notable changes to the published packages are documented here. Releases
follow Semantic Versioning.

## Unreleased

### Added

- Plan local media creation and replacement from approved directories in stdio, with a `media.write` grant and SHA-256 recheck before upload ([#87](https://github.com/joomengine/joomla-mcp/issues/87)).

- Direct Joomla Component Builder Web Services discovery, reads and guarded writes in the Node server, including native form metadata and registered GUID routes.
- Installed JCB compiler and package commands through the local console companion, with operator approval, job status and verified compiler artifacts.

### Fixed

- Enable new JCB translation sources when the authenticated API confirms support. Recheck before dispatch, verify the saved source and translations, and keep existing sources immutable ([component #46](https://github.com/joomengine/mcp_component/issues/46)).
- Accept module publication schedules and article creation date/author fields through the API, typed article tools, and native companion; include module dates in native read-back ([#74](https://github.com/joomengine/joomla-mcp/issues/74), [#75](https://github.com/joomengine/joomla-mcp/issues/75)).
- Verify article and category media values against the configured installation root, accepting Joomla's local-to-absolute URL representation while preserving external URLs, media fragments, captions and genuine field differences ([#76](https://github.com/joomengine/joomla-mcp/issues/76)).
- Preserve bounded structured Joomla API error diagnostics and HTTP status, including native single-object fallback errors, without exposing debug traces or configured tokens and retain uncertain-write protections ([component #46](https://github.com/joomengine/mcp_component/issues/46)).
- Verify approved native subform custom field values by their bounded decoded JSON structure, preserving list order, object/list shape, scalar types, independent read-back and idempotent replay. Keep the raw API verification response and add scoped field evidence; use the same metadata-bound comparison in configured live tests ([#57](https://github.com/joomengine/joomla-mcp/issues/57), [PHP #39](https://github.com/joomengine/mcp_component/issues/39)).
- Complete omitted native field-create descriptions and parameter groups with administrator form defaults through the API and companion. Preserve explicit values and partial updates; prevent the missing non-null SQL payload failure reported in [#57](https://github.com/joomengine/joomla-mcp/issues/57) without assuming every HTTP 400 is effect-free.
- Accept category assignments on create and update for all six native custom-field contexts. Preserve omitted assignments during API and companion updates, expose assignment read-back, and retain Joomla's All, None and subform-only behavior.

## [0.8.1] - 2026-11-24

<!-- Release notes generated using configuration in .github/release.yml at 4d78b8c0086c6ba81a31f39829026b36db0d6770 -->

### What's Changed
#### Dependencies
* Bump @types/node from 26.6.4 to 26.6.5 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/62
* Bump actions/setup-node from 7.0.0 to 7.1.0 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/64
* Bump actions/create-github-app-token from 3.2.0 to 3.3.0 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/66
* Update pending dependencies and fix production dependency audit by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/67
* Bump vitest from 5.0.3 to 5.0.5 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/68
* Bump docker/login-action from 4.5.2 to 4.7.0 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/70
* Bump @modelcontextprotocol/sdk from 1.32.0 to 1.32.2 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/71
* chore(deps): bump @types/node from 26.6.5 to 26.6.6 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/73
* chore(deps): bump docker/login-action from 4.7.0 to 4.8.0 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/78
* chore(deps-dev): bump vitest from 5.0.5 to 5.1.0 by @dependabot[bot] in https://github.com/joomengine/joomla-mcp/pull/79
#### Other changes
* Fix release verification after asynchronous npm publication by @Llewellynvdm in https://github.com/joomengine/joomla-mcp/pull/61
* fix: preserve native form error diagnostics and update dependencies by @Llewellynvdm in https://github.com/joomengine/joomla-mcp/pull/72
* Fix media verification and native publishing fields by @Llewellynvdm in https://github.com/joomengine/joomla-mcp/pull/77
* Document Joomla MCP and integrate JCB directly into the Node server by @Llewellynvdm in https://github.com/joomengine/joomla-mcp/pull/80


**Full Changelog**: https://github.com/joomengine/joomla-mcp/compare/v0.8.0...v0.8.1

## [0.8.0] - 2026-09-30

### Changed

- Align Docker images with the npm release version: retain commit-addressed and
  v-prefixed tags and publish an immutable bare SemVer tag for the same digest.
- Promote the Docker `latest` channel only after verified stable npm publication;
  prereleases use `next` without changing `latest`. Reject channel regressions
  and reconcile missing image aliases when recovering a partial release.

### Fixed

- Publish and normalize the native `extensions.list` type filter in the Node
  companion catalogue, allowing safe plugin selection through both MCP transports
  while rejecting unsupported types and unknown properties.
- Select a disabled, unprotected optional plugin from bounded explicit plugin pages in live extension-state validation, preserving its identity and original state for restoration when deterministic native ordering puts components on the first page.
- Preserve object-valued native companion inputs and schema mappings, reject
  arrays/null/scalars where objects are required, and retain nested empty values.
  Keep exact zero-based native list pagination at partial/end boundaries and map
  content-language `id` ordering to Joomla's real `lang_id` field
  ([#44](https://github.com/joomengine/joomla-mcp/issues/44),
  [PHP PR #16](https://github.com/joomengine/mcp_component/pull/16)).
- Preserve stored empty and numeric-key JSON mappings in native item reads and
  saved read-back, including article metadata and attributes that Joomla models
  convert from Registry objects to arrays. Keep stored lists distinct and retain
  strict write verification ([#44](https://github.com/joomengine/joomla-mcp/issues/44)).
- Supply Joomla's empty-string `default_value` when a `fields.*.create` call
  omits it, through both API and companion transports. Preserve caller-supplied
  defaults and leave partial updates unchanged
  ([#42](https://github.com/joomengine/joomla-mcp/issues/42)).
- Resolve site-specific published custom fields for API article, content-category,
  contact and user create/update plans, including the typed article tools,
  while rejecting unrecognized keys and retaining approved field snapshots
  ([#38](https://github.com/joomengine/joomla-mcp/issues/38)).

- Preserve installed template inheritance when creating site or administrator
  styles through the API or companion. Derive hidden `parent` and `inheritable`
  fields from an existing style's native manifest before confirmation; refuse
  missing, ambiguous, invalid, or changed metadata ([#40](https://github.com/joomengine/joomla-mcp/issues/40)).
- Persist and verify native menu component IDs for API creates and updates,
  including cross-component link changes. Approved corrective PATCHes and
  stored-list verification retain honest partial/uncertain outcomes and prevent
  same-key duplicate creates ([#39](https://github.com/joomengine/joomla-mcp/issues/39)).
- Normalize combined article text to Joomla's native `introtext` and `fulltext`
  before planning API or companion creates and updates, fixing silently unchanged
  article bodies on Joomla 6 PATCH requests ([#31](https://github.com/joomengine/joomla-mcp/issues/31)).
- Preserve Joomla Read More splitting, clear old full text on complete body
  replacement, and reject ambiguous combined/native text inputs. Native partial
  text updates and title-only updates retain omitted content.

## [0.7.0] - 2026-07-24

### Added

- Packaged `joomla-mcp-live-test` interactive and unattended runner with
  selectable read, CRUD, and full profiles across Joomla API/companion paths
  and stdio/Streamable HTTP MCP transports.
- Deterministic, dependency-aware dummy data for every one of the 36 CRUD
  families, including create, read-back, update, deletion-candidate,
  verification, retention, and cleanup behavior.
- Catalogue coverage gates for every Joomla API and companion action, with the
  five source-only routes reported explicitly instead of silently skipped.
- Redacted Markdown, JSON, JUnit, and per-action evidence with failure codes,
  source references, expected/actual results, dependency/root-cause links,
  exact reproduction commands, fixture identities, and transport diagnostics.
- Complete live-validation documentation for interactive demos, unattended
  sites, CI, safety, cleanup, and failure investigation.

### Changed

- The disposable JoomEngine Joomla 6.1 job now creates an ephemeral API actor
  token, configures the companion actor, and runs the full packaged live suite
  through all four MCP/Joomla path combinations before teardown.
- Template-style CRUD accepts Joomla's required `template` field consistently
  in the API and companion allowlists.
- Insecure Joomla API origins remain rejected except for an explicit
  loopback-only fixture opt-in.

### Compatibility

- Existing library, CLI, HTTP, Docker, systemd, API, companion, catalogue,
  permission, plan/apply, deployment, and release behavior is retained.

## [0.6.0] - 2026-07-23

### Added

- Public `@joomengine/joomla-mcp` ESM library package with TypeScript
  declarations and documented root, configuration, catalogue, adapter, HTTP,
  and security exports.
- Transport-neutral `createJoomlaMcp` application factory with shared runtime
  semantics for stdio, embedded transports, and authenticated HTTP sessions.
- Host injection contracts for audit, Joomla API, and Joomla companion CLI
  adapters.
- Programmatic configuration resolution with asynchronous host-owned secret
  lookup.
- Principal selection for embedded transports without MCP `AuthInfo`.
- Clean-tarball JavaScript import and strict TypeScript consumer tests.
- Coordinated npm, Joomla companion, OCI image, deployment bundle, SBOM,
  checksum, and provenance release workflow.
- Complete library integration, executable host examples, compatibility
  policy, and release documentation.

### Changed

- The existing stdio and HTTP binaries now use the same public application
  factory exported to package consumers.
- Package, companion, fixture, documentation, and release versions are
  synchronized through one version command and release gate.

### Compatibility

- Existing command-line, container, systemd, Joomla API, Joomla companion,
  catalogue, permission, plan, apply, audit, and deployment capabilities are
  retained.

[0.6.0]: https://github.com/joomengine/joomla-mcp/releases/tag/v0.6.0
[0.7.0]: https://github.com/joomengine/joomla-mcp/releases/tag/v0.7.0
[0.8.0]: https://github.com/joomengine/joomla-mcp/releases/tag/v0.8.0
[0.8.1]: https://github.com/joomengine/joomla-mcp/releases/tag/v0.8.1
