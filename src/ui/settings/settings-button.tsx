import { openSettings } from "./open-settings.js";

/** The gear at the top of Builder mode and Run mode. */
export function SettingsButton() {
  return (
    <div className="settings-corner">
      <button type="button" className="icon-only" aria-label="Settings" title="Settings" onClick={() => openSettings()}>
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M10.3 2h3.4l.5 2.8 1.7.7 2.3-1.6 2.4 2.4-1.6 2.3.7 1.7 2.8.5v3.4l-2.8.5-.7 1.7 1.6 2.3-2.4 2.4-2.3-1.6-1.7.7-.5 2.8h-3.4l-.5-2.8-1.7-.7-2.3 1.6-2.4-2.4 1.6-2.3-.7-1.7-2.8-.5v-3.4l2.8-.5.7-1.7-1.6-2.3 2.4-2.4 2.3 1.6 1.7-.7z" />
        </svg>
      </button>
    </div>
  );
}
