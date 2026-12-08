/**
 * @file
 *
 * Converts one note of a plugin's demo vault into a Starlight page.
 *
 * A demo vault is written for Obsidian, so its notes carry syntax Starlight does not read: links to other notes
 * by file path (`[Central topic](<./Topics/Central topic.md>)`) and as wikilinks, callouts (`> [!note] Title`), embeds,
 * `%%comments%%`, `==highlights==`, block ids and `code-button` blocks. This module rewrites each into the Markdown
 * Starlight renders - site routes, `:::variant[Title]` asides, `<mark>`, plain fenced code - and leaves everything
 * else as written. It works on the source text line by line, so a fenced code block and an inline code span are
 * never rewritten.
 */

import {
  getMandatoryNamedGroup,
  getOptionalNamedGroup
} from '@mnaoumov/typescript-lib/reg-exp';
import { slug } from 'github-slugger';
import {
  parse as parseYaml,
  stringify as stringifyYaml
} from 'yaml';

/**
 * Maps a fenced code block language of the vault to the language the site highlights it as, e.g.
 * `{ 'advanced-metadata-cache': 'yaml', 'ad-*': 'md' }`. A key ending in `*` matches every language starting with the
 * rest of it.
 */
export type CodeBlockLanguages = Readonly<Record<string, string>>;

/**
 * Options of {@link convertDemoVaultNote}.
 */
export interface ConvertDemoVaultNoteOptions {
  /**
   * The page's position in its sidebar group, or `null` to leave it to Starlight.
   */
  readonly sidebarOrder: null | number;

  /**
   * The note's Markdown, as it is in the vault.
   */
  readonly source: string;
}

/**
 * A file of the vault that is not a note: copied into the site and linked or embedded by its URL.
 */
export interface DemoVaultAttachmentTarget {
  /**
   * The site-absolute URL an image or video embed uses. Astro reads a relative image path in Markdown as a module
   * to import and fails on a file in `public/`, so an embed cannot use the relative {@link url}.
   */
  readonly embedUrl: string;

  /**
   * The kind of target.
   */
  readonly kind: 'attachment';

  /**
   * The URL the copied file is served from.
   */
  readonly url: string;
}

/**
 * What a link in a note can point at, once resolved against the vault.
 */
export type DemoVaultLinkTarget = DemoVaultAttachmentTarget | DemoVaultNoteTarget;

/**
 * Everything the conversion needs to know about the vault and the site.
 */
export interface DemoVaultNoteConversionContext {
  /**
   * The language each fenced code block language is highlighted as on the site, see {@link resolveCodeBlockLanguage}.
   * A language not listed is kept as written.
   */
  readonly codeBlockLanguages?: CodeBlockLanguages | undefined;

  /**
   * The note's path inside the vault, with `/` separators, e.g. `Topics/Central topic.md`.
   */
  readonly notePath: string;

  /**
   * The route of the page explaining how to open the demo vault, linked from every try-me note. `null` shows the
   * try-me aside without a link.
   */
  readonly openVaultRoute: null | string;

  /**
   * Resolves a link written in the note. `linkPath` is the path as written, decoded, without its `#` part; `isWikilink`
   * says whether it was written as a wikilink, which Obsidian resolves by name rather than relative to the note.
   * Returns `null` for a target that is not in the vault.
   */
  readonly resolveLink: (this: void, linkPath: string, isWikilink: boolean) => DemoVaultLinkTarget | null;
}

/**
 * A note's docs-site settings, read from `obsidian-dev-toolkit: docs-site:` in its frontmatter.
 */
export interface DemoVaultNoteSettings {
  /**
   * Whether the note becomes a page (`publish`, default `true`). A note that is not published is not in the site, and a
   * link to it renders as its text, as a link to a missing note does. It is for a note whose content the site cannot
   * carry, such as one that links to a misspelled website on purpose, which the site's link check would fail.
   */
  readonly publish: boolean;

