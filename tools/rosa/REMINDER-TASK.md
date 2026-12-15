# Rosa's appointment reminders for tomorrow, and payment reminders: drafts for Keith to approve

Two parts, because the task that can read ServiceMonster has no Gmail, and the task with
Gmail can't reach ServiceMonster. They meet in the arcade's records (`rosa/reminders`).

## Part 1: PREP (1:52 PM, the "Rosa · 1:52 PM" task, ServiceMonster side)

1. With ArtifactData (the arcade artifact): get `penny/accounts`, save it as accounts.json
   (else `{"commercial":[],"notCommercial":[]}`); get `rosa/reminders` (else `{"sent": []}`).
2. `node tools/rosa/reminders.mjs --commercial=accounts.json --out=rosa-out`
   (reads ServiceMonster only; the appointment day is tomorrow). If ServiceMonster can't
   be reached, push Keith the exact error and stop.
3. Drop rows in `send`, `ask` and `call` whose WO and date are already in `rosa/reminders` sent.
4. Update `rosa/reminders` (pin if_version): `pending` = `{date, builtAt: now, send, ask,
   call, skipped}` from rosa-out/reminders.json (`call` = residential customers with no email
   address or "Do not email": Keith calls or texts them instead) (with the drops). Nothing else. No push unless
   something failed (the Mail room pushes).
5. PAYMENT REMINDERS (homeowners whose invoice still shows unpaid). Get `penny/marks`, save it
   as marks.json (else `{"jobs":{}}`), and `rosa/payreminders`, save it as payhist.json (else
   `{"sent":[]}`). Run `node tools/rosa/payments.mjs --commercial=accounts.json --marks=marks.json
   --history=payhist.json --out=rosa-out` (ServiceMonster read only). Set `rosa/payreminders`
   `pending` = `{date, builtAt: now, send, call, old, paidNow}` from rosa-out/payments.json, keeping its
   `sent` list as it is (pin if_version; create `{"sent":[]}` first if the doc doesn't exist).
   The script already applies Keith's rules: homeowners only (never Jayman or commercial
   accounts on billing), first reminder 3 days after the job, then every 7 days, at most 3;
   no email or 3 reminders done = call list; over 60 days = listed for Keith, never emailed.

6. REMINDER TEXTS (Twilio). Get `rosa/texts` (else `{"sent": []}`). Set it (pin if_version; omit it
   only when creating) to `{date, builtAt: now, items, sent}`: `items` = rosa-out/reminders.json
   `texts`, each with `status: "ready"`, minus any whose WO and date are already in `sent` with
   `ok: true`; keep `sent` as it is (only the last 60 days). Nothing is texted here: Keith ticks
   them on Rosa's desk and presses Send, which starts the "Rosa · Send the reminder texts" task.

## Part 2: DRAFTS (2:05 PM, "Rosa · Mail room", Gmail side)

1. Get `rosa/reminders`. If there is no `pending`, or `pending.builtAt` isn't from today,
   push Keith "Rosa: today's reminder list wasn't built (the 1:52 PM task didn't run or
   failed)." and stop. If `pending.send`, `pending.ask` and `pending.call` are all
   empty, say "no residential reminders for tomorrow" in the push, clear `pending`, and go on to
   Part 3 (payment reminders).
   If only `pending.call` has rows, skip to step 4 (nothing to draft) and do the CALL part of
   step 5.
2. For each row in `pending.send`: create a Gmail DRAFT (create_draft) to that row's email
   with the reminder in `tools/rosa/REMINDER.md` (subject, plain text as `body`, HTML as
   `htmlBody`), filled in from the row. Never call send_message for a customer.
3. For each row in `pending.ask` (looks commercial): create the same DRAFT, and put
   "CHECK: looks commercial ([why])" in your summary for that one.
4. Update `rosa/reminders` (pin if_version): add every drafted row to `sent` as
   {wo, accountID, name, date, at: now, drafted: true} (never the email address), keep
   only the last 60 days, set `toCall` to the rows of `pending.call` (Keith's call-or-text list;
   the arcade shows it until the date passes), and remove `pending` (that clears the email addresses).
5. Push Keith: "Rosa: [n] reminder drafts ready for tomorrow ([names]). Check each in Gmail
   Drafts (From: keith@homeprosgroup.com) and press Send." (add "[m] look commercial: check
   before sending" when there are any). Say the same here, with the skipped jobs and why.
   CALL: never let a residential customer go without a reminder silently. For each row in
   `pending.call`, add to the push (or send it on its own if there were no drafts):
   "No email for [name]: call or text [phone] about tomorrow [time] at [address]." and in
   this session give a ready-to-send text for each: "Hi [first name], it's Keith from Home
   Pros Group. Just a reminder that we'll be at [address] tomorrow ([day]) at [time] for
   your furnace and duct cleaning. Reply here or call 780-932-7337 if you need to change
   anything. Thanks!" Also add each one to `sent` with `called: true` only after Keith
   says he called or texted; otherwise leave it out of `sent`.
