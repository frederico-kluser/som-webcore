// The "downloading" state of availability() (R-06): percentage, bytes, rate and remaining time from
// the RFC-0006 snapshot of R-04 — the page never computes a number of its own. The bar animates with a
// CSS transform (compositor, not the main thread); with prefers-reduced-motion the stylesheet turns
// every animation off and the same numbers stay on screen.
import { formatBytes, formatRate, formatRemaining, percentOf, progressValueText } from '../format.js';

/**
 * @param {{ progress: { state: string, fraction: number, bytes: { loaded: number, total: number } | null, bytesPerSecond?: number, remainingMs?: number } | null }} props
 */
export default function DownloadingState({ progress }) {
  const fraction = progress ? Math.min(1, Math.max(0, Number(progress.fraction) || 0)) : 0;
  const percent = percentOf(fraction);
  const bytes = progress?.bytes ?? null;
  const loaded = bytes ? formatBytes(bytes.loaded) : null;
  const total = bytes ? formatBytes(bytes.total) : null;
  const rate = formatRate(progress?.bytesPerSecond);
  const remaining = formatRemaining(progress?.remainingMs);
  const doneDownloading = progress?.state === 'complete';
  return (
    <div className="dl dl--downloading" data-download-component="downloading">
      <p className="dl-kicker">
        <span className="dl-dot" aria-hidden="true" />
        {doneDownloading ? 'Download complete, loading the model into the GPU…' : 'Downloading the model from the local cache…'}
      </p>
      <div
        id="progress"
        className="dl-progress"
        role="progressbar"
        aria-label="model download"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={progressValueText(progress)}
        data-fraction={String(fraction)}
      >
        <div className="dl-track">
          <div className="dl-fill" style={{ '--fraction': String(fraction) }} />
          <div className="dl-sheen" aria-hidden="true" />
        </div>
      </div>
      <p className="dl-percent">
        <span id="progress-pct" data-percent={percent}>{percent}%</span>
        <span className="muted small">{doneDownloading ? ' bytes stored' : ' of the model'}</span>
      </p>
      <dl className="dl-facts dl-facts--download">
        <div>
          <dt>Bytes</dt>
          <dd id="progress-bytes">{bytes ? `${loaded} of ${total}` : 'the browser only reports the percentage'}</dd>
        </div>
        <div>
          <dt>Speed</dt>
          <dd id="progress-rate">{rate}</dd>
        </div>
        <div>
          <dt>Time left</dt>
          <dd id="progress-remaining">{remaining ?? 'calculating…'}</dd>
        </div>
      </dl>
      <p className="muted small">
        Percentage, bytes, speed and time left come from <code>watchDownloadProgress()</code> of the
        library (RFC-0006), sampled every 150 ms. Nothing here is estimated by the page.
      </p>
    </div>
  );
}
