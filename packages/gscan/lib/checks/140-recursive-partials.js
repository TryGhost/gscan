const _ = require('lodash');
const spec = require('../specs');
const {versions, normalizePath} = require('../utils');
const ASTLinter = require('../ast-linter');
const {asyncQueryHelpers} = require('../ast-linter/helpers');

// Cycles where a hop sits inside a helper that queries fresh data ({{#get}}, {{#collection}})
const queryRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-GET';
// Cycles through any other async block helper ({{#prev_post}}, {{#next_post}}, ...).
// Both are errors: express-hbs caps async nesting depth (default 32), so either
// cycle fails the render. Neither is fatal because a cycle can still be guarded
// by data that changes per level, which static analysis can't rule out.
const asyncRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-ASYNC-HELPER';

const linterRules = {
    'mark-declared-inline-partials': require('../ast-linter/rules/mark-declared-inline-partials'),
    'mark-used-partials': require('../ast-linter/rules/mark-used-partials')
};

function isQueryHelper(helperName) {
    return asyncQueryHelpers.includes(helperName);
}

function hopKey(source, target) {
    return `${source}\0${target}`;
}

/**
 * Collects every statically resolvable `{{> partial}}` include in the theme.
 * Dynamic partial names (`{{> (concat ...)}}`) are never recorded by
 * mark-used-partials, and includes that resolve to an inline partial declared
 * in the same file or to a missing partial file are skipped.
 */
function getPartialIncludes(theme) {
    const partialFiles = new Set(theme.files.map(file => normalizePath(file.normalizedFile || file.file)));
    const includes = [];

    theme.files.forEach((themeFile) => {
        if (themeFile.ext !== '.hbs' || !themeFile.parsed || themeFile.parsed.error) {
            return;
        }

        const linter = new ASTLinter({
            partials: theme.partials,
            helpers: [],
            inlinePartials: [],
            customThemeSettings: {}
        });

        linter.verify({
            parsed: themeFile.parsed,
            rules: linterRules,
            source: themeFile.content,
            moduleId: themeFile.file
        });

        const inlinePartials = new Set(linter.inlinePartials.map(partial => partial.node));
        const source = normalizePath(themeFile.normalizedFile || themeFile.file);

        linter.partials.forEach((partial) => {
            const target = `partials/${partial.normalizedName}.hbs`;

            if (inlinePartials.has(partial.node) || !partialFiles.has(target)) {
                return;
            }

            includes.push({
                source,
                target,
                asyncHelpers: partial.asyncHelpers || [],
                line: partial.loc && partial.loc.start.line,
                column: partial.loc && partial.loc.start.column
            });
        });
    });

    return includes;
}

// Shortest chain of includes from `start` back to `goal`, as a list of files
function findPath(adjacency, start, goal) {
    if (start === goal) {
        return [start];
    }

    const previous = new Map([[start, null]]);
    const queue = [start];

    while (queue.length) {
        const current = queue.shift();

        for (const next of adjacency.get(current) || []) {
            if (previous.has(next)) {
                continue;
            }

            previous.set(next, current);

            if (next === goal) {
                const path = [goal];
                let step = current;
                while (step !== null) {
                    path.unshift(step);
                    step = previous.get(step);
                }
                return path;
            }

            queue.push(next);
        }
    }

    return null;
}

// Rotation-independent key so A → B → A and B → A → B are reported once
function getCycleKey(files) {
    const start = files.indexOf([...files].sort()[0]);
    return files.slice(start).concat(files.slice(0, start)).join('\0');
}

/**
 * Finds include cycles that pass through at least one async block helper.
 * Cycles with no async helper are left alone: they are either legitimate
 * recursion over shrinking data (e.g. nested navigation) or overflow the
 * stack immediately instead of hanging.
 */
function findAsyncPartialCycles(includes) {
    const adjacency = new Map();
    const hopHelpers = new Map();

    includes.forEach((include) => {
        if (!adjacency.has(include.source)) {
            adjacency.set(include.source, new Set());
        }
        adjacency.get(include.source).add(include.target);

        const key = hopKey(include.source, include.target);
        hopHelpers.set(key, _.union(hopHelpers.get(key) || [], include.asyncHelpers));
    });

    // Visit {{#get}}/{{#collection}} includes first so a cycle containing one is
    // reported at the higher level
    const asyncIncludes = _.sortBy(
        includes.filter(include => include.asyncHelpers.length > 0),
        include => (include.asyncHelpers.some(isQueryHelper) ? 0 : 1)
    );

    const reported = new Set();
    const cycles = [];

    asyncIncludes.forEach((include) => {
        const pathBack = findPath(adjacency, include.target, include.source);

        if (!pathBack) {
            return;
        }

        const files = [include.source, ...pathBack];
        const key = getCycleKey(files.slice(0, -1));

        if (reported.has(key)) {
            return;
        }

        reported.add(key);

        const helpers = _.uniq(_.flatMap(files.slice(0, -1), (file, index) => {
            return hopHelpers.get(hopKey(file, files[index + 1])) || [];
        }));

        cycles.push({include, files, helpers});
    });

    return cycles;
}

function formatHelper(helperName) {
    return `{{#${helperName}}}`;
}

function getFailure({include, files, helpers}, isQueryCycle) {
    const via = helpers.map(formatHelper).join(', ');
    const helper = formatHelper(isQueryCycle ? helpers.find(isQueryHelper) : helpers[0]);
    const reason = isQueryCycle
        ? `Each ${helper} fetches fresh data and renders a block that includes the partial again, starting another ${helper}, `
            + 'so rendering fails with an ASYNC_HELPER_DEPTH_EXCEEDED error, or never finishes where that limit is turned off.'
        : `Each ${helper} renders a block that includes the partial again, starting another ${helper} one post further along, `
            + 'so rendering fails with an ASYNC_HELPER_DEPTH_EXCEEDED error once the chain passes the async depth limit.';

    return {
        ref: include.source,
        line: include.line,
        column: include.column,
        message: `${files.join(' → ')} via ${via} (L${include.line}). ${reason}`
    };
}

const checkRecursivePartials = function checkRecursivePartials(theme, options) {
    const checkVersion = _.get(options, 'checkVersion', versions.default);
    const ruleSet = spec.get([checkVersion]);
    const failures = {
        [queryRuleCode]: [],
        [asyncRuleCode]: []
    };

    if (!ruleSet.rules[queryRuleCode] && !ruleSet.rules[asyncRuleCode]) {
        return theme;
    }

    findAsyncPartialCycles(getPartialIncludes(theme)).forEach((cycle) => {
        const isQueryCycle = cycle.helpers.some(isQueryHelper);
        failures[isQueryCycle ? queryRuleCode : asyncRuleCode].push(getFailure(cycle, isQueryCycle));
    });

    _.each(failures, (ruleFailures, ruleCode) => {
        if (!ruleSet.rules[ruleCode]) {
            return;
        }

        if (ruleFailures.length > 0) {
            theme.results.fail[ruleCode] = {failures: ruleFailures};
        } else {
            theme.results.pass.push(ruleCode);
        }
    });

    return theme;
};

module.exports = checkRecursivePartials;
