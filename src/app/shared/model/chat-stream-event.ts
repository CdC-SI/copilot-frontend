import {MessageSource} from './chat-history';
import {SseEvent} from '../utils/sse-parser';
import {ToolResultStatus} from './tool-step';
import {TranslationMeta} from './translation-feedback';

/**
 * Événements du flux de réponse du backend (T1), envoyés en SSE sous la forme `event: <type>` + `data: <json>`.
 * Ordre : `start`, puis le contenu (dont les appels d'outils), puis un seul événement terminal : `done` (émis après
 * l'enregistrement de l'échange) ou `error` (rien n'est enregistré). Le flux peut rester ouvert après `done`
 * (génération du titre). Chaque événement porte un identifiant (`id`, T6) : le dernier reçu permet de reprendre le flux
 * d'une génération en cours après une coupure (`Last-Event-ID`).
 */
export type ChatStreamEvent = ChatStreamEventBody & {id?: string};

type ChatStreamEventBody =
	| {type: 'start'; data: {conversationId?: string; messageId: string}}
	| {type: 'status'; data: {code: string; label: string}}
	| {type: 'text_delta'; data: {text: string}}
	| {type: 'source'; data: MessageSource}
	/**
	 * Première citation d'une source (F2a), émise avant le `text_delta` qui contient son marqueur `[^n]`. La source
	 * porte déjà `citation: n` ; les `source` de fin de réponse la répètent (avec les sources non citées).
	 */
	| {type: 'citation'; data: {n: number; source: MessageSource}}
	| {type: 'suggestion'; data: {text: string}}
	| {type: 'workspace'; data: {name: string}}
	/** Traduction de zia-translation du tour (un événement par appel de `translate_text`) : les pouces notent la traduction. */
	| {type: 'translation'; data: TranslationMeta}
	/** Appel d'outil annoncé avant son exécution ; toujours suivi d'un `tool_result` de même `id` (sauf interruption). */
	| {type: 'tool_call'; data: {id: string; name: string; arguments: Record<string, unknown>}}
	| {type: 'tool_result'; data: {id: string; name: string; status: ToolResultStatus; durationMs: number; documentCount: number}}
	/**
	 * Outil suspendu jusqu'à la décision de l'utilisateur, au plus tard jusqu'à `expiresAt` (ISO-8601 UTC) ;
	 * `conversationGrantAllowed` : la décision `APPROVE_FOR_CONVERSATION` est acceptée ; `editable` : les arguments peuvent être
	 * modifiés et renvoyés avec `APPROVE` (brouillon d'e-mail de `send_email`).
	 */
	| {
			type: 'approval_required';
			data: {
				id: string;
				approvalId: string;
				name: string;
				arguments: Record<string, unknown>;
				expiresAt: string;
				conversationGrantAllowed?: boolean;
				editable?: boolean;
			};
	  }
	| {type: 'done'; data: {messageId: string; interrupted: boolean}}
	| {type: 'error'; data: {code: string; message?: string}};

export type ChatStreamEventType = ChatStreamEvent['type'];

const EVENT_TYPES: ReadonlySet<string> = new Set<ChatStreamEventType>([
	'start',
	'status',
	'text_delta',
	'source',
	'citation',
	'suggestion',
	'workspace',
	'translation',
	'tool_call',
	'tool_result',
	'approval_required',
	'done',
	'error'
]);

/** Convertit un événement SSE en événement typé ; `null` pour un type inconnu (ignoré, compatibilité ascendante). */
export const toChatStreamEvent = ({event, data, id}: SseEvent): ChatStreamEvent | null =>
	EVENT_TYPES.has(event) ? ({type: event, data: JSON.parse(data), ...(id !== undefined && {id})} as ChatStreamEvent) : null;
