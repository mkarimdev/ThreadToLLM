# ThreadToLLM

## Agent skills

### Issue tracker

GitHub issues tracked via the `gh` CLI; read `docs/agents/issue-tracker.md` before creating, commenting on, or closing issues (use `--body-file .scratch/...` on Windows).

### Triage labels

Canonical triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at repo root). See `docs/agents/domain.md`.

### Specifications

The GitHub issue is the authoritative spec. Durable research notes live in `docs/research/`.

### Decision history

Deliberately disabled or reversed features and why: `docs/agents/decision-history.md`.

### Agent workflow

Diagnostic harnesses, reviewing uncommitted work, PowerShell search, and git-history inspection: `docs/agents/agent-workflow.md`.

### Coding standards

Coding standards and review rules live in `CODING_STANDARDS.md`.

### Live host verification

Reddit blocks server-side fetches (HTTP 403 / bot-check). Verify DOM extraction in tests against `tests/fixtures/` (new rich-text fixtures must include the host's nested content wrappers); use `chrome-devtools-mcp` against a local browser when inspecting live Reddit DOM to verify selectors or update fixtures.

### Git workflow

- Linear trunk on `master`.
- Run `code-review` (see `docs/agents/agent-workflow.md` for uncommitted diffs) and `npm run check` before committing, then push to `origin master` upon completing each ticket.
- Reference ticket in commit messages (`#<n>`).

