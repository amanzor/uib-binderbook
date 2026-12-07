# Amanda Montano — October 2026 Commission Statement

## Commission rule — Amanda Montano

1. **Original agent.** A policy counts for Amanda only when **she keyed its first New
   Business entry** into the binder book herself, at any date back to her first entry
   (November 2021). Renewals, endorsements and cancellations of that policy follow her as
   the original agent, whoever entered the later terms.
2. **Bulk-imported rows do not count.** Rows loaded from the Monday.com board (ids
   `17621000xxxxx`, stamped 8:00 AM) carry an agent name but were not created by that
   agent, so they do not show who wrote the business.
3. **The carrier statement does not decide ownership.** The agent or producer a carrier
   prints is never read. The statement supplies only the commission amount.
4. **25% split.** Amanda is paid 25% of the carrier commission on her policies; the agency
   keeps 75%. Chargebacks are split the same way.

## Result

| | Policies | Commission | Amanda 25% |
|---|---:|---:|---:|
| A. Matched by policy number to a New Business entry Amanda keyed herself | 16 | $600.53 | $150.14 |
| B. Same client, new policy number — linked by client name | 1 | $11.73 | $2.93 |
| **Total** | **17** | **$612.26** | **$153.07** |

| Carrier | Policies | Commission | Amanda 25% |
|---|---:|---:|---:|
| Progressive | 5 | ($9.29) | ($2.32) |
| Kemper / Infinity | 1 | $46.90 | $11.72 |
| GEICO | 5 | $503.95 | $125.99 |
| United Auto | 5 | $56.70 | $14.18 |
| Amwins | 1 | $14.00 | $3.50 |

**Not counted, to confirm:** 22 policies ($3,661.32 of commission, $915.35 at 25%) where
Amanda's name is on the first New entry only through the Monday.com bulk import.

**Not counted:** 42 policies ($2,464.09 of commission) where Amanda has a renewal or other
entry but the first New Business entry is another agent's, or no New Business entry exists.

Both lists are in the PDF and the workbook.

## How ownership is decided (`match.py`)

- Each carrier transaction is matched to the binder by policy number (term suffixes
  stripped for United, Ocean Harbor and Kemper). The original agent is the agent on the
  **earliest entry of type New** for that policy.
- If the policy number has no New entry, the client's earliest New entry is looked up by
  full name (same carrier first, then any carrier). These are section B and are flagged
  for confirmation.
- If there is no New entry anywhere, the policy is not counted, even when Amanda entered
  it as a Rewrite or Renew A-B.

## Sources

The October 2026 uploads (Admin ▸ Commission Statements ▸ Documents,
`MonthlyDocs_2026_October`). Every carrier read ties to its printed total: Progressive
$31,273.13, Kemper $3,605.93, GEICO $728.59, Ocean Harbor $534.29, United $474.64,
Amwins $53.97. No National General statement was uploaded for October. Ocean Harbor
carried no policy originally written by Amanda. United's 3% promotional incentive lines
are excluded, as on the office statements.

## Rebuilding

```
python3 ../../tools/commission-audit/fetch.py 2026 October   # then move pdfs/ to oct/pdfs/
python3 parse_carriers.py   # six carrier statements          -> carriers.json
python3 match.py            # original agent per transaction  -> matched.json
python3 build_statement.py  # apply the rule                  -> statement.json
python3 make_outputs.py     # PDF + workbook
```
