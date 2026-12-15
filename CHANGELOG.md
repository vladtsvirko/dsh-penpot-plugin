# Changelog

## 0.11.1

- **Tool cancellation.** Every tool execution now carries `exec.signal` through
  an AsyncLocalStorage context into the HTTP backend and both browser
  renderers. An aborted call aborts in-flight Penpot requests, kills a running
  preview/native Chrome, and is refused before a body starts. Covered by tests
  for fetch signal forwarding, a cancelled HTTP tool call, and already-aborted
  browser renders.
- **Compatibility.** Typecheck, 47 tests and build pass on DSH `0.3.0-rc.2`.

## 0.11.0

- **DSH 0.3.0 line supported.** The `dsh-tools` peer range widens to
  `<0.4.0-0`. `defineTool` is still exported from `dsh-tools/schema`,
  `ctx.tools.register(tool)` keeps its one-argument form, and `ToolDefinition`
  still carries `parameters`, `output.schema` and `execute`, so no code change
  was needed. Typecheck, the 42-test suite and the build pass against
  `0.3.0-rc.1`.

## 0.10.4

- **Native PNG now actually works.** The previous implementation called
  Penpot's `/api/export` exporter, which rendered the frame but returned a
  resource on `/assets/by-id/` and failed on the deployment's missing proxy.
  `penpot_native_png` now logs in with the saved email/password, opens Penpot's
  own `/render.html` in the configured headless browser, and screenshots the
  `#screenshot-<frame>` element through Chrome DevTools. This is Penpot's render
  page, not the plugin's SVG renderer, and it bypasses the exporter's asset
  download entirely.
- **No asset proxy is needed for native PNGs.** The login + browser path works
  with the existing team/project access. `/assets/by-id` is still only needed by
  `penpot_download_asset` and `penpot_export`.
- **Validated against Pulse:** a 780×1688 PNG (390×844 at 2×) was rendered from
  the team project with the DSH account and saved as
  `demo/pulse-native.png`.
- The browser path is required for this tool; credentials alone are not enough.
  The browser is launched headless, with an isolated profile and a short-lived
  debug port. The session cookie is passed through CDP, not persisted.
- 45 tools, 42 tests. The old `/api/export` transit path was removed from the
  active native tool; fake-server coverage now covers login and renderer handoff.

## 0.10.3

- **Optional credentials for Penpot's own PNG export.** The Plugins form now has
  a grouped **PNG export (optional)** section: headless browser, Penpot email and
  Penpot password. Only `penpot_native_png` uses the email/password.
- **Native PNG path.** The tool logs in with `login-with-password`, captures the
  `auth-token` session cookie, calls `/api/export` with the transit
  `export-shapes` payload and downloads the returned resource. This is Penpot's
  exporter, not the plugin's SVG renderer.
- **Credentials are plain profile config.** The form warns and masks the
  password; use a dedicated Penpot account, not a personal password. The access
  token remains the normal API credential.
- **Download dependency.** The exporter returns `/assets/by-id/...`; the plugin
  reports a clear error when that path is not proxied. The access token cannot
  authenticate the exporter — it needs the browser session cookie from login.
- 45 tools, 42 tests. Fake-server coverage for login, transit export payload,
  cookie forwarding and PNG download.
- Still open: the deployment proxy, and exact previews without native export.

## 0.10.2

- **Built-in font family was still wrong.** Penpot’s built-in font is
  `sourcesanspro`; its CSS family is `sourcesanspro`, while “Source Sans Pro” is
  only the display name. 0.10.1 wrote the display name into `content`, so the
  fallback renderer could not resolve it and used a serif fallback. The tool now
  normalizes `Source Sans Pro` to `sourcesanspro` and defaults to it.
- The Pulse demo was re-laid out again with `fontFamily`/`fontId`
  `sourcesanspro`; refresh the Penpot tab to see it.
- 0.10.1’s baseline/line-width fix is unchanged. 44 tools, 41 tests.
- If a future deployment disables or lacks Source Sans Pro, pass a custom
  `fontFamily`/font id from the target file; the plugin does not invent a font.

## 0.10.1

- **Text now lays out where Penpot expects it.** The generated `positionData`
  used a baseline near the top of the box. Penpot renders `positionData.y` as a
  text baseline, so glyphs extended upward and overlapped the layer above; the
  plugin's SVG preview looked acceptable while Penpot looked broken. The
  baseline is now the bottom of each line box minus a small descent, matching
  the real shapes in the test file.
