# Amanda Montano — October 2026 Commission Statement

## Commission rule — Amanda Montano

1. **Original agent = the binder book / AMS**, confirmed by the owner on 12/07/2026. Renewals,
   endorsements and cancellations are paid to Amanda only on clients she wrote as new clients
   for the first time. If the client already had an original agent it is not her client.
2. **New business is paid either way:** on a policy Amanda writes new she earns the
   new-business commission, even when the client belongs to another agent.
3. **25% split** on that commission; chargebacks are split the same way.
4. The carrier-printed agent is never used.

Owner's reassignment of every client previously counted for Amanda: Oshri Atias, Zsuzsanna
Piediscalzi, Bryan Rivera and Wilmer Rivera are **Uriel Rendon's**; all the others are
**Alberto Manzor's**. The change list for the AMS is `AMS_Agent_On_Record_changes.csv`.

## Result

| | Commission | Amanda 25% |
|---|---:|---:|
| Jose Negrete — brand-new client she wrote 10/02/2026 (new + first-year endorsements) | $280.65 | $70.16 |
| Raul Fuenteseca — new policy 10/12/2026, client belongs to another agent (new business only) | $140.55 | $35.14 |
| **Total** | **$421.20** | **$105.30** |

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
