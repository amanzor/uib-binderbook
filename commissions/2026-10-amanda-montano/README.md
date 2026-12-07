# Amanda Montano — October 2026 Commission Statement

## Commission rule — Amanda Montano

1. **Original agent = the binder book / AMS, reviewed by the owner.** Renewals, endorsements and
   cancellations are paid to Amanda only on clients on `Amanda_First_To_Report_Final.csv`
   (258 clients she reported as new for the first time). Clients that already had another
   original agent are not hers.
2. **New business is paid either way:** on a policy Amanda writes new she earns the
   new-business commission, even when the client belongs to another agent.
3. **25% split**; chargebacks are split the same way. The carrier-printed agent is never used.
4. Clients the owner moved to Alberto Manzor or Uriel Rendon (`Reassigned_Clients_Agent_On_Record.csv`,
   `AMS_Agent_On_Record_changes.csv`) are excluded. Atias, Piediscalzi, Bryan Rivera and
   Wilmer Rivera stay with Uriel Rendon.

## Result

29 policies, $3,377.01 of commission, **$844.25 payable to Amanda** (25%).
$889.20 of the commission is new business.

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
