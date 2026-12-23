# Testing

Choose checks for the behavior being changed. Device checks help investigate platform behavior; they are not release approval requirements. Record observed results without carrying old release checklists into new work.

## Automated checks

```sh
npm run build
npm run test:unit
python3 -m unittest discover -s tests -v
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --features terminal --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
```

Use `python` on Windows. Desktop/all-feature tests additionally need the platform's Tauri prerequisites. Network-listener, process-ownership and PostgreSQL checks need normal local socket/process access; sandbox permission failures are not evidence of an application defect.

After staging the runtime, use a fresh isolated directory:

```sh
python3 scripts/prepare_runtime.py --verify-only
cargo run --manifest-path src-tauri/Cargo.toml --example smoke --no-default-features --locked -- /path/to/fresh-smoke
python3 scripts/check_postgres_clients.py
cargo run --manifest-path src-tauri/Cargo.toml --example php_extension_smoke --no-default-features --locked -- /path/to/fresh-extension-smoke
cargo run --manifest-path src-tauri/Cargo.toml --example php_settings_smoke --no-default-features --locked -- /path/to/fresh-settings-smoke
```

The service smoke checks real PHP/Composer, Nginx, MySQL, mail, backup restoration, process recovery and every bundled PHP version. The PostgreSQL check starts its own disposable cluster using external server binaries and checks both PHP APIs through CLI and web requests. Set `PGBIN` or pass `--postgres-bin` when needed. It does not stop or modify an existing PostgreSQL service. See [PostgreSQL clients](postgres-client-support.md).

The extension smoke checks `sockets`, SOAP and LDAP initialization/options/escaping through generated CLI/web configuration on every PHP branch, plus Unix CLI signals and child exit status using `pcntl`/`posix`. It requires local socket/process access but no external service. It does not authenticate against an LDAP directory. See [PHP clients and workers](php-client-support.md).

The PHP settings smoke checks each branch through generated CLI/web configuration, multipart uploads with session progress disabled, upload-size enforcement, restart persistence, inactive-version edits, failed-save rollback, reset, unlimited execution and a quiet 65-second response that exceeds Nginx’s former 60-second timeout. `php-settings-native.spec.ts` additionally drives the production settings UI against the real Rust backend; `php-settings.spec.ts` covers per-version forms and running-service behavior in Chromium/WebKit.

The settings smoke verifies the identity of the loaded `php.ini` before checking values. Its Windows fixture uses an ASCII data-directory name because PHP startup requires an ANSI-compatible configuration path or existing NTFS short aliases; the runner's workspace volume need not provide those aliases. Project paths remain Unicode. Other platforms also exercise Unicode application-data paths.

Database engine upgrade fixtures and installed-lifecycle baselines remain automated compatibility tests. Their old version names identify test inputs, not current development restrictions. Installer lifecycle scripts modify profiles only in disposable GitHub-hosted accounts; do not run them against a personal account.

## Browser and native bridge

For Mac terminal startup recovery, run the headless native fixture:

```sh
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --features terminal --locked --lib terminal::tests
```

It creates only disposable homes/profiles and PTYs. Failed Zsh environment imports
now allow a controlled terminal with inherited tool settings and a visible warning;
custom shell exports may be unavailable until startup files are fixed and the
terminal is restarted. The strict loader used by Node management still reports
discovery failure and does not claim an unknown store. These tests do not establish
graphical warning layout or acceptance of an installed package.

`node-tools.spec.ts` covers desktop Install/Install & use, explicit selection, failed activation/retry, read-only stores, activation handover, confirmed active-version uninstall, and cancellable downloads across navigation in Chromium/WebKit at normal/minimum sizes. Native selection regression tests verify rollback of existing and absent defaults, failed fnm selection, and process-tree cancellation.

Node/fnm checks are noninteractive and use isolated stores. Policy tests cover external-manager detection after Fairway launchers, shell-exported custom storage, ownership-bound mutations, read-only listing and activation handover without invoking fnm. On macOS run `cargo run --manifest-path src-tauri/Cargo.toml --example node_tools_smoke --no-default-features --features terminal --locked -- /path/to/fresh-fnm-check`; on Windows use `node_tools_windows_smoke`. The examples install Node into scratch storage, test version selection and native startup scripts, and preserve personal profiles/installations. Mac/Windows candidate jobs run the appropriate example after staging fnm.

