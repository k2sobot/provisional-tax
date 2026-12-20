"use strict";

// 2027 year of assessment, 1 March 2026 to 28 February 2027. A person, not a company or a trust.
// Tax tables and rebates: SARS rates of tax for individuals, 25 February 2026.
// Who pays, the two periods, the voluntary third, and the R30 000 exclusion: SARS provisional tax page, read 20 December 2026.
// Arithmetic, basic amount, and paragraph 20 penalty: GEN-PT-01-G01, effective 16 October 2026.
// Money is cents. A half cent rounds away from zero.

var PRIMARY_CENTS = 1782000;
var SECONDARY_CENTS = 976500;
var TERTIARY_CENTS = 324900;
var THRESHOLD = { under: 9900000, "65": 15325000, "75": 17130000 };
var BUCKET_CENTS = 3000000;
var MILLION_CENTS = 100000000;
var MAX_CENTS = 5000000000;
var DUE = {
  first: { iso: "2026-08-31", label: "Monday 31 August 2026" },
  second: { iso: "2027-02-26", label: "Friday 26 February 2027" },
  third: { iso: "2027-09-30", label: "Thursday 30 September 2027" }
};

var BRACKETS = [
  { upto: 24510000, base: 0, from: 0, rate: 18 },
  { upto: 38310000, base: 4411800, from: 24510000, rate: 26 },
  { upto: 53020000, base: 7999800, from: 38310000, rate: 31 },
  { upto: 69580000, base: 12559900, from: 53020000, rate: 36 },
  { upto: 88700000, base: 18521500, from: 69580000, rate: 39 },
  { upto: 187860000, base: 25978300, from: 88700000, rate: 41 },
  { upto: null, base: 66633900, from: 187860000, rate: 45 }
];

function percent(cents, numer, denom) {
  if (cents <= 0 || numer === 0) return 0;
  return Number((BigInt(cents) * BigInt(numer) + BigInt(denom / 2)) / BigInt(denom));
}

function taxBeforeRebate(incomeCents) {
  var bracket = BRACKETS[BRACKETS.length - 1];
  for (var i = 0; i < BRACKETS.length; i++) {
    if (BRACKETS[i].upto !== null && incomeCents <= BRACKETS[i].upto) {
      bracket = BRACKETS[i];
      break;
    }
  }
  return bracket.base + percent(incomeCents - bracket.from, bracket.rate, 100);
}

function rebateCents(age) {
  var rebate = PRIMARY_CENTS;
  if (age === "65" || age === "75") rebate += SECONDARY_CENTS;
  if (age === "75") rebate += TERTIARY_CENTS;
  return rebate;
}

function normalTax(incomeCents, age) {
  var tax = taxBeforeRebate(incomeCents) - rebateCents(age);
  return tax > 0 ? tax : 0;
}

function formatRands(cents) {
  var neg = cents < 0;
  var abs = Math.abs(cents);
  var rands = Math.floor(abs / 100);
  var frac = abs % 100;
  var body = String(rands).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (neg ? "-" : "") + "R" + body + "," + String(frac).padStart(2, "0");
}

function pad(n) {
  return (n < 10 ? "0" : "") + n;
}

function addMonths(iso, months) {
  var parts = iso.split("-");
  var year = Number(parts[0]);
  var month = Number(parts[1]);
  var day = Number(parts[2]);
  var index = month - 1 + months;
  var nextYear = year + Math.floor(index / 12);
  var nextMonth = index % 12;
  if (nextMonth < 0) {
    nextMonth += 12;
    nextYear -= 1;
  }
  var dim = new Date(Date.UTC(nextYear, nextMonth + 1, 0)).getUTCDate();
  var nextDay = day < dim ? day : dim;
  return nextYear + "-" + pad(nextMonth + 1) + "-" + pad(nextDay);
}

function leap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function februaryYearEnd(iso) {
  if (!/^\d{4}-02-\d{2}$/.test(iso)) return false;
  var year = Number(iso.slice(0, 4));
  if (year < 1990 || year > 2026) return false;
  return iso === year + "-02-" + (leap(year) ? "29" : "28");
}

function invalid(reason) {
  return { ok: false, reason: reason };
}

function centsOk(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_CENTS;
}

function payable(incomeCents, age, medicalCents) {
  var tax = normalTax(incomeCents, age) - medicalCents;
  return tax > 0 ? tax : 0;
}

function due(taxCents, payeCents, foreignCents, alreadyCents) {
  var amount = taxCents - payeCents - foreignCents - alreadyCents;
  return amount > 0 ? amount : 0;
}

function basicAmount(reducedCents, yearEnd, estimateDate) {
  var line = addMonths(yearEnd, 18);
  var uplift = estimateDate > line;
  return {
    cents: uplift ? reducedCents + percent(reducedCents, 8, 100) : reducedCents,
    uplift: uplift,
    line: line
  };
}

function penaltyOn(actualCents, estimateCents, basicCents, age, paidCents) {
  var over = actualCents > MILLION_CENTS;
  var share = over ? percent(actualCents, 80, 100) : percent(actualCents, 90, 100);
  var belowShare = estimateCents < share;
  var belowBasic = estimateCents < basicCents;
  if (over ? !belowShare : !(belowShare && belowBasic)) {
    return { applies: false, cents: 0, shareCents: share, over: over };
  }
  var reference;
  if (over) {
    reference = normalTax(share, age);
  } else {
    var onShare = normalTax(share, age);
    var onBasic = normalTax(basicCents, age);
    reference = onShare < onBasic ? onShare : onBasic;
  }
  var gap = reference - paidCents;
  if (gap < 0) gap = 0;
  return { applies: gap > 0, cents: percent(gap, 20, 100), shareCents: share, over: over };
}

