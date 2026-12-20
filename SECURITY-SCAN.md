# Secrets scan

Tool: gitleaks (full git history and current tree)

History findings: 16
Current tree findings (excluding scan artefacts): 4

## History

| Rule | File | Commit | Line |
| --- | --- | --- | --- |
| private-key | ci-report.txt | c1ca7ded4f15 | 32 |
| private-key | ci-report.txt | c1ca7ded4f15 | 46 |
| private-key | ci-report.txt | c1ca7ded4f15 | 79 |
| generic-api-key | src/connectors/clear/signing.ts | ffce67337fe3 | 6 |
| generic-api-key | test/clear.test.ts | 02476005e850 | 11 |
| generic-api-key | test/clear.test.ts | 02476005e850 | 163 |
| generic-api-key | test/clear.test.ts | 02476005e850 | 164 |
| generic-api-key | docs/api.md | fcbd64d4d119 | 74 |
| generic-api-key | docs/api.md | fcbd64d4d119 | 75 |
| generic-api-key | docs/api.md | fcbd64d4d119 | 914 |
| generic-api-key | docs/api.md | fcbd64d4d119 | 915 |
| generic-api-key | test/batch2-sync.test.ts | 7dcae949d72e | 9 |
| generic-api-key | docs/api.md | 489b2978785b | 73 |
| generic-api-key | docs/api.md | 489b2978785b | 74 |
| generic-api-key | docs/api.md | 489b2978785b | 741 |
| generic-api-key | docs/api.md | 489b2978785b | 742 |

## Current tree

| Rule | File | Commit | Line |
| --- | --- | --- | --- |
| generic-api-key | src/connectors/clear/signing.ts |  | 6 |
| generic-api-key | test/clear.test.ts |  | 11 |
| generic-api-key | test/clear.test.ts |  | 164 |
| generic-api-key | test/clear.test.ts |  | 165 |

## Redacted match context

- private-key | ci-report.txt:32 | [redacted]
- private-key | ci-report.txt:46 | [redacted]
- private-key | ci-report.txt:79 | [redacted]
- generic-api-key | src/connectors/clear/signing.ts:6 | CLEAR_SUBSCRIPTION_KEY = '[redacted]'
- generic-api-key | test/clear.test.ts:11 | SUBSCRIPTION_KEY = '[redacted]'
- generic-api-key | test/clear.test.ts:163 | apiKey = '[redacted]'
- generic-api-key | test/clear.test.ts:164 | apiSecret = '[redacted]'
- generic-api-key | docs/api.md:74 | apiKey": "[redacted]"
- generic-api-key | docs/api.md:75 | apiSecret": "[redacted]"
- generic-api-key | docs/api.md:914 | apiKey": "[redacted]"
- generic-api-key | docs/api.md:915 | apiSecret": "[redacted]"
- generic-api-key | test/batch2-sync.test.ts:9 | encryptionKey: '[redacted]'
- generic-api-key | docs/api.md:73 | apiKey": "[redacted]"
- generic-api-key | docs/api.md:741 | apiKey": "[redacted]"
- generic-api-key | docs/api.md:742 | apiSecret": "[redacted]"
- generic-api-key | test/clear.test.ts:165 | apiSecret = '[redacted]'

Secret values are intentionally not written to this report.
