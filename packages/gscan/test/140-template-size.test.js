const fs = require('fs');
const os = require('os');
const path = require('path');
const utils = require('./utils');
const readTheme = require('../lib/read-theme');
const {check} = require('../lib/checker');
const format = require('../lib/format');
const ASTLinter = require('../lib/ast-linter');
const thisCheck = require('../lib/checks/140-template-size');
const v6 = require('../lib/specs/v6');

const {getLargestSection} = thisCheck;
const ruleCode = 'GS140-NO-LARGE-TEMPLATE-SECTION';
const maxStatements = v6.rules[ruleCode].maxStatements;

// The machine-generated shape that caused the problem in production
function hasBlocks(count) {
    return Array.from({length: count}, (_, i) => (
        `{{#has slug="slug-${i}"}}<div class="quick-download"><a class="button" href="https://example.com/file-${i}.zip">Download File ${i} (.zip)</a><span>file-${i}.zip · package</span></div>{{/has}}`
    )).join('\n');
}

function largestCount(template) {
    return getLargestSection(ASTLinter.parse(template, 'test.hbs').ast).count;
}

describe('140 Template size', function () {
    describe('getLargestSection', function () {
        it('counts helpers, blocks and partials in the top-level section', function () {
            expect(largestCount('{{title}} {{{body}}} {{#if a}}x{{/if}} {{> card}} {{#> layout}}y{{/layout}}')).toEqual(5);
        });

        it('counts decorators and decorator blocks', function () {
            expect(largestCount('{{*decorator}}{{#*inline "name"}}x{{/inline}}')).toEqual(2);
        });

        it('does not count static HTML or comments', function () {
            expect(largestCount('<p>a</p>{{! comment }}{{!-- long comment --}}<p>b</p>')).toEqual(0);
        });

        it('counts each nested section on its own and reports the largest', function () {
            const template = `{{a}}{{#if x}}{{b}}{{c}}{{d}}{{else}}{{e}}{{/if}}`;
            // Top level: a + if = 2; program: b, c, d = 3; inverse: e = 1
            expect(largestCount(template)).toEqual(3);
        });

        it('counts inside inverse sections and else-if chains', function () {
            const template = `{{#if x}}{{a}}{{else if y}}{{b}}{{c}}{{else}}{{d}}{{e}}{{f}}{{/if}}`;
            expect(largestCount(template)).toEqual(3);
        });

        it('reports the line of the first statement in the largest section', function () {
            const result = getLargestSection(ASTLinter.parse('{{a}}\n{{#if x}}\n{{b}}{{c}}{{d}}\n{{/if}}', 'test.hbs').ast);
            expect(result).toEqual({count: 3, line: 3});
        });

        it('handles a missing AST', function () {
            expect(getLargestSection(undefined)).toEqual({count: 0, line: undefined});
        });

        it('counts the generated has-block shape once per block', function () {
            expect(largestCount(hasBlocks(300))).toEqual(300);
        });
    });

    describe('check', function () {
        let tmpDir;

        // Writes a theme to a temporary directory, so large generated
        // templates don't have to be committed as fixtures
        function writeTheme(name, files) {
            const themeDir = path.join(tmpDir, name);
            Object.entries(files).forEach(([file, content]) => {
                const filePath = path.join(themeDir, file);
                fs.mkdirSync(path.dirname(filePath), {recursive: true});
                fs.writeFileSync(filePath, content);
            });
            return themeDir;
        }

        async function runCheck(name, files, options = {checkVersion: 'v6'}) {
            const theme = await readTheme(writeTheme(name, files));
            return thisCheck(theme, options);
        }

        beforeAll(function () {
            tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gscan-140-'));
        });

        afterAll(function () {
            fs.rmSync(tmpDir, {recursive: true, force: true});
        });

        it('uses a threshold of 250', function () {
            expect(maxStatements).toEqual(250);
        });

        it('keeps sentences in the rule details separated', function () {
            expect(v6.rules[ruleCode].details).not.toMatch(/\.[A-Z]/);
        });

        it('warns about a generated partial over the threshold', async function () {
            const output = await runCheck('over-threshold', {
                'index.hbs': '{{> quick-download}}',
                'partials/quick-download.hbs': hasBlocks(300)
            });

            utils.assertValidThemeObject(output);
            expect(Object.keys(output.results.fail)).toEqual([ruleCode]);
            utils.assertValidFailObject(output.results.fail[ruleCode]);
            expect(output.results.fail[ruleCode].failures).toEqual([{
                ref: 'partials/quick-download.hbs',
                message: 'partials/quick-download.hbs has 300 helpers, blocks or partials in a single section (L1)'
            }]);
            expect(output.results.pass).not.toContain(ruleCode);
        });

        it('warns about partials that no template uses', async function () {
            const output = await runCheck('unused-partial', {
                'index.hbs': '<h1>Home</h1>',
                'partials/unused.hbs': hasBlocks(maxStatements + 1)
            });

            expect(output.results.fail[ruleCode].failures.map(f => f.ref)).toEqual(['partials/unused.hbs']);
        });

        it('passes a template at the threshold', async function () {
            const output = await runCheck('at-threshold', {
                'index.hbs': hasBlocks(maxStatements)
            });

            expect(output.results.fail).toEqual({});
            expect(output.results.pass).toContain(ruleCode);
        });

        it('passes a template just under the threshold', async function () {
            const output = await runCheck('under-threshold', {
                'index.hbs': '{{> quick-download}}',
                'partials/quick-download.hbs': hasBlocks(maxStatements - 1)
            });

            expect(output.results.fail).toEqual({});
            expect(output.results.pass).toContain(ruleCode);
        });

        it('passes a large file of plain HTML with a few mustaches', async function () {
            const html = Array.from({length: 5000}, (_, i) => `<li class="item"><a href="/item-${i}/">Item ${i}</a></li>`).join('\n');
            const template = `<h1>{{title}}</h1>\n<ul>\n${html}\n</ul>\n{{{body}}}\n{{! a comment }}\n<footer>{{@site.title}}</footer>`;
            expect(template.length).toBeGreaterThan(200000);

            const output = await runCheck('plain-html', {
                'index.hbs': template
            });

            expect(output.results.fail).toEqual({});
            expect(output.results.pass).toContain(ruleCode);
        });

        it('passes a template whose statements are spread across nested sections', async function () {
            const output = await runCheck('nested', {
                'index.hbs': `{{#if @site.title}}\n${hasBlocks(200)}\n{{/if}}\n${hasBlocks(200)}`
            });

            expect(output.results.fail).toEqual({});
            expect(output.results.pass).toContain(ruleCode);
        });

        it('warns when a nested section is over the threshold', async function () {
            const output = await runCheck('nested-over', {
                'index.hbs': `<h1>{{title}}</h1>\n{{#if @site.title}}\n${hasBlocks(300)}\n{{/if}}`
            });

            expect(output.results.fail[ruleCode].failures).toEqual([{
                ref: 'index.hbs',
                message: 'index.hbs has 300 helpers, blocks or partials in a single section (L3)'
            }]);
        });

        it('skips templates that fail to parse', async function () {
            const output = await runCheck('parse-error', {
                'index.hbs': `${hasBlocks(300)}{{#if}}`
            });

            expect(output.results.fail).toEqual({});
            expect(output.results.pass).toContain(ruleCode);
        });

        it('does not run for v5', async function () {
            const output = await runCheck('v5', {
                'index.hbs': hasBlocks(300)
            }, {checkVersion: 'v5'});

            expect(output.results.fail).toEqual({});
            expect(output.results.pass).not.toContain(ruleCode);
        });

        it('reports a 3,000-block partial as exactly one warning naming that file', async function () {
            const themeDir = writeTheme('full-theme', {
                'package.json': JSON.stringify({name: 'large-partial', version: '1.0.0'}),
                'default.hbs': '{{ghost_head}}{{{body}}}{{ghost_foot}}',
                'index.hbs': '{{!< default}}{{#foreach posts}}{{title}}{{/foreach}}',
                'post.hbs': '{{!< default}}{{#post}}{{> quick-download}}{{/post}}',
                'partials/quick-download.hbs': hasBlocks(3000)
            });

            const theme = await check(themeDir, {checkVersion: 'v6'});

            expect(theme.results.fail[ruleCode].failures).toEqual([{
                ref: 'partials/quick-download.hbs',
                message: 'partials/quick-download.hbs has 3000 helpers, blocks or partials in a single section (L1)'
            }]);

            const formatted = format(theme, {checkVersion: 'v6'});

            const warnings = formatted.results.warning.filter(w => w.code === ruleCode);
            expect(warnings).toHaveLength(1);
            expect(warnings[0].failures).toHaveLength(1);
            expect(warnings[0].failures[0].ref).toEqual('partials/quick-download.hbs');
            expect(formatted.results.error.map(e => e.code)).not.toContain(ruleCode);
        });
    });
});
