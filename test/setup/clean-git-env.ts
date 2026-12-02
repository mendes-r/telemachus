// Git exports GIT_DIR, GIT_INDEX_FILE and friends to hooks. Tests create their own repos, so every child
// process must start without them or it would act on the repo that is running the hook.
for (const name of Object.keys(process.env)) if (name.startsWith("GIT_")) delete process.env[name];
