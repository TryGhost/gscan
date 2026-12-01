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
// The include graph was too big to explore fully, so cycles may be missing
const incompleteRuleCode = 'GS140-RECURSIVE-PARTIAL-CHECK-INCOMPLETE';

// Scope key holding the body `{{> @partial-block}}` renders
const PARTIAL_BLOCK = '@partial-block';

// Inline partials can be passed down through many partials, so the number of
// (node, partials in scope) states is bounded only by the theme. Stop exploring
// past this many states rather than risk a slow check, and report that the
// check is incomplete
const MAX_STATES = 10000;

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

// Statements whose body only renders later, if at all: an inline partial's
// body when it's included, a partial block's body through {{> @partial-block}}
function isDeferredBody(node) {
    return isInlinePartialBlock(node) || node.type === 'PartialBlockStatement';
}

// A partial name that can be resolved statically: not `{{> (lookup ...)}}` or
// `{{> @custom.name}}`, apart from `{{> @partial-block}}`
function isStaticPartialName(name) {
    return name.type !== 'SubExpression' && (!name.data || name.original === PARTIAL_BLOCK);
}

// The body of an inline partial or partial block with a dynamic name: there's
// no telling when it renders
function isDynamicBody(node) {
    return isInlinePartialBlock(node)
        ? !isInlinePartialDeclaration(node)
        : node.type === 'PartialBlockStatement' && !isStaticPartialName(node.name);
}

function getAsyncHelperName(node) {
    // Handlebars only calls a helper for a plain name: {{#this.get}}, {{#../get}}
    // and {{#@get}} look the name up in the context or data instead
    if (node.type !== 'BlockStatement'
        || node.path.type !== 'PathExpression'
        || node.path.data
        || !Handlebars.AST.helpers.simpleId(node.path)) {
        return null;
    }

    const name = node.path.parts[0];
    return asyncHelpers.includes(name) ? name : null;
}

/**
 * Walks one template and records its inline partial declarations, partial
 * blocks and `{{> partial}}` includes, each with the AST ancestors needed to
 * work out scope later. Dynamic partial names (`{{> (concat ...)}}`) can't be
 * resolved statically and are skipped.
 */
class IncludeCollector extends Handlebars.Visitor {
    constructor() {
        super();
        this.declarations = [];
        this.partialBlocks = [];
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
        if (this.recordInclude(node)) {
            this.partialBlocks.push(node);
        }
        Handlebars.Visitor.prototype.PartialBlockStatement.call(this, node);
    }

    recordInclude(node) {
        if (!isStaticPartialName(node.name)) {
            return false;
        }

        const parents = this.parents.slice();
        // An include inside a deferred body only runs when that body renders, so
        // it belongs to the body, and only the async helpers inside it count
        const ownerIndex = parents.findIndex(isDeferredBody);
        const owner = ownerIndex === -1 ? null : parents[ownerIndex];

        // Skip everything inside a dynamically named body, however deeply nested;
        // the bodies inside it aren't recorded either
        if (parents.some(isDynamicBody)) {
            return false;
        }

        const enclosing = ownerIndex === -1 ? parents : parents.slice(0, ownerIndex);

        this.includes.push({
            name: String(node.name.original),
            node,
            parents,
            owner,
            asyncHelpers: _.uniq(enclosing.map(getAsyncHelperName).filter(Boolean))
        });

        return true;
    }
}

/**
 * The inline partials declared around an include, by name: the innermost
 * declaration wins, and the last one when a block declares the same name twice.
 * For an include inside a deferred body, only declarations inside that body
 * count; everything else reaches it from wherever the body renders.
 */
function getLocalInlinePartials(include, declarations, nodeIds) {
    const boundary = include.owner ? include.parents.indexOf(include.owner) : include.parents.length;
    const local = new Map();
    const depths = new Map();

    declarations.forEach((declaration) => {
        const depth = include.parents.indexOf(declaration.program);

        if (depth === -1 || depth >= boundary) {
            return;
        }

        if (!local.has(declaration.name) || depth <= depths.get(declaration.name)) {
            local.set(declaration.name, nodeIds.get(declaration.node));
            depths.set(declaration.name, depth);
        }
    });

    return local;
}

