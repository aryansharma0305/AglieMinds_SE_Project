#!/usr/bin/env node
/**
 * Read-only checks for the vault, the ADRs and the skills (SB-3, SDLC-01 to SDLC-03, SK-01, SK-02).
 * Usage: node check-brain.mjs [root]   root contains brain/, DOCS/adr/ and skills/ (default: this repository)
 * Exit 0 = no errors. Warnings do not fail the check.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "../../../.."));
const errors = [], warnings = [];
const rel = (p) => relative(root, p).replaceAll("\\", "/");

function markdown(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith(".")) return [];
    const p = join(dir, e.name);
    if (e.isDirectory()) return markdown(p);
    return e.name.endsWith(".md") ? [p] : [];
  });
}
const read = (p) => readFileSync(p, "utf8").replaceAll("\r\n", "\n");
const withoutCode = (text) => text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
/** Flat `key: value` frontmatter is all the schema uses. */
function frontmatter(text) {
  const block = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1];
  if (block === undefined) return null;
  return Object.fromEntries(block.split("\n").map((l) => /^([\w-]+):\s*(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim()]));
}
function checkMarkdownLinks(file, text) {
  for (const [, target] of withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith("#")) continue;
    if (!existsSync(resolve(dirname(file), decodeURIComponent(target.split("#")[0])))) errors.push(`${rel(file)}: broken link (${target})`);
  }
}

// Vault
const brain = join(root, "brain");
for (const name of ["index.md", "log.md"]) if (!existsSync(join(brain, name))) errors.push(`brain/${name} is missing`);
// Git does not keep empty folders, so a missing one is only a warning.
for (const name of ["inbox", "projects", "areas", "resources", "archive"]) if (!existsSync(join(brain, name))) warnings.push(`brain/${name}/ does not exist (no notes there)`);
const notes = markdown(brain);
const byName = new Map();
for (const n of notes) byName.set(basename(n, ".md"), [...(byName.get(basename(n, ".md")) ?? []), n]);
for (const [name, files] of byName) if (files.length > 1) errors.push(`note name "${name}" is used twice: ${files.map(rel).join(", ")}`);

const linked = new Set();
const distilled = new Set();
for (const file of notes) {
  const text = read(file), name = basename(file, ".md"), path = rel(file);
  for (const [, raw] of withoutCode(text).matchAll(/\[\[([^\]|#]+)[^\]]*\]\]/g)) {
    const target = basename(raw.trim().replace(/\\$/, ""), ".md");
    if (!byName.has(target)) errors.push(`${path}: broken wikilink [[${raw.trim()}]]`);
    else if (target !== name) linked.add(target);
  }
  checkMarkdownLinks(file, text);
  if (path.startsWith("brain/inbox/") && name !== "README") warnings.push(`${path}: still in the inbox`);
  if (!/^brain\/(areas|resources)\//.test(path)) continue;
  distilled.add(resolve(file));
  const fm = frontmatter(text);
  if (!fm) { errors.push(`${path}: no frontmatter (format is in the brain-refine skill)`); continue; }
  for (const key of ["id", "title", "author", "date", "tags", "requirements", "sources", "status"]) if (!fm[key]) errors.push(`${path}: frontmatter "${key}" is missing`);
  if (fm.id && fm.id !== name) errors.push(`${path}: id "${fm.id}" does not match the file name`);
  if (fm.date && !/^\d{4}-\d{2}-\d{2}$/.test(fm.date)) errors.push(`${path}: date must be YYYY-MM-DD`);
  if (fm.sources === "[]") errors.push(`${path}: sources is empty`);
  if (fm.status && !["draft", "reviewed"].includes(fm.status)) errors.push(`${path}: status must be draft or reviewed`);
}
for (const file of notes) {
  const name = basename(file, ".md");
  if (!["index", "log", "README"].includes(name) && !linked.has(name)) warnings.push(`${rel(file)}: no note links here`);
}

/** Distilled notes a file outside the vault links to. */
const cites = (file, text, allowed = distilled) => [...withoutCode(text).matchAll(/\]\(([^)#\s]+)/g)].some(([, t]) => allowed.has(resolve(dirname(file), t)));

// ADRs may cite any note except the navigation pages.
const allNotes = new Set(notes.filter((f) => !["index", "log", "README"].includes(basename(f, ".md"))).map((f) => resolve(f)));
const adrs = markdown(join(root, "DOCS/adr"));
for (const file of adrs) {
  const text = read(file), name = basename(file);
  if (name === "template.md") continue;
  checkMarkdownLinks(file, text);
  if (name === "README.md") continue;
  if (!/^\d{4}-[a-z\d-]+\.md$/.test(name)) errors.push(`${rel(file)}: name must look like 0001-short-title.md`);
  for (const h of ["Context", "Decision", "Alternatives considered", "Consequences", "Brain notes"]) if (!text.includes(`\n## ${h}\n`)) errors.push(`${rel(file)}: section "${h}" is missing`);
  if (!cites(file, text, allNotes)) errors.push(`${rel(file)}: cites no note from brain/`);
}

// Skills
const skills = markdown(join(root, "skills")).filter((f) => basename(f) === "SKILL.md");
for (const file of skills) {
  const text = read(file), fm = frontmatter(text), folder = basename(dirname(file));
  checkMarkdownLinks(file, text);
  if (!fm?.name || !fm.description) errors.push(`${rel(file)}: frontmatter needs name and description`);
  else {
    if (fm.name !== folder) errors.push(`${rel(file)}: name "${fm.name}" does not match folder "${folder}"`);
    if (!/^[a-z\d]+(-[a-z\d]+)*$/.test(fm.name) || fm.name.length > 64) errors.push(`${rel(file)}: name must be lower-case words joined by hyphens, at most 64 characters`);
    if (fm.description.length > 1024) errors.push(`${rel(file)}: description is over 1024 characters`);
  }
  if (!cites(file, text)) errors.push(`${rel(file)}: cites no distilled note from brain/areas or brain/resources`);
}

for (const w of warnings) console.log(`warning  ${w}`);
for (const e of errors) console.log(`error    ${e}`);
console.log(`${notes.length} notes, ${adrs.filter((f) => /^\d{4}-/.test(basename(f))).length} ADRs, ${skills.length} skills: ${errors.length} errors, ${warnings.length} warnings`);
process.exit(errors.length ? 1 : 0);
