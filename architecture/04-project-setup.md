# 04 · Project setup: build, bundle, package, run

How to make an empty `vscode/` folder into a project that builds, type-checks, tests, packages and
launches. After this chapter you can type `bun run package` and install the result.

## Tools

| Tool | Role | Docs |
| --- | --- | --- |
| [Bun](https://bun.sh) | package manager, **bundler** (`bun build`), test runner (`bun test`) | https://bun.sh/docs |
| [TypeScript](https://www.typescriptlang.org) | type checking only (`tsc --noEmit`); bun does the actual compile | https://www.typescriptlang.org/docs/ |
| `@types/vscode` | the *types* of the `vscode` API (not the API itself) | https://www.npmjs.com/package/@types/vscode |
| [`@vscode/vsce`](https://github.com/microsoft/vscode-vsce) | packages the `.vsix` file | https://code.visualstudio.com/api/working-with-extensions/publishing-extension |

> **Why bundle?** VS Code loads the file named in `main`. If your code is 20 `.ts` files and imports
> between them, you must either ship them all (plus `node_modules`) or bundle them into one file.
> One `dist/extension.js` starts faster and makes the `.vsix` tiny. Docs:
> https://code.visualstudio.com/api/working-with-extensions/bundling-extension

## Step by step

```sh
mkdir vscode && cd vscode
git init
bun init -y                          # creates package.json; we then overwrite most of it
bun add -d typescript @types/node @types/bun @types/vscode@1.93.0 @vscode/vsce
```

Pin `@types/vscode` to the **same** version as `engines.vscode` (see [chapter 03](03-vscode-concepts.md)).

### `package.json` (scripts and fields that matter for the build)

```json
{
  "name": "bilbo-vscode",
  "displayName": "Bilbo",
  "version": "0.6.7",
  "publisher": "local",
  "license": "MIT",
  "private": true,
  "engines": { "vscode": "^1.93.0" },
  "main": "./dist/extension.js",
  "activationEvents": ["onStartupFinished"],
  "scripts": {
    "build": "bun build src/extension.ts --outfile dist/extension.js --target node --format cjs --external vscode",
    "typecheck": "tsc --noEmit",
    "test": "bun test",
    "package": "bun run build && vsce package --no-dependencies --allow-missing-repository --skip-license"
  }
}
```

The build command, word by word:

| Part | Meaning |
| --- | --- |
| `bun build src/extension.ts` | start at this file, follow every `import`, bundle what it finds |
| `--outfile dist/extension.js` | write one file; must match `main` |
| `--target node` | the code runs in Node (the extension host), not a browser |
| `--format cjs` | CommonJS (`require`/`module.exports`). VS Code's host loads extensions as CJS |
| `--external vscode` | do **not** bundle `vscode`; leave `require("vscode")` for the host to satisfy |

`vsce package` flags: `--no-dependencies` (we have none at runtime), `--allow-missing-repository`
and `--skip-license` (silence prompts for a private project). The command `bun run package` builds
first so the `.vsix` never contains stale code.

### `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler", "lib": ["ES2022"],
    "types": ["node", "bun", "vscode"],
    "strict": true, "noEmit": true, "skipLibCheck": true
  },
  "include": ["src", "test"]
}
```

- `noEmit`: TypeScript only checks; **bun** produces the JavaScript. So `bun run typecheck` is a
  separate step you must run (a green `bun run build` does not mean the types are right).
- `moduleResolution: bundler`: imports are written without `.js` (`from "./core"`).
- `types`: which `@types/*` packages are globally visible. `bun` gives `bun:test`, `node` gives
  `node:fs` etc., `vscode` gives the `vscode` module.
- `strict: true`: required. Many bugs in this project were caught by `strict` + exhaustive `switch`.
- `include` covers `test/` so tests are type-checked too.

### `.vscodeignore`

```
**
!dist/extension.js
!media/**
!package.json
```

This is an *allow list* for the `.vsix`: ignore everything, then re-include the bundle, the icons and
the manifest. Source, tests, docs (this folder!) and `node_modules` stay out. (`README.md` is not in
the list but `vsce` always includes it.)

### `.gitignore`

```
node_modules/
dist/
*.vsix
```

Never commit build output or packages.

### `media/`

| File | Used for |
| --- | --- |
| `bilbo.svg` | the Activity Bar icon (`viewsContainers.activitybar[].icon`). Use `currentColor` so it follows the theme |
| `icon.png` | the extension icon. Must be **PNG** (`rsvg-convert -w 256 -h 256 icon.svg > icon.png`) |
| `icon.svg` | the source of `icon.png` |
| `run-dark.svg`, `run-light.svg` | the button in the editor title bar. Menu icons can't use `currentColor`, so there is one per theme (`"icon": {"light": ..., "dark": ...}`) |

(Status bar items can show only codicons or text, not SVG files, so the run button there is an
emoji, `RUN_BUTTON_TEXT`.)

### `.vscode/launch.json` and `tasks.json`

Shown in [chapter 03](03-vscode-concepts.md). F5 runs the `build` task and opens the dev host.

## Day to day commands

```sh
bun install                 # once, and after changing dependencies
bun run typecheck           # tsc --noEmit
bun test                    # unit tests (see chapter 19)
bun run build               # dist/extension.js
bun run package             # build + .vsix
```

Before you call something finished: `bun run typecheck && bun test`, and
`uv run pytest -q` in `bb/` if you touched Python. Then delete artifacts you created (`dist/`,
stray `.vsix`).

## Versioning convention

`package.json` `version` is bumped once per change-set that alters the extension, and a new `.vsix`
is built. The filename carries the version (`bilbo-vscode-0.6.7.vsix`), so old ones can be kept for
comparing or rolling back. Read the current version first: it may have been bumped by hand.

## Files covered

`package.json` (scripts), `tsconfig.json`, `.vscodeignore`, `.gitignore`, `media/`, `.vscode/`.
