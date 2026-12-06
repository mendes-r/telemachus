.PHONY: demo run install build test e2e

install:
	npm install

build: install
	npm run build

# Start the demo: built UI + a sample Workspace + a rule-based model (no API keys needed).
# Open http://localhost:4300 (override with PORT=...).
demo: build
	npx tsx demo/server.ts

# Start Telemachus on a real Workspace (a git repo with at least one commit):
#   make run ~/code/my-repo     or     make run REPO=~/code/my-repo
# Open the URL it prints, or set PORT=... to choose one.
REPO ?= $(firstword $(filter-out run,$(MAKECMDGOALS)))
run: build
	@test -n "$(REPO)" || { echo "Usage: make run <path to a git repo>"; exit 1; }
	@git -C "$(REPO)" rev-parse --git-dir >/dev/null 2>&1 || { echo "$(REPO) is not a git repository"; exit 1; }
	cd "$(REPO)" && node "$(CURDIR)/dist/cli.js"

# Lets `make run <path>` take the path as a word without treating it as a target.
ifneq ($(filter run,$(MAKECMDGOALS)),)
$(filter-out run,$(MAKECMDGOALS)):
	@:
endif

test: install
	npm test

e2e: install
	npm run test:e2e
