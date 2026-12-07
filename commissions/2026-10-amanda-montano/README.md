# Amanda Montano — October 2026 Commission Statement

## Commission rule — Amanda Montano

1. **Original agent = the binder book / AMS.** A policy counts for Amanda only when the binder
   book / AMS shows her as the original agent: the **Agent On Record** stamped when the book was
   first transferred (Monday.com import), or, where none was stamped, the agent on the first
   New Business entry. Where the two disagree, Agent On Record wins.
2. **A client that already had another original agent is not hers.** She earns no renewal
   commission on it, only new-business commission on policies she writes.
3. **The carrier statement does not decide ownership.** The agent or producer a carrier
   prints is never read.
4. **25% split** on the carrier commission; chargebacks are split the same way.

## Result

| | Policies | Commission | Amanda 25% |
|---|---:|---:|---:|
| A. Original agent on the policy's own binder entries | 31 | $4,012.87 | $1,003.21 |
| B. Same client, new policy number — linked by client name | 8 | $248.78 | $62.21 |
| **Total** | **39** | **$4,261.65** | **$1,065.42** |

Five clients where the AMS client record also lists another agent ($1,049.73 of commission,
$262.43 at 25%) are flagged for confirmation in the PDF.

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
