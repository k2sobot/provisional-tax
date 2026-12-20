"use strict";

var assert = require("assert");
var fs = require("fs");
var api = require("./calc.js");

assert.ok(fs.readFileSync(__dirname + "/calc.js", "utf8").indexOf("window.Provisional = api") !== -1);

assert.strictEqual(api.taxBeforeRebate(24510000), 4411800);
assert.strictEqual(api.taxBeforeRebate(24510100), 4411800 + 26);
assert.strictEqual(api.taxBeforeRebate(187860000), 66633900);
assert.strictEqual(api.taxBeforeRebate(187860100), 66633900 + 45);
assert.strictEqual(api.normalTax(9900000, "under"), 0);
assert.strictEqual(api.normalTax(9900100, "under"), 18);
assert.strictEqual(api.normalTax(15325000, "65"), 0);
assert.strictEqual(api.normalTax(15325100, "65"), 18);
assert.strictEqual(api.normalTax(17130000, "75"), 0);
assert.strictEqual(api.percent(7, 8, 100), 1);
assert.strictEqual(api.percent(6, 8, 100), 0);
assert.strictEqual(api.addMonths("2025-02-28", 18), "2026-08-28");
assert.strictEqual(api.addMonths("2026-02-28", 18), "2027-08-28");
assert.strictEqual(api.addMonths("2024-02-29", 18), "2025-08-29");
assert.strictEqual(api.basicAmount(19500000, "2013-02-28", "2016-08-31").cents, 19500000 + 1560000);

function spec(over) {
  return {
    age: "under",
    business: true,
    bucketCents: 0,
    februaryCents: 40000000,
    augustCents: 40000000,
    medicalCents: 0,
    foreignFirstCents: 0,
    foreignYearCents: 0,
    payeFirstCents: 0,
    payeYearCents: 0,
    augustPaidCents: null,
    assessedCents: 36000000,
    gainCents: 0,
    lumpCents: 0,
    assessedYearEnd: "2026-02-28",
    actualCents: null,
    ...over
  };
}

var home = api.quote(spec());
assert.strictEqual(home.ok, true);
assert.strictEqual(home.provisional, true);
assert.strictEqual(home.februaryTaxCents, 6741700);
assert.strictEqual(home.februaryPayCents, 3370850);
assert.strictEqual(home.augustCalculatedCents, 3370850);
assert.strictEqual(home.basicCents, 36000000);
assert.strictEqual(home.basicUplift, false);
assert.strictEqual(home.topUpCents, 0);
assert.strictEqual(home.penalty, null);
assert.strictEqual(api.formatRands(home.februaryPayCents), "R33 708,50");

var older = api.quote(spec({ age: "65" }));
assert.strictEqual(older.februaryTaxCents, 5765200);
assert.strictEqual(older.februaryPayCents, 2882600);
var oldest = api.quote(spec({ age: "75" }));
assert.strictEqual(oldest.februaryPayCents, 2720150);

var uplift = api.quote(spec({ assessedYearEnd: "2025-02-28" }));
assert.strictEqual(uplift.basicCents, 38880000);
assert.strictEqual(uplift.basicUplift, true);
assert.strictEqual(uplift.basicAugustUplift, true);
assert.strictEqual(uplift.shortCents, 0);

var edge = api.basicAmount(100, "2025-02-28", "2026-08-28");
assert.strictEqual(edge.uplift, false);
assert.strictEqual(api.basicAmount(100, "2025-02-28", "2026-08-29").uplift, true);

var split = api.quote(spec({
  februaryCents: 40000000,
  augustCents: 30000000,
  payeFirstCents: 1500000,
  payeYearCents: 3000000,
  foreignFirstCents: 100000,
  foreignYearCents: 200000,
  medicalCents: 902400
}));
assert.strictEqual(split.augustTaxCents, 3154800);
assert.strictEqual(split.augustCalculatedCents, 0);
assert.strictEqual(split.februaryTaxCents, 5839300);
assert.strictEqual(split.februaryPayCents, 2639300);

