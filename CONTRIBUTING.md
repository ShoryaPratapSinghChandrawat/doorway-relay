# Contributing to Doorway Relay

Thanks for taking an interest in the project. Contributions that improve correctness, accessibility, documentation, tests, and local developer experience are welcome.

Doorway Relay is currently a **local engineering candidate/demo**, not a production-ready service or a Ring-verified integration. Please read the root README and the relevant architecture, security, and testing documents before proposing changes.

## Before you start

1. Search existing issues and pull requests for related work.
2. For a substantial change, open an issue first and describe the problem, proposed scope, and how you plan to verify it.
3. Keep pull requests focused. Split unrelated fixes into separate changes.
4. Use synthetic local data and mocked external services in tests.

## Local development

Requirements:

- Node.js 22.12.x (Node 22; versions 23 and 24 are outside the documented range).
- npm 10 or newer.

Install dependencies:

```sh
npm ci
```

Create a local environment file from the template. Do not commit it.

PowerShell:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

macOS/Linux:

```sh
if [ ! -e .env ]; then cp .env.example .env; fi
```

Use fresh local-only secrets in your ignored .env file. The root README explains the required values and local startup sequence. For the synthetic demo path, initialize the database and start the app:

```sh
npm run db:migrate
npm run seed:demo
npm run dev
```

## Checks to run

Before opening a pull request, run the checks relevant to your change:

```sh
npm test
npm run lint
npm run typecheck
npm run build
```

For changes to the local synthetic webhook path, you can also exercise the local fixture with:

```sh
npm run simulate:ring
```

This uses the app's local signed fixture. It is **not** a request to Ring and is not evidence of a real Ring event.

## Security and data boundaries

- Never commit .env files, API keys, tokens, passwords, session secrets, or credentials.
- Never include real device identifiers, household event histories, personal information, raw webhook payloads, or unreviewed probe reports in issues, pull requests, tests, screenshots, or logs.
- Do not ask maintainers to share Ring credentials or real household data. Use synthetic fixtures and mocked HTTP responses.
- Keep manual, simulated, Playground, and live provenance distinct. Do not relabel local fixtures or mocked responses as live provider events.
- Do not add live Event History ingestion, background sync, recording, or other upstream operations as an incidental change. Discuss the scope and security implications in an issue first.
- Mocked tests, typechecks, and builds must not be described as proof of live Ring access or production readiness.

## Pull request checklist

- [ ] The change solves one clearly described problem.
- [ ] Tests cover the changed behaviour; new external interactions are mocked.
- [ ] The relevant test, lint, typecheck, and build commands have been run, and their results are reported accurately.
- [ ] Documentation and limitations are updated where needed.
- [ ] No credentials, personal data, real device identifiers, or unreviewed provider data are included.
- [ ] Any verification claim distinguishes local, simulated, mocked, Playground, and live evidence.

Please include a short summary, the reason for the change, test commands and results, and any remaining limitations in your pull request.

## License

Contributions are submitted under the repository's MIT License. Please ensure you have the right to contribute the code and documentation you submit.
