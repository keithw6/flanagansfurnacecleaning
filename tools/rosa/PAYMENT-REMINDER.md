# Rosa's payment reminder email

Only for invoices ServiceMonster still shows unpaid (re-checked one by one the same day) and with no
sign in Gmail that the customer already paid (see REMINDER-TASK.md Part 3, step 2).

One email per customer, from keith@homeprosgroup.com, for Keith to read and send. Fill in
{FIRST} (first name), and one line per invoice in {LINES}: "Invoice {WO} for the cleaning on
{Mon D}: {balance} owing" (money with 2 decimals and a $). {TOTAL} is the customer's total
owing. With one invoice, use the "Invoice" sentence; with more, the list. Send both versions
(plain text as `body`, HTML as `htmlBody`). Pick the wording by `reminder`.

Subject (1): Friendly reminder: payment for your Home Pros Group cleaning
Subject (2): Following up: payment for your Home Pros Group cleaning
Subject (3): Second follow-up: payment for your Home Pros Group cleaning

## Reminder 1 (plain text)

Hi {FIRST},

Thanks again for having us out to clean your furnace and ducts. Just a friendly reminder that we haven't received the payment for it yet:

{LINES}

You can send an e-transfer to keith@homeprosgroup.com. If you've already sent it, thank you, and please ignore this note.

Any questions, just reply to this email or call 780-932-7337.

Thanks,
Keith Wick
Home Pros Group
780-932-7337 | homeprosgroup.com

## Reminder 2 (plain text)

Hi {FIRST},

Just following up on the payment for your furnace and duct cleaning. Our records still show it as outstanding:

{LINES}

When you get a moment, please send an e-transfer to keith@homeprosgroup.com. If it's already on its way, thank you, and please ignore this note. If something about the invoice doesn't look right, just reply and let me know.

Thanks,
Keith Wick
Home Pros Group
780-932-7337 | homeprosgroup.com

## Reminder 3 (plain text)

Hi {FIRST},

I'm following up once more on the payment for your furnace and duct cleaning, which is still showing as unpaid:

{LINES}

Please send an e-transfer to keith@homeprosgroup.com at your earliest convenience, or call me at 780-932-7337 if there's a problem or you'd like to arrange another way to pay. If you've already paid, thank you, and please reply so I can update our records.

Thanks,
Keith Wick
Home Pros Group
780-932-7337 | homeprosgroup.com

## HTML (same words as the plain text for that reminder)

<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:560px">
<p>Hi {FIRST},</p>
<p>[first paragraph of that reminder]</p>
<ul>[one <li> per invoice line, the amount in <b>bold</b>]</ul>
<p>[the e-transfer paragraph, with <b>keith@homeprosgroup.com</b> in bold]</p>
<p>[the questions line, with <a href="tel:7809327337" style="color:#2e8b2a">780-932-7337</a>]</p>
<p>Thanks,<br><b>Keith Wick</b><br>Home Pros Group<br>780-932-7337 | <a href="https://homeprosgroup.com" style="color:#2e8b2a">homeprosgroup.com</a></p>
</div>
