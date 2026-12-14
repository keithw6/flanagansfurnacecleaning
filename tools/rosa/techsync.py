#!/usr/bin/env python3
"""Pull ServiceMonster jobs for the given dates (YYYY-MM-DD, local Alberta time) and print
one JSON object per date, shaped for the Daily Tech Tool's schedule/<date> documents.
Read-only: it only sends GET requests. Same script as the "Daily Tech Tool - ServiceMonster
job sync" scheduled task; Rosa runs it after rearranging a day if she can't start that task."""
import json, sys, subprocess, datetime, urllib.parse

BASE = "https://api.servicemonster.net/v1/"

def get(path):
    out = subprocess.run(["curl", "-s", "-m", "40", BASE + path], capture_output=True, text=True).stdout
    return json.loads(out) if out.strip() else {}

def money(v):
    try: return round(float(v), 2)
    except Exception: return 0.0

def main(dates):
    dates = sorted(set(dates))
    after = (datetime.date.fromisoformat(dates[0]) - datetime.timedelta(days=1)).isoformat()
    q = "jobs?limit=500&wField=estDateTimeStart&wOperator=gt&wValue=" + urllib.parse.quote(after)
    resp = get(q)
    if not isinstance(resp, dict) or "items" not in resp:
        sys.exit("ServiceMonster did not return a job list: " + str(resp)[:300])
    jobs = [j for j in resp["items"] if (j.get("estDateTimeStart") or "")[:10] in dates]
    accounts, orders, sites, out = {}, {}, {}, {d: [] for d in dates}
    for j in jobs:
        if (j.get("jobStatus") or "").lower() in ("cancelled", "canceled"): continue
        oid, aid = j.get("orderID"), j.get("accountID")
        if oid and oid not in orders: orders[oid] = get("orders/" + oid)
        if aid and aid not in accounts: accounts[aid] = get("accounts/" + aid)
        o, a = orders.get(oid) or {}, accounts.get(aid) or {}
        sid = o.get("siteID")
        if sid and sid not in sites: sites[sid] = get("sites/" + sid)
        s = sites.get(sid) or {}
        addr = s if s.get("address1") else a
        items = [{"name": li.get("itemName") or "", "desc": li.get("description") or "", "qty": money(li.get("quantity")),
                  "total": money(li.get("total")), "upsale": str(li.get("upsale")).lower() == "true"} for li in (o.get("lineItems") or [])]
        out[j["estDateTimeStart"][:10]].append({
            "jobID": j.get("jobID"), "orderNumber": o.get("orderNumber") or "",
            "techs": [t.strip() for t in (j.get("techs") or "").split(",") if t.strip()],
            "start": j.get("estDateTimeStart"), "end": j.get("estDateTimeEnd"), "status": j.get("jobStatus") or "",
            "customer": a.get("accountName") or "", "company": a.get("companyName") or "",
            "phone": a.get("phone1") or a.get("phone2") or "",
            "address": ", ".join(x for x in [addr.get("address1"), addr.get("address2")] if x),
            "city": addr.get("city") or "", "zip": addr.get("zip") or "",
            "note": " ".join(x for x in [j.get("note") or "", o.get("note") or ""] if x).strip(),
            "subTotal": money(o.get("subTotal")), "grandTotal": money(o.get("grandTotal")),
            "items": items, "upsaleTotal": round(sum(i["total"] for i in items if i["upsale"]), 2)})
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for d in dates:
        out[d].sort(key=lambda x: x["start"] or "")
        print(json.dumps({"path": "schedule/" + d, "data": {"date": d, "syncedAt": now, "jobs": out[d]}}))

if __name__ == "__main__":
    main(sys.argv[1:])