/**
 * Parses every template into graph nodes: one per file, one per inline partial
 * (`{{#*inline "name"}}`), which can shadow a file partial of the same name, and
 * one per partial block body (`{{#> layout}}body{{/layout}}`). Each node lists
 * the includes it renders, with the inline partials declared around each one.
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
        const nodeIds = new Map();
        nodes.set(file, fileNode);

        function addNode(astNode, kind, name, label) {
            const {line, column} = astNode.loc.start;
            const id = `${file}#${kind}:${line}:${column}`;
            nodeIds.set(astNode, id);
            nodes.set(id, {id, file, kind, name, label: `${file} (${label})`, includes: []});
        }

        collector.declarations.forEach((declaration) => {
            addNode(declaration.node, 'inline', declaration.name, `inline "${declaration.name}"`);
        });

        collector.partialBlocks.forEach((block) => {
            addNode(block, 'block', block.name.original, `{{#> ${block.name.original}}} block`);
        });

        collector.includes.forEach((include) => {
            const owner = include.owner ? nodes.get(nodeIds.get(include.owner)) : fileNode;
            const entry = {
                file,
                name: include.name,
                local: getLocalInlinePartials(include, collector.declarations, nodeIds),
                asyncHelpers: include.asyncHelpers,
                line: include.node.loc && include.node.loc.start.line,
                column: include.node.loc && include.node.loc.start.column
            };

            if (include.node.type === 'PartialBlockStatement') {
                // Handlebars passes the inline partials declared at the top of
                // the body into the partial it renders (not ones nested deeper)
                entry.body = nodeIds.get(include.node);
                entry.bodyDeclarations = new Map(collector.declarations
                    .filter(declaration => declaration.program === include.node.program)
                    .map(declaration => [declaration.name, nodeIds.get(declaration.node)]));
            }

            owner.includes.push(entry);
        });
    });

    return nodes;
}

function getPartialName(file) {
    const match = file.match(/^partials\/(.+)\.hbs$/);
    return match && match[1];
}

/**
 * Where rendering can start with no partials inherited from a caller: templates,
 * and partials no other file includes by name. Those are rendered dynamically,
 * by Ghost's own helpers ({{navigation}}, {{pagination}}), or not at all. A
 * partial that other files include is only explored from those includes, so it
 * resolves names with the inline partials its callers pass down.
 *
 * References from an inline partial that nothing includes don't count, since
 * that body never renders.
 */
