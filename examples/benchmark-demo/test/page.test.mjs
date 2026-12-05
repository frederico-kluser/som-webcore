// Invariants of the public SOM WebCore benchmark page (examples/benchmark-demo/): the
// interaction contract that keeps the run and its results in a modal, one run at a time, each
// engine in its own document (Google in a fresh page after SOM), and a tab killed while Google
// loads recovered with SOM's results instead of restarted. Static checks only, no browser; the
// run-flow state machine itself is unit-tested in run-flow.test.mjs.
// Ported from the website repo, scripts/benchmark-page.test.mjs at 54a1e85 (the same suite guards
// the deployed copy of this page). The paths differ, and the two documentation checks read this
// example's README.md instead of the website's docs/benchmark-demo.md and benchmark-diagnostics.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PAGE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(PAGE, 'index.html'), 'utf8');
const js = readFileSync(join(PAGE, 'benchmark.js'), 'utf8');
const telemetryJs = readFileSync(join(PAGE, 'telemetry.js'), 'utf8');
const monitorJs = readFileSync(join(PAGE, 'monitor.js'), 'utf8');
const tutorialJs = readFileSync(join(PAGE, 'tutorial.js'), 'utf8');
const runFlowJs = readFileSync(join(PAGE, 'run-flow.js'), 'utf8');
const pageCss = readFileSync(join(PAGE, 'style.css'), 'utf8');
// The shared Apple-style components (served next to the page folder, as on the website) plus the
// page layout.
const sharedCss = readFileSync(join(PAGE, 'som-webcore-shared', 'apple.css'), 'utf8');
const css = `${sharedCss}\n${pageCss}`;
const flow = await import(new URL('../run-flow.js', import.meta.url).href);
const readme = readFileSync(join(PAGE, 'README.md'), 'utf8');

test('the benchmark page keeps the automation and UX ids, once each', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate ids in index.html');
  for (const id of [
    'start-benchmark', 'cancel-benchmark', 'budget-form', 'device-check', 'run-status',
    'results-table', 'submit-results', 'answer-key', 'run-dialog', 'run-title', 'run',
    'results', 'view-results', 'reload-benchmark', 'reload-run', 'close-run', 'close-run-x',
    'questions-table', 'corpus-table', 'consent', 'database-status', 'environment-badge',
    'engine-som', 'engine-google', 'progress-som', 'progress-google', 'download-diagnostics',
    'system-table', 'system-body', 'diagnostics', 'privacy-badge',
    'tutorial-dialog', 'tutorial-title', 'tutorial-lead', 'tutorial-device', 'tutorial-memory-title',
    'tutorial-memory-body', 'tutorial-device-line', 'tutorial-budget', 'tutorial-primary',
    'tutorial-secondary', 'close-tutorial-x', 'open-tutorial', 'tutorial-privacy', 'tutorial-details',
    'coverage-note', 'cache-note',
    'local-notice', 'hero-lede', 'hero-model-note', 'tutorial-download-step',
    'retry-google', 'recovery-notice', 'recovery-title', 'recovery-body', 'results-verdict',
    'tile-som', 'tile-google', 'tile-som-value', 'tile-google-value', 'tile-som-detail',
    'tile-google-detail', 'tutorial-mobile-step', 'budget-note', 'budget-fieldset',
  ]) {
    assert.ok(ids.includes(id), `missing #${id}`);
  }
});

test('the run and the results live in the modal, not inline in the page', () => {
  const dialog = html.slice(html.indexOf('<dialog id="run-dialog"'), html.indexOf('</dialog>') + '</dialog>'.length);
  assert.ok(dialog.includes('id="run-status"'), 'run status belongs to the dialog');
  assert.ok(dialog.includes('id="results-table"'), 'results table belongs to the dialog');
  assert.ok(dialog.includes('id="submit-results"'), 'submit belongs to the dialog');
  assert.ok(dialog.includes('id="cancel-benchmark"'), 'cancel belongs to the dialog');
  const beforeDialog = html.slice(0, html.indexOf('<dialog id="run-dialog"'));
  assert.ok(!beforeDialog.includes('id="results-table"'), 'results table must not be inline');
  assert.ok(!beforeDialog.includes('id="run-status"'), 'run status must not be inline');
});

