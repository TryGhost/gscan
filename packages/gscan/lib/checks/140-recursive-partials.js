const _ = require('lodash');
const Handlebars = require('handlebars');
const spec = require('../specs');
const {versions, normalizePath} = require('../utils');
const {asyncHelpers, asyncQueryHelpers, getNodeName} = require('../ast-linter/helpers');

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

function isInlinePartialDeclaration(node) {
    return node.type === 'DecoratorBlock'
        && node.path.original === 'inline'
        && node.params.length > 0
        && node.params[0].type === 'StringLiteral';
}

function getAsyncHelperName(node) {
    // Literal block paths ({{#"name"}}) can't name a helper
    if (node.type !== 'BlockStatement' || node.path.type !== 'PathExpression') {
        return null;
    }

    const name = getNodeName(node);
    return asyncHelpers.includes(name) ? name : null;
}

/**
 * Walks one template and records its inline partial declarations and its
 * `{{> partial}}` includes, each with the AST ancestors needed to work out
 * scope later. Dynamic partial names (`{{> (concat ...)}}`) and
 * `{{> @partial-block}}` can't be resolved statically and are skipped.
 */
class IncludeCollector extends Handlebars.Visitor {
    constructor() {
        super();
        this.declarations = [];
        this.includes = [];
    }

    DecoratorBlock(node) {
        if (isInlinePartialDeclaration(node)) {
            // parents[0] is the Program the declaration belongs to. Handlebars
            // makes the inline partial available to that whole block and every
            // block nested in it, including statements before the declaration
            this.declarations.push({
                name: node.params[0].value,
                node,
                program: this.parents[0]
            });
        }

        Handlebars.Visitor.prototype.DecoratorBlock.call(this, node);
    }

    PartialStatement(node) {
        this.recordInclude(node);
        Handlebars.Visitor.prototype.PartialStatement.call(this, node);
    }

    PartialBlockStatement(node) {
        this.recordInclude(node);
        Handlebars.Visitor.prototype.PartialBlockStatement.call(this, node);
    }

    recordInclude(node) {
        if (node.name.type === 'SubExpression' || (node.name.type === 'PathExpression' && node.name.data)) {
            return;
        }

        const parents = this.parents.slice();
        // An include inside an inline partial's body only runs when that inline
        // partial is rendered, so it belongs to the inline partial, and only the
        // async helpers between the include and that body count
        const ownerIndex = parents.findIndex(isInlinePartialDeclaration);
        const enclosing = ownerIndex === -1 ? parents : parents.slice(0, ownerIndex);

        this.includes.push({
            name: String(node.name.original),
            node,
            parents,
            owner: ownerIndex === -1 ? null : parents[ownerIndex],
            asyncHelpers: _.uniq(enclosing.map(getAsyncHelperName).filter(Boolean))
        });
    }
}

// The inline partial an include resolves to: the innermost in-scope declaration,
// and the last one when a block declares the same name twice
function resolveInlinePartial(include, declarations) {
    let match = null;
    let matchDepth = Infinity;

    declarations.forEach((declaration) => {
        const depth = include.parents.indexOf(declaration.program);

        if (declaration.name === include.name && depth !== -1 && depth <= matchDepth) {
            match = declaration;
            matchDepth = depth;
        }
    });

    return match;
}

/**
 * Builds the include graph for the theme. Nodes are theme files plus inline
 * partials (`{{#*inline "name"}}`), which can shadow a file partial of the same
 * name and can include partials themselves. Includes that resolve to neither
 * an in-scope inline partial nor an existing partial file are skipped.
 *
 * Inline partials also pass into partials rendered from their scope; that
 * depends on the caller, so it isn't modelled.
 */
function buildIncludeGraph(theme) {
    const files = new Set(theme.files.map(file => normalizePath(file.normalizedFile || file.file)));
    const labels = new Map();
    const includes = [];

    theme.files.forEach((themeFile) => {
        if (themeFile.ext !== '.hbs' || !themeFile.parsed || themeFile.parsed.error) {
            return;
        }

        const file = normalizePath(themeFile.normalizedFile || themeFile.file);
        const collector = new IncludeCollector();
        collector.accept(themeFile.parsed.ast);

        const inlineIds = new Map(collector.declarations.map((declaration) => {
            const {line, column} = declaration.node.loc.start;
            const id = `${file}#inline:${declaration.name}:${line}:${column}`;
            labels.set(id, `${file} (inline "${declaration.name}")`);
            return [declaration.node, id];
        }));

        collector.includes.forEach((include) => {
            const inlinePartial = resolveInlinePartial(include, collector.declarations);
            const target = inlinePartial
                ? inlineIds.get(inlinePartial.node)
                : `partials/${normalizePath(include.name)}.hbs`;

            if (!inlinePartial && !files.has(target)) {
                return;
            }

            includes.push({
                file,
                source: include.owner ? inlineIds.get(include.owner) : file,
                target,
                asyncHelpers: include.asyncHelpers,
                line: include.node.loc && include.node.loc.start.line,
                column: include.node.loc && include.node.loc.start.column
            });
        });
    });

    // Files can be rendered from anywhere; inline partials only when something
    // includes them. Drop includes from inline partials nothing renders
    const reachable = new Set(files);
    let added = true;
    while (added) {
        added = false;
        includes.forEach((include) => {
            if (reachable.has(include.source) && !reachable.has(include.target)) {
                reachable.add(include.target);
                added = true;
            }
        });
    }

    return {
        includes: includes.filter(include => reachable.has(include.source)),
        labels
    };
}

// Shortest chain of includes from `start` back to `goal`, as a list of graph nodes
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
function getCycleKey(nodes) {
    const start = nodes.indexOf([...nodes].sort()[0]);
    return nodes.slice(start).concat(nodes.slice(0, start)).join('\0');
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

        const nodes = [include.source, ...pathBack];
        const key = getCycleKey(nodes.slice(0, -1));

        if (reported.has(key)) {
            return;
        }

        reported.add(key);

        const helpers = _.uniq(_.flatMap(nodes.slice(0, -1), (node, index) => {
            return hopHelpers.get(hopKey(node, nodes[index + 1])) || [];
        }));

        cycles.push({include, nodes, helpers});
    });

    return cycles;
}

function formatHelper(helperName) {
    return `{{#${helperName}}}`;
}

function getFailure({include, nodes, helpers}, labels, isQueryCycle) {
    const via = helpers.map(formatHelper).join(', ');
    const helper = formatHelper(isQueryCycle ? helpers.find(isQueryHelper) : helpers[0]);
    const reason = isQueryCycle
        ? `Each ${helper} fetches fresh data and renders a block that includes the partial again, starting another ${helper}, `
            + 'so rendering fails with an ASYNC_HELPER_DEPTH_EXCEEDED error, or never finishes where that limit is turned off.'
        : `Each ${helper} renders a block that includes the partial again, starting another ${helper} one post further along, `
            + 'so rendering fails with an ASYNC_HELPER_DEPTH_EXCEEDED error once the chain passes the async depth limit.';

    return {
        ref: include.file,
        line: include.line,
        column: include.column,
        message: `${nodes.map(node => labels.get(node) || node).join(' → ')} via ${via} (L${include.line}). ${reason}`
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

    const {includes, labels} = buildIncludeGraph(theme);

    findAsyncPartialCycles(includes).forEach((cycle) => {
        const isQueryCycle = cycle.helpers.some(isQueryHelper);
        failures[isQueryCycle ? queryRuleCode : asyncRuleCode].push(getFailure(cycle, labels, isQueryCycle));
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
