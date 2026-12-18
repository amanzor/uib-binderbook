# Uriel Rendon — August 2026 Commission Statement

Same rule as September (50/50 split; $10 Underwriting Pack fee on new business taken before the split,
paid to whoever clears the policy's pending Underwriting items, else kept by the agency).

| | |
|---|---:|
| Gross commission (August carrier statements) | $5,354.57 |
| Underwriting Pack fees (28 × $10) | ($280.00) |
| Net to split | $5,074.57 |
| Agency 50% | $2,537.29 |
| **Payable to Uriel 50%** | **$2,537.28** |

| Carrier | Gross | UW fees | Uriel 50% |
|---|---:|---:|---:|
| Progressive | $4,647.40 | ($270.00) | $2,188.69 |
| Kemper / Infinity | $739.00 | ($10.00) | $364.50 |
| GEICO | ($31.83) | – | ($15.91) |

Fees: agency (no pending items) 26 ($260); Amanda Montano 1 ($10, still open); held / not yet worked 1 ($10).

Sources: the August uploads (`MonthlyDocs_2026_August`). Every carrier read ties to its printed total:
Progressive $19,468.25, Kemper $3,596.22, GEICO $2,396.88, Ocean Harbor $831.00, AmWins $71.30.
Ocean Harbor, United and AmWins carried no Uriel policies.

Rebuild (scripts expect `pdfs/` and `raw_*.json` from `tools/commission-audit/fetch.py 2026 August` plus
`raw_underwritingData.json` from app_store key `underwritingData`): parse_carriers.py → parse_geico.py →
match_aug.py → build_statement.py → make_outputs.py.
