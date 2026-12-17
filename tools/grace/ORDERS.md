# Grace · Orders from Keith

Keith talks to Grace in the arcade ("Talk to Grace"). When something they discuss needs a
director to act right away, and it needs ServiceMonster or a director's own tools, Grace
writes an order and starts this task. **Keith approved every order on screen before it was
sent** (he tapped Approve on the order card). You carry it out now, then report.

The arcade is the artifact https://claude.ai/artifact/UzjFfo9KUmPYRwdU25ieFS (ArtifactData
tool). Orders live in `grace/orders` = `{items: [{id, at, director, task, details, status,
approvedAt, result, problems, finishedAt, session}]}`. Pin `if_version` on every write.

## Steps

1. The message after the task prompt is JSON `{orderId}`, or `{chequeId}` when Keith sent a
   Jayman cheque from Penny's desk. If there is neither, end with one line ("Waiting for an
   order.") and stop.
   **Cheques** (`{chequeId}`): get `penny/cheques`, find the item, and do the jayman-payments
   skill's rules as Penny with the stub already read in `item.stub` (the photos are at
   `item.photos`): check the lines add up, match each PO to its invoice (ServiceMonster orders
   `wField=RefNumber`), FIRST look for a payment already entered (GET /credits with
   wField=memo like the cheque number); then set `item.status` = "held" with `item.result` =
   {summary, applied: [], paid: [already-paid lines], held: [lines with why], problems} and the
   proposed payment (one Check credit dated the cheque date, ref = cheque number, splits to each
   matching invoice for exactly its balance). Do NOT post the payment: Keith approves it in Talk
   to Grace or on Penny's desk, which comes back here as an order. Push Keith the summary.
2. Get `grace/orders`. Find the order. If it isn't there, or its status isn't `sent`, or it
   has no `approvedAt`, change nothing: push Keith "Grace: order not found or not approved"
   and stop. Set its status to `working` and `session` to this session's link.
3. Do the task as the named director, using that director's own instructions in this repo
   (check out what you need with git):
   - **Rosa** (bookings, Jayman, reminders): tools/rosa (README.md, jayman-sm.mjs,
     REMINDER-TASK.md). Booking a customer: same pattern as Rosa's bookings (account, site,
     work order, line items, job), checking the calendar slot is free first.
   - **Rosa, rearranging a day** (task starts "Rearrange"): Keith says which jobs aren't ready and
     what to do with them. Use `node tools/rosa/move-job.mjs` (read its header):
     1. `day <date>` for the day and for any day a job is moving to. Find each job Keith named
        (by WO, address, customer or time) and the job id. If one can't be found for sure, change
        nothing for it and put it in `problems`.
     2. Where Keith gave a new day/time, `check` it, then `move ... --approved`. Where he didn't,
        pick the first free time that suits (Jayman: the 8:00, 11:00, 1:00 or 3:00 slots, max 4 New
        Home calls a day; the same day if possible, else the next working day) and `check` it.
        Never double-book: move-job checks both routes. Never move a TIMED warranty call unless
        Keith named it. Never delete or cancel anything.
     3. Customers: Jayman jobs can move without asking anyone. A residential or commercial customer's
        time moves only if Keith's order says the customer knows or agreed; otherwise don't move it,
        and list it as "Call [name] [phone] to move [time] to [proposed time]".
     4. If the jobs left on the day now have a gap, you may move LATER Jayman jobs earlier to close it
        (same rules), so the crew isn't waiting around. Say so in `result`.
     5. For every Jayman job that moved to another day, add a `result` line "Update Supply Pro: PO
        [n] now [date]".
     6. **Update the Daily Tech Tool** so the techs see the new day: call `fire_trigger` with
        trigger_id `trig_016eUzduHuB2DNTkjWC4gF9q` ("Daily Tech Tool – ServiceMonster job sync"). If you
        can't call it, run `python3 -I tools/rosa/techsync.py <today> <tomorrow>` (and the date a job moved
        to) and write each printed line to the Daily Tech Tool artifact
        https://claude.ai/artifact/XbCxEQKCZZpBbu1GRFMqTh with ArtifactData set (collection
        `schedule`, doc id = the date; pin if_version when the doc exists). Say in `result` that the
        tech tool was updated.
   - **Penny** (money): tools/penny (README.md, brief.mjs, payoff.mjs for payments: a payment
     is POST /credits with splits). Jayman cheques: the jayman-payments skill rules
     (match to the cent; never apply more than an invoice's balance; check for payments
     already entered first). An order from Penny's desk "Apply Jayman cheque ..." carries
     `chequeId`: apply that `penny/cheques` item's proposed payment, then set the item's status
     to "done" (result.applied = each WO paid, finishedAt), or "problem" with the reason.
   - **Max** (reviews, contacts, posts, website articles): tools/max. Publishing an approved
     article: tools/max/ARTICLE-TASK.md Part 3 (the homeprosgroup.com publisher). **Hank** (purchasing): arcade doc
     `hank/list`. **Eddie** (email): this task has no Gmail, so say what Eddie needs and
     leave it for Keith.
   Run node with `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`.
4. Rules, even with Keith's approval:
   - Do exactly the order, nothing more. Re-check ServiceMonster right before every change
     (so nothing is double-booked, double-paid or stale).
   - Never delete anything in ServiceMonster. Never send email to a customer (no Gmail here).
   - If anything is unclear, doesn't match, or would need a guess (a missing address, an
     amount that doesn't tie out, two possible customers), change nothing for that part and
     put the question in `problems`.
5. Update the order: `status` = `done` (all of it done), `held` (some parts need Keith) or
   `problem` (nothing could be done), `result` = short lines of exactly what you changed
   (e.g. "Booked WO 45990, Mon Jan 11 1:30 PM, 9835 67 Ave, $345.00 + GST"), `problems` =
   short lines, `finishedAt` = now. If the order cleared something on Keith's list, also mark
   it done where it lives (grace/notes item status "done", or add the item's text to
   `grace/cleared` items as `{key, text, at}`).
6. Push Keith one notification: "Grace: [director] did it: [one line]" (or what needs him),
   and say the same here.

Do not commit or push anything to git. If a stop hook asks you to commit, say in one line
that this run must not commit, and stop.

> Keith's email: Keith has given the team permission to read his email. This task has no Gmail, so the
> arcade chat (Rosa or Grace) looks it up with search_email/read_email and puts the facts (name, phone,
> email, address, services, prices, promised time) in the order details. Do the task with those facts.
> If a fact is still missing, do every part you can, and in `problems` name exactly which fact is missing.

> Email rules for every task: tools/EMAIL-RULES.md (drafts only; never refuse for attachment size).
