const _ = require('lodash');
const Handlebars = require('handlebars');
const spec = require('../specs');
const {versions, normalizePath} = require('../utils');
const {asyncHelpers, asyncQueryHelpers} = require('../ast-linter/helpers');

// Cycles where a hop sits inside a helper that queries fresh data ({{#get}}, {{#collection}})
const queryRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-GET';
// Cycles through any other async block helper ({{#prev_post}}, {{#next_post}}, ...).
// Both are errors: express-hbs caps async nesting depth (default 32), so either
// cycle fails the render. Neither is fatal because a cycle can still be guarded
// by data that changes per level, which static analysis can't rule out.
const asyncRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-ASYNC-HELPER';

function isQueryHelper(helperName) {
    return asyncQueryHelpers.includes(helperName);
}

function hopKey(source, target) {
    return `${source}\0${target}`;
}

// Called with each of a node's ancestors, innermost first
function getAsyncHelperName(node, index, parents) {
    // Handlebars only calls a helper for a plain name: {{#this.get}}, {{#../get}}
    // and {{#@get}} look the name up in the context or data instead
    if (node.type !== 'BlockStatement'
        || node.path.type !== 'PathExpression'
        || node.path.data
        || !Handlebars.AST.helpers.simpleId(node.path)) {
        return null;
    }

    const name = node.path.parts[0];
    // A block parameter of the same name ({{#each items as |get|}}) shadows the helper
    const isBlockParam = parents.slice(index + 1)
        .some(parent => parent.type === 'Program' && (parent.blockParams || []).includes(name));

    return asyncHelpers.includes(name) && !isBlockParam ? name : null;
}

// The body of an inline partial ({{#*inline}}) or a partial block
// ({{#> layout}}body{{/layout}}). Whether it renders, and with which partials
// in scope, depends on who includes it
function isDeferredBody(node) {
    return node.type === 'DecoratorBlock' || node.type === 'PartialBlockStatement';
}

/**
 * Walks one template and records the inline partials it declares and the
 * `{{> partial}}` includes it always renders, with the async block helpers
 * around each one.
 */
class IncludeCollector extends Handlebars.Visitor {
    constructor() {
        super();
        this.inlinePartials = [];
        this.hasDynamicInlinePartial = false;
        this.includes = [];
    }

    DecoratorBlock(node) {
        if (node.path.original === 'inline') {
            if (node.params.length > 0 && node.params[0].type === 'StringLiteral') {
                this.inlinePartials.push(node.params[0].value);
            } else {
                this.hasDynamicInlinePartial = true;
            }
        }

        Handlebars.Visitor.prototype.DecoratorBlock.call(this, node);
    }

    PartialStatement(node) {
        this.recordInclude(node);
        Handlebars.Visitor.prototype.PartialStatement.call(this, node);
    }

    PartialBlockStatement(node) {
        // `{{#> layout}}` always renders `layout`; only its body is deferred
        this.recordInclude(node);
        Handlebars.Visitor.prototype.PartialBlockStatement.call(this, node);
    }

    recordInclude(node) {
        // Dynamic names ({{> (lookup ...)}}, {{> @partial-block}}) can't be resolved
        // statically, and includes inside a deferred body may never render
        if (node.name.type === 'SubExpression' || node.name.data || this.parents.some(isDeferredBody)) {
            return;
        }

        this.includes.push({
            name: String(node.name.original),
            asyncHelpers: _.uniq(this.parents.map(getAsyncHelperName).filter(Boolean)),
            line: node.loc && node.loc.start.line,
            column: node.loc && node.loc.start.column
        });
    }
}

/**
 * Collects every include in the theme that always renders a file partial.
 *
 * This only follows what it can resolve for certain, so it misses some cycles
 * rather than report ones that don't happen. Handlebars passes inline partials
 * down into the partials an include renders, so an inline partial declared
 * anywhere in the theme can stand in for a file partial of the same name,
 * depending on the caller: includes of those names aren't followed, and none
 * are followed if an inline partial has a dynamic name. Includes inside inline
 * partial and partial block bodies are skipped too. The runtime
 * depth cap in express-hbs still stops any cycle this misses.
 */
function getPartialIncludes(theme) {
    const templates = theme.files
        .filter(themeFile => themeFile.ext === '.hbs' && themeFile.parsed && !themeFile.parsed.error)
        .map((themeFile) => {
            const collector = new IncludeCollector();
            collector.accept(themeFile.parsed.ast);
            return {file: themeFile.normalizedFile, collector};
        });

    // An inline partial with a dynamic name ({{#*inline @custom.name}}) could
    // stand in for any partial, so none of the theme's includes can be trusted
    if (templates.some(({collector}) => collector.hasDynamicInlinePartial)) {
        return [];
    }

    const files = new Set(templates.map(({file}) => file));
    const inlinePartials = new Set(_.flatMap(templates, ({collector}) => collector.inlinePartials));

    return _.flatMap(templates, ({file, collector}) => collector.includes
        .filter(include => !inlinePartials.has(include.name))
        .map(include => ({...include, source: file, target: `partials/${normalizePath(include.name)}.hbs`}))
        .filter(include => files.has(include.target)));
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

    // Both rules are defined together, from v6
    if (!ruleSet.rules[queryRuleCode]) {
        return theme;
    }

    findAsyncPartialCycles(getPartialIncludes(theme)).forEach((cycle) => {
        const isQueryCycle = cycle.helpers.some(isQueryHelper);
        failures[isQueryCycle ? queryRuleCode : asyncRuleCode].push(getFailure(cycle, isQueryCycle));
    });

    _.each(failures, (ruleFailures, ruleCode) => {
        if (ruleFailures.length > 0) {
            theme.results.fail[ruleCode] = {failures: ruleFailures};
        } else {
            theme.results.pass.push(ruleCode);
        }
    });

    return theme;
};

module.exports = checkRecursivePartials;
