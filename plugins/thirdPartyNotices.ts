import fs from 'fs';
import path from 'path';
import type { Plugin } from 'vite';

const ALLOWED_LICENSES = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'Unlicense']);
const LICENSE_FILE_REGEX = /^(licen[cs]e|copying)([.-]|$)/i;
const NOTICE_FILE_REGEX = /^notice([.-]|$)/i;
const NODE_MODULES = '/node_modules/';
const SEPARATOR = '='.repeat(80);

interface ThirdPartyOverrides {
  /** License texts for packages that ship none, by package name */
  packages: Record<string, { text: string }>;
  /** Code copied into `src/lib/<dir>`, by directory */
  vendored: Record<string, AttributedCode>;
  /** Code ported into a single file elsewhere in the repository, by its path from the repository root */
  files: Record<string, AttributedCode & { text: string }>;
}

interface AttributedCode {
  name: string;
  license: string;
  homepage: string;
  text?: string;
}

interface Component {
  name: string;
  version?: string;
  license: string;
  homepage?: string;
  texts: string[];
}

interface ThirdPartyNoticesOptions {
  rootDir: string;
  libDir: string;
  overridesPath: string;
  fileName: string;
  title: string;
}

/**
 * Emits the license notices of every third-party component that ends up in the bundle: npm packages and code copied
 * into `src/lib`. Only code the bundle actually contains counts, and a component whose license is not a known
 * permissive one, or whose license text cannot be found, fails the build instead of shipping without notice.
 */
export function thirdPartyNotices(options: ThirdPartyNoticesOptions): Plugin {
  return {
    name: 'mtw:third-party-notices',
    apply: 'build',
    generateBundle(_, bundle) {
      const moduleIds = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;

        for (const [id, info] of Object.entries(output.modules)) {
          if (info.renderedLength > 0) moduleIds.add(id);
        }
      }

      const overrides: ThirdPartyOverrides = JSON.parse(fs.readFileSync(options.overridesPath, 'utf8'));

      this.emitFile({
        type: 'asset',
        fileName: options.fileName,
        source: renderNotices(options.title, collectComponents(moduleIds, overrides, options)),
      });
    },
  };
}

function collectComponents(moduleIds: Set<string>, overrides: ThirdPartyOverrides, options: ThirdPartyNoticesOptions) {
  const rootDir = toPosix(options.rootDir);
  const libDir = `${toPosix(options.libDir)}/`;
  const components = new Map<string, Component>();

  for (const rawId of moduleIds) {
    // Virtual modules are helpers the bundler generates. Vite also stubs an optional peer dependency that is not
    // installed, such as `bufferutil` of `ws`, as `__vite-optional-peer-dep:<dependency>:<importer>`.
    if (rawId.startsWith('\0') || rawId.startsWith('__vite-optional-peer-dep:')) continue;

    const id = toPosix(rawId.replace(/\?.*$/, ''));
    if (!id.startsWith(`${rootDir}/`)) {
      throw new Error(`Third-party notices: a bundled module is outside the repository: ${id}`);
    }

    const nodeModulesIndex = id.lastIndexOf(NODE_MODULES);
    if (nodeModulesIndex !== -1) {
      const [first, second] = id.slice(nodeModulesIndex + NODE_MODULES.length).split('/');
      const packageRoot = id.slice(0, nodeModulesIndex + NODE_MODULES.length) + (first.startsWith('@')
        ? `${first}/${second}`
        : first);
      const component = describePackage(packageRoot, overrides);
      components.set(`${component.name}@${component.version}`, component);
    } else if (id.startsWith(libDir)) {
      const dir = id.slice(libDir.length).split('/')[0];
      components.set(`lib:${dir}`, describeVendored(path.join(options.libDir, dir), dir, overrides));
    } else {
      const file = overrides.files[id.slice(rootDir.length + 1)];
      if (file) {
        const { text, ...info } = file;
        assertAllowedLicense(info.name, info.license);
        components.set(`file:${info.name}`, { ...info, texts: [normalizeText(text)] });
      }
    }
  }

  return [...components.values()].sort((a, b) => (
    a.name.localeCompare(b.name) || (a.version ?? '').localeCompare(b.version ?? '')
  ));
}

function describePackage(packageRoot: string, overrides: ThirdPartyOverrides): Component {
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  if (!manifest.name) {
    throw new Error(`Third-party notices: ${packageRoot}/package.json has no name`);
  }

  const license: string = typeof manifest.license === 'string'
    ? manifest.license
    : manifest.license?.type ?? manifest.licenses?.map((entry: { type: string }) => entry.type).join(' OR ');
  assertAllowedLicense(manifest.name, license);

  const texts = readTexts(packageRoot, LICENSE_FILE_REGEX);
  if (license.includes('Apache')) texts.push(...readTexts(packageRoot, NOTICE_FILE_REGEX));
  if (!texts.length) {
    const override = overrides.packages[manifest.name];
    if (!override) {
      throw new Error(`Third-party notices: ${manifest.name} ships no license text; add it to the overrides`);
    }
    texts.push(normalizeText(override.text));
  }

  return {
    name: manifest.name,
    version: manifest.version,
    license,
    homepage: toHomepage(manifest.homepage ?? manifest.repository),
    texts,
  };
}

function describeVendored(dirPath: string, dir: string, overrides: ThirdPartyOverrides): Component {
  const entry = overrides.vendored[dir];
  if (!entry) {
    throw new Error(`Third-party notices: src/lib/${dir} is bundled but has no entry in the overrides`);
  }
  assertAllowedLicense(entry.name, entry.license);

  const texts = entry.text ? [normalizeText(entry.text)] : readTexts(dirPath, LICENSE_FILE_REGEX);
  if (!texts.length) {
    throw new Error(`Third-party notices: src/lib/${dir} has no license text`);
  }

  return { name: entry.name, license: entry.license, homepage: entry.homepage, texts };
}

function assertAllowedLicense(name: string, license: string | undefined) {
  const ids = license?.replace(/[()]/g, ' ').split(/\s+/).filter((token) => token && token !== 'AND' && token !== 'OR');
  if (!ids?.length || ids.some((id) => !ALLOWED_LICENSES.has(id))) {
    throw new Error(`Third-party notices: ${name} has the license "${license}", which needs a review`);
  }
}

function readTexts(dirPath: string, fileRegex: RegExp) {
  return fs.readdirSync(dirPath)
    .filter((fileName) => fileRegex.test(fileName) && fs.statSync(path.join(dirPath, fileName)).isFile())
    .sort()
    .map((fileName) => normalizeText(fs.readFileSync(path.join(dirPath, fileName), 'utf8')));
}

function renderNotices(title: string, components: Component[]) {
  return [
    title,
    '',
    'This software includes the third-party components listed below. Each is distributed under its own license,',
    'reproduced here.',
    '',
    ...components.flatMap((component) => [
      SEPARATOR,
      `${component.name}${component.version ? ` ${component.version}` : ''} (${component.license})`,
      ...(component.homepage ? [component.homepage] : []),
      '',
      component.texts.join('\n\n'),
      '',
    ]),
  ].join('\n');
}

function toHomepage(value: string | { url?: string } | undefined) {
  const url = typeof value === 'string' ? value : value?.url;

  return url
    ?.replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^github:/, 'https://github.com/')
    .replace(/\.git$/, '');
}

function normalizeText(text: string) {
  return text.replace(/\r\n?/g, '\n').trim();
}

function toPosix(filePath: string) {
  return filePath.split(path.sep).join('/');
}