  /**
   * Whether the page shows the try-me aside (`try-me`), or `null` to decide by whether the note has a `code-button`.
   */
  readonly tryMe: boolean | null;
}

/**
 * A note of the vault: rendered as a page, linked by its route.
 */
export interface DemoVaultNoteTarget {
  /**
   * The kind of target.
   */
  readonly kind: 'note';

  /**
   * The page's route, e.g. `/obsidian-advanced-metadata-cache/vault/topics/central-topic/`.
   */
  readonly route: string;
}

/**
 * A converted note.
 */
export interface DemoVaultPage {
  /**
   * The page's full Markdown: its Starlight frontmatter, then the converted body.
   */
  readonly markdown: string;

  /**
   * The page title: the note's first `#` heading, or its file name without a leading number.
   */
  readonly title: string;

  /**
   * Whether the page shows the "Try this in Obsidian" aside.
   */
  readonly tryMe: boolean;
}

/**
 * The frontmatter key, under `obsidian-dev-toolkit`, that holds a note's docs-site settings.
 */
export const DOCS_SITE_FRONTMATTER_KEY = 'docs-site';

/**
 * The frontmatter key of the toolkit's settings in a demo-vault note.
 */
export const TOOLKIT_FRONTMATTER_KEY = 'obsidian-dev-toolkit';

/**
 * The Starlight aside variant each Obsidian callout type renders as. Starlight has four variants for Obsidian's
 * thirteen types (and their aliases), so each type takes the variant closest to its color in Obsidian: blue and
 * purple types `note`, green and cyan ones `tip`, orange ones `caution`, red ones `danger`. A type not listed renders
 * as `note`, as an unknown type does in Obsidian.
 */
export const OBSIDIAN_CALLOUT_ASIDE_VARIANTS: ReadonlyMap<string, string> = new Map([
  ['abstract', 'tip'],
  ['attention', 'caution'],
  ['bug', 'danger'],
  ['caution', 'caution'],
  ['check', 'tip'],
  ['cite', 'note'],
  ['danger', 'danger'],
  ['done', 'tip'],
  ['error', 'danger'],
  ['example', 'note'],
  ['fail', 'danger'],
  ['failure', 'danger'],
  ['faq', 'caution'],
  ['help', 'caution'],
  ['hint', 'tip'],
  ['important', 'tip'],
  ['info', 'note'],
  ['missing', 'danger'],
  ['note', 'note'],
  ['question', 'caution'],
  ['quote', 'note'],
  ['success', 'tip'],
  ['summary', 'tip'],
  ['tip', 'tip'],
  ['tldr', 'tip'],
  ['todo', 'note'],
  ['warning', 'caution']
]);

const IMAGE_EXTENSIONS = new Set(['avif', 'bmp', 'gif', 'jpeg', 'jpg', 'png', 'svg', 'webp']);
const VIDEO_EXTENSIONS = new Set(['mov', 'mp4', 'webm']);

