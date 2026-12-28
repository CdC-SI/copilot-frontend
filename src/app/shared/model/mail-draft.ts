import {ArtifactFormat} from './artifact';

/** Outil d'envoi d'un e-mail (F25b) : son approbation est modifiable (`editable`), le brouillon est dans ses arguments. */
export const SEND_EMAIL_TOOL = 'send_email';

/** Pièce jointe d'un e-mail : document de la conversation exporté au format donné, ou pièce jointe de la conversation. */
export type MailAttachment = {artifactId: string; format: ArtifactFormat} | {filename: string};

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
	const attachments = Array.isArray(args.attachments) ? (args.attachments as unknown[]).filter(isAttachment) : [];
	return {to: strings(args.to), cc: strings(args.cc), subject: text(args.subject), body: text(args.body), attachments};
}

function isAttachment(value: unknown): value is MailAttachment {
	const item = value as Partial<{artifactId: unknown; format: unknown; filename: unknown}> | null;
	return typeof item?.filename === 'string' || (typeof item?.artifactId === 'string' && typeof item.format === 'string');
}
