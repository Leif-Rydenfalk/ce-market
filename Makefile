.PHONY: build test index run
build:
	cargo build --locked --release
test:
	cargo test --locked
index: build
	mkdir -p target/market/games
	cp -R games/spacegame-4fb0cdf target/market/games/
	cp ui/index.html ui/ui.js ui/style.css target/market/
	CE_STORE_DIR=target/market target/release/ce-store index >target/market/catalog.next
	mv target/market/catalog.next target/market/catalog.json
run: index
	CE_STORE_DIR=target/market target/release/ce-store serve

.PHONY: web test-web
test-web:
	node --check exchange/quality.js
	node --check exchange/features.js
	node --check exchange/market.js
	node --test tests/registry.mjs tests/foreman.mjs tests/search.mjs tests/social-features.mjs
web: test-web
	mkdir -p target/web/.well-known
	cp exchange/*.bin exchange/*.txt exchange/index.html exchange/market.css exchange/*.js exchange/registry.json exchange/mcp-tools.json target/web/
	cp exchange/.well-known/ce-capability.json target/web/.well-known/
	[ ! -f exchange/ce-ecosystem.json ] || cp exchange/ce-ecosystem.json target/web/
