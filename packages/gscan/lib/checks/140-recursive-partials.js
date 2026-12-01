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

function isInlinePartialBlock(node) {
    return node.type === 'DecoratorBlock' && node.path.original === 'inline';
}

// An inline partial whose name can be resolved statically
function isInlinePartialDeclaration(node) {
    return isInlinePartialBlock(node)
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
        const ownerIndex = parents.findIndex(isInlinePartialBlock);

        // There's no telling when an inline partial with a dynamic name renders
        if (ownerIndex !== -1 && !isInlinePartialDeclaration(parents[ownerIndex])) {
            return;
        }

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

// Inline partials can be passed down through many partials, so the number of
// (node, inherited inline partials) states is bounded only by the theme. Stop
// exploring past this many states rather than risk a slow check
const MAX_STATES = 10000;

/**
 * The inline partials declared around an include, by name: the innermost
 * declaration wins, and the last one when a block declares the same name twice.
 * For an include inside an inline partial's body, only declarations inside that
 * body count; everything else reaches it from whoever renders the inline partial.
 */
function getLocalInlinePartials(include, declarations, inlineIds) {
    const boundary = include.owner ? include.parents.indexOf(include.owner) : include.parents.length;
    const local = new Map();
    const depths = new Map();

    declarations.forEach((declaration) => {
        const depth = include.parents.indexOf(declaration.program);

        if (depth === -1 || depth >= boundary) {
            return;
        }

        if (!local.has(declaration.name) || depth <= depths.get(declaration.name)) {
            local.set(declaration.name, inlineIds.get(declaration.node));
            depths.set(declaration.name, depth);
        }
    });

    return local;
}

/**
 * Parses every template into graph nodes: one per file, plus one per inline
 * partial (`{{#*inline "name"}}`), which can shadow a file partial of the same
 * name and can include partials itself. Each node lists the includes it renders,
 * with the inline partials declared around each one.
 */
function parseTemplates(theme) {
    const nodes = new Map();

    theme.files.forEach((themeFile) => {
        if (themeFile.ext !== '.hbs' || !themeFile.parsed || themeFile.parsed.error) {
            return;
        }

        const file = themeFile.normalizedFile;
        const collector = new IncludeCollector();
        collector.accept(themeFile.parsed.ast);

        const fileNode = {id: file, file, label: file, includes: []};
        const inlineIds = new Map();
        nodes.set(file, fileNode);

        collector.declarations.forEach((declaration) => {
            const {line, column} = declaration.node.loc.start;
            const id = `${file}#inline:${declaration.name}:${line}:${column}`;
            inlineIds.set(declaration.node, id);
            nodes.set(id, {id, file, label: `${file} (inline "${declaration.name}")`, includes: []});
        });

        collector.includes.forEach((include) => {
            const owner = include.owner ? nodes.get(inlineIds.get(include.owner)) : fileNode;

            owner.includes.push({
                file,
                name: include.name,
                local: getLocalInlinePartials(include, collector.declarations, inlineIds),
                asyncHelpers: include.asyncHelpers,
                line: include.node.loc && include.node.loc.start.line,
                column: include.node.loc && include.node.loc.start.column
            });
        });
    });

    return nodes;
}

function getPartialName(file) {
    const match = file.match(/^partials\/(.+)\.hbs$/);
    return match && match[1];
}

/**
 * Where rendering can start with no inline partials inherited from a caller:
 * templates, and partials no other file includes by name. Those are rendered
 * dynamically, by Ghost's own helpers ({{navigation}}, {{pagination}}), or
 * not at all. A partial that other files include is only explored from those
 * includes, so it resolves names with the inline partials its callers pass down.
 */
function getRoots(nodes) {
    const includedNames = new Set();

    nodes.forEach((node) => {
        node.includes.forEach((include) => {
            const name = normalizePath(include.name);

            if (getPartialName(include.file) !== name) {
                includedNames.add(name);
            }
        });
    });

    return [...nodes.values()]
        .filter((node) => {
            const partialName = getPartialName(node.file);
            return node.id === node.file && (!partialName || !includedNames.has(partialName));
        })
        .map(node => node.id);
}

function getScopeKey(scope) {
    return [...scope.entries()].sort().map(entry => entry.join('=')).join('\0');
}

/**
 * Builds the include graph as Handlebars resolves it. Handlebars passes every
 * inline partial in scope at an include into the partial it renders, so the
 * same file can resolve a name differently depending on its caller. Each graph
 * state is a node plus the inline partials it inherited; an include resolves to
 * an inline partial declared around it, then an inherited one, then the file
 * partial. Includes that resolve to none of these are skipped.
 */
function buildIncludeGraph(theme) {
    const nodes = parseTemplates(theme);
    const states = new Map();
    const queue = [];
    const includes = [];

    function visit(nodeId, scope) {
        const key = `${nodeId}\0${getScopeKey(scope)}`;

        if (!states.has(key)) {
            if (states.size >= MAX_STATES) {
                return null;
            }

            states.set(key, {node: nodeId, scope});
            queue.push(key);
        }

        return key;
    }

    getRoots(nodes).forEach(root => visit(root, new Map()));

    while (queue.length) {
        const source = queue.shift();
        const {node, scope: inherited} = states.get(source);

        nodes.get(node).includes.forEach((include) => {
            const scope = new Map([...inherited, ...include.local]);
            const filePartial = `partials/${normalizePath(include.name)}.hbs`;
            const targetNode = scope.get(include.name) || (nodes.has(filePartial) ? filePartial : null);

            if (!targetNode) {
                return;
            }

            const target = visit(targetNode, scope);

            if (target) {
                includes.push({...include, source, target});
            }
        });
    }

    return {
        includes,
        getNode: key => nodes.get(states.get(key).node)
    };
}

// Shortest chain of includes from `start` back to `goal`, as a list of graph states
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
function findAsyncPartialCycles(includes, getNode) {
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

        const states = [include.source, ...pathBack];
        // The same partials can cycle under different inherited inline partials;
        // report each cycle of partials once
        const nodes = states.map(state => getNode(state));
        const key = getCycleKey(nodes.slice(0, -1).map(node => node.id));

        if (reported.has(key)) {
            return;
        }

        reported.add(key);

        const helpers = _.uniq(_.flatMap(states.slice(0, -1), (state, index) => {
            return hopHelpers.get(hopKey(state, states[index + 1])) || [];
        }));

        cycles.push({include, nodes, helpers});
    });

    return cycles;
}

function formatHelper(helperName) {
    return `{{#${helperName}}}`;
}

function getFailure({include, nodes, helpers}, isQueryCycle) {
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
        message: `${nodes.map(node => node.label).join(' → ')} via ${via} (L${include.line}). ${reason}`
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

    const {includes, getNode} = buildIncludeGraph(theme);

    findAsyncPartialCycles(includes, getNode).forEach((cycle) => {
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