test('supporting information is behind disclosures', () => {
  for (const id of ['how', 'questions', 'privacy', 'automation', 'device-check-details']) {
    assert.match(html, new RegExp(`<details id="${id}"`), `#${id} must be a disclosure`);
  }
  assert.match(html, /<details id="device-check-details" class="disclosure compact"/);
});

test('the page refuses a second run, aborts on cancel and releases SOM before Google', () => {
  assert.match(js, /if \(state\.phase !== 'idle'\)/, 'the start guard must depend on the phase');
  assert.match(js, /new AbortController\(\)/, 'the page must own an AbortController');
  assert.match(js, /state\.controller\.signal/, 'the SOM session must receive the abort signal');
  assert.match(js, /signal: runSignal/, 'SOM decide() must receive the abort signal');
  assert.match(js, /Cancelled by the user|Canceled by the user/, 'cancel must be expressed');
  assert.match(js, /function cancelBenchmark\(\)/, 'cancel handler must exist');
  assert.match(js, /waitForSomRelease/, 'SOM release wait must exist');
  assert.match(js, /SOM WebCore done\. Releasing its 644 MB model/, 'release stage must be visible');
  assert.match(js, /await waitForSomRelease\(\)/, 'Google must not start before the release wait');
  assert.match(js, /model\.destroy\(\)/, 'SOM sessions must be destroyed');
  assert.match(js, /maker\?\.close\(\)/, 'the Google kit must be closed');
  assert.match(js, /location\.replace\(cleanUrl\(location\.href\)\)/, 'another budget must open a fresh page');
  assert.match(js, /dialog\.showModal\(\)/, 'the run must open the modal');
  assert.match(js, /function syncSubmitState\(\)/, 'send results must be gated');
});

