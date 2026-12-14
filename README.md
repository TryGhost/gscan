<p align="center">
  <a href="https://docs.ghost.org/themes/gscan">
    <img src="https://raw.githubusercontent.com/TryGhost/gscan/main/apps/web/public/logo-gscan-black.png" width="216px" alt="Ghost" />
  </a>
</p>

GScan is a tool for validating Ghost themes. It produces detailed reports of issues where themes need to be modified in order to be compatible with a specific version.

It is actively capable of dealing with the current and last major versions of Ghost (v1-v7).

GScan works on a system of rules. Each rule has a way to check whether it passes or fails and has help content which describes how to fix it. Each rule is also marked with an error level:

- Errors: issues that will cause your theme to not work properly. These must be fixed.
- Warnings: these are usually related to deprecated features. These should be fixed.
- Recommendations: these are advisories about best practice. Fixing these will improve your theme.
- Features: detected features which may impact on compatibility. Nothing to do!

In addition, an **error** can be marked as **fatal**. A **fatal error** means, left unchecked a Ghost publication would throw 500 errors on certain pages because of the detected out-of-date or erroneous code.

## Usage

There are 3 ways to use gscan to validate your theme. Full documentation lives at https://docs.ghost.org/themes/gscan.

### 1. Inside Ghost

Gscan is pre-installed in Ghost. If there are theme errors, Ghost will show them on boot in the console logs and in the UI (Ghost Admin).

### 2. CLI usage

Run without installing:

`npx gscan /path/to/theme`

Or install globally using yarn / npm:

`yarn global add gscan` /  `npm install -g gscan`

To run a local directory through the checks:

`gscan /path/to/theme/directory`

To run a local zip file through the checks:

`gscan /path/to/theme.zip -z`

By default, GScan scans themes for compatibility with the latest released Ghost version (6.0). You can also specify a Ghost version by using the following parameters (for Ghost 1.0, 2.0, 3.0, 4.0, 5.0, 6.0 and 7.0):

`--v1` or `-1`
`--v2` or `-2`
`--v3` or `-3`
`--v4` or `-4`
`--v5` or `-5`
`--v6` or `-6` (default)
`--v7` or `-7` or `--canary` (upcoming version)

Examples:

`gscan /path/to/theme.zip -z -1` - scan a theme in a zip file for Ghost 1.0 compatibility
`gscan /path/to/theme/directory --v2` - scan a theme in a directory for Ghost 2.0 compatibility
`gscan /path/to/theme/directory` - scan a theme for Ghost 6.0 compatibility

### 3. Lib usage

Install using yarn/npm and then:

```js
var gscan = require('gscan');

gscan.checkZip({
    path: 'path-to-zip',
    // Pass in a folder to check
    // if you need to check the theme for a different
    // major Ghost version, you can pass it. Currently
    // v1, v2, v3, v4, v5, v6 and v7 are supported. Default is
    // the latest released Ghost version, 6.0:
    // checkVersion: 'v6',
    name: 'my-theme'
}).then(function (result) {
    console.log(result);
}).catch(function(err) {
    console.log(err);
});
```

## Development

This repository is a pnpm workspace:

| Path | Package | Description |
| --- | --- | --- |
| `packages/gscan` | [`gscan`](https://www.npmjs.com/package/gscan) | The theme validation library and its CLI. This is what gets published to npm and what Ghost depends on. |
| `apps/web` | `@tryghost/gscan-web` (private) | The [gscan.ghost.org](https://gscan.ghost.org) web frontend. Built into a container image by the `Dockerfile`. |

The workspace root carries only the shared lint and test tooling.

Install everything with `pnpm install` from the repository root.

### Run in browser (for zip uploads)

- Either dev mode: `pnpm dev`
- Or standard server: `pnpm start`
- View: http://localhost:2369

Both scripts proxy to `apps/web`; you can also run them from inside that directory.

### Run on command line

- zip file: `./packages/gscan/bin/cli.js -z /path/to/your/theme.zip`
- directory: `./packages/gscan/bin/cli.js /path/to/directory`

### Test and lint

- `pnpm test` runs every workspace package's tests (currently `packages/gscan`) with coverage, then lints
- `pnpm lint` lints the whole workspace from the root config

### Publish

Ghost core team only

1. run `pnpm ship` - this bumps the `packages/gscan` version, commits, tags and pushes to `main`
2. npm publishing is handled by GitHub Actions in `.github/workflows/publish.yml`

The same `v*` tag also triggers `.github/workflows/deploy.yml`, which builds and deploys the web app image. `apps/web` is private and stays at version `0.0.0` - it is deployed off the library's tag, not versioned separately.

Manual preview is available via workflow dispatch with `dry-run: true`

### Tools
When developing new rules or testing gscan following tools are great to have in the toolbelt:
- [astexplorer](https://astexplorer.net) - absolutely awesome Handlebars AST fiddler, helpful when testing out new ideas and exploring what's possible through AST parser;

## To Do

- Support for running the checks against a GitHub repository
- Many, many more checks
- Detailed advice for each check/result
- Compatibility report
- Feature listing

# Copyright & License

Copyright (c) 2013-2026 Ghost Foundation - Released under the [MIT license](LICENSE). Ghost and the Ghost Logo are trademarks of Ghost Foundation Ltd. Please see our [trademark policy](https://ghost.org/trademark/) for info on acceptable usage.