On Linux, after preparing the runtime, run `python3 tests/linux_fnm_smoke.py --runtime src-tauri/resources/runtime --install-node`. It checks the bundled native fnm and downloads Node LTS into a temporary home/store, then verifies Node/npm/npx without editing personal shell profiles. Omit `--install-node` to check fnm without a Node download. See [Node tools](node-tools.md).

`npm run dev` is a disabled browser preview. `npm run dev:ui` enables an explicitly labeled in-memory backend for service/error/update scenarios; no native files, services or settings are changed.

```sh
npx playwright install chromium webkit
npm run test:ui
npm run test:ui:report
```

The browser suite covers Chromium/WebKit at normal and minimum desktop sizes and attaches screenshots, traces and failure recordings. Assertions establish behavior; screenshots remain available for optional visual review. Browser engines do not reproduce native tray menus, dialogs or Windows ConPTY.

For real packaged tools and database operations, build `terminal_bridge` and use `FAIRWAY_TEST_RUNTIME` with the `*-native.spec.ts` suites. Candidate workflows use `FAIRWAY_NATIVE_ONLY=1` with the built production frontend. The bridge uses isolated data, communicates over stdio, and opens no database HTTP endpoint.

## Isolated development profiles

For a reusable local desktop profile, run `npm run dev:desktop`. It uses the
ignored `.runtime-work/desktop-dev` folder and a separate development app identifier;
connection/settings data persists across launches. Run
`npm run dev:desktop -- --check` to prepare/check it without starting any UI or
services. Launcher fixtures run in disposable directories:
`node --experimental-strip-types --test tests/desktop-launcher.test.ts`.
The Unix alias fixture is skipped on Windows, where creating symlinks can require
additional privileges. The shortcut itself has not been GUI-launched by the agent.


For a debug desktop build on macOS:

```sh
export FAIRWAY_DEV_HOME="$PWD/.runtime-work/test-home"
export FAIRWAY_DEV_DATA="$PWD/.runtime-work/test-data"
export ZDOTDIR="$FAIRWAY_DEV_HOME"
mkdir -p "$FAIRWAY_DEV_HOME" "$FAIRWAY_DEV_DATA"
npm run tauri -- dev
```

On Windows PowerShell, set `$env:FAIRWAY_DEV_HOME` and `$env:FAIRWAY_DEV_DATA` to fresh local directories before launching. These overrides are debug-only. Standalone installed/signature test apps can use the normal profile: quit the installed app first and use a disposable OS account when changing hosts or trust.

To verify PHP switching, stop services, select each bundled version in Settings, and compare a served `<?php echo PHP_VERSION;` page with the app-owned PHP/Composer launcher. Reopen the app and verify the selection persists. Linux uses `fairway stop all`, `fairway php-version VERSION`, `fairway php --version` and `fairway start all`. Read expected patch versions from `runtime-manifest.json`.

## Optional platform checks

Use these when the changed behavior warrants them, without treating unperformed cases as release blockers:

- Install/update/uninstall/reinstall while preserving projects, rows, sites, ports, selected PHP, backups and CLI integration. Verify unrelated services and shell settings remain untouched.
- Exercise tray/menu-bar controls, window hiding/reopening, Quit during work, and both choices after failed shutdown. On macOS, closing must hide the Dock icon while keeping the menu bar and services running; Show Fairway XMP and relaunching must restore the window and Dock icon. Check repeated close/reopen cycles and that minimizing keeps the Dock icon. Use real PTYs/ConPTY for terminal interruption, resize, clipboard and cleanup behavior.
- Check Data browser native pickers, Unicode paths, large values, clipboard failures and MySQL/SQLite source switching. Detailed database scenarios are in [Data browser](data-browser.md).
- Verify registered `.test` addresses through the OS resolver and a normal browser, not only `curl --resolve`, `--cacert` or `-k`. Check direct files, front controllers, custom ports, removal and preserved unrelated hosts entries. Malformed saved site lists should surface errors without replacing them.
- On macOS, test fresh background-helper approval in System Settings, explicit recheck/continuation, cancellation, password fallback, focus return and helper reuse. Hosts authorization and user-keychain HTTPS trust are separate operations; a biometric check alone does not grant hosts-write permission. Prompt count and available authentication methods depend on macOS/account state.
- For HTTPS, enable a first site, reuse trust for another, disable the last site, cancel trust removal and retry. Test root replacement cancellation/recovery and actual DNS/IP/subordinate-chain rejection in the platform verifier. See [Security boundaries](security-boundaries.md).
- Check a subsequent-version signed update and restart when investigating updater behavior. The automated same-version reinstall drill has a narrower scope; neither result implies the other was performed.

