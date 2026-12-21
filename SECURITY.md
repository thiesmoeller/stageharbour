# Security policy

## Reporting a vulnerability

Report security issues privately with [GitHub private vulnerability reporting](https://github.com/thiesmoeller/stageharbour/security/advisories/new). Do not open public issues or pull requests for security problems.

Include the affected component, reproduction steps and impact.

## What to expect

You should receive an acknowledgement within 7 days and an update after triage. Fixes are coordinated before public disclosure.

## Supported versions

Only the latest `main` branch and the current deployment receive security fixes.

## Scope

In scope:

- the planner
- the calendar
- the private production planning UI and API
- the finance service

Finance uses synthetic data only and is not released. Reports are welcome, but it is not a live system.

Out of scope:

- third-party catalogue hosts
- self-hosted deployments that skip the [operator guide](docs/security/operator-guide.md)

Please do not test against other people's deployments, use real personal or financial data, or run denial-of-service tests.

## Further reading

- [Planner operator security guide](docs/security/operator-guide.md)
- [Finance threat model](docs/security/finance-threat-model.md)
- [Finance release and incident procedure](docs/security/finance-release-procedure.md)