- **Line boxes now use the line's own left edge and width.** For centered and
  right-aligned text, `positionData.x` is the line's left edge and `width` is the
  measured line width, not the whole text box. The SVG renderer follows the same
  rule.
- **The default font is Source Sans Pro**, Penpot's built-in default, with
  `fontId` `sourcesanspro`. A self-hosted Penpot that cannot load a Google font
  no longer falls back to a serif font for every generated text layer. Pass
  `fontFamily` to override; Inter remains available as `gfont-inter`.
- **The Pulse demo was re-laid out with the fix.** The previews and the Penpot
  data now use the corrected baselines and the built-in font.
- 44 tools, 41 tests. The preview renderer and the text builder share the same
  line-edge/ baseline interpretation.

## 0.10.0

This is the final pre-1.0 release. 1.0.0 is cut after user testing.

- **Text wraps.** `penpot_add_text` and `penpot_update_text` use an approximate
  glyph metric and greedy word wrapping (`wrap: true`, the default). Each line
  gets a `positionData` entry and the box height is recomputed. `wrap: false`
  preserves explicit-line behavior. The metric is an estimate, not Penpot's font
  layout.
- **Images.** `penpot_add_image` uploads a local file through the multipart
  media RPC or asks Penpot to fetch a public URL, then adds an `image` shape with
  the media metadata. Penpot blocks private/SSRF targets, so a local path is the
  reliable route; URL fetch errors are reported.
- **Groups.** `penpot_group_shapes` and `penpot_ungroup_shape` preserve frame
  z-order and child parent links. Penpot's `mov-objects` change did not update
  parent links on 2.18.6, so the tools use explicit frame/child changes.
- **Comments.** `penpot_update_comment` and `penpot_delete_comment` complete the
  comment surface; resolving/reopening stays in `penpot_resolve_comment`.
- **Components read.** `penpot_components` lists/inspects components and
  `penpot_component_instances` finds usages. Component object maps are often not
  in `get-file`; the inspector falls back to the main instance subtree.
- **Prototypes.** `penpot_prototype` reads page flows and shape interactions;
  `penpot_create_flow` and `penpot_add_interaction` write flows, navigate,
  overlay, back and open-url interactions.
- **Frame preview.** `penpot_frame_svg` is a best-effort renderer for frames,
  rects, circles, text, groups and solid styles, with a `limitations` list.
  `penpot_frame_png` rasterizes that SVG through a **user-configured headless
  browser** (`browserPath` in the Plugins form / `PENPOT_BROWSER_PATH`). No
  browser is bundled. Images are placeholders and paths/effects are omitted.
- **Asset download.** `penpot_download_asset` writes an asset id to disk when the
  deployment proxies `/assets/by-id/`. The existing export remains subject to
  the same proxy requirement.
- **Configuration.** The Plugins form now has API URL, token and an optional
  headless-browser path. All three are volatile and save live.
- 44 tools, 41 tests across backend, shape builders, text wrap, SVG renderer,
  design analysis and client form. Live-tested on 2.18.6: wrapped text, local
  image upload and placement, group/ungroup, component list/inspect, flow and
  interaction, frame SVG/PNG, comment edit/delete, and asset download failure
  through the known proxy gap.
- Still open for 1.0.0: exact font metrics, paths/booleans/component creation,
  real image bytes and paths in the preview renderer, and the deployment
  `/assets/by-id/` proxy.

## 0.6.1

- **Shapes are editable, not just append-only.** `penpot_update_shape` changes a
  layer's name, solid fill, corner radius, opacity, position or size. Text keeps
  its content but its `positionData` moves with it; use `penpot_update_text` for
  copy and color.
- **Moving a frame moves its children.** Frame descendants are shifted with the
  frame in one `update-file` change set, so a screen stays together. Resizing a
  frame changes the frame bounds only; children keep their page coordinates.
- **Validated live.** The demo card's fill and radius were changed, the avatar
  was renamed and made 0.9 opacity, the title moved, and a disposable frame with
  a child was shifted by 100px and then deleted. The child followed the frame.
