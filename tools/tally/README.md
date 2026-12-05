# Tally: daily crew reports → office numbers

Two small apps that work together. No server, no accounts, no monthly fee, no
dependencies. Built for Flanagan's first, but every name, list, rate and rule
lives in Setup, so any trades or field-service business can use it.

| App | Who | Where | What it does |
|---|---|---|---|
| **Tally Crew** (`crew.html`) | Each employee | Phone | Start/finish time and breaks, vehicle and odometer, each job (times, address, GPS, work done, parts used, job total, money collected, sales lead, review asked, photos), receipts with a photo, end-of-day safety/equipment/low-stock notes, signature. One tap sends the day to the manager. |
| **Tally Office** (`office.html`) | Manager | PC | Drop in the day files. Review and approve. Timesheets with overtime, expense ledger with GST, job costing, and printable reports for the **accountant**, the **general manager** and the **owner**. CSV exports for the bookkeeping software. |

Single-file versions that open from an email attachment or USB stick:
`dist/tally-crew.html` and `dist/tally-office.html`.

## How a day flows

1. **Morning:** employee opens Tally Crew, taps *Start my day*, picks the truck, types the odometer.
2. **At each job:** *Add a job*: arrive time is filled in, they add the address (or *Save my location*), parts from the company list, photos, job total and how it was paid, and any lead they spotted.
3. **Every receipt:** *Snap a receipt*: camera opens, they type the store and total; GST is worked out from the total, and they say who paid (company card, own money, etc.).
4. **End of day:** *Finish day*, then the *Send* tab shows anything missing (no finish time, receipt with no photo, no break on a long shift, odometer gap), asks about injuries, broken equipment and low stock, and they type their name to sign. *Send* opens the phone's share menu → email or text the file to the manager.
5. **Office:** the manager drops the files on Tally Office's Inbox, opens anything flagged, approves the rest with one button, and runs the reports.

The phone keeps everything until it is sent and works with no signal. Sent days stay on the phone for 45 days and can be sent again from Settings.

## What the reports answer

- **Accountant / bookkeeper pack:** regular and overtime hours per person with estimated gross; what is owed back to staff (receipts they paid + mileage on personal vehicles); expenses by category with GST input tax credits; how expenses were paid (to reconcile the card statement); money collected in the field by method (to match deposits) and what was not collected (receivables); mileage; receipts missing a photo. CSVs: payroll, daily hours, expense ledger, jobs, payments.
- **Receipt book:** every receipt photo with date, employee, vendor, category, GST and job, printed 3 across. Save as PDF and send.
- **General manager:** per-tech jobs/day, average job time, share of paid time on site, revenue, callbacks, reviews asked, leads, walk-arounds done; vehicles (km, fuel, L/100 km, reported problems); parts used for restocking; low stock, equipment and safety reports; open jobs and callbacks; late or incomplete paperwork.
- **Owner:** revenue, labour cost (wages + employer costs), parts, field expenses and gross profit; revenue per paid hour; on-site share; overtime premium; callbacks; uncollected money; jobs that lost money; week-by-week; every sales lead from the field.

## Rules it applies (change in Setup)

- **Overtime:** over 8 h/day or 44 h/week, whichever is greater, at 1.5× (Alberta). Worked out per week across every stored day in that week, so a pay period that cuts a week is still right.
- **GST:** 5%. If the employee leaves the tax blank it is backed out of the total (total × 5/105).
- **Employer costs on wages:** 15% default (CPP, EI, WCB, vacation pay), used for labour cost in job costing and the owner report.
- **Mileage:** paid only when the vehicle is "Personal vehicle". $0.72/km default: check this year's CRA rate.
- **Out of pocket:** any "paid with" containing "own money" is owed back to the employee.
- **Pay rates never go to phones.** The setup sent to the crew has names only.

## Getting it to the crew

- On **Setup**, fill in the company, employees (with pay rates), vehicles, job types, expense categories and the parts list with your cost.
- If the crew app is on the web (e.g. GitHub Pages: `…/tools/tally/crew.html`), *Copy setup link* and text it to each employee. Opening it loads the setup; they pick their name; *Add to Home Screen* makes it an app icon.
- Otherwise *Download setup file*, email it with `dist/tally-crew.html`, and they load it from Settings.

## Try it

Open `office.html`, go to **Backup → Load demo company**. Three weeks of made-up reports for a four-person furnace and duct company fill every screen and report. On a phone, open `crew.html`, set a name, then **Settings → Load a sample day**.

## Data and privacy

Everything stays in the browser that entered it: the phone (IndexedDB) until sent, the office PC (IndexedDB + localStorage) after. Nothing is uploaded and nothing about employees or customers goes into this repository. **Download a backup from the Backup tab every week**: clearing the browser's site data erases it.

## Limits worth knowing

- One office computer holds the data. Two managers on two PCs means passing backups, not live sync.
- Sending is by the phone's share menu (email/text). A shared inbox or a later cloud sync would remove that step.
- Gross wages are estimates from hours × rate; payroll software has the final numbers (vacation pay, stat holidays, deductions).
- No direct push into QuickBooks yet. The CSVs are laid out to import or to hand to the bookkeeper.

## Files

```
tools/tally/
  crew.html, office.html     the two apps
  css/app.css                shared styles, light/dark, print layout
  js/common.js               data format, hour/tax maths, checks, photo shrinker, IndexedDB
  js/crew.js                 phone app
  js/office.js               office app: inbox, timesheets, expenses, jobs, reports, setup
  js/demo.js                 demo company and sample reports (fake data)
  sw.js, manifest.webmanifest, icon.svg   offline + install for the crew app
  build-single.mjs           builds dist/tally-crew.html and dist/tally-office.html
  MEETING-BRIEF.md           talking points for the bookkeeper meeting
```

Rebuild the single files after any change: `node tools/tally/build-single.mjs`. Bump `VERSION` in `sw.js` when crew files change.