function quote(raw) {
  var age = raw.age;
  if (age !== "under" && age !== "65" && age !== "75") return invalid("Age has to be under 65, 65 to 74, or 75 or older.");
  if (raw.business !== true && raw.business !== false) return invalid("Say whether there is business or freelance income.");
  if (!raw.business && !centsOk(raw.bucketCents)) {
    return invalid("Taxable interest, foreign dividends, rent, and pay with no employees' tax has to be from zero to R50 million.");
  }
  if (!centsOk(raw.februaryCents)) return invalid("The February estimate has to be from zero to R50 million.");
  if (!centsOk(raw.augustCents)) return invalid("The August estimate has to be from zero to R50 million.");
  if (!centsOk(raw.medicalCents)) return invalid("Medical tax credits have to be from zero to R50 million.");
  if (!centsOk(raw.foreignFirstCents) || !centsOk(raw.foreignYearCents)) {
    return invalid("Foreign tax credits have to be from zero to R50 million.");
  }
  if (raw.foreignFirstCents > raw.foreignYearCents) {
    return invalid("The foreign tax credit for the first six months cannot be more than the credit for the year.");
  }
  if (!centsOk(raw.payeFirstCents) || !centsOk(raw.payeYearCents)) {
    return invalid("Employees' tax has to be from zero to R50 million.");
  }
  if (raw.payeFirstCents > raw.payeYearCents) {
    return invalid("Employees' tax for the first six months cannot be more than employees' tax for the year.");
  }
  if (raw.augustPaidCents !== null && !centsOk(raw.augustPaidCents)) {
    return invalid("The August amount you paid has to be from zero to R50 million.");
  }
  if (raw.actualCents !== null && !centsOk(raw.actualCents)) {
    return invalid("Actual taxable income has to be from zero to R50 million.");
  }
  if (!centsOk(raw.assessedCents) || !centsOk(raw.gainCents) || !centsOk(raw.lumpCents)) {
    return invalid("The assessment amounts have to be from zero to R50 million.");
  }
  if (raw.gainCents + raw.lumpCents > raw.assessedCents) {
    return invalid("The amounts left out of the assessment are more than the assessed income.");
  }
  if (!februaryYearEnd(raw.assessedYearEnd)) {
    return invalid("The assessed year has to end on the last day of February, from 1990 to 2026.");
  }

  var yearIncome = raw.actualCents === null ? raw.februaryCents : raw.actualCents;
  var provisional = true;
  var exclusion = "";
  if (!raw.business) {
    if (yearIncome <= THRESHOLD[age]) {
      provisional = false;
      exclusion = "threshold";
    } else if (raw.bucketCents <= BUCKET_CENTS) {
      provisional = false;
      exclusion = "bucket";
    }
  }

  var reduced = raw.assessedCents - raw.gainCents - raw.lumpCents;
  var basicFebruary = basicAmount(reduced, raw.assessedYearEnd, DUE.second.iso);
  var basicAugust = basicAmount(reduced, raw.assessedYearEnd, DUE.first.iso);
  var augustTax = payable(raw.augustCents, age, raw.medicalCents);
  var februaryTax = payable(raw.februaryCents, age, raw.medicalCents);
  var augustCalculated = due(percent(augustTax, 1, 2), raw.payeFirstCents, raw.foreignFirstCents, 0);
  var augustUsed = raw.augustPaidCents === null ? augustCalculated : raw.augustPaidCents;
  var februaryPay = due(februaryTax, raw.payeYearCents, raw.foreignYearCents, augustUsed);
  var topIncome = raw.actualCents === null ? raw.februaryCents : raw.actualCents;
  var topTax = payable(topIncome, age, raw.medicalCents);
  var topUp = due(topTax, raw.payeYearCents, raw.foreignYearCents, augustUsed + februaryPay);
  var paid = raw.payeYearCents + augustUsed + februaryPay;
  var penalty = raw.actualCents === null ? null : penaltyOn(raw.actualCents, raw.februaryCents, basicFebruary.cents, age, paid);

  return {
    ok: true,
    provisional: provisional,
    exclusion: exclusion,
    rebateCents: rebateCents(age),
    februaryTaxCents: februaryTax,
    augustTaxCents: augustTax,
    augustCalculatedCents: augustCalculated,
    augustUsedCents: augustUsed,
    februaryPayCents: februaryPay,
    basicCents: basicFebruary.cents,
    basicUplift: basicFebruary.uplift,
    basicAugustCents: basicAugust.cents,
    basicAugustUplift: basicAugust.uplift,
    basicLine: basicFebruary.line,
    reducedCents: reduced,
    shortCents: raw.februaryCents < basicFebruary.cents ? basicFebruary.cents - raw.februaryCents : 0,
    topUpCents: topUp,
    topUsesActual: raw.actualCents !== null,
    penalty: penalty,
    dueFirst: DUE.first.label,
    dueSecond: DUE.second.label,
    dueThird: DUE.third.label
  };
}

var api = {
  PRIMARY_CENTS: PRIMARY_CENTS,
  SECONDARY_CENTS: SECONDARY_CENTS,
  TERTIARY_CENTS: TERTIARY_CENTS,
  THRESHOLD: THRESHOLD,
  BUCKET_CENTS: BUCKET_CENTS,
  MILLION_CENTS: MILLION_CENTS,
  DUE: DUE,
  percent: percent,
  taxBeforeRebate: taxBeforeRebate,
  normalTax: normalTax,
  rebateCents: rebateCents,
  addMonths: addMonths,
  februaryYearEnd: februaryYearEnd,
  basicAmount: basicAmount,
  quote: quote,
  formatRands: formatRands
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.Provisional = api;