- 31 tools total; 35 tests. `README`, the shipped skill and `docs/FEATURES.md`
  now route shape iteration through `penpot_update_shape`.
- Still open: wrapped text metrics, groups/paths/images/components, media bytes
  behind the `/assets/by-id/` proxy, and per-frame image export.

## 0.6.0

- **The agent can draw.** `penpot_add_frame`, `penpot_add_rect`,
  `penpot_add_circle` and `penpot_add_text` create real Penpot shapes through
  `update-file`. The tools build the required shape core (id, geometry,
  transform, parent/frame links), solid fills, corner radii and text content.
- **The agent can iterate copy.** `penpot_update_text` replaces a text layer's
  copy, keeps its first-run typography unless overridden, and recomputes its
  `positionData` and height. `penpot_delete_shape` removes a layer or a frame
  subtree.
- **The agent can write feedback.** `penpot_create_comment_thread`,
  `penpot_reply_comment` and `penpot_resolve_comment` complete the comment
  loop that started as read-only in 0.5.0.
- **Coordinates are page coordinates.** The add tools match `penpot_outline`:
  a child 24px inside a frame at `x=430` is added at `x=454`. Text creates one
  positioned line per explicit newline and computes its box height; wrapped
  text is still laid out by Penpot, not measured by the tool.
- **Validated on a blank file.** A new file was created, a frame, header, title,
  body, card, avatar, button and centered label were added, `outline`/`audit`
  read them back, the title was updated at a new font size, a trial rectangle
  was deleted, and a comment thread was created, replied to and resolved. The
  demo lives in the **Agent drawing demo** file in the test project.
- **Backend.** One `updateFile` method generates a fresh `session-id` and sends
  the changes at the current `revn`/`vern`. Comment write methods use
  `create-comment-thread`, `create-comment` and `update-comment-thread`.
- **Skill updated.** `skills/penpot/SKILL.md` now maps the write tools and has a
  “Draw a screen” workflow; `references/write.md` documents the raw change map
  for groups, paths, images and components. The shipped skill still installs
  with the package.
- 30 tools total. Tests: shape builders, `update-file` envelope, comment writes
  and the existing read/analysis suite. 35 tests pass.
- Known limits: text wrapping is not measured; per-frame PNG/SVG export is not
  an RPC capability; media/thumbnail bytes still need the deployment to proxy
  `/assets/by-id/`; groups, paths, images and component instances remain raw
  `update-file` work.

## 0.5.0

- **Inspect a design, not just its name.** `penpot_pages`, `penpot_outline`,
  `penpot_find` and `penpot_audit` read pages, frames, layer trees, text, fills,
  typography and geometry. The outline accepts a `rootId`, depth and shape cap;
  the other reads accept a page, so a large file stays bounded.
- **Design tokens, both kinds.** `penpot_tokens` reads Penpot's DTCG-style
  `data.tokensLib` (active sets, themes, aliases, math) and the colors,
  typography and radii actually used on a page. `format: "css"` resolves
  expressions such as `8*1.25` into `px` values; JSON keeps the complete report.
- **Design QA.** `penpot_audit` reports WCAG contrast (against the nearest
  filled sibling/frame), text under 12px, text wider than its box, empty frames
  and duplicate layer names. It is read-only and marks the background it used.
- **Feedback and history.** `penpot_comments` reads threads and replies;
  `penpot_snapshots` lists version history and can create a named snapshot
  before a risky change. `penpot_libraries` lists linked design systems.
- **Project and file workflow.** `penpot_create_project`, `penpot_create_file`,
  `penpot_duplicate_file`, `penpot_templates` and `penpot_clone_template` cover
  the safe parts of the management API. Template ids arrive as a Penpot transit
  set (`{~#set: […]}`), which the SSE reader now handles.
- **The Penpot skill ships in the package.** `skills/penpot/SKILL.md` plus
  `references/{rpc,shapes,write,design-to-code,troubleshooting}.md` is registered
  on `ctx.skills` by the Host row. It covers discovery, reading, tokens, audit,
  comments, versions, export/import, the `update-file` write format and the
  deployment traps, so an agent can use Penpot without a second install.
- **Backend and analysis are split.** `design.ts` is pure shape analysis
  (text extraction, tokens, outline, audit); `api-backend.ts` owns RPC/SSE. Tests
  cover both with a fixture and a fake HTTP server. 21 tools total.