const BLOCK_ID_REG_EXP = /\s\^[\w-]+$/;
const CALLOUT_REG_EXP = /^>\s?\[!(?<Type>[^\]]+)\](?<Fold>[+-]?)\s*(?<Title>.*)$/;
const CODE_BUTTON_LANGUAGE = 'code-button';
const FENCE_REG_EXP = /^(?<Indent> {0,3})(?<Marker>`{3,}|~{3,})(?<Info>.*)$/;
const FRONTMATTER_REG_EXP = /^---\r?\n(?<Yaml>[\s\S]*?)\r?\n---(?:\r?\n|$)/;
const H1_REG_EXP = /^# (?<Title>.+?)\s*#*\s*$/;
const HIGHLIGHT_REG_EXP = /[=]=(?=\S)(?<Text>.*?\S)==/g;
const INLINE_COMMENT_REG_EXP = /%%.*?%%/g;
const LEADING_NUMBER_REG_EXP = /^\d+\s+/;
const LINK_REFERENCE_DEFINITION_REG_EXP = /^(?<Prefix> {0,3}\[(?:\\.|[^\]\\])+\]:[ \t]*)(?:<(?<AngleDestination>[^>]*)>|(?<Destination>\S+))(?<Title>(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*)$/;
const MARKDOWN_LINK_REG_EXP = /(?<Bang>!?)\[(?<Text>(?:\\.|[^\]\\])*)\]\((?:<(?<AngleDestination>[^>]*)>|(?<Destination>[^\s()]*))(?<Title>\s+"[^"]*")?\)/g;
const MARKDOWN_LINK_AT_INDEX_REG_EXP = new RegExp(MARKDOWN_LINK_REG_EXP.source, 'y');
const SCHEME_REG_EXP = /^[a-z][\d+.a-z-]*:/i;
const MIN_DIRECTIVE_COLONS = 3;
const MIN_FENCE_MARKER_LENGTH = 3;
const WIKILINK_REG_EXP = /(?<Bang>!?)\[\[(?<Target>[^\]|]*)(?:\|(?<Alias>[^\]]*))?\]\]/g;

interface CalloutState {
  readonly lines: string[];
  readonly title: string;
  readonly type: string;
}

interface CodeSpanPart {
  readonly isCode: boolean;
  readonly text: string;
}

interface FenceState {
  readonly indent: string;
  readonly info: string;
  readonly lines: string[];
  readonly marker: string;
}

interface LineConversionState {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line scanner opens and closes the callout as it walks the lines.
  callout: CalloutState | null;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line scanner opens and closes the fence as it walks the lines.
  fence: FenceState | null;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The line scanner enters and leaves the comment block as it walks the lines.
  isInBlockComment: boolean;
}

interface ParsedDestination {
  readonly anchor: string;
  readonly pathPart: string;
  readonly subpath: string;
}

interface RenderAttachmentEmbedParams extends RenderLinkParams {
  readonly pathPart: string;
  readonly shownText: string;
  readonly url: string;
}

interface RenderLinkParams {
  readonly alias: null | string;
  readonly context: DemoVaultNoteConversionContext;
  readonly isEmbed: boolean;
  readonly isWikilink: boolean;
  readonly rawDestination: string;
  readonly title: string;
}

interface SplitFrontmatterResult {
  readonly body: string;
  readonly properties: null | Record<string, unknown>;
}

interface TitleHeading {
  readonly lineIndex: number;
  readonly title: string;
}

/**
 * Converts one demo-vault note into a Starlight page.
 *
 * @param options - The note and its sidebar position.
 * @param context - The vault and the site.
 * @returns The converted page.
 */
export function convertDemoVaultNote(options: ConvertDemoVaultNoteOptions, context: DemoVaultNoteConversionContext): DemoVaultPage {
  const { body, properties } = splitFrontmatter(options.source);
  const toolkitSettings = readSettingsFromProperties(properties);
  const lines = body.split(/\r?\n/);
  const heading = findTitleHeading(lines);
  if (heading !== null) {
    // The page title is the heading, so the heading itself is dropped: Starlight renders the title above the body.
    lines.splice(heading.lineIndex, 1);
  }

  const title = heading?.title ?? getNoteTitleFromPath(context.notePath);
  const isTryMe = toolkitSettings.tryMe ?? body.split(/\r?\n/).some((line) => isCodeButtonFence(line));

  const bodyParts: string[] = [];
  if (isTryMe) {
    bodyParts.push(renderTryMeAside(context.openVaultRoute));
  }

  const shownProperties = getShownProperties(properties);
  if (shownProperties !== null) {
    bodyParts.push(`\`\`\`yaml title="Properties"\n${stringifyYaml(shownProperties).trimEnd()}\n\`\`\``);
  }

  bodyParts.push(convertMarkdownLines(lines, context).join('\n').trim());

  const frontmatter: Record<string, unknown> = { title };
  if (options.sidebarOrder !== null) {
    frontmatter['sidebar'] = { order: options.sidebarOrder };
  }

  return {
    markdown: `---\n${stringifyYaml(frontmatter).trimEnd()}\n---\n\n${bodyParts.filter((part) => part !== '').join('\n\n')}\n`,
    title,
    tryMe: isTryMe
  };
}

