# refund-desk: a decision model to try the runner on

A small decision model and a file of answers, to run a decision from its document without an
engine (`rispecs/85-dmdf-decision-model.spec.md`, The runner). **Everything here is made up.**
No question, input or answer comes from a real ledger, and no run was made on an engine.

| file | what it is |
|---|---|
| `refund-desk.dmdf.json` | the model: three inputs, three questions in two requests, one table, one person's decision |
| `answers.json` | answers for its three questions, in the engine's own shape, for `--answers` |
| `message.txt`, `order.txt` | two input texts |

The first request (`desk`) asks what the message wants. The second (`within_policy`) waits on
the first one's `category`, so it is sent after it. The table `handling` decides from the
answers and the amount, and `sign_off` is the desk manager's.

```bash
cd examples/refund-desk
smcx --doc refund-desk.dmdf.json decide message=@message.txt order=@order.txt amount=12 --dry
smcx --doc refund-desk.dmdf.json decide message=@message.txt order=@order.txt amount=12 \
     --answers answers.json --subject "the charger" --by me --ledger "${TMPDIR:-/tmp}/refund-desk.jsonl"
smcx --doc refund-desk.dmdf.json decide --replay <the id it printed> --ledger "${TMPDIR:-/tmp}/refund-desk.jsonl"
```

The second command prints `handling: refund (rule 1)` and writes one line. With `amount=40`
the same answers give `review` by rule 2. Nothing is sent by any of the three: the first
shows the requests, the second is answered by the file, and a replay asks nobody.

The model names no ledger of its own, so `--ledger` is needed. Write it outside the
repository: a ledger's `subject` is the caller's own words, and this repository is public.

The tests of the runner read this folder: `bridge-protocol/src/tests/decisionRun.test.ts`,
`cli/src/tests/decide.test.ts` and `mcp/src/tests/decisionRun.test.ts`.
