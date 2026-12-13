// ── Cycle Tide — forward cycle projection ───────────────────────────────────
// IMPORTANT: this is a SCHEDULE-BASED PROJECTION, not a model output.
//
// It does not predict price and it is not derived from the live signals. It
// answers a narrower question: "if the next cycle rhymes with the last three
// in TIMING, roughly when would the accumulation and distribution windows
// fall?" Everything here is anchored to the halving schedule plus the
// historical average offsets from halving → top → bottom.
//
// Past cycles (days from halving to cycle top, and top to cycle bottom):
//   2012 halving → 2013-11 top: 366d  → 2015-01 bottom: 411d
//   2016 halving → 2017-12 top: 526d  → 2018-12 bottom: 363d
//   2020 halving → 2021-11 top: 548d  → 2022-11 bottom: 376d
//   2024 halving → top and low read from the price data, see openCycle()
//
// The spread on "days to top" is wide (366–548) and has been drifting later
// each cycle, so the projection carries an explicit uncertainty band rather
// than pretending to a single date.
//
// THE CURRENT CYCLE'S LOW IS NOT TYPED IN. From 2026-09 to 2026-12 this file
// hardcoded $57,800 on 2026-07-01 as the confirmed bottom: +50% off it, back
// above the 200-day average, never revisited. On 2026-12-05 price traded at
// $40,833 and the chart was still calling July "observed, not projected".
// A low is only a bottom in hindsight, so it is now read from the daily
// series on every load — the lowest intraday low since the cycle's high —
// and shown as "lowest so far", never as confirmed. It leaves the open cycle
// and becomes a CYCLE_HISTORY bottom only when someone moves it there after
// the next cycle is under way.

// Closed cycles only: every date here is in hindsight and will not move.
const CYCLE_HISTORY = [
    { halving: '2012-11-28', top: '2013-11-29', bottom: '2015-01-14' },
    { halving: '2016-07-09', top: '2017-12-17', bottom: '2018-12-15' },
    { halving: '2020-05-11', top: '2021-11-10', bottom: '2022-11-21' },
];

// The cycle still running. Its top and low come from the data (openCycle).
const OPEN_CYCLE_HALVING = '2024-04-19';

const NEXT_HALVING = new Date('2028-04-18').getTime();
const DAY = 86400000;

// The open cycle's high, and its lowest point after that high as it stood on
// asOfTs — so a past date in the browser sees the low as it was known then,
// not the one that came later. The high is the cycle's top as known today
// (the highest intraday high since the last confirmed bottom, the definition
// the drawdown signal uses), the same way the closed cycles' tops are dates
// known in hindsight; the clock only marks it on dates after it happened.
// Returns null before the data loads.
function openCycle(asOfTs = Infinity) {
    const daily = typeof SERIES !== 'undefined' ? SERIES?.daily : null;
    if (!daily?.length) return null;
    const from = Date.parse(CYCLE_HISTORY[CYCLE_HISTORY.length - 1].bottom + 'T00:00:00Z');

    let high = null;
    for (const d of daily) {
        if (d.ts < from) continue;
        const h = d.high ?? d.close;
        if (!high || h > high.usd) high = { ts: d.ts, usd: h };
    }
    if (!high) return null;

    let low = null;
    for (const d of daily) {
        if (d.ts <= high.ts || d.ts > asOfTs) continue;
        const l = d.low ?? d.close;
        if (!low || l < low.usd) low = { ts: d.ts, usd: l };
    }
    const last = daily.filter(d => d.ts <= asOfTs).pop();
    return {
        halving: Date.parse(OPEN_CYCLE_HALVING + 'T00:00:00Z'),
        high,
        low,                                    // lowest so far — not confirmed
        lastClose: last ? last.close : null,
        lastTs: last ? last.ts : null,
    };
}

// Every cycle with its dates as timestamps: the closed ones from the table,
// the open one from the data. Callers that need hindsight-free reads pass
// asOfTs; the open cycle's low is then the low as of that date.
function allCycles(asOfTs = Infinity) {
    const p = s => Date.parse(s + 'T00:00:00Z');
    const closed = CYCLE_HISTORY.map(c => ({
        halving: p(c.halving), top: p(c.top), bottom: p(c.bottom), lowSoFar: false,
    }));
    const o = openCycle(asOfTs);
    const open = {
        halving: p(OPEN_CYCLE_HALVING),
        top: o?.high?.ts ?? null,
        bottom: o?.low?.ts ?? null,
        lowSoFar: true,
    };
    return closed.concat([open]);
}

