import {Injectable, inject} from '@angular/core';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {Observable} from 'rxjs';
import {HttpClient, HttpEvent} from '@angular/common/http';
import {AttachmentUploadResponse, ChatTitle, Conversation} from '../model/chat-history';
import {ChatMessage} from '../model/chat-message';
import {ToolApprovalDecision} from '../model/tool-step';

@Injectable({
	providedIn: 'root'
})
export class ConversationService {
	private readonly config = inject(ConfigurationService);
	private readonly http = inject(HttpClient);

	getConversationTitles(): Observable<ChatTitle[]> {
		return this.http.get<ChatTitle[]>(this.config.backendApi('/conversations/titles'));
	}

	getConversation(id: string): Observable<Conversation> {
		return this.http.get<Conversation>(this.config.backendApi(`/conversations/${id}`));
	}

	init(messages: ChatMessage[]) {
		return this.http.post(this.config.backendApi('/conversations/init'), messages);
	}

	update(id: string, messages: ChatMessage[]) {
		this.http.put(this.config.backendApi(`/conversations/${id}`), messages).subscribe();
	}

	/** Arrête une génération en cours (202) ; 404 si elle est inconnue ou déjà terminée. */
	stopGeneration(conversationId: string, messageId: string): Observable<void> {
		return this.http.post<void>(this.config.backendApi(`/conversations/${conversationId}/generations/${messageId}/stop`), null);
	}

	/**
	 * Décision sur un appel d'outil soumis à approbation (204) ; 404 si la demande est expirée, annulée ou déjà tranchée.
	 * `args` : arguments modifiés par l'utilisateur (approbation `editable`, avec `APPROVE`).
	 */
	decideToolApproval(conversationId: string, approvalId: string, decision: ToolApprovalDecision, args?: Record<string, unknown>): Observable<void> {
		return this.http.post<void>(this.config.backendApi(`/conversations/${conversationId}/approvals/${approvalId}`), {decision, ...(args && {arguments: args})});
	}

	/** Brouillon d'e-mail au format `.eml`, à ouvrir dans Outlook (F25d). */
	mailDraft(conversationId: string, draft: Record<string, unknown>): Observable<Blob> {
		return this.http.post(this.config.backendApi(`/conversations/${conversationId}/mail/draft`), draft, {responseType: 'blob'});
	}

	deleteConversation(id: string) {
		return this.http.delete<void>(this.config.backendApi(`/conversations/${id}`));
	}

	renameConversation(id: string, newTitle: string): Observable<void> {
		return this.http.put<void>(this.config.backendApi(`/conversations/titles/${id}`), {newTitle});
	}

	uploadAttachments(currentConversation: ChatTitle, ...files: File[]): Observable<HttpEvent<AttachmentUploadResponse>> {
		const convId = currentConversation ? currentConversation.conversationId : undefined;
		let params = {};
		if (convId) {
			params = {conversationId: convId};
		}
		const formData = new FormData();
		files.forEach(file => formData.append('files', file, file.name));
		return this.http.post<AttachmentUploadResponse>(this.config.backendApi(`/conversations/attachments`), formData, {
			params,
			reportProgress: true,
			observe: 'events'
		});
	}

	deleteAttachment(attachmentId: number) {
		return this.http.delete<void>(this.config.backendApi(`/conversations/attachments/${attachmentId}`));
	}

	getConversationAttachmentsStatus(conversationId: string): Observable<AttachmentUploadResponse> {
		return this.http.get<AttachmentUploadResponse>(this.config.backendApi(`/conversations/${conversationId}/attachments`));
	}

	downloadAttachment(conversationId: string, attachmentId: number): Observable<Blob> {
		return this.http.get(this.config.backendApi(`/conversations/${conversationId}/attachments/${attachmentId}`), {
			responseType: 'blob'
		});
	}
}
