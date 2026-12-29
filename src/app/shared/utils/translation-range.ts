import {marked} from 'marked';
import {TranslationMeta} from '../model/translation-feedback';
import {segmenter} from './sentence-context';

/** Lettre, chiffre ou marque combinante : caractère d'un mot. */
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;

/** Traduction retrouvée dans le texte rendu d'une réponse : positions `[start, end[` dans `textContent`. */
export interface TranslationRange {
	start: number;
	end: number;
	translation: TranslationMeta;
	/** Rang de la traduction dans celles du message, toutes comprises (y compris les introuvables). */
	translationIndex: number;
}

/**
 * Retrouve chaque traduction dans le texte rendu de la réponse (`textContent` du Markdown affiché) : la traduction est
 * rendue comme la réponse avant la recherche. Les espacements peuvent différer (paragraphes, retours à la ligne) ; la
 * traduction ne commence ni ne finit à l'intérieur d'un mot (limites de mot de sa langue). Une traduction introuvable
 * (reformulée par l'agent) est ignorée.
 */
export function findTranslations(text: string, translations: TranslationMeta[] | undefined): TranslationRange[] {
	const ranges: TranslationRange[] = [];
	const boundaries = new Map<string | undefined, Set<number>>();
	/** Position hors d'un mot : entre deux caractères qui ne sont pas tous deux des lettres ou chiffres, ou limite de mot de la langue. */
	const atWordBoundary = (position: number, locale?: string): boolean => {
		if (!WORD_CHAR.test(text.charAt(position - 1)) || !WORD_CHAR.test(text.charAt(position))) return true;
		if (!boundaries.has(locale)) boundaries.set(locale, new Set([...segmenter(locale, 'word').segment(text)].map(s => s.index)));
		return boundaries.get(locale).has(position);
	};
	for (const [translationIndex, translation] of (translations ?? []).entries()) {
		const pattern = textPattern(renderedText(translation.translatedText ?? ''));
		if (!pattern) continue;
		const locale = translation.metadata?.targetLanguage;
		for (const match of text.matchAll(pattern)) {
			const range = {start: match.index, end: match.index + match[0].length, translation, translationIndex};
			if (!atWordBoundary(range.start, locale) || !atWordBoundary(range.end, locale)) continue;
			if (!ranges.some(other => range.start < other.end && other.start < range.end)) {
				ranges.push(range);
				break;
			}
		}
	}
	return ranges.sort((a, b) => a.start - b.start);
}

/** Première occurrence de `passage` dans `text[from, to[`, aux espacements près ; `undefined` : introuvable. */
export function findPassage(text: string, passage: string, from = 0, to = text.length): {start: number; end: number} | undefined {
	const pattern = textPattern(passage);
	const match = pattern?.exec(text.slice(from, to));
	return match ? {start: from + match.index, end: from + match.index + match[0].length} : undefined;
}

/** Texte affiché d'un Markdown (rendu comme la réponse par `<markdown>`, options par défaut de `marked`). */
function renderedText(markdown: string): string {
	const html = marked.parse(markdown, {async: false});
	return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
}

/** Recherche de `text` aux espacements près ; `null` pour un texte vide. */
function textPattern(text: string): RegExp | null {
	const words = text.trim().split(/\s+/).filter(Boolean);
	return words.length ? new RegExp(words.map(escapeRegExp).join('\\s+'), 'gu') : null;
}

/** Position dans `container.textContent` d'un point du DOM (début ou fin d'une sélection). */
export function textOffset(container: Node, node: Node, offset: number): number {
	const range = document.createRange();
	range.selectNodeContents(container);
	range.setEnd(node, offset);
	return range.toString().length;
}

/** Plage du DOM couvrant les positions `[start, end[` de `container.textContent` ; `null` hors du texte. */
export function rangeFromOffsets(container: Node, start: number, end: number): Range | null {
	const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	let position = 0;
	let started = false;
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		const length = node.data.length;
		if (!started && start <= position + length) {
			range.setStart(node, start - position);
			started = true;
		}
		if (started && end <= position + length) {
			range.setEnd(node, end - position);
			return range;
		}
		position += length;
	}
	return null;
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
