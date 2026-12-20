import { useEffect, useRef } from "react";
import { ConnectionsSection } from "./connections-section.js";
import { ModelProfilesSection } from "./model-profiles-section.js";
import { closeSettings, useSettingsRequest, type SettingsRequest } from "./open-settings.js";

type Props = {
  /** A Model Profile is being renamed: whatever holds its name takes the new one. */
  onRename: (from: string, to: string) => void;
};

function Dialog({ request, onRename }: Props & { request: SettingsRequest }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Shown as a modal, so the screen behind is out of reach until it is closed. Not every environment has dialogs.
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal?.();
  }, []);
  return (
    <dialog
      ref={ref}
      className="settings"
      aria-label="Settings"
      onClose={closeSettings}
      // Esc closes this alone, not also the Dock band behind it.
      onKeyDown={(e) => e.key === "Escape" && e.stopPropagation()}
    >
      <header>
        <h2>Settings</h2>
        {/* The messages sign, while this covers the rest of the screen. */}
        <div className="notice-slot" data-notice-slot />
        <button type="button" className="icon-only" aria-label="Close settings" onClick={closeSettings}>
          ×
        </button>
      </header>
      <ModelProfilesSection startAdding={request.newProfile} onRename={onRename} />
      <ConnectionsSection />
    </dialog>
  );
}

/** The settings view, over either mode, while something has asked for it with `openSettings()`. */
export function SettingsView(props: Props) {
  const request = useSettingsRequest();
  return request && <Dialog request={request} {...props} />;
}
