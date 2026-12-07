interface WaterPlaybackControlsProps {
  timestamps: string[];
  frameIndex: number;
  isPlaying: boolean;
  speed: number;
  faultStartFrameIndex?: number | null;
  faultWindowLabel?: string | null;
  onFrameChange: (index: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onResume: () => void;
  onReset: () => void;
  onSpeedChange: (speed: number) => void;
}

function formatTimestamp(timestamp: string | undefined): string {
  if (!timestamp) return "No simulation timestamps";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(timestamp));
}

export function WaterPlaybackControls({
  timestamps,
  frameIndex,
  isPlaying,
  speed,
  faultStartFrameIndex = null,
  faultWindowLabel = null,
  onFrameChange,
  onPlay,
  onPause,
  onResume,
  onReset,
  onSpeedChange,
}: WaterPlaybackControlsProps) {
  const maxFrame = Math.max(0, timestamps.length - 1);
  const hasFrames = timestamps.length > 0;

  return (
    <section className="card twin-playback twin-playback--docked" aria-label="Simulation playback controls">
      <div className="twin-playback__top">
        <div className="twin-playback__time-group">
          <div className="card__eyebrow">Simulation timeline</div>
          <div className="twin-playback__timestamp" aria-live="polite">
            {formatTimestamp(timestamps[frameIndex])}
          </div>
          {hasFrames && (
            <span className="twin-playback__frame-counter">
              Frame {Math.min(frameIndex + 1, timestamps.length)} / {timestamps.length}
            </span>
          )}
          {faultWindowLabel && (
            <span className="pill pill--warning">{faultWindowLabel}</span>
          )}
        </div>
        <div className="twin-playback__buttons">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={onPlay}
            disabled={!hasFrames || isPlaying}
            aria-label="Play simulation from start"
          >
            Play
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={onPause}
            disabled={!isPlaying}
            aria-label="Pause simulation"
          >
            Pause
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={onResume}
            disabled={!hasFrames || isPlaying || frameIndex >= maxFrame}
            aria-label="Resume simulation from selected timestamp"
          >
            Resume
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={onReset}
            disabled={!hasFrames || (!isPlaying && frameIndex === 0)}
            aria-label="Reset simulation to first timestamp"
          >
            Reset
          </button>
          {faultStartFrameIndex !== null && faultStartFrameIndex >= 0 && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => onFrameChange(faultStartFrameIndex)}
              disabled={!hasFrames || frameIndex === faultStartFrameIndex}
            >
              Jump to fault onset
            </button>
          )}
        </div>
      </div>

      <div className="twin-playback__timeline">
        <span className="twin-playback__time-label">
          {hasFrames ? formatTimestamp(timestamps[0]) : "—"}
        </span>
        <input
          aria-label="Simulation timeline"
          data-testid="twin-timeline"
          type="range"
          min={0}
          max={maxFrame}
          step={1}
          value={Math.min(frameIndex, maxFrame)}
          disabled={!hasFrames}
          onChange={(event) => onFrameChange(Number(event.currentTarget.value))}
        />
        <span className="twin-playback__time-label">
          {hasFrames ? formatTimestamp(timestamps[maxFrame]) : "—"}
        </span>
        <label className="twin-playback__speed">
          <span>Speed</span>
          <select
            aria-label="Playback speed"
            value={speed}
            onChange={(event) => onSpeedChange(Number(event.currentTarget.value))}
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1x</option>
            <option value={2}>2x</option>
            <option value={4}>4x</option>
          </select>
        </label>
      </div>
      <p className="twin-playback__note">
        Playback advances strictly across timestamps exported from the selected WNTR/EPANET simulation.
      </p>
    </section>
  );
}
