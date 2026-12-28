# ce-net Market

Search seven catalogs in one browser app. Choose **Hardware**, **Apps**, **Services**, **Goods**, **Manufacturers**, **SaaS** or **Capabilities**. Each tab searches its own catalog.

## Run the web directory

Use Node.js 22, Make and a static file server. From a clean checkout run

```sh
make web
python3 -m http.server 8080 --bind 127.0.0.1 --directory target/web
```

Open [Market on this computer](http://127.0.0.1:8080/). The build runs the web tests first. The server binds to loopback. Stop it with Ctrl+C. For hosting, use HTTPS and serve the gzip files as raw bytes. The browser decompresses each catalog once per page session.

## Try a search

1. Choose **Services** and search for `srepair`. Open **Repair and diagnostics**.
2. Return to Services and paste `https://ce-net.com/services/`. Several listings share this page. Pick the one you need.
3. Copy the address of an open catalog listing to share it. For example, [open the repair listing locally](http://127.0.0.1:8080/#Services/srepair). Live provider results can depend on the current session.

Pasted HTTP and HTTPS source links are matched against the bundled catalog using the origin and path. Ordinary searches in Services, Goods, Manufacturers and SaaS also query the live directory. Keep sensitive information out of searches. Check current availability and terms with the provider before ordering.

A local preview supports browsing. Private conversations require an authorized deployment and a signed-in account. If a submission has an uncertain result, check the thread or request history before trying again.

## Contributors

- [Catalog format, attribution and provider operations](exchange/README.md)
- [Machine-readable catalog manifest](exchange/registry.json)
- [Market release skill](skills/market-release/SKILL.md)
- [Source license](LICENSE)

Run `make test-web` for web checks alone. The Rust store has separate build and test targets in the [Makefile](Makefile).
