const utils = require('./utils');
const thisCheck = require('../lib/checks/140-recursive-partials');
const format = require('../lib/format');

const queryRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-GET';
const asyncRuleCode = 'GS140-NO-RECURSIVE-PARTIAL-IN-ASYNC-HELPER';

function runCheck(fixture, checkVersion = 'v6') {
    return utils.testCheck(thisCheck, `140-recursive-partials/${fixture}`, {checkVersion});
}

async function expectPass(fixture) {
    const output = await runCheck(fixture);

    utils.assertValidThemeObject(output);
    expect(output.results.fail).toEqual({});
    expect(output.results.pass).toEqual([queryRuleCode, asyncRuleCode]);
}

describe('140 Recursive partials', function () {
    it('flags a partial that includes itself inside {{#get}}', async function () {
        const output = await runCheck('get-self-include');

        utils.assertValidThemeObject(output);
        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.pass).toEqual([asyncRuleCode]);

        const failures = output.results.fail[queryRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0]).toMatchObject({ref: 'partials/card.hbs', line: 4});
        expect(failures[0].message).toContain('partials/card.hbs → partials/card.hbs via {{#get}} (L4)');
        expect(failures[0].message).toContain('ASYNC_HELPER_DEPTH_EXCEEDED');
    });

    it('flags an indirect cycle through {{#get}} once, naming both partials', async function () {
        const output = await runCheck('get-indirect-cycle');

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

        expect(Object.keys(output.results.fail)).toEqual([asyncRuleCode]);
        expect(output.results.pass).toEqual([queryRuleCode]);

        const failures = output.results.fail[asyncRuleCode].failures;
        expect(failures).toHaveLength(1);
        expect(failures[0].ref).toEqual('partials/post-chain.hbs');
        expect(failures[0].message).toContain('partials/post-chain.hbs → partials/post-chain.hbs via {{#prev_post}} (L3)');
        expect(failures[0].message).toContain('ASYNC_HELPER_DEPTH_EXCEEDED');
    });

    it('follows the partial a partial block renders', async function () {
        const output = await runCheck('partial-block-unused-body');

        expect(Object.keys(output.results.fail)).toEqual([queryRuleCode]);
        expect(output.results.fail[queryRuleCode].failures[0].message).toContain(
            'partials/wrapper.hbs → partials/card.hbs → partials/wrapper.hbs via {{#get}} (L1)'
        );
    });

    it('does not flag recursion guarded by {{#if}} with no async helper in the cycle', async function () {
        await expectPass('if-guarded-recursion');
    });

    it('does not flag async helpers that include partials without a cycle', async function () {
        await expectPass('async-no-cycle');
    });

    it('does not treat context paths or block parameters named like async helpers as helpers', async function () {
        await expectPass('scoped-helper-path');
    });

    it('skips dynamic partial and inline partial names', async function () {
        await expectPass('dynamic-partial-names');
    });

    // An inline partial can stand in for a file partial of the same name in any
    // partial its caller renders, so includes of that name aren't followed
    it('does not follow names declared as inline partials', async function () {
        await expectPass('inline-from-caller');
    });

    it('does not follow any include when an inline partial has a dynamic name', async function () {
        await expectPass('dynamic-inline-shadow');
    });

    it('ignores includes inside inline partial bodies', async function () {
        await expectPass('inline-unused-definition');
    });

    it('ignores includes inside partial block bodies', async function () {
        await expectPass('partial-block-unrendered');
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