Before moving/deleting a standalone Mac helper test app, quit it and run its own executable with `--remove-native-hosts-helper`. This unregisters that helper without deleting projects or rewriting sites. Avoid running multiple app copies against the same data/helper registration while diagnosing approval state.

## Node Projects workspace

Stage 4 keeps production Rust contracts unchanged. Pure TypeScript state and
retention tests accompany `tests/ui/node-projects.spec.ts` component flows in
Chromium/WebKit at normal and minimum sizes. Simulation fixtures never start real
processes or touch project files.

For production frontend/native-controller coverage, build `terminal_bridge` with
`--no-default-features --features terminal`. Run `node-projects-native.spec.ts`
with `FAIRWAY_NATIVE_ONLY=1`, `FAIRWAY_TEST_RUNTIME` pointing to packaged Fairway
resources, and `FAIRWAY_TEST_NODE_RUNTIMES` containing two provisioned Node/npm
executables separated by the platform path-list separator. The example creates
its own folders and fnm inventory, dispatches the same runner entrypoint, and
stops owned runs before disposing the fixture. Its test picker returns those
folders. It does not automate Finder or execute personal project scripts.
Keep device acceptance separate using the [manual guide](node-projects-manual-testing.md).

## Combined Node and PostgreSQL workspace

On `feature/node-postgresql-integration`, the focused in-memory browser fixture
checks Node setup alongside PostgreSQL queries, navigation retention and scoped
Node cancellation in Chromium/WebKit at normal/minimum sizes:

```sh
npx playwright test --config tests/node-postgresql.playwright.config.ts
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --features terminal --locked --lib lifecycle::tests
```

The browser fixture runs no project script, npm installation, database server or
OS vault. Lifecycle tests verify cleanup attempts and error retention for Node
installations, project runs, PostgreSQL and the PHP stack. They cover all 16
failure combinations in each order used by Quit and update preparation. They do
not exercise a native Quit dialog or installer replacement.
For desktop static checks without copying the staged runtime:

```sh
TAURI_CONFIG='{"bundle":{"resources":[]}}' cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features --locked -- -D warnings
```

This config is only for the headless check; it does not verify installer resources.
Node templates retain their existing macOS-only native support boundary.

