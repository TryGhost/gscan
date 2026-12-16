const utils = require('./utils');
const themePath = utils.themePath;
const {check} = require('../lib/checker');
const labsEnabledHelpers = require('../lib/utils/labs-enabled-helpers');
const spec = require('../lib/specs');

process.env.NODE_ENV = 'testing';

describe('Checker', function () {
    it('does not mutate shared knownHelpers when a labs flag is set', async function () {
        labsEnabledHelpers.testHelper = 'testFlag';
        const v6Spec = spec.get(['v6']);
        const before = v6Spec.knownHelpers.slice();

        try {
            const options = {
                checkVersion: 'v6',
                labs: {testFlag: true},
                skipChecks: true
            };
            await check(themePath('is-empty'), options);

            expect(options.knownHelpers).toContain('testHelper');
            expect(v6Spec.knownHelpers).toEqual(before);
            expect(v6Spec.knownHelpers).not.toContain('testHelper');
        } finally {
            delete labsEnabledHelpers.testHelper;
        }
    });

    it('does not enable labs helpers when the flag is missing or false', async function () {
        labsEnabledHelpers.testHelper = 'testFlag';
        const v6Spec = spec.get(['v6']);
        const before = v6Spec.knownHelpers.slice();

        try {
            const missing = {
                checkVersion: 'v6',
                labs: {},
                skipChecks: true
            };
            await check(themePath('is-empty'), missing);
            expect(missing.knownHelpers).not.toContain('testHelper');

            // _.has() previously treated `{testFlag: false}` as enabled
            const disabled = {
                checkVersion: 'v6',
                labs: {testFlag: false},
                skipChecks: true
            };
            await check(themePath('is-empty'), disabled);
            expect(disabled.knownHelpers).not.toContain('testHelper');

            expect(v6Spec.knownHelpers).toEqual(before);
        } finally {
            delete labsEnabledHelpers.testHelper;
        }
    });

    it('does not leak labs helpers across subsequent check() calls', async function () {
        labsEnabledHelpers.testHelper = 'testFlag';
        const v6Spec = spec.get(['v6']);
        const before = v6Spec.knownHelpers.slice();

        try {
            await check(themePath('is-empty'), {
                checkVersion: 'v6',
                labs: {testFlag: true},
                skipChecks: true
            });

            const second = {
                checkVersion: 'v6',
                labs: {},
                skipChecks: true
            };
            await check(themePath('is-empty'), second);

            expect(second.knownHelpers).not.toContain('testHelper');
            expect(v6Spec.knownHelpers).toEqual(before);
        } finally {
            delete labsEnabledHelpers.testHelper;
        }
    });

    it('can read theme but skip checks', function () {
        return check(themePath('is-empty'), {checkVersion: 'v5', skipChecks: true}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(0);
            expect(theme.results.fail).toEqual({});

        });
    });

    it('skipChecks skips the AST parse and content reads but keeps partials/templates/customSettings', function () {
        return check(themePath('theme-with-custom-templates'), {checkVersion: 'v5', skipChecks: true}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.results.pass).toHaveLength(0);
            expect(theme.results.fail).toEqual({});

            expect(theme.helpers).toEqual({});

            expect(theme.templates.all).toContain('post');
            expect(theme.templates.custom.length).toEqual(4);

            const hbsFile = theme.files.find(f => f.file === 'custom-My-Post.hbs');
            expect(hbsFile.content).toBeUndefined();
            expect(hbsFile.parsed).toBeUndefined();
        });
    });

    it('returns a valid theme when running all checks', function () {
        return check(themePath('is-empty'), {checkVersion: 'v2'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(97);
            expect(theme.results.pass).toContain('GS005-TPL-ERR');

            utils.assertObjectKeys(theme.results.fail,
                'GS010-PJ-REQ',
                'GS010-PJ-PARSE',
                'GS010-PJ-NAME-REQ',
                'GS010-PJ-NAME-LC',
                'GS010-PJ-NAME-HY',
                'GS010-PJ-VERSION-SEM',
                'GS010-PJ-VERSION-REQ',
                'GS010-PJ-AUT-EM-VAL',
                'GS010-PJ-AUT-EM-REQ',
                'GS010-PJ-CONF-PPP',
                'GS010-PJ-KEYWORDS',
                'GS020-INDEX-REQ',
                'GS020-POST-REQ',
                'GS020-DEF-REC',
                'GS040-GH-REQ',
                'GS040-GF-REQ',
                'GS050-CSS-KGWW',
                'GS050-CSS-KGWF',
                'GS050-CSS-KGGC',
                'GS050-CSS-KGGR',
                'GS050-CSS-KGGI'
            );

        });
    });

    it('checks for v1 version if passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'v1'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(34);
            expect(theme.results.pass).toContain('GS005-TPL-ERR');

            utils.assertObjectKeys(theme.results.fail,
                'GS010-PJ-REQ',
                'GS010-PJ-PARSE',
                'GS010-PJ-NAME-REQ',
                'GS010-PJ-NAME-LC',
                'GS010-PJ-NAME-HY',
                'GS010-PJ-VERSION-SEM',
                'GS010-PJ-VERSION-REQ',
                'GS010-PJ-AUT-EM-VAL',
                'GS010-PJ-AUT-EM-REQ',
                'GS010-PJ-CONF-PPP',
                'GS020-INDEX-REQ',
                'GS020-POST-REQ',
                'GS020-DEF-REC',
                'GS040-GH-REQ',
                'GS040-GF-REQ'
            );

            expect(theme.checkedVersion).toEqual('1.x');

        });
    });

    it('checks for a v2 version if passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'v2'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(97);
            expect(theme.results.pass).toContain('GS005-TPL-ERR');

            utils.assertObjectKeys(theme.results.fail,
                'GS010-PJ-REQ',
                'GS010-PJ-PARSE',
                'GS010-PJ-NAME-REQ',
                'GS010-PJ-NAME-LC',
                'GS010-PJ-NAME-HY',
                'GS010-PJ-VERSION-SEM',
                'GS010-PJ-VERSION-REQ',
                'GS010-PJ-AUT-EM-VAL',
                'GS010-PJ-AUT-EM-REQ',
                'GS010-PJ-CONF-PPP',
                'GS020-INDEX-REQ',
                'GS020-POST-REQ',
                'GS020-DEF-REC',
                'GS040-GH-REQ',
                'GS040-GF-REQ'
            );

            expect(theme.checkedVersion).toEqual('2.x');

        });
    });

    it('checks for a v3 version if passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'v3'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(100);
            expect(theme.results.pass).toContain('GS005-TPL-ERR');

            utils.assertObjectKeys(theme.results.fail,
                'GS010-PJ-REQ',
                'GS010-PJ-PARSE',
                'GS010-PJ-NAME-REQ',
                'GS010-PJ-NAME-LC',
                'GS010-PJ-NAME-HY',
                'GS010-PJ-VERSION-SEM',
                'GS010-PJ-VERSION-REQ',
                'GS010-PJ-AUT-EM-VAL',
                'GS010-PJ-AUT-EM-REQ',
                'GS010-PJ-CONF-PPP',
                'GS020-INDEX-REQ',
                'GS020-POST-REQ',
                'GS020-DEF-REC',
                'GS040-GH-REQ',
                'GS040-GF-REQ'
            );

            expect(theme.checkedVersion).toEqual('3.x');

        });
    });

    it('checks for a v4 version if passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'v4'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(110);
            expect(theme.results.pass).toEqual([
                'GS001-DEPR-PURL',
                'GS001-DEPR-MD',
                'GS001-DEPR-IMG',
                'GS001-DEPR-COV',
                'GS001-DEPR-AIMG',
                'GS001-DEPR-PIMG',
                'GS001-DEPR-BC',
                'GS001-DEPR-AC',
                'GS001-DEPR-TIMG',
                'GS001-DEPR-PAIMG',
                'GS001-DEPR-PAC',
                'GS001-DEPR-PTIMG',
                'GS001-DEPR-TSIMG',
                'GS001-DEPR-CON-IMG',
                'GS001-DEPR-CON-COV',
                'GS001-DEPR-CON-BC',
                'GS001-DEPR-CON-AC',
                'GS001-DEPR-CON-AIMG',
                'GS001-DEPR-CON-PAC',
                'GS001-DEPR-CON-PAIMG',
                'GS001-DEPR-CON-TIMG',
                'GS001-DEPR-CON-PTIMG',
                'GS001-DEPR-CON-TSIMG',
                'GS001-DEPR-PPP',
                'GS001-DEPR-C0H',
                'GS001-DEPR-CSS-AT',
                'GS001-DEPR-CSS-PATS',
                'GS001-DEPR-EACH',
                'GS001-DEPR-USER-GET',
                'GS001-DEPR-AUTH-INCL',
                'GS001-DEPR-AUTH-FIELD',
                'GS001-DEPR-AUTH-FILT',
                'GS001-DEPR-AUTHBL',
                'GS001-DEPR-CON-AUTH',
                'GS001-DEPR-CON-PAUTH',
                'GS001-DEPR-AUTH',
                'GS001-DEPR-AUTH-ID',
                'GS001-DEPR-AUTH-SLUG',
                'GS001-DEPR-AUTH-MAIL',
                'GS001-DEPR-AUTH-MT',
                'GS001-DEPR-AUTH-MD',
                'GS001-DEPR-AUTH-NAME',
                'GS001-DEPR-AUTH-BIO',
                'GS001-DEPR-AUTH-LOC',
                'GS001-DEPR-AUTH-WEB',
                'GS001-DEPR-AUTH-TW',
                'GS001-DEPR-AUTH-FB',
                'GS001-DEPR-AUTH-PIMG',
                'GS001-DEPR-AUTH-CIMG',
                'GS001-DEPR-AUTH-URL',
                'GS001-DEPR-PAUTH',
                'GS001-DEPR-PAUTH-ID',
                'GS001-DEPR-PAUTH-SLUG',
                'GS001-DEPR-PAUTH-MAIL',
                'GS001-DEPR-PAUTH-MT',
                'GS001-DEPR-PAUTH-MD',
                'GS001-DEPR-PAUTH-NAME',
                'GS001-DEPR-PAUTH-BIO',
                'GS001-DEPR-PAUTH-LOC',
                'GS001-DEPR-PAUTH-WEB',
                'GS001-DEPR-PAUTH-TW',
                'GS001-DEPR-PAUTH-FB',
                'GS001-DEPR-PAUTH-PIMG',
                'GS001-DEPR-PAUTH-CIMG',
                'GS001-DEPR-PAUTH-URL',
                'GS001-DEPR-PAID',
                'GS001-DEPR-NAUTH',
                'GS001-DEPR-IUA',
                'GS001-DEPR-BLOG',
                'GS001-DEPR-BPL',
                'GS001-DEPR-SPL',
                'GS001-DEPR-SGH',
                'GS001-DEPR-SGF',
                'GS001-DEPR-LANG',
                'GS001-DEPR-CSS-KGMD',
                'GS001-DEPR-AC-2',
                'GS001-DEPR-AC-3',
                'GS001-DEPR-AIMG-2',
                'GS001-DEPR-AIMG-3',
                'GS001-DEPR-PAC-2',
                'GS001-DEPR-PAC-3',
                'GS001-DEPR-PAIMG-2',
                'GS001-DEPR-PAIMG-3',
                'GS001-DEPR-CON-AC-2',
                'GS001-DEPR-CON-AC-3',
                'GS001-DEPR-CON-AIMG-2',
                'GS001-DEPR-CON-AIMG-3',
                'GS001-DEPR-CON-PAC-2',
                'GS001-DEPR-CON-PAC-3',
                'GS001-DEPR-CON-PAIMG-2',
                'GS001-DEPR-CON-PAIMG-3',
                'GS001-DEPR-ESC',
                'GS001-DEPR-LABS-MEMBERS',
                'GS001-DEPR-CURR-SYM',
                'GS001-DEPR-SITE-LANG',
                'GS005-TPL-ERR',
                'GS005-NO-INLINE-DYNAMIC-PARTIAL',
                'GS030-ASSET-REQ',
                'GS030-ASSET-SYM',
                'GS060-JS-GUA',
                'GS070-VALID-TRANSLATIONS',
                'GS080-FEACH-POSTS',
                'GS080-CARD-LAST4',
                'GS080-FEACH-PV',
                'GS090-NO-IMG-URL-IN-CONDITIONALS',
                'GS090-NO-UNKNOWN-CUSTOM-THEME-SETTINGS',
                'GS090-NO-UNKNOWN-CUSTOM-THEME-SELECT-VALUE-IN-MATCH',
                'GS090-NO-PRODUCTS-HELPER',
                'GS090-NO-PRODUCT-DATA-HELPER',
                'GS090-NO-PRODUCTS-DATA-HELPER'
            ]);

            utils.assertObjectKeys(theme.results.fail,
                'GS010-PJ-REQ',
                'GS010-PJ-PARSE',
                'GS010-PJ-NAME-REQ',
                'GS010-PJ-NAME-LC',
                'GS010-PJ-NAME-HY',
                'GS010-PJ-VERSION-SEM',
                'GS010-PJ-VERSION-REQ',
                'GS010-PJ-AUT-EM-VAL',
                'GS010-PJ-AUT-EM-REQ',
                'GS010-PJ-CONF-PPP',
                'GS020-INDEX-REQ',
                'GS020-POST-REQ',
                'GS020-DEF-REC',
                'GS040-GH-REQ',
                'GS040-GF-REQ'
            );

            expect(theme.checkedVersion).toEqual('4.x');
        });
    });

    it('checks for a v5 version if passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'v5'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(119);
            expect(theme.results.pass).toEqual([
                'GS001-DEPR-PURL',
                'GS001-DEPR-MD',
                'GS001-DEPR-IMG',
                'GS001-DEPR-COV',
                'GS001-DEPR-AIMG',
                'GS001-DEPR-PIMG',
                'GS001-DEPR-BC',
                'GS001-DEPR-AC',
                'GS001-DEPR-TIMG',
                'GS001-DEPR-PAIMG',
                'GS001-DEPR-PAC',
                'GS001-DEPR-PTIMG',
                'GS001-DEPR-TSIMG',
                'GS001-DEPR-CON-IMG',
                'GS001-DEPR-CON-COV',
                'GS001-DEPR-CON-BC',
                'GS001-DEPR-CON-AC',
                'GS001-DEPR-CON-AIMG',
                'GS001-DEPR-CON-PAC',
                'GS001-DEPR-CON-PAIMG',
                'GS001-DEPR-CON-TIMG',
                'GS001-DEPR-CON-PTIMG',
                'GS001-DEPR-CON-TSIMG',
                'GS001-DEPR-PPP',
                'GS001-DEPR-C0H',
                'GS001-DEPR-CSS-AT',
                'GS001-DEPR-CSS-PATS',
                'GS001-DEPR-EACH',
                'GS001-DEPR-USER-GET',
                'GS001-DEPR-AUTH-INCL',
                'GS001-DEPR-AUTH-FIELD',
                'GS001-DEPR-AUTH-FILT',
                'GS001-DEPR-AUTHBL',
                'GS001-DEPR-CON-AUTH',
                'GS001-DEPR-CON-PAUTH',
                'GS001-DEPR-AUTH',
                'GS001-DEPR-AUTH-ID',
                'GS001-DEPR-AUTH-SLUG',
                'GS001-DEPR-AUTH-MAIL',
                'GS001-DEPR-AUTH-MT',
                'GS001-DEPR-AUTH-MD',
                'GS001-DEPR-AUTH-NAME',
                'GS001-DEPR-AUTH-BIO',
                'GS001-DEPR-AUTH-LOC',
                'GS001-DEPR-AUTH-WEB',
                'GS001-DEPR-AUTH-TW',
                'GS001-DEPR-AUTH-FB',
                'GS001-DEPR-AUTH-PIMG',
                'GS001-DEPR-AUTH-CIMG',
                'GS001-DEPR-AUTH-URL',
                'GS001-DEPR-PAUTH',
                'GS001-DEPR-PAUTH-ID',
                'GS001-DEPR-PAUTH-SLUG',
                'GS001-DEPR-PAUTH-MAIL',
                'GS001-DEPR-PAUTH-MT',
                'GS001-DEPR-PAUTH-MD',
                'GS001-DEPR-PAUTH-NAME',
                'GS001-DEPR-PAUTH-BIO',
                'GS001-DEPR-PAUTH-LOC',
                'GS001-DEPR-PAUTH-WEB',
                'GS001-DEPR-PAUTH-TW',
                'GS001-DEPR-PAUTH-FB',
                'GS001-DEPR-PAUTH-PIMG',
                'GS001-DEPR-PAUTH-CIMG',
                'GS001-DEPR-PAUTH-URL',
                'GS001-DEPR-PAID',
                'GS001-DEPR-NAUTH',
                'GS001-DEPR-IUA',
                'GS001-DEPR-BLOG',
                'GS001-DEPR-BPL',
                'GS001-DEPR-SPL',
                'GS001-DEPR-SGH',
                'GS001-DEPR-SGF',
                'GS001-DEPR-LANG',
                'GS001-DEPR-CSS-KGMD',
                'GS001-DEPR-AC-2',
                'GS001-DEPR-AC-3',
                'GS001-DEPR-AIMG-2',
                'GS001-DEPR-AIMG-3',
                'GS001-DEPR-PAC-2',
                'GS001-DEPR-PAC-3',
                'GS001-DEPR-PAIMG-2',
                'GS001-DEPR-PAIMG-3',
                'GS001-DEPR-CON-AC-2',
                'GS001-DEPR-CON-AC-3',
                'GS001-DEPR-CON-AIMG-2',
                'GS001-DEPR-CON-AIMG-3',
                'GS001-DEPR-CON-PAC-2',
                'GS001-DEPR-CON-PAC-3',
                'GS001-DEPR-CON-PAIMG-2',
                'GS001-DEPR-CON-PAIMG-3',
                'GS001-DEPR-ESC',
                'GS001-DEPR-LABS-MEMBERS',
                'GS001-DEPR-CURR-SYM',
                'GS001-DEPR-SITE-LANG',
                'GS005-TPL-ERR',
                'GS005-NO-INLINE-DYNAMIC-PARTIAL',
                'GS030-ASSET-REQ',
                'GS030-ASSET-SYM',
                'GS060-JS-GUA',
                'GS070-VALID-TRANSLATIONS',
                'GS080-FEACH-POSTS',
                'GS080-CARD-LAST4',
                'GS080-FEACH-PV',
                'GS080-NO-EMPTY-TRANSLATIONS',
                'GS090-NO-IMG-URL-IN-CONDITIONALS',
                'GS090-NO-UNKNOWN-CUSTOM-THEME-SETTINGS',
                'GS090-NO-UNKNOWN-CUSTOM-THEME-SELECT-VALUE-IN-MATCH',
                'GS090-NO-PRODUCTS-HELPER',
                'GS090-NO-PRODUCT-DATA-HELPER',
                'GS090-NO-PRODUCTS-DATA-HELPER',
                'GS090-NO-AUTHOR-HELPER-IN-POST-CONTEXT',
                'GS090-NO-MEMBER-PRODUCTS-DATA-HELPER',
                'GS090-NO-PRICE-DATA-CURRENCY-GLOBAL',
                'GS090-NO-PRICE-DATA-CURRENCY-CONTEXT',
                'GS090-NO-PRICE-DATA-MONTHLY-YEARLY',
                'GS090-NO-TIER-PRICE-AS-OBJECT',
                'GS090-NO-TIER-BENEFIT-AS-OBJECT',
                'GS120-NO-UNKNOWN-GLOBALS'
            ]);

            utils.assertObjectKeys(theme.results.fail,
                'GS010-PJ-REQ',
                'GS010-PJ-PARSE',
                'GS010-PJ-NAME-REQ',
                'GS010-PJ-NAME-LC',
                'GS010-PJ-NAME-HY',
                'GS010-PJ-VERSION-SEM',
                'GS010-PJ-VERSION-REQ',
                'GS010-PJ-AUT-EM-VAL',
                'GS010-PJ-AUT-EM-REQ',
                'GS010-PJ-CONF-PPP',
                'GS020-INDEX-REQ',
                'GS020-POST-REQ',
                'GS020-DEF-REC',
                'GS040-GH-REQ',
                'GS040-GF-REQ'
            );

            expect(theme.checkedVersion).toEqual('5.x');
        });
    });

    it('checks for a v6 version if passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'v6'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            expect(theme.results.pass).toHaveLength(126);
            expect(theme.results.pass).toEqual([
                'GS001-DEPR-PURL',
                'GS001-DEPR-MD',
                'GS001-DEPR-IMG',
                'GS001-DEPR-COV',
                'GS001-DEPR-AIMG',
                'GS001-DEPR-PIMG',
                'GS001-DEPR-BC',
                'GS001-DEPR-AC',
                'GS001-DEPR-TIMG',
                'GS001-DEPR-PAIMG',
                'GS001-DEPR-PAC',
                'GS001-DEPR-PTIMG',
                'GS001-DEPR-TSIMG',
                'GS001-DEPR-CON-IMG',
                'GS001-DEPR-CON-COV',
                'GS001-DEPR-CON-BC',
                'GS001-DEPR-CON-AC',
                'GS001-DEPR-CON-AIMG',
                'GS001-DEPR-CON-PAC',
                'GS001-DEPR-CON-PAIMG',
                'GS001-DEPR-CON-TIMG',
                'GS001-DEPR-CON-PTIMG',
                'GS001-DEPR-CON-TSIMG',
                'GS001-DEPR-PPP',
                'GS001-DEPR-C0H',
                'GS001-DEPR-CSS-AT',
                'GS001-DEPR-CSS-PATS',
                'GS001-DEPR-EACH',
                'GS001-DEPR-USER-GET',
                'GS001-DEPR-AUTH-INCL',
                'GS001-DEPR-AUTH-FIELD',
                'GS001-DEPR-AUTH-FILT',
                'GS001-DEPR-AUTHBL',
                'GS001-DEPR-CON-AUTH',
                'GS001-DEPR-CON-PAUTH',
                'GS001-DEPR-AUTH',
                'GS001-DEPR-AUTH-ID',
                'GS001-DEPR-AUTH-SLUG',
                'GS001-DEPR-AUTH-MAIL',
                'GS001-DEPR-AUTH-MT',
                'GS001-DEPR-AUTH-MD',
                'GS001-DEPR-AUTH-NAME',
                'GS001-DEPR-AUTH-BIO',
                'GS001-DEPR-AUTH-LOC',
                'GS001-DEPR-AUTH-WEB',
                'GS001-DEPR-AUTH-TW',
                'GS001-DEPR-AUTH-FB',
                'GS001-DEPR-AUTH-PIMG',
                'GS001-DEPR-AUTH-CIMG',
                'GS001-DEPR-AUTH-URL',
                'GS001-DEPR-PAUTH',
                'GS001-DEPR-PAUTH-ID',
                'GS001-DEPR-PAUTH-SLUG',
                'GS001-DEPR-PAUTH-MAIL',
                'GS001-DEPR-PAUTH-MT',
                'GS001-DEPR-PAUTH-MD',
                'GS001-DEPR-PAUTH-NAME',
                'GS001-DEPR-PAUTH-BIO',
                'GS001-DEPR-PAUTH-LOC',
                'GS001-DEPR-PAUTH-WEB',
                'GS001-DEPR-PAUTH-TW',
                'GS001-DEPR-PAUTH-FB',
                'GS001-DEPR-PAUTH-PIMG',
                'GS001-DEPR-PAUTH-CIMG',
                'GS001-DEPR-PAUTH-URL',
                'GS001-DEPR-PAID',
                'GS001-DEPR-NAUTH',
                'GS001-DEPR-IUA',
                'GS001-DEPR-BLOG',
                'GS001-DEPR-BPL',
                'GS001-DEPR-SPL',
                'GS001-DEPR-SGH',
                'GS001-DEPR-SGF',
                'GS001-DEPR-LANG',
                'GS001-DEPR-CSS-KGMD',
                'GS001-DEPR-AC-2',
                'GS001-DEPR-AC-3',
                'GS001-DEPR-AIMG-2',
                'GS001-DEPR-AIMG-3',
                'GS001-DEPR-PAC-2',
                'GS001-DEPR-PAC-3',
                'GS001-DEPR-PAIMG-2',
                'GS001-DEPR-PAIMG-3',
                'GS001-DEPR-CON-AC-2',
                'GS001-DEPR-CON-AC-3',
                'GS001-DEPR-CON-AIMG-2',
                'GS001-DEPR-CON-AIMG-3',
                'GS001-DEPR-CON-PAC-2',
                'GS001-DEPR-CON-PAC-3',
                'GS001-DEPR-CON-PAIMG-2',
                'GS001-DEPR-CON-PAIMG-3',
                'GS001-DEPR-ESC',
                'GS001-DEPR-LABS-MEMBERS',
                'GS001-DEPR-CURR-SYM',
                'GS001-DEPR-SITE-LANG',
                'GS001-DEPR-TWITTER-URL',
                'GS001-DEPR-FACEBOOK-URL',
                'GS001-DEPR-AMP-TEMPLATE',
                'GS005-TPL-ERR',
                'GS005-NO-INLINE-DYNAMIC-PARTIAL',
                'GS030-ASSET-REQ',
                'GS030-ASSET-SYM',
                'GS060-JS-GUA',
                'GS070-VALID-TRANSLATIONS',
                'GS080-FEACH-POSTS',
                'GS080-CARD-LAST4',
                'GS080-FEACH-PV',
                'GS080-NO-EMPTY-TRANSLATIONS',
                'GS090-NO-IMG-URL-IN-CONDITIONALS',
                'GS090-NO-UNKNOWN-CUSTOM-THEME-SETTINGS',
                'GS090-NO-UNKNOWN-CUSTOM-THEME-SELECT-VALUE-IN-MATCH',
                'GS090-NO-PRODUCTS-HELPER',
                'GS090-NO-PRODUCT-DATA-HELPER',
                'GS090-NO-PRODUCTS-DATA-HELPER',
                'GS090-NO-AUTHOR-HELPER-IN-POST-CONTEXT',
                'GS090-NO-MEMBER-PRODUCTS-DATA-HELPER',
                'GS090-NO-PRICE-DATA-CURRENCY-GLOBAL',
                'GS090-NO-PRICE-DATA-CURRENCY-CONTEXT',
                'GS090-NO-PRICE-DATA-MONTHLY-YEARLY',
                'GS090-NO-TIER-PRICE-AS-OBJECT',
                'GS090-NO-TIER-BENEFIT-AS-OBJECT',
                'GS090-NO-INVALID-CONDITIONAL-ARGUMENTS',
                'GS090-NO-LIMIT-ALL-IN-GET-HELPER',
                'GS090-NO-LIMIT-OVER-100-IN-GET-HELPER',
                'GS120-NO-UNKNOWN-GLOBALS',
                'GS130-NO-RECURSIVE-LAYOUT'
            ]);

            utils.assertObjectKeys(theme.results.fail,
                'GS010-PJ-REQ',
                'GS010-PJ-PARSE',
                'GS010-PJ-NAME-REQ',
                'GS010-PJ-NAME-LC',
                'GS010-PJ-NAME-HY',
                'GS010-PJ-VERSION-SEM',
                'GS010-PJ-VERSION-REQ',
                'GS010-PJ-AUT-EM-VAL',
                'GS010-PJ-AUT-EM-REQ',
                'GS010-PJ-CONF-PPP',
                'GS020-INDEX-REQ',
                'GS020-POST-REQ',
                'GS020-DEF-REC',
                'GS040-GH-REQ',
                'GS040-GF-REQ'
            );

            expect(theme.checkedVersion).toEqual('6.x');
        });
    });

    it('checks for a v7 version if passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'v7'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            // Short version of test above
            expect(theme.results.pass).toHaveLength(126);
            expect(theme.checkedVersion).toEqual('7.x');
        });
    });

    it('checks for a v7 version if canary is passed', function () {
        return check(themePath('is-empty'), {checkVersion: 'canary'}).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            // Short version of test above
            expect(theme.results.pass).toHaveLength(126);
            expect(theme.checkedVersion).toEqual('7.x');
        });
    });

    it('should default to v6 when no version is provided', function () {
        return check(themePath('is-empty')).then((theme) => {
            utils.assertValidThemeObject(theme);

            expect(theme.files).toEqual([
                {file: '.gitkeep', normalizedFile: '.gitkeep', ext: '.gitkeep', symlink: false},
                {file: 'README.md', normalizedFile: 'README.md', ext: '.md', symlink: false}
            ]);

            // Should default to v6 behavior
            expect(theme.results.pass).toHaveLength(126);
            expect(theme.checkedVersion).toEqual('6.x');
        });
    });

    it('should not follow symlinks', function () {
        return check(themePath('030-assets/symlink2')).then((theme) => {
            utils.assertValidThemeObject(theme);
            expect(theme.files).toContainEqual({file: 'assets/mysymlink', normalizedFile: 'assets/mysymlink', ext: undefined, symlink: true});
            expect(theme.results.fail).toHaveProperty('GS030-ASSET-SYM');

        });
    });
});
