/* Tests the parts of app.js that lessons.json drives: the verse scheduler and
 * the foundation-prayer card. Both read the catalog, and both were dead config
 * once — present in the file, never read by the code.
 *
 *     node tools/test_app.js            # tests app.js
 *     node tools/test_app.js other.js   # tests a given copy of it
 *
 * app.js is browser code with no module system, so this loads the file itself
 * (minus its start-up block) behind stub globals and exercises the real
 * functions. Testing a copy of the logic would prove nothing.
 */

'use strict';
const fs = require('fs');
const path = require('path');

const target = process.argv[2] || path.join(__dirname, '..', 'app.js');
const src = fs.readFileSync(target, 'utf8');
const body = src.slice(0, src.indexOf('/* ============================== go ===')) +
  '\nreturn { recordVerse, state, reviewIntervals, prettyDate, today, addDays,' +
  ' DEFAULT_INTERVALS, foundationPrayerCard, renderHome,' +
  ' setCatalog: c => { catalog = c; } };';

const noop = () => {};
// Elements are remembered by id so a render's output can be read back.
const els = {};
const makeEl = () => ({
  innerHTML: '', textContent: '', value: '', checked: false,
  classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
  querySelectorAll: () => [], querySelector: () => null,
  addEventListener: noop, removeAttribute: noop, setAttribute: noop,
  focus: noop, click: noop, appendChild: noop,
});
const stub = {
  document: { getElementById: id => (els[id] = els[id] || makeEl()), addEventListener: noop, body: { classList: { toggle: noop } }, createElement: makeEl },
  window: { addEventListener: noop, matchMedia: () => ({ matches: false }) },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  speechSynthesis: { getVoices: () => [], addEventListener: noop, cancel: noop },
  navigator: { wakeLock: null },
  Audio: function () { return { addEventListener: noop, load: noop, pause: noop }; },
  fetch: () => Promise.reject(new Error('no network in tests')),
};
const app = new Function(...Object.keys(stub), body)(...Object.values(stub));

let failures = 0;
function check(label, got, want) {
  const ok = String(got) === String(want);
  if (!ok) failures++;
  // console.log has no printf padding, so pad the label itself.
  console.log((ok ? 'ok   ' : 'FAIL ') + label.padEnd(54) +
    (ok ? '' : 'got ' + got + ', wanted ' + want));
}

const T = app.today();
const plus = n => app.addDays(T, n);
const verse = { ref: 'James 1:19', text: 'Wherefore, my beloved brethren...', translation: 'KJV' };

function fresh() { for (const k of Object.keys(app.state.verses)) delete app.state.verses[k]; }
function entry() { return app.state.verses[verse.ref]; }

// The catalog owns the schedule.
app.setCatalog({ reviewScheduleDays: [0, 1, 3, 7, 14, 30, 60] });
check('catalog schedule is used', app.reviewIntervals().join(','), '0,1,3,7,14,30,60');

// A verse met for the first time must use the FIRST interval, not the second.
// This is the regression: advancing the step before scheduling sent a new
// verse straight to the second interval, so the first was never used.
fresh();
app.recordVerse(verse, true);
check('new verse schedules at the first interval', entry().nextReview, plus(0));
check('new verse is same-session (the plan asks for it)', entry().nextReview, T);
check('new verse status', entry().status, 'learning');

// Then it walks the rest of the schedule, one step per correct answer.
const walk = [1, 3, 7, 14, 30, 60, 60 /* capped at the last step */];
walk.forEach((days, i) => {
  app.recordVerse(verse, true);
  check('success ' + (i + 1) + ' schedules +' + days + 'd', entry().nextReview, plus(days));
});
check('step caps at the end of the schedule', entry().step, 6);
check('late steps are mastered', entry().status, 'mastered');

// "Needs work" moves it back a step, so it returns sooner.
app.recordVerse(verse, false);
check('a miss drops one step', entry().step, 5);
check('a miss reschedules sooner', entry().nextReview, plus(30));