/**
 * Converts the Markdown of a note body, or of a callout's content, line by line.
 *
 * @param lines - The lines.
 * @param context - The vault and the site.
 * @returns The converted lines.
 */
export function convertMarkdownLines(lines: readonly string[], context: DemoVaultNoteConversionContext): string[] {
  const output: string[] = [];
  const state: LineConversionState = { callout: null, fence: null, isInBlockComment: false };

  for (const line of lines) {
    if (state.callout !== null) {
      // A callout runs for as long as its lines are quoted.
      if (line.startsWith('>')) {
        state.callout.lines.push(stripQuoteLevel(line));
        continue;
      }

      output.push(...renderCallout(state.callout, context));
      state.callout = null;
    }

    if (isBlockLineConsumed(line, state, output, context)) {
      continue;
    }

    const calloutMatch = CALLOUT_REG_EXP.exec(line);
    if (calloutMatch === null) {
      output.push(convertLinkReferenceDefinition(line, context) ?? convertInline(line, context));
    } else {
      state.callout = { lines: [], title: getMandatoryNamedGroup(calloutMatch, 'Title'), type: getMandatoryNamedGroup(calloutMatch, 'Type') };
    }
  }

  if (state.callout !== null) {
    output.push(...renderCallout(state.callout, context));
  }

  if (state.fence !== null) {
    output.push(...renderFence(state.fence, null, context));
  }

  return output;
}

/**
 * Returns a note's title from its path: the file name, without its extension and without a leading number.
 *
 * @param notePath - The note's path inside the vault.
 * @returns The title.
 */
export function getNoteTitleFromPath(notePath: string): string {
  const fileName = getLastSegment(notePath);
  const baseName = fileName.replace(/\.md$/i, '');
  const withoutNumber = baseName.replace(LEADING_NUMBER_REG_EXP, '');
  return withoutNumber === '' ? baseName : withoutNumber;
}

/**
 * Reads a note's docs-site settings from its frontmatter.
 *
 * @param source - The note's Markdown.
 * @returns The settings.
 */
export function readDemoVaultNoteSettings(source: string): DemoVaultNoteSettings {
  return readSettingsFromProperties(splitFrontmatter(source).properties);
}

/**
 * Returns the language a fenced code block is highlighted as on the site. A plugin's own block languages (a
 * `dataview` query, an `ad-note` admonition) are unknown to the site's highlighter, which renders them as plain text
 * with a build warning each, so the site can map them to the language their content is written in. An exact key wins
 * over a `*` pattern, and a longer pattern over a shorter one.
 *
 * @param language - The block's language, as its fence writes it.
 * @param codeBlockLanguages - The mapping.
 * @returns The language to highlight the block as: the mapped one, or `language` itself.
 */
export function resolveCodeBlockLanguage(language: string, codeBlockLanguages: CodeBlockLanguages | undefined): string {
  if (codeBlockLanguages === undefined || language === '') {
    return language;
  }

  const exact = Object.hasOwn(codeBlockLanguages, language) ? codeBlockLanguages[language] : undefined;
  if (exact !== undefined) {
    return exact;
  }

  let bestPrefixLength = -1;
  let best = language;
  for (const [key, mapped] of Object.entries(codeBlockLanguages)) {
    if (!key.endsWith('*')) {
      continue;
    }

    const prefix = key.slice(0, -1);
    if (!language.startsWith(prefix) || prefix.length <= bestPrefixLength) {
      continue;
    }

    bestPrefixLength = prefix.length;
    best = mapped;
  }

  return best;
}

/**
 * Turns a heading into the anchor Starlight gives it.
 *
 * @param heading - The heading text, as a link writes it.
 * @returns The anchor, without `#`.
 */
export function toHeadingAnchor(heading: string): string {
  return slug(heading);
}