var paid = api.quote(spec({ augustPaidCents: 1000000 }));
assert.strictEqual(paid.februaryPayCents, 6741700 - 1000000);
assert.strictEqual(paid.augustUsedCents, 1000000);

var none = api.quote(spec({ februaryCents: 8000000, augustCents: 8000000 }));
assert.strictEqual(none.provisional, true);
assert.strictEqual(none.februaryPayCents, 0);
assert.strictEqual(none.augustCalculatedCents, 0);

var underThreshold = api.quote(spec({ business: false, bucketCents: 5000000, februaryCents: 9900000 }));
assert.strictEqual(underThreshold.provisional, false);
assert.strictEqual(underThreshold.exclusion, "threshold");
var underBucket = api.quote(spec({ business: false, bucketCents: 3000000, februaryCents: 20000000 }));
assert.strictEqual(underBucket.provisional, false);
assert.strictEqual(underBucket.exclusion, "bucket");
var must = api.quote(spec({ business: false, bucketCents: 3000100, februaryCents: 20000000 }));
assert.strictEqual(must.provisional, true);

var penalty = api.quote(spec({
  februaryCents: 30000000,
  augustCents: 30000000,
  assessedCents: 36000000,
  actualCents: 50000000
}));
assert.strictEqual(penalty.penalty.applies, true);
assert.strictEqual(penalty.penalty.cents, 312000);
assert.strictEqual(penalty.penalty.over, false);

var sheltered = api.quote(spec({
  februaryCents: 36000000,
  augustCents: 36000000,
  assessedCents: 36000000,
  actualCents: 50000000
}));
assert.strictEqual(sheltered.penalty.applies, false);
assert.strictEqual(sheltered.penalty.cents, 0);

var ninety = api.quote(spec({
  februaryCents: 45000000,
  augustCents: 45000000,
  assessedCents: 60000000,
  actualCents: 50000000
}));
assert.strictEqual(ninety.penalty.applies, false);

var high = api.quote(spec({
  februaryCents: 70000000,
  augustCents: 70000000,
  assessedCents: 70000000,
  actualCents: 120000000
}));
assert.strictEqual(high.penalty.applies, true);
assert.strictEqual(high.penalty.over, true);
assert.strictEqual(high.penalty.cents, 2057200);

var onMillion = api.quote(spec({
  februaryCents: 85000000,
  augustCents: 85000000,
  assessedCents: 90000000,
  actualCents: 100000000
}));
assert.strictEqual(onMillion.penalty.applies, true);
assert.strictEqual(onMillion.penalty.over, false);

var justOver = api.quote(spec({
  februaryCents: 85000000,
  augustCents: 85000000,
  assessedCents: 90000000,
  actualCents: 100000100
}));
assert.strictEqual(justOver.penalty.applies, false);
assert.strictEqual(justOver.penalty.over, true);

var covered = api.quote(spec({
  februaryCents: 96000000,
  augustCents: 96000000,
  actualCents: 120000000
}));
assert.strictEqual(covered.penalty.applies, false);

assert.strictEqual(api.quote(spec({ payeFirstCents: 100, payeYearCents: 50 })).ok, false);
assert.strictEqual(api.quote(spec({ foreignFirstCents: 100, foreignYearCents: 50 })).ok, false);
assert.strictEqual(api.quote(spec({ gainCents: 10, lumpCents: 10, assessedCents: 15 })).ok, false);
assert.strictEqual(api.quote(spec({ assessedYearEnd: "2026-02-27" })).ok, false);
assert.strictEqual(api.quote(spec({ business: false, bucketCents: null })).ok, false);
assert.strictEqual(api.quote(spec({ actualCents: -1 })).ok, false);

var medicalWipe = api.quote(spec({ medicalCents: 5000000001 }));
assert.strictEqual(medicalWipe.ok, false);
var medicalZero = api.quote(spec({ medicalCents: 6741700 }));
assert.strictEqual(medicalZero.februaryPayCents, 0);

console.log("ok");
