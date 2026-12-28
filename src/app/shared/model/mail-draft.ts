import {ArtifactFormat} from './artifact';

/** Outil d'envoi d'un e-mail (F25b) : son approbation est modifiable (`editable`), le brouillon est dans ses arguments. */
export const SEND_EMAIL_TOOL = 'send_email';

/**
 * Pièce jointe d'un e-mail : document de la conversation (format absent : DOCX pour un document, PPTX pour une
 * présentation, comme le backend), ou pièce jointe de la conversation (nom exact). `invalid` : pièce jointe proposée
 * mais non reconnue (valeur brute en JSON), à retirer avant l'envoi.
 */
export type MailAttachment = {artifactId: string; format?: ArtifactFormat} | {filename: string} | {invalid: string};

/** Brouillon d'e-mail (`arguments` de `send_email`) ; `body` en Markdown. */
export interface MailDraft {
	to: string[];
	cc: string[];
	subject: string;
	body: string;
	attachments: MailAttachment[];
}

/** Brouillon lu dans les arguments de l'outil (valeurs absentes ou mal typées : vides). */
export function toMailDraft(args: Partial<Record<keyof MailDraft, unknown>>): MailDraft {
	const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
	const text = (value: unknown): string => (typeof value === 'string' ? value : '');
	const attachments = Array.isArray(args.attachments)
		? (args.attachments as unknown[]).map(toAttachment).filter((attachment): attachment is MailAttachment => attachment !== null)
		: [];
	return {to: strings(args.to), cc: strings(args.cc), subject: text(args.subject), body: text(args.body), attachments};
}

/**
 * Comme le backend, un `artifactId` non vide prime sur `filename` ; le format est gardé tel quel (refusé par le backend
 * s'il est inconnu). Une valeur non reconnue est signalée (`invalid`) plutôt qu'ignorée : l'e-mail partirait sans elle.
 */
function toAttachment(value: unknown): MailAttachment | null {
	if (value === null || value === undefined) return null;
	const item = value as Partial<Record<'artifactId' | 'format' | 'filename', unknown>>;
	if (typeof item.artifactId === 'string' && item.artifactId.trim()) {
		const format = typeof item.format === 'string' && item.format.trim() ? (item.format.trim().toLowerCase() as ArtifactFormat) : undefined;
		return format ? {artifactId: item.artifactId, format} : {artifactId: item.artifactId};
	}
	return typeof item.filename === 'string' && item.filename.trim() ? {filename: item.filename} : {invalid: JSON.stringify(value)};
}