For native qualification on the same checkout, run the [Node installation
matrix](node-project-creation.md#qualification-and-limitations) with the reviewed
npm cache and the staged PHP runtime, then the [PostgreSQL native
fixtures](postgresql-stage3-verification.md#reproduction) with the pinned payload.
Run the PHP service smoke above for the rest of the bundled stack. Use separate
scratch profiles and record the fixture tool versions. The PostgreSQL lifecycle
fixture also dumps an authenticated scratch database and restores it into a
fresh database, then compares exact rows and the restored view. These checks
exercise the backends separately. The combined browser test exercises navigation
and cancellation through a simulated bridge.

## PostgreSQL integration Stage 1 (read-only)

Do not run the existing PostgreSQL **server smoke** during Stage 1: it initializes
a disposable cluster. The discovery tests need no database or network connection:

```sh
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features \
  --features terminal --locked postgresql
cargo run --manifest-path src-tauri/Cargo.toml --no-default-features \
  --example postgres_discovery --locked
```

The example prints metadata only. Its explicit `--inspect` argument authorizes
fixed native `--version` invocations, never server initialization/start or health
connections. Wrappers/scripts are refused. Use installed tools read-only; do not
install/start Homebrew services or change existing clusters just to obtain test
candidates. See [Stage 1 design](postgresql-integration.md) and
[observed verification](postgresql-stage1-verification.md).


## Managed PostgreSQL Stage 2

Only explicitly authorized isolated tests may build the pinned source and initialize
new disposable clusters. Never run them against installed Fairway, Homebrew/system
clusters or personal profiles. The ignored native lifecycle fixture needs the
reviewed payload and a headless health worker; see [Stage 2 reproduction and actual
results](postgresql-stage2-verification.md). It uses a memory-only test vault and
does not establish native Keychain qualification. The separate opt-in Keychain smoke
must be run by an operator in a disposable macOS account. [Runtime preparation](postgresql-runtime.md)
requires checksum verification before authorized source-script execution.


## PostgreSQL Stage 3 backend

The focused opt-in suite reuses the verified Stage 2 payload and headless worker;
it creates only disposable clusters and never uses Keychain or personal databases.
See [Stage 3 reproduction/results](postgresql-stage3-verification.md) for catalog,
exact-type rows, read-only/write consent, bounds, timeout, cancellation/owner-loss
and restricted external-role fixtures. Signed runtime/Keychain acceptance remains
unverified. No graphical PostgreSQL workspace is implemented or simulated here.

The earlier graphical workspace and real Summit 17.12 connection work are
covered separately in [native workspace acceptance](postgresql-native-acceptance.md).
Use its headless native check for real database evidence and its isolated launch
commands for operator Mac GUI acceptance. `dev:ui` remains simulated throughout.

## PostgreSQL saved connections

### Reliability checks

The workspace unit fixtures cover lost query replies with a shortened injected
deadline, slow/cancelled descriptor opens, late cancellation failure, retries beyond
the session limit, failed cleanup and unknown write outcomes across reconnects.
They simulate bridge responses and never use real account credentials or databases.
The opt-in [native Stage 3 fixture](postgresql-stage3-verification.md#reproduction)
adds real stalled-loopback, statement-timeout, cancel, disconnect and owner-loss
evidence in a disposable cluster with an in-memory vault. Mac results do not
establish Windows worker/Job Object behavior.

Operator checklist for an isolated test profile:

- Run `SELECT pg_sleep(30)` in read-only mode; check timeout ends loading, then
  run `SELECT 1` to verify explicit recovery.
- Run the sleep again, cancel once, wait for its outcome, then run `SELECT 1`.
- Disconnect during a read, reconnect the saved profile and confirm late data does
  not replace the restored table or new query result.
- Use a separate test connection with an incorrect password/unused port; check
  details remain editable and correcting them allows retry without accumulating
  duplicate open connections.

Unknown-write/commit races are covered in controlled fixtures. Do not deliberately
interrupt modifying SQL against real project data for acceptance. Visual warning
layout and actual OS dialogs still require operator testing; no UI/E2E is implied.

Terminal-only profile regression tests use disposable metadata directories and an
injected memory credential vault; they never access the user's real Keychain:

```sh
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --features terminal --locked --lib postgresql::profiles
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --features terminal --locked --lib postgresql::explorer::tests
node --experimental-strip-types --test tests/postgresql-workspace.test.ts
```

Coverage includes restart persistence, rename/remove, session credential reuse,
failed-authentication cleanup, stale revisions, unsafe metadata aliases, vault
failure and interrupted credential cleanup. See [saved connection contracts](postgresql-integration.md#saved-connections).
Real Mac Keychain access, packaged relaunch persistence and visual acceptance are
operator checks. Existing browser fixture selectors were updated, but no browser
or end-to-end test was run for this update at the owner's request.

### Cross-platform password providers

`postgresql::profiles` now also tests injected Windows credential API calls,
libsecret Secret Service calls and the private Unix storage engine on the host.
These fixtures cover namespacing, empty/UTF-8 passwords, duplicate-ID protection,
credential-buffer release, missing items, failed writes/deletes and unavailable
services. They never write to a real OS vault. The Unix engine uses disposable
folders. Windows profile fixtures use a protected DACL in their disposable folder.

`.github/workflows/credential-storage.yml` compiles/runs the focused fixtures on
Windows, Ubuntu and macOS with the terminal feature, without desktop dependencies,
database servers or GUI
sessions. It was added but not run in this session. Host-injected API tests and
host-only Windows storage type checks do not establish native Windows/Linux
builds or actual credential-store acceptance. Full PostgreSQL workspace support
on those platforms is outside this secure-storage update.

A no-feature local test attempt could not compile existing `shell_environment`
unit tests (`is_tool_variable` requires the terminal feature). Use the commands
above with `--features terminal`; no unrelated shell code was changed.

## Windows PostgreSQL external browsing

The source implementation requires Windows x64 and a freshly staged default
Windows PHP runtime so `build.rs` can embed its DLL pin. On a disposable Windows
runner with native PostgreSQL 17.x or 18.6 test tools:

```powershell
python scripts/prepare_windows_postgres_fixture.py --destination "$env:RUNNER_TEMP/fairway-pg17-fixture"
python scripts/check_windows_postgres.py --authorize-isolated-server --postgres-bin "$env:RUNNER_TEMP/fairway-pg17-fixture/pgsql/bin"
```

This creates and stops only its own temporary cluster. Cluster initialization
uses a generated password in a private file removed as soon as initialization
returns. The native worker receives the password over private stdin. The
fixture never uses real Credential Manager items, personal app profiles or an
existing database. It does not run the GUI. The installer workflow runs it
after runtime preparation. Local Mac checks do **not** run the Windows worker
or establish Windows compatibility.

The installer runner's preinstalled PostgreSQL 14 is insufficient for this native
fixture. The staging helper downloads EDB's PostgreSQL 17.12-2 Windows archive,
verifies its published SHA-256 before extraction, and creates a new test-only
directory. It never installs a service or changes PATH, the application payload,
or the supported-server version checks. Existing destinations are refused.

Focused pin tests require no database or Windows tools:

```sh
python3 -m unittest discover -s tests -p test_windows_postgres_client.py -v
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --features terminal --locked --lib postgresql::windows_client
```

## Node project creation planning and local generation

```sh
cargo test --manifest-path src-tauri/Cargo.toml --lib --all-features --locked node_project_creation
```

Fast fixtures generate every local template without installing or executing it.
They include actual SIGKILL host death during staging and after publication;
`generation_crash_child` is an internal ignored transport invoked by that parent
test, not a separate skipped compatibility claim. Parser tests inspect JS/JSX/TS
syntax without importing generated code.

The opt-in `real_creation_planning_uses_inventory` and
`real_local_generation_uses_selected_runtime_without_installation` tests require
two provisioned runtimes in `FAIRWAY_TEST_NODE_RUNTIMES`. Run each alone/serially:

```sh
FAIRWAY_TEST_NODE_RUNTIMES=/absolute/node22/bin/node:/absolute/node24/bin/node \
  cargo test --manifest-path src-tauri/Cargo.toml --lib --all-features --locked \
  real_local_generation -- --ignored --test-threads=1
```

These validate paired tools, files and registration; they do not qualify dependency
installation or execute generated projects. See [Node project creation](node-project-creation.md)
for filesystem/recovery boundaries. No UI automation is needed for this backend stage.

Stage 2 verification on macOS (2026-10-28):

| Check | Result |
| --- | --- |
| All-features Rust library | 205 passed, 10 opt-in/internal cases excluded from that normal run |
| Terminal/no-default-feature Rust tests | 181 passed, same 10 excluded; 0 doc-tests |
| Creation/recovery subset | 27 fast cases covered, including actual SIGKILL and nested replacement regression |
| Real Node 22.23.4 / 24.20.0 local generation | Passed for all six templates; no dependency installation or generated script execution |
| Real shell-free creation planning | Passed separately |
| Native PHP/Node quit/update/coexistence fixture | Passed separately with read-only packaged tools and disposable data |
| TypeScript units and syntax-only template parsing | 25 passed |
| TypeScript/Vite production frontend build | Passed |
| All-target/all-feature Clippy, warnings denied | Passed |
| CLI feature check and cargo formatting | Passed |

Of the ten normally excluded cases, three relevant opt-in tests were explicitly
run as above. The internal crash-child transport is exercised twice by its parent
SIGKILL test. Six older Node execution/isolation opt-in cases were not repeated;
their execution/isolation implementations were unchanged by this stage. Full browser/Python/optimized
release suites were not repeated for this backend-only change. Windows/Linux
native builds, device IPC, signed installers/updater replacement, actual disk-full
and power-loss behavior remain unverified. Framework dependency installation,
semantic dependency builds and generated servers were intentionally not tested:
those require Stage 3 approval and an installation/lockfile policy.
