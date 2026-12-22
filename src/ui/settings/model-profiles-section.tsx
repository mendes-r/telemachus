import { useState } from "react";
import type { ModelProfileInfo, ModelProfiles, NewModelProfile } from "../../engine/index.js";
import { findModelProfile, sameName } from "../../engine/model-profile.js";
import { api, ApiError, errorMessage } from "../api.js";
import { ModelFields } from "../editor/model-fields.js";
import { profileLabel } from "../model-profile-options.js";
import { live, useLoadedModelProfiles } from "../use-live-data.js";
import { reloadWorkflows } from "./reload.js";
import { Notice } from "../notice.js";

/** Why a change was refused, with the Steps in the way when that is why. */
interface Refusal {
  message: string;
  steps?: string[];
}

/** The refusal is shown in the messages sign, away from the Model Profile, so it names it. */
const refusalOf = (e: unknown, name: string): Refusal =>
  e instanceof ApiError && e.code === "model-profile-in-use"
    ? { message: `${name} is in use, so it can't be deleted. These Steps name it:`, steps: e.problems }
    : { message: errorMessage(e) };

function RefusalNote({ refusal }: { refusal: Refusal }) {
  return (
    <Notice level="error" className="settings-refusal">
      {refusal.message}
      {refusal.steps && (
        <ul>
          {refusal.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ul>
      )}
    </Notice>
  );
}

/**
 * Shows what a change resolved to at once, and refreshes the Workflows it may have rewritten or fixed. A name the
 * change replaced is handed to `onRename`, as a rename is.
 */
async function applied(change: Promise<ModelProfiles>, onRename: (from: string, to: string) => void) {
  const next = await change;
  for (const [from, to] of next.replaced ?? []) onRename(from, to);
  live.modelProfiles.update(() => next);
  reloadWorkflows();
}

/** The name, Provider and model of a new Model Profile, or of one being changed. */
function ProfileForm({
  initial,
  submit,
  onSubmit,
  onCancel,
}: {
  initial: NewModelProfile;
  /** What the button that saves it says. */
  submit: string;
  /** Rejects when the server refuses it, and the form stays open to be corrected. */
  onSubmit: (profile: NewModelProfile) => Promise<void>;
  onCancel: () => void;
}) {
  const [profile, setProfile] = useState(initial);
  const [refusal, setRefusal] = useState<Refusal>();
  const [saving, setSaving] = useState(false);
  const complete = !!profile.name.trim() && !!profile.provider && !!profile.model.trim();
  return (
    <form
      aria-label={initial.name ? `Change ${initial.name}` : "New Model Profile"}
      className="settings-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!complete || saving) return;
        setSaving(true);
        setRefusal(undefined);
        onSubmit(profile).catch((error: unknown) => {
          setRefusal(refusalOf(error, profile.name));
          setSaving(false);
        });
      }}
    >
      <label>
        Model Profile name{" "}
        <input autoFocus value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
      </label>
      <ModelFields
        label="Model"
        value={{ provider: profile.provider, name: profile.model }}
        onChange={({ provider, name }) => setProfile({ ...profile, provider, model: name })}
      />
      {refusal && <RefusalNote refusal={refusal} />}
      <div className="settings-actions">
        <button type="submit" className="primary" disabled={!complete || saving}>
          {submit}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ProfileItem({
  profile,
  onRename,
}: {
  profile: ModelProfileInfo;
  onRename: (from: string, to: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>();
  const { name } = profile;
  const change = (promise: Promise<ModelProfiles>) => {
    setRefusal(undefined);
    applied(promise, onRename).catch((e: unknown) => setRefusal(refusalOf(e, name)));
  };
  const save = async (next: NewModelProfile) => {
    const to = next.name.trim();
    const all = live.modelProfiles.get()?.profiles ?? [];
    // The open draft takes the new name before the files do, so their rewrite is no surprise to it. Not when the name
    // is another's, which the server refuses.
    const renaming = to !== name && (sameName(to, name) || !findModelProfile(all, to));
    if (renaming) onRename(name, to);
    try {
      await applied(api.modelProfiles.update(name, next), onRename);
    } catch (e) {
      if (renaming) onRename(to, name);
      throw e;
    }
    setEditing(false);
  };
  const steps = profile.usedBy.length;
  return (
    <li aria-label={name} className="settings-item">
      <div className="settings-item-head">
        <strong>{profileLabel(profile)}</strong>
        {profile.default && <small className="tag">Default</small>}
        {!profile.saved && <small className="tag">Not saved yet</small>}
      </div>
      <p className="field-note">
        {steps === 0 ? "No Step uses it." : `Used by ${steps} Step${steps === 1 ? "" : "s"}.`}
        {!profile.saved &&
          " Made from the model a Workflow file names. It is saved, with any change you make here, when you save that Workflow."}
      </p>
      {profile.usable ? (
        <p className="settings-state" data-usable="true">
          Can be used on this machine.
        </p>
      ) : (
        <p className="settings-state" data-usable="false">
          ⚠ Can't be used: {profile.problem}
        </p>
      )}
      {editing ? (
        <ProfileForm
          initial={{ name, provider: profile.provider, model: profile.model }}
          submit="Save Model Profile"
          onSubmit={save}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="settings-actions">
          <button type="button" aria-label={`Edit ${name}`} onClick={() => setEditing(true)}>
            Edit
          </button>
          {!profile.default && (
            <button
              type="button"
              aria-label={`Make ${name} the default`}
              onClick={() => change(api.modelProfiles.update(name, { default: true }))}
            >
              Make default
            </button>
          )}
          <button type="button" aria-label={`Delete ${name}`} onClick={() => change(api.modelProfiles.remove(name))}>
            Delete
          </button>
        </div>
      )}
      {refusal && <RefusalNote refusal={refusal} />}
    </li>
  );
}

/** The Workspace's Model Profiles: add, rename, repoint, delete, and choose the default. */
export function ModelProfilesSection({
  startAdding,
  onRename,
}: {
  /** Open the form for a new one from the start. */
  startAdding: boolean;
  /** A Model Profile is being renamed: whatever holds its name takes the new one. */
  onRename: (from: string, to: string) => void;
}) {
  const loaded = useLoadedModelProfiles();
  const [adding, setAdding] = useState(startAdding);
  const profiles = loaded?.profiles ?? [];
  return (
    <section aria-label="Model Profiles">
      <h3>Model Profiles (this Workspace, committed)</h3>
      <p className="field-note">
        A name for one model of one Provider, which Steps and the Guide pick. Changes here are written at once to{" "}
        <code>.telemachus/model-profiles.yaml</code> (except to one marked Not saved yet): commit it with your
        Workflows. New Steps get the default.
      </p>
      {loaded?.problem && <Notice level="error">{loaded.problem}</Notice>}
      {!loaded && <p role="status">Loading Model Profiles…</p>}
      {loaded && profiles.length === 0 && <p className="field-note">No Model Profiles yet. Every Step needs one.</p>}
      <ul className="settings-list">
        {profiles.map((p) => (
          <ProfileItem key={p.name} profile={p} onRename={onRename} />
        ))}
      </ul>
      {adding ? (
        <ProfileForm
          initial={{ name: "", provider: "", model: "" }}
          submit="Add Model Profile"
          onSubmit={async (profile) => {
            await applied(api.modelProfiles.add(profile), onRename);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button type="button" className="add" onClick={() => setAdding(true)}>
          New Model Profile
        </button>
      )}
    </section>
  );
}
