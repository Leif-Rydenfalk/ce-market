.PHONY: build test index run
build:
	cargo build --locked --release
test:
	cargo test --locked
index: build
	mkdir -p target/market
	cp ui/index.html ui/ui.js ui/style.css target/market/
	CE_STORE_DIR=target/market target/release/ce-store index >target/market/catalog.next
	mv target/market/catalog.next target/market/catalog.json
run: index
	CE_STORE_DIR=target/market target/release/ce-store serve