test('every awaited stage is bounded and a stalled Google stage can be canceled', () => {
  assert.match(js, /function withTimeout\(/, 'a timeout helper must exist');
  assert.match(js, /class StageError/, 'failures must carry the stage name');
  assert.match(js, /GOOGLE_IMPORT_TIMEOUT_MS/, 'the kit import must have a bound');
  assert.match(js, /GOOGLE_WASM_TIMEOUT_MS/, 'the Wasm runtime must have a bound');
  assert.match(js, /GOOGLE_DOWNLOAD_IDLE_MS/, 'the model download must have an idle bound');
  assert.match(js, /GOOGLE_DECISION_TIMEOUT_MS/, 'each Google decision must have a bound');
  assert.match(js, /STALL_TIMEOUT_MS/, 'the run must have a last-resort watchdog');
  assert.match(js, /state\.activeMaker\?\.close\(\)/, 'cancel must close the Google maker');
  assert.match(js, /modelAssetBuffer: (?:stream\.getReader\(\)|response\.body\.getReader\(\))/, 'the Google model must be streamed into the Wasm heap');
  assert.match(js, /modelAssetSize: (?:total|size)/, 'the streaming path must declare the expected size');
  assert.match(js, /renderResults\(\{ partial: true \}\)/, 'SOM results must be visible before Google finishes');
});

test('a dead tab cannot keep the run lock', () => {
  assert.match(js, /BroadcastChannel/, 'the lock must be probed against a live runner');
  assert.match(js, /isRunLockAlive/, 'the liveness probe must exist');
  assert.match(js, /RUN_LOCK_STALE_MS = 2 \* 60 \* 1000/, 'the lock must expire in two minutes');
  assert.match(js, /probeRunLock\(\{ ownRunId:/, 'the page must probe the lock on load, knowing its own run');
  assert.match(js, /addEventListener\('pagehide'/, 'iOS Safari needs pagehide, not only beforeunload');
  assert.match(js, /telemetry\.pagehide\(/, 'the page must report the abandoned run');
});

test('the diagnostics stream is fail-open and records the last stage', () => {
  assert.match(js, /from '\.\/telemetry\.js'/, 'the page must import the diagnostics stream');
  assert.match(js, /telemetry\.startPage\(/, 'a page session must start at load');
  assert.match(js, /telemetry\.beginRun\(/, 'the run must reuse the page session');
  assert.match(js, /telemetry\.metric\(/, 'performance snapshots must be recorded');
  assert.match(js, /telemetry\.error\(/, 'failures must be recorded');
  assert.match(js, /telemetry\.finish\(/, 'finishes must be recorded');
  assert.match(js, /getDiagnostics/, 'the automation hook must expose the attempt');
  assert.match(js, /downloadDiagnostics/, 'the run diagnostics must be downloadable from the page');
  assert.match(telemetryJs, /sendBeacon/, 'a page unload must still send the last event');
  assert.match(telemetryJs, /TERMINAL_KINDS\.has\(kind\)/, 'a terminal event must be sent immediately, not queued');
  assert.match(telemetryJs, /note\(stage/, 'a non-fatal error must not end the attempt');
  assert.match(telemetryJs, /metrics/, 'the diagnostics stream must carry metrics');
  assert.match(telemetryJs, /localStorage/, 'the attempt must survive a killed tab');
  assert.match(telemetryJs, /recover\(/, 'the next load must report an interrupted run');
  assert.doesNotMatch(telemetryJs, /throw new Error/, 'the diagnostics must never break the page');
});

test('the page imports the shared Apple-style sheet before its own layout', () => {
  const shared = html.indexOf('href="../som-webcore-shared/apple.css"');
  const own = html.indexOf('href="./style.css"');
  assert.ok(shared > 0, 'the shared sheet must be linked');
  assert.ok(own > shared, 'the page layout must come after the shared components');
  assert.match(sharedCss, /-apple-system, BlinkMacSystemFont/, 'the system font stack must be used');
  assert.match(sharedCss, /prefers-color-scheme: dark/, 'dark mode must be supported');
  assert.match(sharedCss, /backdrop-filter: saturate\(180%\) blur\(20px\)/, 'the top bar must be translucent');
  assert.match(sharedCss, /--touch: 44px/, 'touch targets must be at least 44 px');
  assert.match(sharedCss, /font-variant-numeric: tabular-nums/, 'numbers must be tabular');
  assert.match(html, /<fieldset id="budget-fieldset" class="segmented-field">/, 'the budget must be a segmented control');
});

test('the page styles a modal, focus and reduced motion', () => {
  assert.match(css, /\.dialog\b/, 'dialog styles must exist');
  assert.match(css, /::backdrop/, 'the modal backdrop must be styled');
  assert.match(css, /:focus-visible/, 'focus must be visible');
  assert.match(css, /\[hidden\] \{ display: none !important; \}/, 'hidden must always win');
  assert.match(css, /prefers-reduced-motion/, 'reduced motion must be respected');
});

test('the documentation describes the modal and the engine-release contract', () => {
  assert.match(readme, /modal/i);
  assert.match(readme, /Reload for another run/);
  assert.match(readme, /ux-benchmark-page\.md/);
  assert.match(readme, /\?run=<id>&phase=google/, 'the README must describe the two-page run');
  assert.match(readme, /Try Google again/);
});

test('the privacy notice discloses the diagnostics recorded during a run', () => {
  assert.match(html, /anonymous diagnostic/i);
  assert.match(html, /No benchmark result is stored until you press/i);
  assert.match(html, /never stored or sent to the database/i);
  assert.match(html, /\?diag=off/);
  assert.match(readme, /\?diag=off/);
  assert.match(readme, /abandoned/);
});

test('the system-impact monitor measures jank, lag and machine pressure without an IP', () => {
  assert.match(js, /from '\.\/monitor\.js'/, 'the page must import the monitor');
  assert.match(js, /createMonitor\(/, 'the monitor factory must be used');
  assert.match(js, /monitor\.mark\('som'\)/, 'SOM must be attributed');
  assert.match(js, /monitor\.mark\('google'\)/, 'Google must be attributed');
  assert.match(js, /monitor\.setDeciding\(/, 'the decision window must be tracked');
  assert.match(js, /renderSystemMetrics\(/, 'the system-impact table must render');
  assert.match(js, /performance: state\.performance/, 'the payload must include performance');
  assert.match(monitorJs, /long-animation-frame/, 'LoAF must be observed when supported');
  assert.match(monitorJs, /longtask/, 'Long Tasks must be observed when supported');
  assert.match(monitorJs, /PressureObserver/, 'Compute Pressure must be observed when supported');
  assert.match(monitorJs, /requestAnimationFrame/, 'frame timing must be sampled');
  assert.match(monitorJs, /securitypolicyviolation/, 'CSP violations must be captured');
  assert.match(monitorJs, /export function sanitizeUrl/, 'URLs must be stripped before storing');
  assert.doesNotMatch(monitorJs, /x-forwarded-for|ipHash|\.ip\b/i, 'the monitor must not handle an IP');
});

test('the first start opens a memory-aware tutorial before the run', () => {
  assert.match(js, /from '\.\/tutorial\.js'/, 'the page must share the tutorial copy');
  assert.match(js, /function requestStart\(/, 'the start action must go through the tour');
  assert.match(js, /readTutorialSeen/, 'the tour must be shown once');
  assert.match(js, /memoryAdvice\(state\.environment\?\.deviceMemory\)/, 'the tour must use the reported device memory');
  assert.match(js, /\$\('start-benchmark'\)\.addEventListener\('click', \(\) => requestStart\(\)\)/, 'the button must open the tour first');
  assert.match(js, /startFromTutorial/, 'the tour primary action must start the run');
  assert.match(js, /TUTORIAL_KEY/, 'the tutorial acknowledgement must be persisted');
  assert.match(html, /id="tutorial-dialog"/);
  assert.match(html, /aria-labelledby="tutorial-title"/);
  assert.match(html, /aria-describedby="tutorial-lead"/);
  assert.match(html, /id="tutorial-memory-title"/);
  assert.match(html, /id="tutorial-device-line"/);
  assert.match(html, /id="open-tutorial"/);
  assert.match(css, /\.tutorial-dialog/);
  assert.match(css, /\.tutorial-device/);
  assert.match(css, /\.tutorial-steps/);
  assert.match(css, /data-tone="low"/);
});

test('the progress bar measures corpus coverage, not elapsed time', () => {
  assert.match(js, /function corpusCoverage\(/, 'the page must compute corpus coverage');
  assert.match(js, /const COVERAGE_LOAD_SHARE = 0\.15/, 'load gets a bounded share of the bar');
  assert.match(js, /setProgress\('som', COVERAGE_LOAD_SHARE \+ \(1 - COVERAGE_LOAD_SHARE\) \* corpusProgress/, 'SOM bar must use corpus progress');
  assert.match(js, /setProgress\('google', COVERAGE_LOAD_SHARE \+ \(1 - COVERAGE_LOAD_SHARE\) \* corpusProgress/, 'Google bar must use corpus progress');
  assert.match(js, /coverage\.complete[\s\S]*budget was not reached/, 'the page must explain an early corpus completion');
  assert.match(js, /id="coverage-note"|'coverage-note'/, 'the results must show corpus coverage');
  assert.match(html, /id="coverage-note"/);
  assert.match(html, /ceiling, not a target/);
  assert.match(html, /308 measured after 3 warm-ups/);
});

test('the Google model uses the explicit cache instead of the no-store HTTP cache', () => {
  assert.match(js, /from '\.\/model-cache\.js'/, 'the page must import the explicit cache');
  assert.match(js, /openGoogleModel\(/, 'the Google model must be opened through the cache');
  assert.match(js, /google-cache-hit/, 'a cache hit must be visible in the stage');
  assert.match(js, /google-cache-saved/, 'a fresh download must be saved');
  assert.match(js, /google-cache-unavailable/, 'a cache failure must be visible');
  assert.match(js, /monitor\.recordDownload\('google-model', size, true\)/, 'a cache hit must be recorded as cached');
  assert.match(js, /performance\.cache = \{ googleModel: state\.googleCache \}/, 'the cache status must reach the metrics payload');
  assert.match(html, /id="cache-note"/);
  assert.match(html, /saved in the browser cache/);
  assert.match(html, /later runs skip that download when storage allows/);
  assert.match(html, /later runs skip that 678 MB download|~678 MB of site storage/);
});

test('the page can run as a self-hosted demo-2 with bundled local models', () => {
  assert.match(js, /__SOM_BENCHMARK_CONFIG/, 'the page must support a local config');
  assert.match(js, /const LOCAL_MODELS = BENCHMARK_CONFIG\.localModels === true/, 'the local mode must be explicit');
  assert.match(js, /BENCHMARK_CONFIG\.kitCdn/, 'the kit CDN must be overridable');
  assert.match(js, /BENCHMARK_CONFIG\.kitModel/, 'the model URL must be overridable');
  assert.match(js, /const SOM_CATALOG = BENCHMARK_CONFIG\.somCatalog/, 'the SOM catalog must be overridable');
  assert.match(js, /openGoogleModel\(\{[\s\S]*local: LOCAL_MODELS/, 'the local model path must skip Cache Storage');
  assert.match(js, /google-local-model/, 'the local model must have a visible stage');
  assert.match(js, /applyLocalDemoUI/, 'the local demo must adjust the page copy');
  assert.match(js, /BENCHMARK_CONFIG\.diagnostics === false/, 'the local demo must be able to disable diagnostics');
  assert.match(js, /installLocalNetworkGuard/, 'the local demo must be able to block the kit telemetry');
  assert.match(js, /BENCHMARK_CONFIG\.blockExternal === true/, 'the local network guard must be opt-in');
  assert.match(html, /odml\.pa\.googleapis\.com/, 'the public privacy notice must disclose the kit logging');
  assert.match(html, /id="local-notice"/);
  assert.match(html, /id="tutorial-download-step"/);
  assert.match(html, /id="hero-model-note"/);
});

test('iPhone/iPad Safari attempts Google too, with a plain warning and the overrides kept', () => {
  assert.match(js, /const APPLE_MOBILE = /, 'the page must detect iPhone/iPad');
  assert.match(js, /const SOM_ONLY = BENCHMARK_CONFIG\.somOnly === true/, 'the SOM-only mode must be explicit');
  assert.match(js, /APPLE_MOBILE && BENCHMARK_CONFIG\.allowGoogleOnMobile === false/, 'only an explicit override skips Google on iPhone/iPad');
  assert.match(js, /somOnly: SOM_ONLY/, 'the automation state must expose the SOM-only mode');
  assert.doesNotMatch(js, /Run SOM benchmark \(iPhone\)/, 'the iPhone start button must not skip Google');
  assert.doesNotMatch(js, /the Google kit is too large for Safari/i, 'Google is no longer skipped on iPhone/iPad');
  assert.match(js, /mobileGoogleWarning\(APPLE_MOBILE\)/, 'the warning must come from the shared copy');
  assert.match(tutorialJs, /Safari on iPhone may close the tab while loading Google's model/);
  assert.match(tutorialJs, /SOM's results are kept/);
  assert.match(html, /<li id="tutorial-mobile-step" hidden>/, 'the tour has a step reserved for the warning');
});

test('Google runs in a fresh document after SOM, never in the same one', () => {
  assert.match(js, /from '\.\/run-flow\.js'/, 'the page must use the run-flow contract');
  assert.match(js, /async function handOffToGoogle\(/, 'the hand-off must exist');
  assert.match(js, /if \(await handOffToGoogle\(ctx\)\) return;/, 'the SOM page must hand off instead of loading Google');
  assert.match(js, /location\.replace\(phaseUrl\(location\.href, \{ runId: state\.runId \}\)\)/, 'the hand-off must replace the page, not add a history entry');
  assert.match(js, /phase: 'google',\s+status: 'pending'/, 'the hand-off must leave a pending marker');
  assert.match(js, /RUN_URL\.phase === 'google' \? null : import\('@som-web\/core'\)/, 'the Google page must not load SOM WebCore');
  assert.match(js, /telemetry\.handoff\(/, 'the diagnostics attempt must be handed off, not abandoned');
  assert.match(js, /telemetry\.resume\(/, 'the Google page must continue the same attempt');
  assert.match(js, /mergeSnapshots\(state\.somPerformance/, 'the system impact must cover both pages');
  assert.match(telemetryJs, /handoff\(/, 'the diagnostics stream must support the hand-off');
  assert.match(telemetryJs, /resume\(/, 'the diagnostics stream must support the resume');
  assert.match(monitorJs, /export function mergeSnapshots\(/, 'the monitor must merge the two pages');
});

test('a tab killed while Google loads is recovered with SOM results, never restarted', () => {
  const boot = html.slice(html.indexOf('<head>'), html.indexOf('<link rel="stylesheet"'));
  assert.ok(boot.includes(`const key = '${flow.MARKER_KEY}'`), 'the boot claim must use the run-flow marker key');
  assert.match(boot, /query\.get\('phase'\) !== 'google'/, 'only the Google page claims');
  assert.match(boot, /marker\.status !== 'pending'/, 'only a pending hand-off is claimed');
  assert.match(boot, /status: 'running'/, 'the claim must happen before any module loads');
  assert.match(boot, /30 \* 60 \* 1000/, 'the boot claim must use the pending freshness rule');
  assert.equal(flow.PENDING_TTL_MS, 30 * 60 * 1000, 'the boot claim and run-flow.js must agree');
  assert.match(boot, /__somRunClaim/, 'the claim must be handed to benchmark.js');
  assert.match(js, /globalThis\.__somRunClaim/, 'benchmark.js must read the early claim');
  assert.match(js, /function claimMarker\(/, 'the marker must be claimed by the runner');
  assert.match(js, /async function recoverInterruptedRun\(/, 'an interrupted run must be recovered');
  assert.match(js, /async function retryGoogle\(/, 'Google must be retried only on request');
  assert.match(js, /retryGoogle: \(\) => retryGoogle\(\)/, 'the automation hook must expose the retry');
  assert.match(js, /function simulateCrashIfRequested\(/, 'the ?crash= test hook must exist');
  assert.match(js, /telemetry\.recover\(/, 'the closed tab must be reported');
  assert.match(html, /id="retry-google"[^>]*hidden>Try Google again</, 'Try Google again is offered only after an interruption');
  assert.match(runFlowJs, /out of memory on this device/, 'the recovery must say what happened');
  assert.match(boot, /sessionStorage\.removeItem\(key\)/, 'a failed claim must not leave the pending copy behind');
  assert.match(js, /runStore\.clearMarker\(state\.runId\);/, 'a recovered marker is cleared only after the interruption is saved');
});

test('a second tab never recovers or races a run that is still alive', () => {
  assert.match(js, /lockId: state\.runLock\?\.id/, 'the hand-off must carry the run lock to the next page');
  assert.match(js, /if \(!state\.handingOff\) releaseRunLock\(\);/, 'the SOM page must keep the lock through the hand-off');
  assert.match(js, /adoptRunLock\(boot\.marker\.lockId/, 'the Google page must adopt the lock before it awaits anything');
  assert.match(js, /return \{ \.\.\.lock, unanswered: true \};/, 'a lock that does not answer is kept, not deleted');
  assert.match(js, /lockId: runLock\.id/, 'Try Google again must take the lock before it navigates');
  assert.match(js, /if \(state\.cancelRequested\) throw abortError\(\);\s+if \(saved\.storedIn === 'none'\) return false;/, 'a cancel during the hand-off must win');
  assert.match(js, /addEventListener\('pageshow'/, 'a page restored from the back/forward cache must reload');
  assert.match(telemetryJs, /globalThis\.sessionStorage/, 'the diagnostics attempt must be kept per tab');
});

test('the SOM WebCore column measures the library, and the page links only public documents', () => {
  // DecisionModel is the browser's built-in one where the browser ships the Decisions API: the column
  // would then measure the browser's engine instead of SOM WebCore's.
  assert.match(js, /const DecisionModel = libraryDecisionModel\(core\);/);
  assert.match(js, /if \(core\.LibraryDecisionModel\) return core\.LibraryDecisionModel;/);
  assert.match(js, /core\.DecisionModel === native && core\.createDecisionModelClass && core\.defaultBackend/);
  // The website repository is private: a link into it is a 404 for every visitor.
  assert.doesNotMatch(html, /github\.com\/frederico-kluser\/website\//, 'no link into the private website repository');
  assert.match(html, /som-webcore\/blob\/main\/examples\/benchmark-demo\/README\.md#metrics/);
  assert.match(html, /som-webcore\/blob\/main\/examples\/benchmark-demo\/README\.md#privacy/);
  assert.match(readme, /^## Metrics$/m, 'the section the page links to');
  // Without a signed session the Send button is hidden, so the last line must not invite a submission.
  assert.match(js, /Submission is off for this run/);
});
