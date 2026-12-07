# Amanda Montano — October 2026 Commission Statement

## Commission rule — Amanda Montano

1. **Original agent.** A policy counts for Amanda only when **she created its first New
   Business entry** in the binder book, at any date back to the first entry on file.
   Renewals, endorsements and cancellations of that policy follow her as the original
   agent, whoever entered the later terms.
2. **The carrier statement does not decide ownership.** The agent or producer a carrier
   prints is never read. The statement supplies only the commission amount.
3. **25% split.** Amanda is paid 25% of the carrier commission on her policies; the agency
   keeps 75%. Chargebacks are split the same way.

A renewal entry Amanda keyed on a policy first written by another agent does **not** count.

## Result

| | Policies | Commission | Amanda 25% |
|---|---:|---:|---:|
| A. Matched by policy number to a New Business entry Amanda created | 31 | $4,024.80 | $1,006.21 |
| B. Same client, new policy number — linked by client name | 8 | $248.78 | $62.21 |
| **Total** | **39** | **$4,273.58** | **$1,068.42** |

| Carrier | Policies | Commission | Amanda 25% |
|---|---:|---:|---:|
| Progressive | 16 | $1,863.12 | $465.79 |
| Kemper / Infinity | 6 | $1,599.10 | $399.77 |
| GEICO | 8 | $677.22 | $169.31 |
| United Auto | 8 | $120.14 | $30.05 |
| Amwins | 1 | $14.00 | $3.50 |

New business written in September–October 2026 is $494.61 of the commission (4 policies);
the rest is renewals and adjustments on policies she originally wrote.

**Not counted:** 42 policies ($2,464.09 of commission) where Amanda has a renewal or other
entry but the first New Business entry is another agent's, or no New Business entry exists.
They are listed in the PDF and on the workbook's *Not Counted* tab.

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