// A miss on a brand-new verse keeps it at the start rather than going negative.
fresh();
app.recordVerse(verse, false);
check('missed new verse stays at step 0', entry().step, 0);
check('missed new verse comes back same session', entry().nextReview, T);

// A different schedule in the catalog changes the behaviour with no code edit.
app.setCatalog({ reviewScheduleDays: [2, 5] });
fresh();
app.recordVerse(verse, true);
check('a two-step catalog schedule is honoured', entry().nextReview, plus(2));
app.recordVerse(verse, true);
check('and advances within it', entry().nextReview, plus(5));

// Anything unusable falls back instead of producing NaN dates.
const bad = [null, undefined, [], 'soon', [1, 'x'], [-3, 5], {}, [NaN]];
bad.forEach((days, i) => {
  app.setCatalog({ reviewScheduleDays: days });
  check('bad schedule ' + (i + 1) + ' falls back', app.reviewIntervals().join(','),
    app.DEFAULT_INTERVALS.join(','));
});
app.setCatalog(null);
check('no catalog at all falls back', app.reviewIntervals().join(','), app.DEFAULT_INTERVALS.join(','));

// Near dates read as words, so the same-session step is not shown as a date.
check('prettyDate today', app.prettyDate(T), 'today');
check('prettyDate tomorrow', app.prettyDate(plus(1)), 'tomorrow');
check('prettyDate later keeps a date', /\d/.test(app.prettyDate(plus(9))), 'true');

// The foundation prayer is read from the catalog and rendered in the Prayer
// tab. Earlier versions must stay reachable: the master plan requires that
// wording a listener already learned is never silently replaced.
app.setCatalog({
  prayerVersion: 'v2',
  foundationPrayer: { version: 'v2', lines: ['Line one.', 'Line two.', "In Jesus' name, amen."] },
  foundationPrayerHistory: [{ version: 'v1', lines: ['Line one.', "In Jesus' name, amen."] }],
});
const card = app.foundationPrayerCard();
check('prayer card shows the current version', /v2/.test(card), 'true');
check('prayer card shows every line', (card.match(/<div>Line one\.<\/div>/g) || []).length, 2);
check('prayer card keeps earlier wording', /Earlier wording: v1/.test(card), 'true');
check('prayer card escapes its text', /&#39;/.test(card), 'true');

app.setCatalog({ foundationPrayer: { version: 'v2', lines: ['Only line.'] } });
check('no history section when there is none',
  /Earlier wording/.test(app.foundationPrayerCard()), 'false');

[null, {}, { foundationPrayer: {} }, { foundationPrayer: { lines: [] } },
 { foundationPrayer: { lines: 'oops' } }].forEach((c, i) => {
  app.setCatalog(c);
  check('empty prayer card for bad catalog ' + (i + 1), app.foundationPrayerCard(), '');
});

// The real catalog must actually render. A malformed lessons.json would not
// fail any of the checks above but would leave the app blank, which is the one
// failure mode that cannot be seen from the command line.
const catalogFile = JSON.parse(fs.readFileSync(
  path.join(path.dirname(target), 'lessons.json'), 'utf8'));
app.setCatalog(catalogFile);
app.renderHome();
const home = els.view.innerHTML;
check('home view renders something', home.length > 500, 'true');
// Titles are HTML-escaped on the way out, so compare against the escaped form.
// "The Lord's Prayer" renders as "The Lord&#39;s Prayer" — checking for the raw
// apostrophe would report a missing lesson that is in fact correctly escaped.
const escaped = s => String(s).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const listed = catalogFile.lessons.filter(l => home.includes(escaped(l.title))).length;
check('every lesson title is on the home view', listed, catalogFile.lessons.length);
check('an apostrophe in a title is escaped', home.includes('Lord&#39;s Prayer'), 'true');
check('passages render too', home.includes(catalogFile.lessons[0].passage), 'true');
check('home view escapes titles', !/<script/i.test(home), 'true');

console.log('\n' + (failures ? failures + ' checks FAILED.' : 'all checks passed.'));
process.exit(failures ? 1 : 0);
