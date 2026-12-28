import {TranslationMeta} from '../model/translation-feedback';

/** Traduction retrouvée dans le texte rendu d'une réponse : positions `[start, end[` dans `textContent`. */
export interface TranslationRange {
	start: number;
	end: number;
	translation: TranslationMeta;
	/** Rang de la traduction dans celles du message, toutes comprises (y compris les introuvables). */
	translationIndex: number;
}

/**
 * Retrouve chaque traduction dans le texte rendu de la réponse (`textContent` du Markdown affiché). Les espacements
 * peuvent différer (paragraphes, retours à la ligne) ; une traduction introuvable (reformulée par l'agent) est ignorée.
 */
export function findTranslations(text: string, translations: TranslationMeta[] | undefined): TranslationRange[] {
	const ranges: TranslationRange[] = [];
	for (const [translationIndex, translation] of (translations ?? []).entries()) {
		const words = translation.translatedText?.trim().split(/\s+/).filter(Boolean) ?? [];
		if (!words.length) continue;
		const pattern = new RegExp(words.map(escapeRegExp).join('\\s+'), 'gu');
		for (const match of text.matchAll(pattern)) {
			const range = {start: match.index, end: match.index + match[0].length, translation, translationIndex};
			if (!ranges.some(other => range.start < other.end && other.start < range.end)) {
				ranges.push(range);
				break;
			}
		}
	}
	return ranges.sort((a, b) => a.start - b.start);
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
