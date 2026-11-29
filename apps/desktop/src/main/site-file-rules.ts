import type { SiteFileRule } from '@assetforge/contracts';
import { EXTRACT_LIMITS, extractionCode, readExtraction, type Extraction } from './site-extraction.js';

/** Data-only XPath action, run in the same isolated world as extraction. No page-owned method is invoked. */
const CLICK_SCRIPT = `function(input) {
  var xpath = JSON.parse(input);
  var found;
  try { found = Document.prototype.evaluate.call(document, xpath, document, null, 7, null); }
  catch (error) {
    if (['SyntaxError', 'TypeError', 'NamespaceError'].includes(error.name)) return 'invalid';
    throw error;
  }
  var target = XPathResult.prototype.snapshotItem.call(found, 0);
  if (!target) return 'missing';
  if (!(target instanceof HTMLElement)) return 'invalid';
  HTMLElement.prototype.click.call(target);
  return 'clicked';
}`;

/**
 * Builds a click action with its expression encoded as JSON data.
 * @param xpath the click target expression
 * @returns isolated-world code with no executable profile input
 */
export function siteClickCode(xpath: string): string {
  return `(${CLICK_SCRIPT})(${JSON.stringify(JSON.stringify(xpath))})`;
}

/** Stateful rule execution for one page load; a click is never repeated by polling. */
export class SiteFileRuleReader {
  private readonly clicked = new Set<number>();
  private readonly pending = new Set<number>();
  /** Whether any activated rule still lacks a usable original. */
  get waiting(): boolean {
    return this.pending.size > 0;
  }

  /**
   * Keeps the page evaluator, selected rules and the load's cancellation guard.
   * @param evaluate evaluates code in the isolated world
   * @param rules the configured file rules
   * @param name the merged result query
   * @param ended checks completion before any further browser action
   * @param usable validates a selected file address against its document base
   */
  constructor(
    private readonly evaluate: (code: string) => Promise<unknown>,
    private readonly rules: readonly SiteFileRule[],
    private readonly name: string,
    private readonly ended: () => boolean,
    private readonly usable: (value: string, base: string) => boolean,
  ) {}

  /**
   * Reads matching rules and merges their values; absent click targets are skipped on this poll.
   * @returns the merged results, invalid expression, or null while the document cannot be read
   */
  async read(): Promise<Extraction | null> {
    const values: string[] = [];
    let baseUrl = '';
    for (const [index, rule] of this.rules.entries()) {
      if (this.ended()) return null;
      const activation = await this.activate(index, rule);
      if (activation === 'invalid') return { kind: 'invalid', query: this.name };
      if (activation === 'missing') continue;
      if (this.ended()) return null;
      const extraction = readExtraction(await this.evaluate(extractionCode({ [this.name]: rule.xpath })), [this.name]);
      if (extraction === null || extraction.kind === 'invalid') return extraction;
      baseUrl = extraction.baseUrl;
      const found = extraction.results[this.name] ?? [];
      if (this.clicked.has(index)) {
        if (found.some((value) => this.usable(value, baseUrl))) this.pending.delete(index);
        else this.pending.add(index);
      }
      values.push(...found.slice(0, EXTRACT_LIMITS.maxResults - values.length));
    }
    return { kind: 'results', results: { [this.name]: values }, counts: { [this.name]: values.length }, baseUrl };
  }

  /**
   * Activates a rule once; an ambiguous response after navigation is never retried as a second click.
   * @param index the rule position
   * @param rule the optional click configuration
   * @returns whether the action ran, had no target, or had an invalid expression/target
   */
  private async activate(index: number, rule: SiteFileRule): Promise<'clicked' | 'missing' | 'invalid'> {
    if (!rule.clickBeforeExtraction || this.clicked.has(index)) return 'clicked';
    this.clicked.add(index);
    this.pending.add(index);
    const response = await this.evaluate(siteClickCode(rule.clickXPath));
    if (response === 'clicked') return response;
    this.clicked.delete(index);
    this.pending.delete(index);
    return response === 'missing' ? 'missing' : 'invalid';
  }
}
