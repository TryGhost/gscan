const utils = require('./utils');
const thisCheck = require('../lib/checks/140-recursive-partials');
const format = require('../lib/format');
const ASTLinter = require('../lib/ast-linter');

const queryRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-GET';
const asyncRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-ASYNC-HELPER';
const incompleteRuleCode = 'GS140-RECURSIVE-PARTIAL-CHECK-INCOMPLETE';

// A theme object built in memory, for themes too large to keep as fixtures
function buildTheme(files) {
    return {
        files: files.map(({file, content}) => ({
            file,
            normalizedFile: file,
            ext: '.hbs',
            content,
            parsed: ASTLinter.parse(content, file)
        })),
        partials: files.filter(({file}) => file.startsWith('partials/')).map(({file}) => file.slice(9, -4)),
        results: {pass: [], fail: {}}
    };
}

function runCheck(fixture, checkVersion = 'v6') {
    return utils.testCheck(thisCheck, `140-recursive-partials/${fixture}`, {checkVersion});
}

describe('140 Recursive partials', function () {
    it('flags a partial that includes itself inside {{#get}}', async function () {
        const output = await runCheck('get-self-include');

        utils.assertValidThemeObject(output);
        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.pass).toEqual([asyncRuleCode, incompleteRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'partials/card.hbs', line: 4});
        expect(failures[0].message).toContain('partials/card.hbs → partials/card.hbs via {{#get}} (L4)');
        expect(failures[0].message).toContain('ASYNC_HELPER_DEPTH_EXCEEDED');
    });

    it('flags an indirect cycle through {{#get}} once, naming both partials', async function () {
        const output = await runCheck('get-indirect-cycle');

        utils.assertValidThemeObject(output);
        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0].ref).toEqual('partials/related.hbs');
        expect(failures[0].message).toContain(
            'partials/related.hbs → partials/related-item.hbs → partials/related.hbs via {{#get}}'
        );
    });

    it('reports a cycle once when every include in it is inside {{#get}}', async function () {
        const output = await runCheck('get-mutual-cycle');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures).toHaveLength(1);
    });

    it('treats {{#collection}} like {{#get}}, including its {{else}} block', async function () {
        const output = await runCheck('collection-else-cycle');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain(
            'partials/latest.hbs → partials/latest.hbs via {{#collection}} (L4)'
        );
    });

    it('resolves quoted partial names in subfolders', async function () {
        const output = await runCheck('subfolder-cycle');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain(
            'partials/cards/post.hbs → partials/cards/post.hbs via {{#get}}'
        );
    });

    it('flags a partial that includes itself inside other async helpers', async function () {
        const output = await runCheck('prev-post-self-include');

        utils.assertValidThemeObject(output);
        expect(Object.keys(output.results.fail)).toEqual([asyncRuleCode]);
        expect(output.results.pass).toEqual([queryRuleCode, incompleteRuleCode]);

        const failures = output.results.fail[asyncRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0].ref).toEqual('partials/post-chain.hbs');
        expect(failures[0].message).toContain('partials/post-chain.hbs → partials/post-chain.hbs via {{#prev_post}} (L3)');
        expect(failures[0].message).toContain('ASYNC_HELPER_DEPTH_EXCEEDED');
    });

    it('does not flag recursion guarded by {{#if}} with no async helper in the cycle', async function () {
        const output = await runCheck('if-guarded-recursion');

        utils.assertValidThemeObject(output);
        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('does not flag async helpers that include partials without a cycle', async function () {
        const output = await runCheck('async-no-cycle');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('skips dynamic partial and inline partial names', async function () {
        const output = await runCheck('dynamic-partial-names');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('follows the file partial when a same-named inline partial is out of scope', async function () {
        const output = await runCheck('inline-out-of-scope');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'partials/card.hbs', line: 5});
        expect(failures[0].message).toContain('partials/card.hbs → partials/card.hbs via {{#get}} (L5)');
    });

    it('ignores includes inside inline partials that are never rendered', async function () {
        const output = await runCheck('inline-unused-definition');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('flags a cycle through a rendered inline partial', async function () {
        const output = await runCheck('inline-partial-cycle');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'partials/card.hbs', line: 2});
        expect(failures[0].message).toContain(
            'partials/card.hbs (inline "related") → partials/card.hbs → partials/card.hbs (inline "related") via {{#get}} (L2)'
        );
    });

    it('flags a rendered inline partial that includes itself inside {{#get}}', async function () {
        const output = await runCheck('inline-self-include');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'index.hbs', line: 2});
        expect(failures[0].message).toContain('index.hbs (inline "feed") → index.hbs (inline "feed") via {{#get}} (L2)');
    });

    it('resolves includes to inline partials passed down by the caller', async function () {
        const output = await runCheck('inline-from-caller');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('flags the file cycle when a template also renders the partial without the inline partial', async function () {
        const output = await runCheck('inline-from-caller-direct');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'partials/wrapper.hbs', line: 2});
        expect(failures[0].message).toContain(
            'partials/wrapper.hbs → partials/card.hbs → partials/wrapper.hbs via {{#get}} (L2)'
        );
    });

    it('flags a cycle through an inline partial passed down by the caller', async function () {
        const output = await runCheck('inline-from-caller-cycle');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'index.hbs', line: 2});
        expect(failures[0].message).toContain(
            'index.hbs (inline "card") → partials/wrapper.hbs → index.hbs (inline "card") via {{#get}} (L2)'
        );
    });

    it('flags a partial that only includes itself', async function () {
        const output = await runCheck('unreferenced-self-include');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain(
            'partials/feed.hbs → partials/feed.hbs via {{#get}} (L1)'
        );
    });

    it('resolves to the innermost inline partial when several are in scope', async function () {
        const output = await runCheck('inline-nested-shadow');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('does not follow includes that resolve to an inline partial', async function () {
        const output = await runCheck('inline-partial-shadow');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('reports an incomplete check when inline partials multiply the include graph', function () {
        // Each partial includes the next from two branches that declare a
        // different inline partial, doubling the states at every level
        const depth = 16;
        const files = [{file: 'index.hbs', content: '{{> level-0}}'}];

        for (let i = 0; i < depth; i += 1) {
            files.push({
                file: `partials/level-${i}.hbs`,
                content: `{{#if a}}{{#*inline "n${i}"}}a{{/inline}}{{> level-${i + 1}}}`
                    + `{{else}}{{#*inline "n${i}"}}b{{/inline}}{{> level-${i + 1}}}{{/if}}`
            });
        }
        files.push({file: `partials/level-${depth}.hbs`, content: 'done'});

        const output = thisCheck(buildTheme(files), {checkVersion: 'v6'});

        expect(Object.keys(output.results.fail)).toEqual([incompleteRuleCode]);
        // A scan that stopped early can't show there are no recursive partials
        expect(output.results.pass).toEqual([]);

        const failures = output.results.fail[incompleteRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0].ref).toMatch(/^partials\/level-\d+\.hbs$/);
        expect(failures[0].message).toContain('Stopped after 10,000 combinations');

        const formatted = format(output, {checkVersion: 'v6'});
        expect(formatted.results.warning.map(rule => rule.code)).toEqual([incompleteRuleCode]);
        expect(formatted.results.error).toEqual([]);
    });

    it('still reports cycles found before the check stopped', function () {
        const files = [
            {file: 'index.hbs', content: '{{> card}}{{> level-0}}'},
            {file: 'partials/card.hbs', content: '{{#get "posts" limit="1"}}{{> card}}{{/get}}'}
        ];

        for (let i = 0; i < 16; i += 1) {
            files.push({
                file: `partials/level-${i}.hbs`,
                content: `{{#if a}}{{#*inline "n${i}"}}a{{/inline}}{{> level-${i + 1}}}`
                    + `{{else}}{{#*inline "n${i}"}}b{{/inline}}{{> level-${i + 1}}}{{/if}}`
            });
        }
        files.push({file: 'partials/level-16.hbs', content: 'done'});

        const output = thisCheck(buildTheme(files), {checkVersion: 'v6'});

        expect(Object.keys(output.results.fail).sort()).toEqual([queryRuleCode, incompleteRuleCode].sort());
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain('partials/card.hbs → partials/card.hbs via {{#get}}');
        expect(output.results.pass).toEqual([]);
    });

    it('flags a cycle through a partial block body its partial renders', async function () {
        const output = await runCheck('partial-block-rendered');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'partials/card.hbs', line: 2});
        expect(failures[0].message).toContain(
            'partials/card.hbs ({{#> wrapper}} block) → partials/card.hbs → partials/wrapper.hbs → partials/card.hbs ({{#> wrapper}} block) via {{#get}} (L2)'
        );
    });

    it('ignores a partial block body its partial never renders', async function () {
        const output = await runCheck('partial-block-unrendered');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('flags a cycle through a partial block body rendered as a fallback', async function () {
        const output = await runCheck('partial-block-fallback');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain(
            'partials/card.hbs ({{#> missing-wrapper}} block) → partials/card.hbs → partials/card.hbs ({{#> missing-wrapper}} block) via {{#get}} (L2)'
        );
    });

    it('flags a cycle through a partial block whose body is never rendered', async function () {
        const output = await runCheck('partial-block-unused-body');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0].message).toContain(
            'partials/wrapper.hbs → partials/card.hbs → partials/wrapper.hbs via {{#get}} (L1)'
        );
    });

    it('follows a partial block body rendered through a nested layout', async function () {
        const output = await runCheck('partial-block-nested-layouts');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain(
            'partials/card.hbs ({{#> outer}} block) → partials/card.hbs → partials/outer.hbs → partials/inner.hbs'
            + ' → partials/outer.hbs ({{#> inner}} block) → partials/card.hbs ({{#> outer}} block) via {{#get}} (L2)'
        );
    });

    it('passes inline partials declared in a partial block body to its partial', async function () {
        const output = await runCheck('partial-block-inline');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('checks a partial referenced only from an inline partial nothing renders', async function () {
        const output = await runCheck('helper-rendered-partial');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain(
            'partials/navigation.hbs → partials/navigation.hbs via {{#get}} (L1)'
        );
    });

    it('does not treat context paths such as {{#this.get}} as async helpers', async function () {
        const output = await runCheck('scoped-helper-path');

        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode, incompleteRuleCode]);
    });

    it('reports both rules as non-fatal errors', async function () {
        const queryTheme = format(await runCheck('get-self-include'), {checkVersion: 'v6'});
        const asyncTheme = format(await runCheck('prev-post-self-include'), {checkVersion: 'v6'});

        for (const [theme, code] of [[queryTheme, queryRuleCode], [asyncTheme, asyncRuleCode]]) {
            const rule = theme.results.error.find(error => error.code === code);
            expect(rule).toBeDefined();
            expect(rule.fatal).toEqual(false);
            expect(theme.results.hasFatalErrors).toEqual(false);
        }
    });

    it('does not run for v5', async function () {
        const output = await runCheck('get-self-include', 'v5');

        utils.assertValidThemeObject(output);
        expect(output.results.fail).toEqual({});
        expect(output.results.pass).toEqual([]);
    });
});