/**
 * Turns one folder or file name into the route segment the generator writes it under.
 *
 * @param name - The name, without the `.md` extension.
 * @returns The route segment.
 */
export function toRouteSegment(name: string): string {
  const segment = slug(name.replace(LEADING_NUMBER_REG_EXP, ''));
  return segment === '' ? slug(name) : segment;
}

function convertInline(line: string, context: DemoVaultNoteConversionContext): string {
  // Code spans are kept verbatim: a `[[` written inside backticks is the syntax a note teaches, not a link.
  const parts = splitCodeSpans(line);
  const converted = parts.map((part) => part.isCode ? part.text : convertInlineText(part.text, context)).join('');
  return converted.replace(BLOCK_ID_REG_EXP, '');
}

function convertInlineText(text: string, context: DemoVaultNoteConversionContext): string {
  // Markdown links go first: a wikilink's output is a Markdown link, which must not be resolved a second time.
  const withoutComments = text.replaceAll(INLINE_COMMENT_REG_EXP, '');
  const withLinks = replaceMatches(withoutComments, MARKDOWN_LINK_REG_EXP, (match) =>
    renderLink({
      alias: getMandatoryNamedGroup(match, 'Text'),
      context,
      isEmbed: getMandatoryNamedGroup(match, 'Bang') === '!',
      isWikilink: false,
      rawDestination: getOptionalNamedGroup(match, 'AngleDestination') ?? getMandatoryNamedGroup(match, 'Destination'),
      title: getOptionalNamedGroup(match, 'Title') ?? ''
    }));
  const withWikilinks = replaceMatches(withLinks, WIKILINK_REG_EXP, (match) =>
    renderLink({
      alias: getOptionalNamedGroup(match, 'Alias'),
      context,
      isEmbed: getMandatoryNamedGroup(match, 'Bang') === '!',
      isWikilink: true,
      rawDestination: getMandatoryNamedGroup(match, 'Target'),
      title: ''
    }));
  return withWikilinks.replaceAll(HIGHLIGHT_REG_EXP, '<mark>$<Text></mark>');
}

// A link reference definition (`[require]: <../02 Core functions.md#require>`) keeps a link's destination apart from
// the link, so a table can stay narrow. Its destination is resolved like an inline link's, and the line keeps its label
// and title. One that cannot be resolved stays as written.
function convertLinkReferenceDefinition(line: string, context: DemoVaultNoteConversionContext): null | string {
  const match = LINK_REFERENCE_DEFINITION_REG_EXP.exec(line);
  if (match === null) {
    return null;
  }

  const destination = getOptionalNamedGroup(match, 'AngleDestination') ?? getMandatoryNamedGroup(match, 'Destination');
  const url = resolveLinkUrl(destination.trim(), context);
  return url === null ? line : `${getMandatoryNamedGroup(match, 'Prefix')}${url}${getMandatoryNamedGroup(match, 'Title')}`;
}

function escapeLinkText(text: string): string {
  return text.replaceAll(/[[\]]/g, String.raw`\$&`);
}

function findClosingRun(line: string, run: string, from: number): number {
  let searchFrom = from;
  for (;;) {
    const closeIndex = line.indexOf(run, searchFrom);
    if (closeIndex === -1) {
      return -1;
    }

    if (line[closeIndex + run.length] !== '`') {
      return closeIndex;
    }

    let next = closeIndex;
    while (line[next] === '`') {
      next++;
    }
    searchFrom = next;
  }
}

function findTitleHeading(lines: readonly string[]): null | TitleHeading {
  let fenceMarker: null | string = null;
  for (const [index, line] of lines.entries()) {
    if (fenceMarker !== null) {
      if (isFenceClose(line, fenceMarker)) {
        fenceMarker = null;
      }
      continue;
    }

    const fenceMatch = FENCE_REG_EXP.exec(line);
    if (fenceMatch !== null) {
      fenceMarker = getMandatoryNamedGroup(fenceMatch, 'Marker');
      continue;
    }

    const match = H1_REG_EXP.exec(line);
    if (match !== null) {
      return { lineIndex: index, title: getMandatoryNamedGroup(match, 'Title') };
    }
  }

  return null;
}