function cycleOffsets() {
    const toTop = [], topToBottom = [];
    // Halving→top uses every cycle with a top, the open one included: its high
    // is the cycle's top unless price exceeds it before the next halving, in
    // which case this moves with it. Top→bottom uses closed cycles only — an
    // unconfirmed low would only drag the average toward wherever price
    // happens to be today.
    for (const c of allCycles()) {
        if (c.top === null) continue;
        toTop.push(Math.round((c.top - c.halving) / DAY));
        if (!c.lowSoFar) topToBottom.push(Math.round((c.bottom - c.top) / DAY));
    }
    return { toTop, topToBottom };
}

function mean(a) { return a.reduce((s, v) => s + v, 0) / a.length; }
function stdev(a) {
    const m = mean(a);
    return Math.sqrt(mean(a.map(v => (v - m) ** 2)));
}

// Projected key dates, plus the open cycle's high and lowest-so-far as read
// from the data. The low is reported, never projected: the path below starts
// from today's price and does not assume the low is in or still ahead.
function projectCycleDates() {
    const { toTop, topToBottom } = cycleOffsets();

    const btMean = mean(topToBottom), btSd = Math.max(stdev(topToBottom), 20);
    const ttMean = mean(toTop), ttSd = Math.max(stdev(toTop), 30);

    const nextTopTs = NEXT_HALVING + ttMean * DAY;
    const nextBottomTs = nextTopTs + btMean * DAY;

    // The recovery high between a confirmed bottom and the next halving has no
    // clean historical analogue to project from — in 2019 it ran +340% off the
    // bottom then gave most of it back, in 2023-24 it ran straight into the
    // halving. So we mark the halving itself and let the next top carry the
    // uncertainty, rather than inventing an interim peak.
    const o = openCycle();
    return {
        cycleLow:      o?.low ? { ts: o.low.ts, usd: o.low.usd, soFar: true } : null,
        cycleHigh:     o?.high ? { ts: o.high.ts, usd: o.high.usd } : null,
        lastPrice:     o?.lastClose ?? null,
        lastTs:        o?.lastTs ?? null,
        openHalving:   o?.halving ?? null,
        nextHalving:   { ts: NEXT_HALVING },
        nextTop:       { ts: nextTopTs, loTs: nextTopTs - ttSd * DAY, hiTs: nextTopTs + ttSd * DAY },
        nextBottom:    { ts: nextBottomTs },
        stats: { toTop, topToBottom, ttMean, ttSd, btMean, btSd },
    };
}

// A projected *score* path (not price): the cycle score has historically run
// high near bottoms and low near tops, so we shape a curve through the
// projected turning points. Scores are clamped to plausible historical
// extremes rather than 0/100 — the composite rarely pins at either end.
function projectScoreSeries(lastRealTs, lastRealScore) {
    const d = projectCycleDates();
    // What the seven-signal model actually read at past turning points:
    // lows 95 / 91 / 95 (2018, 2020, 2022), tops 19 / 26 / 17. The two halvings it
    // covers read 73 (2020) and 27 (2024, when ETF inflows had price near its
    // high on halving day), so the halving anchor is their midpoint and the
    // least certain of the three. (Until 2026-12 the bottom anchor also
    // averaged in 86, the reading at the July 2026 low that later broke.)
    const SCORE_AT_BOTTOM = 94;
    const SCORE_AT_TOP     = 21;
    const SCORE_AT_HALVING = 50;

    // The path runs from today toward the 2028 halving and the top after it.
    // It draws no further decline: whether this cycle's low is in is not
    // something the schedule can say, and the notes under the chart state the
    // lowest point so far instead.
    const anchors = [
        { ts: lastRealTs,          score: lastRealScore },
        { ts: d.nextHalving.ts,    score: SCORE_AT_HALVING, label: 'Halving 2028' },
        { ts: d.nextTop.ts,        score: SCORE_AT_TOP,    label: 'Projected cycle top' },
        { ts: d.nextBottom.ts,     score: SCORE_AT_BOTTOM, label: 'Projected next bottom' },
    ].filter(a => a.ts >= lastRealTs);

    // Smooth weekly interpolation (cosine easing) between anchors.
    const pts = [];
    for (let i = 0; i < anchors.length - 1; i++) {
        const a = anchors[i], b = anchors[i + 1];
        const span = b.ts - a.ts;
        if (span <= 0) continue;
        for (let t = a.ts; t < b.ts; t += 7 * DAY) {
            const p = (t - a.ts) / span;
            const eased = (1 - Math.cos(p * Math.PI)) / 2;
            pts.push({ ts: t, value: a.score + (b.score - a.score) * eased });
        }
    }
    const lastAnchor = anchors[anchors.length - 1];
    if (lastAnchor) pts.push({ ts: lastAnchor.ts, value: lastAnchor.score });

    return { points: pts, dates: d, anchors: anchors.slice(1) };
}

