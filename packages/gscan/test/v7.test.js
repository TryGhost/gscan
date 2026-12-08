const fs = require('fs');
const path = require('path');
const {check} = require('../lib/checker');
const format = require('../lib/format');
const spec = require('../lib/specs');
const {versions} = require('../lib/utils');
const {themePath} = require('./utils');

// v7 does not add any rules of its own yet, so it must behave exactly like v6.
// Once v7 gains its first rule, replace these parity checks with tests for that rule.
describe('v7', function () {
    const fixtureRoot = themePath('');
    const fixtures = fs.globSync('**/package.json', {cwd: fixtureRoot})
        .filter(file => !file.includes('node_modules'))
        .map(file => path.dirname(file))
        .concat('is-empty')
        .sort();

    async function run(fixture, checkVersion) {
        const options = {checkVersion};
        const theme = await check(themePath(fixture), options);
        const checked = structuredClone(theme.results);
        const formatted = format(theme, {...options, sortByFiles: true});

        return {checkedVersion: theme.checkedVersion, checked, formatted: formatted.results};
    }

    it('is a known version', function () {
        expect(versions.v7).toEqual({major: '7.x', docs: '7.0.0'});
    });

    it('has the same spec as v6', function () {
        const v6 = spec.get(['v6']);
        const v7 = spec.get(['v7']);

        expect(v7.knownHelpers).toEqual(v6.knownHelpers);
        expect(v7.templates).toEqual(v6.templates);
        expect(v7.rules).toEqual(v6.rules);
        expect(v7.pageBuilderProperties).toEqual(v6.pageBuilderProperties);
        expect(v7.defaultPackageJSON).toEqual(v6.defaultPackageJSON);
    });

    it('does not share knownHelpers or rules with v6', function () {
        const v6 = spec.get(['v6']);
        const v7 = spec.get(['v7']);

        expect(v7.knownHelpers).not.toBe(v6.knownHelpers);
        expect(v7.rules).not.toBe(v6.rules);
    });

    it('finds fixtures to compare', function () {
        expect(fixtures.length).toBeGreaterThan(50);
    });

    it.each(fixtures)('checks and formats %s the same as v6', async function (fixture) {
        const v6 = await run(fixture, 'v6');
        const v7 = await run(fixture, 'v7');

        expect(v6.checkedVersion).toEqual('6.x');
        expect(v7.checkedVersion).toEqual('7.x');
        expect(v7.checked).toEqual(v6.checked);
        expect(v7.formatted).toEqual(v6.formatted);
    });
});