- Known limit: the export download still requires the deployment to proxy
  `/assets/by-id/`; per-frame PNG/SVG export is not an RPC command. Shape-level
  write tools are documented in the skill but not exposed in this release.

## 0.4.6

- **Export understands Penpot 2.18's end event.** `export-binfile` ends with
  `{"~#uri": "…"}`; the transit normalizer only knew `~:` and `~u`, so
  `penpot_export` reported that the stream had no download URL. It now decodes
  `~#` keys and values and accepts the `uri` field, as well as the old plain
  string form.
- **Same-origin export downloads send the token.** Penpot serves the export
  from `/assets/by-id/…`, which requires the access token. A presigned URL on
  another origin still receives no token.
- **The Save button stays visible in both themes.** It now uses the theme's
  surface and primary label colors instead of white text on the brand fill,
  which could disappear.
- Note: the export URL is only downloadable when the Penpot public origin
  proxies `/assets/by-id/` to the backend. The deployment used for this release
  returns an nginx 404 for that path; that is a proxy configuration gap, not
  the plugin.

## 0.4.5

- **The row config form follows the DSH UI.** It now uses the current
  `--dsw-alias-*` theme tokens and standard input/button sizing instead of the
  old `--dsh-*` fallbacks, so it reads as part of the Plugins page in both
  themes.
- **Saved state is explicit.** A status panel says whether the API URL and
  access token are set, names the missing one, and notes that changes save to
  the profile and apply immediately. The token stays masked.
- The API URL hint is now `http://yourpenpot.url` instead of a real-looking
  localhost value; the field still accepts a port and no `/api/rpc` suffix.
- Saving an incomplete pair reports that both values are needed to enable the
  tools.

## 0.4.4

- **The row config page now shows the form.** DSH's settings surface only
  projects volatile Config fields. `apiUrl` and `token` were ordinary fields,
  so the `dsh-penpot` settings namespace never appeared, the page passed no
  form, and the row page reported that the plugin had no configuration. Both
  fields are volatile now.
- **Values apply without a restart.** Every tool call resolves the backend from
  the current URL and token, so saving on the Plugins page takes effect
  immediately.
- The unconfigured error now points at the Plugins page first, with the
  environment variables as the fallback.
- While the form is loading, the page says so instead of claiming the plugin
  exposes no configuration.
- Host tool behavior and the Penpot RPC calls are unchanged.

## 0.4.3

- **The published package could not load its host row.** The plugin imports
  `@deepseek-ai/schemastery` for its row `Config`, but `package.json` never
  declared it. A profile install failed before any tool registered with
  `ERR_MODULE_NOT_FOUND: Cannot find package '@deepseek-ai/schemastery'`, so
  the row had no live fiber and **Configure** never opened. It is now a
  runtime dependency (`~3.19.0`), and `Config` is annotated for portable
  declarations.
- The 0.4.2 browser-half fixes are included: the row config entry injects
  `@deepseek-ai/dsh-client-ui-plugin-manager`, and the form keeps one hook
  order while the configuration snapshot loads.
- The docs cleanup from 0.4.2 is unchanged.

## 0.4.2

- **The Plugins page can configure the row.** The browser half declared
  `dsh.client.inject` as `@deepseek-ai/dsh-client-ui-slots`, a package DSH does
  not install, so the client entry never composed and the row showed no
  **Configure** control. It now injects
  `@deepseek-ai/dsh-client-ui-plugin-manager`, which owns
  `plugins.row.config`.
- **The form survives its loading state.** It returned before calling
  `useState`/`useEffect` while the config snapshot loaded, so React saw a
  changed hook order when the values arrived. Hooks now run on every render.
- The form's example origin is `http://localhost:8090`, and a refused save says
  the runtime did not accept the values.
- Client tests cover the hook order and the exact `set` operations sent for the
  API URL and token.
- Docs cleanup: removed setup-era references (the `penpot` CLI, private IP
  examples, `/system status`, a Telegram topic mention), corrected the RPC
  command to `get-project-files`, stopped claiming `penpot_file` returns
  pages, and state 2.18.6 as the tested Penpot version.
- The Penpot RPC calls and tool behavior are unchanged.

## 0.4.1

- Docs only: the README, the design notes and the standalone guide describe the
  plugin on its own terms, with no references to a particular deployment. Same
  code as 0.4.0.

