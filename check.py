#!/usr/bin/env python3
"""Independent cents, then the page at 320, 360 and 390."""
import json, os, socket, subprocess, time, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
PAGE = "file://" + os.path.join(ROOT, "index.html")
GECKO = "/snap/bin/geckodriver"
FIREFOX = "/snap/firefox/current/usr/lib/firefox/firefox"

PRIMARY, SECONDARY, TERTIARY = 1782000, 976500, 324900
THRESHOLD = {"under": 9900000, "65": 15325000, "75": 17130000}
BUCKET = 3000000
MILLION = 100000000
BRACKETS = [
    (24510000, 0, 0, 18),
    (38310000, 4411800, 24510000, 26),
    (53020000, 7999800, 38310000, 31),
    (69580000, 12559900, 53020000, 36),
    (88700000, 18521500, 69580000, 39),
    (187860000, 25978300, 88700000, 41),
    (None, 66633900, 187860000, 45),
]
DUE_FIRST = "2026-08-31"
DUE_SECOND = "2027-02-26"

def percent(cents, numer, denom):
    if cents <= 0 or numer == 0:
        return 0
    return (cents * numer + denom // 2) // denom

def tax_before(income):
    bracket = BRACKETS[-1]
    for item in BRACKETS:
        if item[0] is not None and income <= item[0]:
            bracket = item
            break
    return bracket[1] + percent(income - bracket[2], bracket[3], 100)

def rebate(age):
    amount = PRIMARY
    if age in ("65", "75"):
        amount += SECONDARY
    if age == "75":
        amount += TERTIARY
    return amount

def normal_tax(income, age):
    tax = tax_before(income) - rebate(age)
    return tax if tax > 0 else 0

def add_months(iso, months):
    year, month, day = [int(part) for part in iso.split("-")]
    index = month - 1 + months
    year += index // 12
    month = index % 12
    # last day of the target month
    if month == 11:
        dim = 31
    else:
        import datetime
        dim = (datetime.date(year, month + 2, 1) - datetime.timedelta(days=1)).day
    if day < dim:
        dim = day
    return "%04d-%02d-%02d" % (year, month + 1, dim)

def payable(income, age, medical):
    tax = normal_tax(income, age) - medical
    return tax if tax > 0 else 0

def due(tax, paye, foreign, already):
    amount = tax - paye - foreign - already
    return amount if amount > 0 else 0

def basic(reduced, year_end, estimate):
    line = add_months(year_end, 18)
    uplift = estimate > line
    amount = reduced + percent(reduced, 8, 100) if uplift else reduced
    return amount, uplift

def py_quote(spec):
    year_income = spec["february"] if spec["actual"] is None else spec["actual"]
    provisional = True
    exclusion = ""
    if not spec["business"]:
        if year_income <= THRESHOLD[spec["age"]]:
            provisional = False
            exclusion = "threshold"
        elif spec["bucket"] <= BUCKET:
            provisional = False
            exclusion = "bucket"
    reduced = spec["assessed"] - spec["gain"] - spec["lump"]
    basic_cents, uplift = basic(reduced, spec["year_end"], DUE_SECOND)
    august_tax = payable(spec["august"], spec["age"], spec["medical"])
    february_tax = payable(spec["february"], spec["age"], spec["medical"])
    august_calculated = due(percent(august_tax, 1, 2), spec["paye1"], spec["foreign1"], 0)
    august_used = august_calculated if spec["paid"] is None else spec["paid"]
    february_pay = due(february_tax, spec["paye2"], spec["foreign2"], august_used)
    top_income = spec["february"] if spec["actual"] is None else spec["actual"]
    top_tax = payable(top_income, spec["age"], spec["medical"])
    top_up = due(top_tax, spec["paye2"], spec["foreign2"], august_used + february_pay)
    paid = spec["paye2"] + august_used + february_pay
    penalty = None
    if spec["actual"] is not None:
        over = spec["actual"] > MILLION
        share = percent(spec["actual"], 80 if over else 90, 100)
        below_share = spec["february"] < share
        below_basic = spec["february"] < basic_cents
        if over:
            triggered = below_share
        else:
            triggered = below_share and below_basic
        if not triggered:
            penalty = 0
        else:
            if over:
                reference = normal_tax(share, spec["age"])
            else:
                reference = min(normal_tax(share, spec["age"]), normal_tax(basic_cents, spec["age"]))
            gap = reference - paid
            if gap < 0:
                gap = 0
            penalty = percent(gap, 20, 100)
    return {
        "provisional": provisional,
        "exclusion": exclusion,
        "februaryTaxCents": february_tax,
        "februaryPayCents": february_pay,
        "augustCalculatedCents": august_calculated,
        "augustUsedCents": august_used,
        "basicCents": basic_cents,
        "basicUplift": uplift,
        "topUpCents": top_up,
        "penaltyCents": penalty,
    }

def node_quote(spec):
    payload = {
        "age": spec["age"],
        "business": spec["business"],
        "bucketCents": spec["bucket"],
        "februaryCents": spec["february"],
        "augustCents": spec["august"],
        "medicalCents": spec["medical"],
        "foreignFirstCents": spec["foreign1"],
        "foreignYearCents": spec["foreign2"],
        "payeFirstCents": spec["paye1"],
        "payeYearCents": spec["paye2"],
        "augustPaidCents": spec["paid"],
        "assessedCents": spec["assessed"],
        "gainCents": spec["gain"],
        "lumpCents": spec["lump"],
        "assessedYearEnd": spec["year_end"],
        "actualCents": spec["actual"],
    }
    script = (
        "var a=require('./calc.js');"
        "process.stdout.write(JSON.stringify(a.quote(%s)));" % json.dumps(payload)
    )
    out = subprocess.check_output(["node", "-e", script], cwd=ROOT, text=True)
    data = json.loads(out)
    if not data["ok"]:
        raise SystemExit("node rejected %s" % data)
    penalty = None if data["penalty"] is None else data["penalty"]["cents"]
    return {
        "provisional": data["provisional"],
        "exclusion": data["exclusion"],
        "februaryTaxCents": data["februaryTaxCents"],
        "februaryPayCents": data["februaryPayCents"],
        "augustCalculatedCents": data["augustCalculatedCents"],
        "augustUsedCents": data["augustUsedCents"],
        "basicCents": data["basicCents"],
        "basicUplift": data["basicUplift"],
        "topUpCents": data["topUpCents"],
        "penaltyCents": penalty,
    }

def blank(**over):
    base = dict(
        age="under", business=True, bucket=0,
        february=40000000, august=40000000, medical=0,
        foreign1=0, foreign2=0, paye1=0, paye2=0, paid=None,
        assessed=36000000, gain=0, lump=0, year_end="2026-02-28", actual=None,
    )
    base.update(over)
    return base

CASES = [
    blank(),
    blank(age="65"),
    blank(age="75"),
    blank(year_end="2025-02-28"),
    blank(february=30000000, august=30000000, actual=50000000),
    blank(february=70000000, august=70000000, assessed=70000000, actual=120000000),
    blank(business=False, bucket=0, february=9900000),
    blank(business=False, bucket=3000000, february=20000000),
    blank(business=False, bucket=3000100, february=20000000),
    blank(paid=1000000),
    blank(medical=902400, paye1=1500000, paye2=3000000, foreign1=10000, foreign2=20000),
    blank(gain=5000000, lump=2000000, assessed=36000000, year_end="2024-02-29"),
]
for case in CASES:
    js = node_quote(case)
    py = py_quote(case)
    for key, value in py.items():
        if js[key] != value:
            raise SystemExit("mismatch %s js=%s py=%s case=%s" % (key, js[key], value, case))
if node_quote(blank())["februaryPayCents"] != 3370850:
    raise SystemExit("home payment drifted")

def free_port():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port

def wait_status(port):
    url = "http://127.0.0.1:%d/status" % port
    last = None
    for _ in range(50):
        try:
            with urllib.request.urlopen(url, timeout=1) as res:
                if res.status == 200:
                    return
        except Exception as exc:
            last = exc
        time.sleep(0.1)
    raise SystemExit("geckodriver did not start: %s" % last)

def request(method, url, payload=None, timeout=30):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=timeout) as res:
        raw = res.read().decode()
        return json.loads(raw) if raw else {}

