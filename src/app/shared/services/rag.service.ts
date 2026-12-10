import {Injectable, inject} from '@angular/core';
import {ChatRequest} from '../model/rag';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {Observable, filter, map} from 'rxjs';
import {SseClientService} from './sse-client.service';
import {ChatStreamEvent, toChatStreamEvent} from '../model/chat-stream-event';
import {SseEvent} from '../utils/sse-parser';

@Injectable({
	providedIn: 'root'
})
export class RagService {
	private readonly config = inject(ConfigurationService);
	private readonly sseClient = inject(SseClientService);

	/** Flux des événements typés de la réponse ; se désabonner annule la génération côté client. */
	process(ragRequest: ChatRequest): Observable<ChatStreamEvent> {
		return this.typed(this.sseClient.post(this.config.backendApi('/conversations'), this.buildFormDataFromChatRequest(ragRequest)));
	}

	/**
	 * Reprise du flux d'une génération en cours (T6) après l'événement `lastEventId` (depuis le début s'il est absent).
	 * Erreur 404 si la génération est terminée ou inconnue : relire alors la conversation.
	 */
	resume(conversationId: string, messageId: string, lastEventId?: string): Observable<ChatStreamEvent> {
		const url = this.config.backendApi(`/conversations/${encodeURIComponent(conversationId)}/generations/${encodeURIComponent(messageId)}/events`);
		return this.typed(this.sseClient.get(url, lastEventId === undefined ? {} : {'Last-Event-ID': lastEventId}));
	}

	private typed(events: Observable<SseEvent>): Observable<ChatStreamEvent> {
		return events.pipe(
			map(toChatStreamEvent),
			filter((event): event is ChatStreamEvent => event !== null)
		);
	}

	private buildFormDataFromChatRequest(ragRequest: ChatRequest): FormData {
		const fd = new FormData();

		// required
		fd.append('query', ragRequest.query);

		// optional
		this.append(fd, 'language', ragRequest.language);
		this.append(fd, 'conversationId', ragRequest.conversationId);
		this.append(fd, 'workspace', ragRequest.workspace);
		this.append(fd, 'replaceMessageId', ragRequest.replaceMessageId);

		return fd;
	}

	private append(fd: FormData, key: string, value: string | undefined | null) {
		if (value !== undefined && value !== null) {
			fd.append(key, String(value));
		}
	}
}
