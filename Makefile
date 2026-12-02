.PHONY: demo install build test e2e

install:
	npm install

build: install
	npm run build

# Start the demo: built UI + a sample Workspace + a rule-based model (no API keys needed).
# Open http://localhost:4300 (override with PORT=...).
demo: build
	npx tsx demo/server.ts

test: install
	npm test

e2e: install
	npm run test:e2e