port = free_port()
log = open(os.path.join(ROOT, ".geckodriver.log"), "w")
gecko = subprocess.Popen(
    [GECKO, "--host", "127.0.0.1", "--port", str(port)],
    stdout=log, stderr=log
)
try:
    wait_status(port)
    base = "http://127.0.0.1:%d" % port
    created = request("POST", base + "/session", {
        "capabilities": {
            "alwaysMatch": {
                "browserName": "firefox",
                "moz:firefoxOptions": {
                    "binary": FIREFOX,
                    "args": ["-headless"]
                }
            }
        }
    }, timeout=60)
    session = created["value"]["sessionId"]
    sid = base + "/session/" + session
    try:
        request("POST", sid + "/url", {"url": PAGE}, timeout=30)
        script = """
          var out = document.getElementById('out');
          var fields = Array.prototype.slice.call(document.querySelectorAll('input, select'));
          var visible = fields.filter(function (el) { return el.offsetParent !== null; });
          return {
            title: document.title,
            ok: out.dataset.ok || '',
            pay: out.dataset.pay || '',
            basic: out.dataset.basic || '',
            provisional: out.dataset.provisional || '',
            uplift: out.dataset.uplift || '',
            penalty: out.dataset.penalty || '',
            hero: (document.querySelector('.hero b') || {}).textContent || '',
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1 ? 'yes' : 'no',
            fs: visible.map(function (el) { return getComputedStyle(el).fontSize; }),
            ih: visible.map(function (el) { return String(Math.round(el.getBoundingClientRect().height)); }),
            pair: getComputedStyle(document.querySelector('.pair')).gridTemplateColumns
          };
        """
        for width in (320, 360, 390):
            request("POST", sid + "/window/rect", {"width": width, "height": 900, "x": 0, "y": 0})
            time.sleep(0.2)
            got = request("POST", sid + "/execute/sync", {"script": script, "args": []})["value"]
            if got["title"] != "Provisional tax":
                raise SystemExit("title %s" % got)
            if got["ok"] != "yes" or got["provisional"] != "yes" or got["uplift"] != "no":
                raise SystemExit("flags %s" % got)
            if int(got["pay"]) != 3370850 or int(got["basic"]) != 36000000:
                raise SystemExit("cents %s" % got)
            if got["penalty"] != "":
                raise SystemExit("penalty %s" % got["penalty"])
            if "R33 708,50" not in got["hero"] or "26 February 2027" not in got["hero"]:
                raise SystemExit("hero %s" % got["hero"])
            if got["overflow"] != "no":
                raise SystemExit("overflow at %s" % width)
            if any(size != "16px" for size in got["fs"]):
                raise SystemExit("font %s" % got["fs"])
            if any(int(h) < 44 for h in got["ih"]):
                raise SystemExit("height %s" % got["ih"])
            cols = [part for part in got["pair"].split(" ") if part and part != "0px"]
            if len(cols) != 2:
                raise SystemExit("pair columns %s" % got["pair"])

        older = request("POST", sid + "/execute/sync", {"script": """
          document.querySelector('#age button[data-value="65"]').click();
          var out = document.getElementById('out');
          return { ok: out.dataset.ok, pay: out.dataset.pay, hero: document.querySelector('.hero b').textContent };
        """, "args": []})["value"]
        if older["ok"] != "yes" or int(older["pay"]) != 2882600 or "R28 826,00" not in older["hero"]:
            raise SystemExit("age 65 %s" % older)

        clear = request("POST", sid + "/execute/sync", {"script": """
          document.querySelector('#age button[data-value="under"]').click();
          var field = document.getElementById('february');
          field.value = '';
          field.dispatchEvent(new Event('input', { bubbles: true }));
          return document.getElementById('out').dataset.ok + ' ' + document.querySelector('.err').textContent;
        """, "args": []})["value"]
        if not str(clear).startswith("no "):
            raise SystemExit("blank %s" % clear)

        excluded = request("POST", sid + "/execute/sync", {"script": """
          document.getElementById('february').value = '80000';
          document.getElementById('august').value = '80000';
          document.querySelector('#business button[data-value="no"]').click();
          var out = document.getElementById('out');
          return { ok: out.dataset.ok, provisional: out.dataset.provisional, hero: document.querySelector('.hero b').textContent };
        """, "args": []})["value"]
        if excluded["ok"] != "yes" or excluded["provisional"] != "no" or "No IRP6" not in excluded["hero"]:
            raise SystemExit("excluded %s" % excluded)
    finally:
        try:
            request("DELETE", sid)
        except Exception:
            pass
finally:
    gecko.terminate()
    try:
        gecko.wait(timeout=5)
    except subprocess.TimeoutExpired:
        gecko.kill()
    log.close()
    try:
        os.remove(os.path.join(ROOT, ".geckodriver.log"))
    except OSError:
        pass

print("page ok")
