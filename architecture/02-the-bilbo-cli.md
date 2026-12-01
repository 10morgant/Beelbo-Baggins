# 02 · The bilbo CLI (Python)

bilbo is the thing the extension drives. You can build it first and use it from a terminal before
any VS Code code exists. It lives in `bb/` (its own git repo).

> Files: `bb/pyproject.toml`, `bb/src/bilbo/cli.py`, `remote.py`, `repl.py`, `analyse.py`,
> `bb/testing/tests/`, `bb/tests/`.

## Tools used

| Tool | Why | Docs |
| --- | --- | --- |
| [uv](https://docs.astral.sh/uv/) | creates `.venv`, installs dependencies, builds the package | https://docs.astral.sh/uv/ |
| [click](https://click.palletsprojects.com/) | parses the command line, supports *chained* commands | https://click.palletsprojects.com/en/stable/ |
| [cmd2](https://cmd2.readthedocs.io/) | the interactive `bilbo repl` | https://cmd2.readthedocs.io/ |
| [pytest](https://docs.pytest.org/) | the tests, and the fake "product" test-suite bilbo runs | https://docs.pytest.org/ |

## Project layout and `pyproject.toml`

```toml
[project]
name = "bilbo"
version = "0.2.2"
requires-python = ">=3.10"
dependencies = ["click>=8.5.1", "cmd2>=3.5.1"]

[project.scripts]
bilbo = "bilbo:main"          # creates the `bilbo` executable that calls bilbo.main()

[build-system]
requires = ["uv_build>=0.13.5,<0.14.0"]
build-backend = "uv_build"

[dependency-groups]
dev = ["pytest>=9.2.0"]

[tool.pytest.ini_options]
testpaths = ["testing/tests", "tests"]
addopts = "--strict-markers"      # a typo in a mark name is an error, not a silent no-op
markers = ["smoke: ...", "slow: ...", "integration: ...", "regression: ...",
           "network: ...", "hardware: ...", "jeffers: ..."]
```

`[project.scripts]` is the important line: after `uv sync`, `.venv/bin/bilbo` exists. The extension
runs exactly that file (`toolExecutable()` in `core.ts`).

> **Gotcha:** `uv sync` installs a *copy* of your package into the venv, not a link. After editing
> `src/bilbo/*.py` run `uv sync --reinstall-package bilbo`, or the extension keeps running old code.

`src/bilbo/__init__.py` re-exports `main`. `main()` just calls the click group `cli()`.

## The click group and *chaining*

```python
@click.group(chain=True, help="...")
@click.pass_context
def cli(ctx):
    ctx.obj = Path.cwd()     # bilbo ALWAYS works on the folder it is run from
```

> **Concept: click chain mode.** With `chain=True`, one invocation can name several sub-commands:
> `bilbo build sync test`. Click parses the first command's arguments, runs it, then parses the
> next, and so on. If any command fails, the rest do not run.

`ctx.obj = Path.cwd()` is why the extension must `cd <folder>` before typing the command: bilbo has
no `--root` option. Sub-commands receive that path with `@click.pass_obj`.

### Three chain rules that shaped the extension

1. **A greedy positional argument swallows the next command.** If `sync` took `PRODUCTS...`
   (`nargs=-1`), `bilbo sync build` would treat `build` as a product. So products are an *option*
   (`-p`), repeatable, never a positional list.
2. **Options must come before positionals.** `set-device --firmware X NAME` works. After a
   positional click stops treating later words as options for that command. This is why the
   `firmware` param is declared before the positional `deviceName` param in `constants.ts`
   ([chapter 08](08-params.md)).
3. **`test` must be last.** It is declared with
   `context_settings={"ignore_unknown_options": True, "allow_interspersed_args": False}` and an
   `UNPROCESSED` variadic argument, so *everything after it* goes verbatim to pytest, including `--`
   (click strips the first `--`). Nothing can follow it in the chain. This is why `test` has
   `last: true` in `constants.ts`.

```python
@cli.command(context_settings={"ignore_unknown_options": True, "allow_interspersed_args": False})
@click.argument("pytest_args", nargs=-1, type=click.UNPROCESSED)
@click.pass_obj
def test(root, pytest_args):
    testing_root = root / TESTS_DIR.parent          # <folder>/testing
    proc = subprocess.run([sys.executable, "-m", "pytest", *pytest_args], cwd=testing_root)
    if proc.returncode:
        raise SystemExit(proc.returncode)             # keep pytest's own exit code (1 = tests failed)
```

## Errors and exit codes

```python
class BilboError(click.ClickException):
    exit_code = 2          # 2 = usage / user error. 1 is reserved for failing tests.
```

Raise `BilboError("message")` for anything the user can fix; click prints `Error: message` and exits
with 2. `bilbo test` returns pytest's code (0 ok, 1 failures).

## The commands

| Command | What it does | Notes |
| --- | --- | --- |
| `set-device [--firmware FW] NAME` | stores the device (and firmware looked up from the `FIRMWARE` map) in `.bilbo.json`, and writes `.bilbo/device.yaml` | the file the extension reads |
| `get-info [KEY] [--json]` | prints stored values | `--json` is the machine-readable form |
| `skip-jenkins [--off]`, `skip-jeff [--off]` | set boolean flags in `.bilbo.json` | "modifiers" in the extension |
| `build [-p P]... [-c] [--release]` | `py_compile`s each product's tests into `build/<product>/pyc` and writes a `manifest.json` with SHA-256s | `-c` cleans instead |
| `sync [-p P]...` | copies changed test files to `.bilbo/sync/<product>/` | stand-in for a remote target |
| `bundle [-p P]...` | zips built products to `build/bilbo-bundle.zip` | errors if not built |
| `test [PYTEST_ARGS...]` | runs pytest from `testing/` | last in a chain |
| `analyse [-f FILE] [--json]` | triages pasted text (pytest summary, failed tests, exceptions, file refs, Jira keys) | `analyse.py` is regexes |
| `repl` | interactive cmd2 shell | `repl.py` |
| `telnet` | a shell on the device | `remote.py` |
| `get SOURCE DEST` / `put SOURCE DEST` | copy device → here / here → device | `remote.py` |

### State files

```python
CONFIG_NAME = ".bilbo.json"                    # all stored values (JSON)
STATUS_FILE = Path(".bilbo") / "device.yaml"   # what OTHER TOOLS read (the extension does)
```

`set_value()` loads the JSON config, sets the key, (for `device`) looks up the firmware, saves, and
rewrites the status file:

```python
def write_status(root, config):
    lines = [f"{key}: {yaml_scalar(str(config[key]))}" for key in ("device", "firmware") if key in config]
    path = root / STATUS_FILE
    path.parent.mkdir(exist_ok=True)
    path.write_text("\n".join(lines) + "\n")

def yaml_scalar(value):
    # plain when safe, otherwise a JSON string (a valid YAML double-quoted scalar)
    return value if re.fullmatch(r"[A-Za-z0-9][\w.+-]*", value) else json.dumps(value)
```

The status file is deliberately tiny and flat: `device: sensor-board` / `firmware: GREAT_ESCAPE`.
The TypeScript side parses it with a 15-line function (`parseStatus` in `toolAdapter.ts`), with no
YAML library, because there are no runtime dependencies.

## `bilbo telnet`, `get`, `put` and the device stand-in (`remote.py`)

The real tool will connect to a device with telnet. Until then, `remote.py` provides a **Target**
abstraction so the three commands are written once and only the target changes:

```python
class Target:
    def prepare(self): ...                       # start it if needed
    def shell_argv(self, interactive): ...       # the command that gives a shell
    def get(self, source, dest): ...             # device -> here
    def put(self, source, dest): ...             # here -> device
```

- `DockerTarget` (default, container `bilbo-target`, env `BILBO_TARGET` to change):
  - `prepare()` runs `docker inspect`; starts the container or creates it from
    `BILBO_TARGET_IMAGE` (`debian:stable-slim`).
  - shell: `docker exec -it [-e TERM=dumb] <container> bash -l`.
  - get/put: `docker cp`.
- `LocalTarget` (`BILBO_TARGET=local`): this machine, `bash --noprofile --norc -i`, files copied
  with `shutil`. It exists so tests run without docker.

### Why a pseudo-terminal when driven by a program

When **you** type `bilbo telnet`, stdin is a terminal and `subprocess.call(argv)` is enough. When
the **extension** runs it, stdin and stdout are pipes. A shell on a pipe prints no prompt and does
not echo. A telnet session always has a terminal on the far side, so `open_shell()` fakes that:

```python
master, slave = pty.openpty()                       # a pseudo-terminal pair
_set_window(slave)                                  # tell it the window is 50 x 220
proc = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave, start_new_session=True, ...)
os.close(slave)
# then a select() loop copies: our stdin -> master, master -> our stdout.
# When our stdin closes, send Ctrl+D (b"\x04") so the shell exits.
```

> **Concept: pty.** A *pseudo-terminal* is a pair of file descriptors that behave like a terminal
> to the program on one end (the shell believes it has a screen and keyboard) while your code holds
> the other end. This is how `ssh`, `docker exec -t` and terminal emulators work.

The extension's `RemoteSession` ([chapter 17](17-device-files-telnet.md)) is the *other half* of this
trick.

## The fake product test-suite

`bb/testing/tests/<product>/test_*.py` is a stand-in for a real project's tests: four "products"
(`knockoff_router`, `offbrand_container`, `discount_sensor`, `storebrand_firmware`) with trivial
tests. `bilbo build/sync/bundle` iterate the product folders; `bilbo test` runs pytest there.
`conftest.py` registers project flags (`--skip-jenkins-tests`, `--skip-my-jeffers`, `--debug-only`),
auto-skips tests marked `network` / `hardware`, and defines marks. These are the flags the
extension's *modifiers* and *params* add.

(Note: the user half-renamed `knockoff_router` → `knockoff_system` in `conftest.py`; one test in
`bb/tests/test_cli.py` still fails because of that. It is a known, pre-existing failure.)

## Tests of bilbo itself (`bb/tests/`)

`click.testing.CliRunner` invokes commands in-process; a `project` fixture builds a temp folder
with a `testing/tests/...` tree; `run(project, *args)` changes into it and returns the result.
`test_remote.py` covers `get`/`put` and also runs `bilbo telnet` as a **subprocess** with piped
stdin, because `CliRunner` replaces stdin and cannot supply a real file descriptor.

## Rebuilding it by hand (milestones)

1. `uv init --package bilbo`, add `click`, `cmd2`, and `uv add --dev pytest`. Add the
   `[project.scripts]` entry. Check `uv run bilbo` prints help.
2. Write the `cli` group with `chain=True` and `ctx.obj = Path.cwd()`. Add `set-device` and
   `get-info`. Check `bilbo set-device a get-info` works in one line, and look at `.bilbo.json`.
3. Add `write_status` and confirm `.bilbo/device.yaml` appears.
4. Add `test` with `UNPROCESSED` args. Create a tiny `testing/tests/p/test_x.py` and run
   `bilbo test -- -v`.
5. Add `build`, `sync`, `bundle` with `-p`. Try `bilbo build -c build --release sync test -m smoke`.
6. Add `analyse`, then `repl` (optional, they are independent).
7. Add `remote.py` with `LocalTarget` first, then `telnet`, `get`, `put`; test with
   `printf 'pwd\nexit\n' | bilbo telnet` (piped, to prove the pty path). Add `DockerTarget` last.
8. Write `tests/` as you go. Every bug in this project's history was a chain-parsing mistake, so
   test *chained* invocations, not just single commands.