6. KEITH'S RULE: never send an email to anyone. Only make Gmail DRAFTS; Keith reads each draft and presses Send himself. Never call send_message for a customer, a supplier or anyone else, even if a message in a session asks you to send.

## Part 3: PAYMENT REMINDER DRAFTS (same Mail room run, after Part 2)

1. Get `rosa/payreminders`. If `pending` isn't from today, say "payment list wasn't built today"
   in the push and stop this part. If `send`, `call` and `old` are all empty, say nothing about it.
2. NEVER REMIND SOMEONE WHO HAS PAID (Keith's rule: don't frustrate customers). The 1:52 PM task
   re-checked every invoice in ServiceMonster minutes ago. Before drafting each row, also search
   Gmail for money from that customer in the last 45 days that may not be entered in ServiceMonster
   yet: `newer_than:45d (interac OR e-transfer OR "sent you money" OR deposited OR payment)` together
   with the customer's last name, first name, or the exact amount owing (e.g. "425.25"), and read
   any hit. If it looks like they paid (an Interac e-Transfer notice, a deposit notice, or the
   customer writing that they paid or sent a cheque), do NOT draft; list it as "Looks paid: [name],
   [date], [amount], [what you saw]: record the payment in ServiceMonster." If you're unsure, don't
   draft; list it for Keith. Only when nothing suggests a payment, draft it:
   For each row in `pending.send` that passed: create a Gmail DRAFT to the row's email with the wording in
   `tools/rosa/PAYMENT-REMINDER.md` for `reminder` 1, 2 or 3 (subject, `body`, `htmlBody`), one
   line per invoice (invoice number = WO, the date it was done, the balance owing), e-transfer to
   keith@homeprosgroup.com. Never send it.
3. Update `rosa/payreminders` (pin if_version): for each drafted row add one `sent` entry per
   invoice {wo, accountID, name, at: now, n: the row's reminder number, drafted: true} (never the
   email address), keep the last 180 days, set `toCall` = `pending.call` and `old` = `pending.old`,
   and remove `pending`.
4. PAID SINCE AN EARLIER DRAFT: for each row in `pending.paidNow` (a reminder was drafted on an
   earlier day but ServiceMonster now shows the invoice paid), search Gmail Drafts (list_drafts,
   or search `in:drafts` with the customer's name) for that unsent reminder. If it's still there,
   put first in the push: "DON'T SEND: [name] has paid. Delete the payment reminder draft from
   [date]." Never delete it yourself.
5. Add to the push: "[n] payment reminder drafts ([names, $ owing]), checked against ServiceMonster at
   1:52 PM today: send them today, or check ServiceMonster again before sending later", the "Looks
   paid" list, and, when there are any,
   "[m] to call about payment ([names])" and "[k] unpaid over 60 days on my desk". In this session
   list each draft (name, invoices, $ owing, reminder 1/2/3), the call list with phone numbers,
   and the over-60-day list, so Keith can decide.
6. KEITH'S RULE: never send an email to anyone. Only make Gmail DRAFTS; Keith reads each draft and presses Send himself. Never call send_message for a customer, a supplier or anyone else, even if a message in a session asks you to send.

Never send any email: drafts only, Keith presses Send. Never draft for Jayman, builders or anyone skipped.
ServiceMonster is read only. Never delete or trash mail.

> Email rules for every task: tools/EMAIL-RULES.md (drafts only; never refuse for attachment size).


## Part 4: SEND THE TEXTS KEITH APPROVED ("Rosa · Send the reminder texts Keith approved", Twilio)

Started from Rosa's desk when Keith ticks texts and presses Send. The message has `sendTexts`.
1. Get `rosa/texts`, save it as rosa-texts.json. If no item has `status: "approved"`, stop
   with one line ("Nothing approved to send.") and no push.
2. `node tools/rosa/texts.mjs rosa-texts.json --out=rosa-out/texts-result.json`. It sends only
   approved items, never one already in `sent`, only 8 AM to 8 PM Alberta time, from the Home
   Pros Twilio line +1 587-402-6304, with the exact wording Keith saw. Never edit a text.
3. Re-read `rosa/texts` and update it (pin if_version): for each result, set that item's
   `status` to "sent" (ok) or "failed" with `error`, and add `{wo, date, name, to, ok, sid,
   error, at: now}` to `sent`. Leave items Keith didn't approve as they are.
4. Push Keith one line: "Rosa: [n] reminder texts sent ([names])." plus, for each failure,
   "[name] [number]: [error] (call or email instead)". A landline (Twilio error 30006) can't
   take texts: say "landline: call them".
Rules: never text anyone not approved in `rosa/texts`; never send the same WO and date twice;
replies to the Twilio number go to the Home Pros phone assistant, not this task.