function getExtension(path: string): string {
  const fileName = getLastSegment(path);
  const dotIndex = fileName.lastIndexOf('.');
  return dotIndex === -1 ? '' : fileName.slice(dotIndex + 1).toLowerCase();
}

function getLastSegment(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function getShownProperties(properties: null | Record<string, unknown>): null | Record<string, unknown> {
  if (properties === null) {
    return null;
  }

  const shown = Object.fromEntries(Object.entries(properties).filter(([key]) => key !== TOOLKIT_FRONTMATTER_KEY));
  return Object.keys(shown).length === 0 ? null : shown;
}

function getWikilinkDefaultText(pathPart: string, subpath: string): string {
  return pathPart === '' ? subpath : getLastSegment(pathPart).replace(/\.md$/i, '');
}

// Handles a line that belongs to a fenced code block or a `%%` comment block, or opens one. Returns whether it did.
function isBlockLineConsumed(line: string, state: LineConversionState, output: string[], context: DemoVaultNoteConversionContext): boolean {
  if (state.fence !== null) {
    if (isFenceClose(line, state.fence.marker)) {
      output.push(...renderFence(state.fence, line, context));
      state.fence = null;
    } else {
      state.fence.lines.push(line);
    }
    return true;
  }

  if (state.isInBlockComment) {
    state.isInBlockComment = !line.includes('%%');
    return true;
  }

  const fenceMatch = FENCE_REG_EXP.exec(line);
  if (fenceMatch !== null) {
    state.fence = {
      indent: getMandatoryNamedGroup(fenceMatch, 'Indent'),
      info: getMandatoryNamedGroup(fenceMatch, 'Info').trim(),
      lines: [],
      marker: getMandatoryNamedGroup(fenceMatch, 'Marker')
    };
    return true;
  }

  if (line.trim() === '%%') {
    state.isInBlockComment = true;
    return true;
  }

  return false;
}

function isCodeButtonFence(line: string): boolean {
  const match = FENCE_REG_EXP.exec(line);
  return match !== null && getMandatoryNamedGroup(match, 'Info').trim() === CODE_BUTTON_LANGUAGE;
}

// A fence closes on a line of the same character, at least as long as the opening run, with no info string.
function isFenceClose(line: string, openingMarker: string): boolean {
  const match = FENCE_REG_EXP.exec(line);
  if (match === null) {
    return false;
  }

  const marker = getMandatoryNamedGroup(match, 'Marker');
  return openingMarker.startsWith(marker.charAt(0)) && marker.length >= openingMarker.length && getMandatoryNamedGroup(match, 'Info').trim() === '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseDestination(destination: string): ParsedDestination {
  const hashIndex = destination.indexOf('#');
  if (hashIndex === -1) {
    return { anchor: '', pathPart: destination, subpath: '' };
  }

  const subpath = destination.slice(hashIndex + 1);
  // `#^block-id` targets a block, which has no anchor on the site; `#A#B` targets the nested heading `B`.
  const anchor = subpath === '' || subpath.startsWith('^') ? '' : `#${toHeadingAnchor(safeDecode(subpath.slice(subpath.lastIndexOf('#') + 1)))}`;
  return { anchor, pathPart: destination.slice(0, hashIndex), subpath };
}

function readSettingsFromProperties(properties: null | Record<string, unknown>): DemoVaultNoteSettings {
  const toolkit = properties?.[TOOLKIT_FRONTMATTER_KEY];
  const docsSite = isRecord(toolkit) ? toolkit[DOCS_SITE_FRONTMATTER_KEY] : undefined;
  const tryMe = isRecord(docsSite) ? docsSite['try-me'] : undefined;
  const publish = isRecord(docsSite) ? docsSite['publish'] : undefined;
  return { publish: publish !== false, tryMe: typeof tryMe === 'boolean' ? tryMe : null };
}

function renderAttachmentEmbed(params: RenderAttachmentEmbedParams): null | string {
  const { alias, isWikilink, pathPart, shownText, title, url } = params;
  const extension = getExtension(pathPart);
  if (IMAGE_EXTENSIONS.has(extension)) {
    // `![[image.png|300]]` gives a width, not alt text.
    const altText = isWikilink && (alias === null || /^\d+(?:x\d+)?$/.test(alias)) ? '' : shownText;
    return `![${altText}](${url}${title})`;
  }

  return VIDEO_EXTENSIONS.has(extension) ? `<video controls src="${url}"></video>` : null;
}

function renderCallout(callout: CalloutState, context: DemoVaultNoteConversionContext): string[] {
  const { lines: contentLines, title, type } = callout;
  const normalizedType = type.trim().toLowerCase();
  const variant = OBSIDIAN_CALLOUT_ASIDE_VARIANTS.get(normalizedType) ?? 'note';
  const shownTitle = title.trim() === '' ? normalizedType.charAt(0).toUpperCase() + normalizedType.slice(1) : convertInline(title.trim(), context);
  const content = convertMarkdownLines(contentLines, context);
  // An aside nested in this one closes with `:::`, so this one takes one colon more than the deepest inside it.
  const innerColons = Math.max(MIN_DIRECTIVE_COLONS - 1, ...content.map((line) => /^:{3,}/.exec(line)?.[0].length ?? 0));
  const colons = ':'.repeat(innerColons + 1);
  return [`${colons}${variant}[${shownTitle.replaceAll(/[[\]]/g, String.raw`\$&`)}]`, ...content, colons];
}

function renderFence(fence: FenceState, closingLine: null | string, context: DemoVaultNoteConversionContext): string[] {
  if (fence.info !== CODE_BUTTON_LANGUAGE) {
    return [`${fence.indent}${fence.marker}${renderFenceInfo(fence.info, context)}`, ...fence.lines, ...(closingLine === null ? [] : [closingLine])];
  }

  // A `code-button` block is a button in the vault, running the code under it. The site cannot run it, so it shows
  // the code, titled with the button's caption.
  const { body, properties } = splitFrontmatter(fence.lines.join('\n'));
  const caption = typeof properties?.['caption'] === 'string' ? properties['caption'] : 'Run';
  const code = body.replace(/^\r?\n/, '').trimEnd();
  const marker = '`'.repeat(Math.max(MIN_FENCE_MARKER_LENGTH, ...[...code.matchAll(/`{3,}/g)].map((match) => match[0].length + 1)));
  return [`${marker}ts title=${JSON.stringify(`Button: ${caption}`)}`, ...(code === '' ? [] : code.split('\n')), marker];
}

// The info string's first word is the language; whatever follows it (a `title="..."`) is kept.
function renderFenceInfo(info: string, context: DemoVaultNoteConversionContext): string {
  const languageEnd = /\s/.exec(info)?.index ?? info.length;
  const language = info.slice(0, languageEnd);
  return `${resolveCodeBlockLanguage(language, context.codeBlockLanguages)}${info.slice(languageEnd)}`;
}

function renderLink(params: RenderLinkParams): null | string {
  const { alias, context, isEmbed, isWikilink, rawDestination, title } = params;
  const destination = rawDestination.trim();
  if (!isWikilink && (destination === '' || SCHEME_REG_EXP.test(destination) || destination.startsWith('/') || destination.startsWith('//'))) {
    return null;
  }

  const { anchor, pathPart, subpath } = parseDestination(destination);
  // Only a wikilink can have no text: a Markdown link always has its brackets.
  const text = alias ?? getWikilinkDefaultText(pathPart, subpath);
  const shownText = isWikilink ? escapeLinkText(text) : text;

  if (pathPart === '') {
    // A link to a heading of this same note.
    return anchor === '' ? text : `[${shownText}](${anchor}${title})`;
  }

  const target = context.resolveLink(safeDecode(pathPart), isWikilink);
  if (target === null) {
    // A link to a note the vault does not have renders as its text, the way Obsidian shows an unresolved link in
    // reading view: the site has no page to send it to. An unresolved embed renders as its alt text too: left as
    // written, its relative path is read by Astro as an image to import, and the whole build fails with ImageNotFound.
    return text;
  }

  if (target.kind === 'note') {
    // A note embed shows the note inline in Obsidian; the site links to its page instead.
    return `[${shownText}](${target.route}${anchor}${title})`;
  }

  const embed = isEmbed ? renderAttachmentEmbed({ ...params, pathPart, shownText, url: target.embedUrl }) : null;
  return embed ?? `[${shownText === '' ? getLastSegment(pathPart) : shownText}](${target.url}${title})`;
}

function renderTryMeAside(openVaultRoute: null | string): string {
  const openVault = openVaultRoute === null ? 'open the demo vault' : `[open the demo vault](${openVaultRoute})`;
  return `:::tip[Try this in Obsidian]\nThis page is a note of the plugin's demo vault, and its buttons run only there: ${openVault} and open this note in Obsidian to try it.\n:::`;
}

function replaceMatches(text: string, regExp: RegExp, replacer: (match: RegExpExecArray) => null | string): string {
  let result = '';
  let lastIndex = 0;
  for (const match of text.matchAll(regExp)) {
    result += text.slice(lastIndex, match.index);
    result += replacer(match) ?? match[0];
    lastIndex = match.index + match[0].length;
  }

  return result + text.slice(lastIndex);
}

function resolveLinkUrl(destination: string, context: DemoVaultNoteConversionContext): null | string {
  if (destination === '' || SCHEME_REG_EXP.test(destination) || destination.startsWith('/')) {
    return null;
  }

  const { anchor, pathPart } = parseDestination(destination);
  if (pathPart === '') {
    return anchor === '' ? null : anchor;
  }

  const target = context.resolveLink(safeDecode(pathPart), false);
  if (target === null) {
    return null;
  }

  return target.kind === 'note' ? `${target.route}${anchor}` : target.url;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function splitCodeSpans(line: string): CodeSpanPart[] {
  const parts: CodeSpanPart[] = [];
  let textStart = 0;
  let index = 0;
  while (index < line.length) {
    // A Markdown link whose text holds a code span is still a link: [`{{uuid}}`](<./uuid.md>) is skipped whole, so its
    // code span is never split out of it, and the link is resolved with the rest of the text.
    if (line[index] === '[') {
      MARKDOWN_LINK_AT_INDEX_REG_EXP.lastIndex = index;
      const linkMatch = MARKDOWN_LINK_AT_INDEX_REG_EXP.exec(line);
      if (linkMatch !== null) {
        index += linkMatch[0].length;
        continue;
      }
    }

    if (line[index] !== '`') {
      index++;
      continue;
    }

    let runEnd = index;
    while (line[runEnd] === '`') {
      runEnd++;
    }

    const run = line.slice(index, runEnd);
    const closeIndex = findClosingRun(line, run, runEnd);
    if (closeIndex === -1) {
      index = runEnd;
      continue;
    }

    parts.push({ isCode: false, text: line.slice(textStart, index) }, { isCode: true, text: line.slice(index, closeIndex + run.length) });
    index = closeIndex + run.length;
    textStart = index;
  }

  parts.push({ isCode: false, text: line.slice(textStart) });
  return parts;
}

function splitFrontmatter(source: string): SplitFrontmatterResult {
  const match = FRONTMATTER_REG_EXP.exec(source);
  if (match === null) {
    return { body: source, properties: null };
  }

  const parsed: unknown = parseYaml(getMandatoryNamedGroup(match, 'Yaml'));
  return { body: source.slice(match[0].length), properties: isRecord(parsed) ? parsed : null };
}

function stripQuoteLevel(line: string): string {
  return line.replace(/^> ?/, '');
}