function getRoots(nodes) {
    // Partial name -> nodes that include it
    const referrers = new Map();
    const includedNames = new Set();

    nodes.forEach((node) => {
        node.includes.forEach((include) => {
            if (!referrers.has(include.name)) {
                referrers.set(include.name, new Set());
            }
            referrers.get(include.name).add(node.id);
        });
    });

    function isRendered(node) {
        return node.kind !== 'inline' || [...(referrers.get(node.name) || [])].some(id => id !== node.id);
    }

    nodes.forEach((node) => {
        if (!isRendered(node)) {
            return;
        }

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

/**
 * Nodes that can render `{{> @partial-block}}` for the partial block bound when
 * they render: directly, through a partial they include, or through the body of
 * a partial block they render (which runs with the outer binding). A partial
 * block's own partial gets a new binding, so it doesn't count. Matches partials
 * by name, so it may include more nodes than can actually render one, never fewer.
 */
function getPartialBlockUsers(nodes) {
    const inlineByName = new Map();

    nodes.forEach((node) => {
        if (node.kind === 'inline') {
            inlineByName.set(node.name, (inlineByName.get(node.name) || []).concat(node.id));
        }
    });

    const users = new Set();
    let changed = true;

    function usesPartialBlock(include) {
        if (include.name === PARTIAL_BLOCK) {
            return true;
        }

        if (include.body) {
            return users.has(include.body);
        }

        const candidates = (inlineByName.get(include.name) || []).concat(`partials/${normalizePath(include.name)}.hbs`);
        return candidates.some(id => users.has(id));
    }

    while (changed) {
        changed = false;

        nodes.forEach((node) => {
            if (!users.has(node.id) && node.includes.some(usesPartialBlock)) {
                users.add(node.id);
                changed = true;
            }
        });
    }

    return users;
}

function getScopeKey(scope) {
    return [...scope.entries()].sort().map(entry => entry.join('=')).join('\0');
}

/**
 * Builds the include graph as Handlebars resolves it. Each graph state is a node
 * plus the partials in scope when it renders:
 *
 * - Handlebars passes every inline partial in scope at an include into the
 *   partial it renders, so the same file can resolve a name differently
 *   depending on its caller. An include resolves to an inline partial declared
 *   around it, then one in scope from the caller, then the file partial.
 * - A partial block (`{{#> layout}}body{{/layout}}`) renders `layout` with the
 *   body's top-level inline partials added, and its body only renders where
 *   `layout` (or a partial it renders) includes `{{> @partial-block}}`. The
 *   body resolves names with the scope at the partial block. When `layout`
 *   doesn't exist, the body renders in its place.
 *
 * Includes that resolve to nothing are skipped.
 */
function buildIncludeGraph(theme) {
    const nodes = parseTemplates(theme);
    const partialBlockUsers = getPartialBlockUsers(nodes);
    const states = new Map();
    const partialBlocks = new Map();
    const queue = [];
    const includes = [];
    // First node the cap stopped the check from exploring
    let truncatedAt = null;

    // A partial block binding only matters to nodes that can render it. Dropping
    // it everywhere else keeps states from growing a new binding on every pass
    // through a partial block whose body is never rendered
    function withoutUnusedPartialBlock(nodeId, scope) {
        if (!scope.has(PARTIAL_BLOCK) || partialBlockUsers.has(nodeId)) {
            return scope;
        }

        const trimmed = new Map(scope);
        trimmed.delete(PARTIAL_BLOCK);
        return trimmed;
    }

    function visit(nodeId, fullScope) {
        const scope = withoutUnusedPartialBlock(nodeId, fullScope);
        const key = `${nodeId}\0${getScopeKey(scope)}`;

        if (!states.has(key)) {
            if (states.size >= MAX_STATES) {
                truncatedAt = truncatedAt || nodes.get(nodeId);
                return null;
            }

            states.set(key, {node: nodeId, scope});
            queue.push(key);
        }

        return key;
    }

    function resolve(include, scope) {
        if (include.name === PARTIAL_BLOCK) {
            const partialBlock = partialBlocks.get(scope.get(PARTIAL_BLOCK));
            return partialBlock ? [partialBlock.body, partialBlock.scope] : null;
        }

        const filePartial = `partials/${normalizePath(include.name)}.hbs`;
        const target = scope.get(include.name) || (nodes.has(filePartial) ? filePartial : null);

        if (!include.body) {
            return target ? [target, scope] : null;
        }

        // A partial block whose partial doesn't exist renders its body instead
        if (!target) {
            return [include.body, scope];
        }

        const bodyScope = withoutUnusedPartialBlock(include.body, scope);
        const token = `${include.body}\u0001${getScopeKey(bodyScope)}`;
        partialBlocks.set(token, {body: include.body, scope: bodyScope});

        return [target, new Map([...scope, ...include.bodyDeclarations, [PARTIAL_BLOCK, token]])];
    }

    getRoots(nodes).forEach(root => visit(root, new Map()));

    while (queue.length) {
        const source = queue.shift();
        const {node, scope: inherited} = states.get(source);

        nodes.get(node).includes.forEach((include) => {
            const resolved = resolve(include, new Map([...inherited, ...include.local]));
            const target = resolved && visit(...resolved);

            if (target) {
                includes.push({...include, source, target});
            }
        });
    }

    return {
        includes,
        truncatedAt,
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
        [asyncRuleCode]: [],
        [incompleteRuleCode]: []
    };

    // The rules are defined together, from v6
    if (!ruleSet.rules[queryRuleCode]) {
        return theme;
    }

    const {includes, getNode, truncatedAt} = buildIncludeGraph(theme);

    findAsyncPartialCycles(includes, getNode).forEach((cycle) => {
        const isQueryCycle = cycle.helpers.some(isQueryHelper);
        failures[isQueryCycle ? queryRuleCode : asyncRuleCode].push(getFailure(cycle, isQueryCycle));
    });

    if (truncatedAt) {
        failures[incompleteRuleCode].push({
            ref: truncatedAt.file,
            message: `Stopped after ${MAX_STATES.toLocaleString('en-US')} combinations of partials and the inline partials in scope, `
                + `before reaching ${truncatedAt.label}. Recursive partials beyond this point weren't checked.`
        });
    }

    _.each(failures, (ruleFailures, ruleCode) => {
        if (ruleFailures.length > 0) {
            theme.results.fail[ruleCode] = {failures: ruleFailures};
        } else if (!truncatedAt) {
            // An incomplete scan can't show a theme has no recursive partials
            theme.results.pass.push(ruleCode);
        }
    });

    return theme;
};

module.exports = checkRecursivePartials;
