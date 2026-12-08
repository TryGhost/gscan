const _ = require('lodash');
const spec = require('../specs');
const {versions} = require('../utils');

const ruleCode = 'GS140-NO-LARGE-TEMPLATE-SECTION';

// Statement types that compile to code. ContentStatement (static HTML) and
// CommentStatement compile to almost nothing, so they are not counted.
const CODE_STATEMENT_TYPES = new Set([
    'MustacheStatement',
    'BlockStatement',
    'PartialStatement',
    'PartialBlockStatement',
    'DecoratorBlock',
    'Decorator'
]);

/**
 * Find the largest section (Program node) in a Handlebars AST.
 *
 * Counts the statements that compile to code directly in each Program's body.
 * Nested Programs are counted separately, never added to their parent's count,
 * because each compiles to its own function.
 *
 * @param {Object} ast Handlebars AST, as returned by Handlebars.parseWithoutProcessing
 * @returns {{count: number, line: number|undefined}} the largest count, and the line of the first statement counted in that section
 */
function getLargestSection(ast) {
    let largest = {count: 0, line: undefined};

    if (!ast) {
        return largest;
    }

    // Iterative walk: a generated template can nest deeply, so avoid recursion
    const programs = [ast];

    while (programs.length) {
        const program = programs.pop();
        let count = 0;
        let firstLine;

        for (const statement of program.body || []) {
            if (CODE_STATEMENT_TYPES.has(statement.type)) {
                count += 1;
                if (firstLine === undefined && statement.loc) {
                    firstLine = statement.loc.start.line;
                }
            }

            if (statement.program) {
                programs.push(statement.program);
            }
            if (statement.inverse) {
                programs.push(statement.inverse);
            }
        }

        if (count > largest.count) {
            largest = {count, line: firstLine};
        }
    }

    return largest;
}

// Handlebars compiles every Program node (a template's top level, and each block's
// `program` and `inverse`) into its own JavaScript function, with one call site per
// counted statement. Past the rule's `maxStatements` in one Program, the function renders
// slowly and V8 (Maglev, Node 24+) can use gigabytes of memory optimising it.
const checkTemplateSize = function checkTemplateSize(theme, options) {
    const checkVersion = _.get(options, 'checkVersion', versions.default);
    const ruleSet = spec.get([checkVersion]);

    const rule = ruleSet.rules[ruleCode];

    if (!rule) {
        return theme;
    }

    const failures = [];

    theme.files.forEach((themeFile) => {
        // Only .hbs files are parsed; parse errors are reported by GS005
        if (!themeFile.parsed || themeFile.parsed.error) {
            return;
        }

        const {count, line} = getLargestSection(themeFile.parsed.ast);

        if (count > rule.maxStatements) {
            const location = line ? ` (L${line})` : '';
            failures.push({
                ref: themeFile.file,
                message: `${themeFile.file} has ${count} helpers, blocks or partials in a single section${location}`
            });
        }
    });

    if (failures.length > 0) {
        theme.results.fail[ruleCode] = {failures};
    } else {
        theme.results.pass.push(ruleCode);
    }

    return theme;
};

module.exports = checkTemplateSize;
module.exports.getLargestSection = getLargestSection;
