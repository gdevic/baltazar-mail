// Previews and builds the user documentation site (mkdocs.yml, pages in docs/).
//   node tools/docs.js         serves it at http://127.0.0.1:8000/baltazar-mail/, reloading the page on every save
//   node tools/docs.js build   builds it into out/docs-site, failing on a broken link or page
// MkDocs runs from a Python virtual environment of its own in out/docs-venv, made on first use
// with the versions pinned in tools/docs-requirements.txt, the same ones the site is published
// with, so the preview shows what the site will.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const VENV = path.join(ROOT, "out", "docs-venv");
const REQUIREMENTS = path.join(__dirname, "docs-requirements.txt");
// The requirements the venv was last installed from, to install again when they change.
const INSTALLED = path.join(VENV, "requirements.txt");
const PYTHON = process.platform === "win32" ? path.join(VENV, "Scripts", "python.exe") : path.join(VENV, "bin", "python");

// NO_MKDOCS_2_WARNING quiets the theme's banner about its end of life on every run, and
// PYTHONDONTWRITEBYTECODE keeps the hook in tools/ from leaving a __pycache__ beside it.
function run(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, NO_MKDOCS_2_WARNING: "1", PYTHONDONTWRITEBYTECODE: "1" } });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// The first Python 3 on the PATH, by the names it goes by on Windows and elsewhere.
function systemPython() {
  for (const [command, ...args] of [["py", "-3"], ["python3"], ["python"]]) {
    const probe = spawnSync(command, [...args, "--version"], { encoding: "utf8" });
    if (probe.status === 0 && /Python 3\./.test(probe.stdout + probe.stderr)) return [command, args];
  }
  console.error("Python 3 is needed for the docs preview: install it from python.org, then run this again.");
  process.exit(1);
}

function ensureVenv() {
  const wanted = fs.readFileSync(REQUIREMENTS, "utf8");
  if (fs.existsSync(PYTHON) && fs.existsSync(INSTALLED) && fs.readFileSync(INSTALLED, "utf8") === wanted) return;
  if (!fs.existsSync(PYTHON)) {
    const [command, args] = systemPython();
    console.log(`Making the docs environment in ${path.relative(ROOT, VENV)}`);
    run(command, [...args, "-m", "venv", VENV]);
  }
  run(PYTHON, ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "-r", REQUIREMENTS]);
  fs.writeFileSync(INSTALLED, wanted);
}

const task = process.argv[2] || "serve";
if (!["serve", "build"].includes(task)) {
  console.error("usage: node tools/docs.js [build]");
  process.exit(2);
}
ensureVenv();
if (task === "build") run(PYTHON, ["-m", "mkdocs", "build", "--strict", "--site-dir", path.join(ROOT, "out", "docs-site")]);
else run(PYTHON, ["-m", "mkdocs", "serve", "--dev-addr", "127.0.0.1:8000"]);