// ── Price projection ────────────────────────────────────────────────────────
// READ THIS BEFORE TRUSTING THE LINE.
//
// Cycle *timing* has rhymed well enough to project. Cycle *magnitude* has
// not: each cycle's gain has been a fraction of the last.
//
//   2012→2013 top:  +57,400%
//   2016→2017 top:  +13,133%   (~23% of prior cycle's multiple)
//   2020→2021 top:   +2,126%   (~16%)
//   2024→2025 top:     +712%   (~33%)
//
// Extrapolating that decay is guesswork with a sample of three. So this
// returns a wide BAND, not a point estimate, and the defaults match the
// assumptions already used in the sibling BTC Strategy project so the two
// tools don't quietly disagree.
//
// These are ASSUMPTIONS YOU SET, not model outputs. Change them freely.
//
// The current cycle's low is not an assumption either way: it is read from the
// data as the lowest point so far (openCycle) and is not projected. Only the
// forward top is a guess.
const PRICE_ASSUMPTIONS = {
    nextTopUSD:   250000,  // projected 2029 cycle top (mid)
    nextTopLoUSD: 150000,  // magnitude decay is the dominant uncertainty here
    nextTopHiUSD: 400000,
};

function priceAssumptions() {
    // Allow live override from the UI input, falling back to the default.
    const el = document.getElementById('assumeTop');
    const v = el ? parseFloat(el.value) : NaN;
    const nextTopUSD = isNaN(v) ? PRICE_ASSUMPTIONS.nextTopUSD : v;

    // The band scales with the mid so the ratio of uncertainty is preserved
    // when the user overrides it (otherwise the mid can end up sitting on or
    // outside its own band).
    const tScale = nextTopUSD / PRICE_ASSUMPTIONS.nextTopUSD;

    return {
        // This cycle's lowest point so far, for scenarios that ask "what if
        // price goes back there" (js/asset_projection.js). Null before load.
        lowSoFarUSD:   openCycle()?.low?.usd ?? null,
        nextTopUSD,
        nextTopLoUSD:  PRICE_ASSUMPTIONS.nextTopLoUSD * tScale,
        nextTopHiUSD:  PRICE_ASSUMPTIONS.nextTopHiUSD * tScale,
    };
}

// Geometric (log-space) interpolation — price moves multiplicatively, so a
// straight line in log space is the honest shape between two price anchors.
function logLerp(a, b, t) {
    return Math.exp(Math.log(a) + t * (Math.log(b) - Math.log(a)));
}

function projectPriceSeries(lastRealTs, lastRealPrice) {
    const d = projectCycleDates();
    const A = priceAssumptions();

    // The band is already scaled to the (possibly overridden) mid.
    const tLo = A.nextTopLoUSD, tHi = A.nextTopHiUSD;

    // Halving-year price is modelled as a fraction of the following top,
    // matching the shape used in the BTC Strategy project (~0.42x).
    const halvingMid = A.nextTopUSD * 0.42;

    // No bottom anchor: the path runs from today's price to the 2028 halving
    // and assumes nothing about whether this cycle's low is in.
    const anchors = [
        { ts: lastRealTs,         mid: lastRealPrice, lo: lastRealPrice, hi: lastRealPrice },
        { ts: d.nextHalving.ts,   mid: halvingMid,    lo: halvingMid * 0.7, hi: halvingMid * 1.4 },
        { ts: d.nextTop.ts,       mid: A.nextTopUSD,  lo: tLo,           hi: tHi },
        // Post-top decline: past bears drew down 77–87% from the top.
        { ts: d.nextBottom.ts,    mid: A.nextTopUSD * 0.22,
                                  lo:  tLo * 0.13,    hi: tHi * 0.30 },
    ].filter(a => a.ts >= lastRealTs);

    const pts = [];
    for (let i = 0; i < anchors.length - 1; i++) {
        const a = anchors[i], b = anchors[i + 1];
        const span = b.ts - a.ts;
        if (span <= 0) continue;
        for (let t = a.ts; t < b.ts; t += 7 * DAY) {
            const p = (t - a.ts) / span;
            const eased = (1 - Math.cos(p * Math.PI)) / 2;
            pts.push({
                ts: t,
                mid: logLerp(a.mid, b.mid, eased),
                lo:  logLerp(a.lo,  b.lo,  eased),
                hi:  logLerp(a.hi,  b.hi,  eased),
            });
        }
    }
    const la = anchors[anchors.length - 1];
    if (la) pts.push({ ts: la.ts, mid: la.mid, lo: la.lo, hi: la.hi });

    return { points: pts, dates: d, assumptions: A, anchors: anchors.slice(1) };
}