## 0.4.0

- **The plugin has a configuration page.** On DSH `0.2.1-rc.5` or newer, the
  Plugins page shows **Configure** on the `dsh-penpot` row: two fields, API URL
  and access token, saved through the page's own form. No environment export,
  `launchctl setenv` or profile patch is needed on a desktop install. The
  environment values remain the fallback and are overridden by the UI.
- The browser half is plain JavaScript in the client-module format, copied to
  `lib/client.js` by the build; the host half is unchanged.

## 0.3.1

- **Reads ask for JSON.** Penpot answers transit unless the request sends
  `Accept: application/json`; without it every list came back as transit and
  parsed into empty refs (`penpot_teams` showed `{"id":"","name":""}`). Every
  RPC request now sends the header.
- **`penpot_export` reads Penpot's real response.** `export-binfile` is an SSE
  stream that ends with the URL of the exported zip; the plugin treated the
  stream itself as the file and wrote `event: progress` text as a `.penpot`.
  It now parses the stream, downloads the URL and returns the zip bytes.
- **`penpot_import` reads Penpot's real response.** `import-binfile` is also
  SSE and ends with the id(s) of the imported file(s); the plugin called
  `.json()` and failed after a successful import. It now parses the stream and
  returns the file id.
- **`penpot_search` sends the team.** Penpot's `search-files` requires a
  `team-id`; the tool takes an optional `teamId` and otherwise searches the
  first team the account can see.
- SSE event data is transit-encoded (`~:` keys, `~u` uuids); a small normalizer
  handles both markers so errors and ids are readable without a transit
  dependency.

## 0.3.0

- **npm distribution.** The package is published as
  `dsh-penpot-plugin@<version>`; the registry tarball contains `lib/`, so
  installs no longer run a build script. The release workflow publishes a tag
  with provenance.
- **`penpot_import`.** The export counterpart is now a tool: upload a `.penpot`
  file as a new file (`projectId`) or replace an existing one (`fileId`). The
  backend already had the multipart `import-binfile` call; the `penpot` CLI was
  the only caller.
- **Bundle patch corrected.** `cordis.patch.yml` still passed `backend: auto`
  and `mcpServer`, which 0.2.0 removed. The row now declares only `apiUrl` and
  `token`, so a standalone install no longer starts with a stale config key.
- **Builds clean before packaging.** `lib/` is removed before every build, so
  compiled files from removed modules (the old MCP backend) can never enter a
  tarball.
- **The package description no longer claims an MCP backend.** It was stale
  since 0.2.0 and is the text GitHub and npm show.
- **The bundle install is documented as a first-class path**
  (`docs/STANDALONE.md`): no wrapper, same tools.
- **Load fix.** The plugin used `ctx.tools` without declaring
  `inject = ['tools']`; Cordis refuses that property, so a plain profile failed
  at load with `cannot get property "tools" without inject`. Declared now.
- Tool-surface tests cover the service declaration, the always-registered set,
  the unconfigured status, and the import destination check.

## 0.2.0

- **MCP backend removed.** The plugin talks to Penpot's local HTTP RPC only.
  `backend`, `mcpServer` and the `mcp__<server>__*` adapter are gone; the
  read-only MCP path could not export and could silently replace the API via
  `auto`.
- The plugin now loads even when `PENPOT_API_URL`/`PENPOT_ACCESS_TOKEN` are
  empty: `penpot_status` reports `none`, the other tools throw one readable
  configuration error.
- README/DESIGN updated for the HTTP-only backend.

## 0.1.2

Docs only: command references updated.

## 0.1.1

- Docs only. The install section leads with the bundle install, pins the manual
  install at a tag, and explains the pnpm `allowBuilds` gate that otherwise
  aborts a git install. Credentials are described as the runtime process's
  environment, not a shell export.
- `COMPATIBILITY.md` records the Penpot versions exercised.

## 0.1.0

- First cut: `penpot_status`, `penpot_teams`, `penpot_projects`,
  `penpot_files`, `penpot_search`, `penpot_file`, `penpot_export`.
- Two backends behind one interface: the HTTP API with an access token, and an
  MCP server already registered in the runtime. `auto` prefers MCP read tools.
- Export writes a `.penpot` file; import is not exposed as a tool yet.
