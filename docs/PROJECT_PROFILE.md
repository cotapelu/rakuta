# Project Profile

**Generated**: 2026-11-30T11:58:04.162Z
**Source**: Auto-detected at startup

## Size
- Category: **LARGE**
- Evidence:
  - LOC: 75948
  - Files: 464
  - Tests: 209
  - Dependencies: 26
## Risk
- Category: **HIGH**
- Evidence:
  - High-risk keywords: 1372
  - Medium-risk keywords: 2143
  - Low-risk keywords: 146
- ⚠️ High-risk keywords detected – full compliance scanning enabled

## Deployment
- Category: **CLOUD**
- Cloud provider: detected
- Cost Optimization: Required

## Team
- Category: **SOLO**
- Evidence:
  - Authors (30d): 1
  - Commits (30d): 72
  - PR estimate: 0
  - CODEOWNERS: No
- Process: Self-merge allowed

## Applied Thresholds

| Metric | Standard | Adjusted | Reason |
|--------|----------|----------|--------|
| Max Function Lines | 20 | 15 | large size |
| Min Coverage | 80% | 85% | large size |
| Complexity Limit | 10 | 10 | Default |
| Security Scan | HIGH | CRITICAL | high risk |
| Performance Gates | Required | Yes | high risk |
| Compliance Matrix | Full | Yes | high risk |
| PR Reviews Required | 1 | 0 | solo team |
| SLA Initial Review | <24h | <168h | solo team |
## Manual Override

To override auto-detected profile, create `docs/PROJECT_PROFILE_OVERRIDE.md`:

```yaml
size: large
risk: high
deployment: cloud
team: large-org
```

Agent will use override values on next startup.

## Notes

- Profile auto-updates on agent startup (if evidence changes significantly)
- Adjustments applied to quality gates, testing pipeline, compliance scanning
- For questions, see GOAL.md §20.2 and docs/PROJECT_PROFILE.md
