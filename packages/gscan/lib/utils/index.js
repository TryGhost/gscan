/**
 * Makes sure the paths are forward-slash-separated `/`
 * This is needed because the partial are only referenced with forward-slashes
 * in Handlebars templates.
 * @param {string} path filesystem path
 * @returns {string} the linux-normalized path
 */
function normalizePath(path) {
    return path && path.replace(/\\/g, '/');
}

module.exports = {
    // versions.json returns the latest version and previous defined versions, e.g. v1
    // Each version returns two properties: `major` and `docs`
    // `major` is the user-facing version label (e.g. `6.x`); it becomes `theme.checkedVersion` and is shown in the CLI output
    // `docs` is used to generate the URLs that link to documentation and needs to be updated whenever
    // we release a new version on ghost.org/docs/api/
    versions: require('./versions.json'),
    normalizePath,
    getPackageJSON: require('./package-json'),
    assertPathWithinRoot: require('./assert-path-within-root'),
    createLimiter: require('./create-limiter')
};
