import {CdkTrapFocus} from '@angular/cdk/a11y';
import {DatePipe, DecimalPipe, NgTemplateOutlet} from '@angular/common';
import {ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input} from '@angular/core';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import {Artifact, PRESENTATION} from '../../shared/model/artifact';
import {Attachment, MessageSource} from '../../shared/model/chat-history';
import {ChatMessageSource} from '../../shared/model/chat-message';
import {ConversationService} from '../../shared/services/conversation.service';
import {UploadService} from '../../shared/services/upload.service';
import {sortSourcesByCitation} from '../../shared/utils/citations';
import {openOrDownloadBlob} from '../../shared/utils/file-download.utils';
import {uploadErrorKey} from '../../shared/utils/upload-error.utils';
import {ArtifactsStore} from '../artifacts/artifacts.store';
import {ChatAttachmentsStore} from '../chat-attachments.store';
import {ChatStore} from '../chat.store';
import {FileKind, fileKind} from '../chat-composer/chat-attachments/chat-attachments.component';
import {ContentPanelStore} from './content-panel.store';

/** Sources listées : celles d'une réponse (citées d'abord), avec la question posée pour les situer. */
interface AnswerSources {
	owner: string;
	question?: string;
	sources: MessageSource[];
}

/**
 * Liste du panneau « Contenu » (F31) : documents produits par ZIA, pièces jointes envoyées et sources d'une réponse
 * (celle dont une source a été ouverte en dernier, sinon la dernière réponse sourcée). Chaque élément s'ouvre dans le
 * panneau, avec retour à cette liste ; une source que le panneau ne sait pas résoudre garde son lien ou son
 * téléchargement. En surcouche (`overlay`), le focus reste dans le panneau.
 */
@Component({
	selector: 'zco-content-panel',
	templateUrl: './content-panel.component.html',
	styleUrl: './content-panel.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [DatePipe, DecimalPipe, NgTemplateOutlet, MatButton, MatIconButton, MatIcon, MatTooltip, TranslatePipe],
	hostDirectives: [CdkTrapFocus],
	host: {
		role: 'complementary',
		'[attr.aria-labelledby]': '"content-panel-title"'
	}
})
export class ContentPanelComponent {
	readonly overlay = input(false);
	protected readonly store = inject(ContentPanelStore);
	protected readonly documents = computed(() => this.artifacts.artifacts());
	protected readonly attachments = computed(() => this.attachmentsStore.sent());
	protected readonly answer = computed<AnswerSources | null>(() => {
		const messages = this.chat.messages();
		const id = this.store.answerId();
		const withSources = (index: number) => messages[index]?.source !== ChatMessageSource.USER && !!messages[index]?.sources?.length;
		let index = id ? messages.findIndex(message => message.clientId === id) : -1;
		if (!withSources(index)) {
			index = messages.length - 1;
			while (index >= 0 && !withSources(index)) index--;
		}
		if (index < 0) return null;
		const previous = messages[index - 1];
		return {
			owner: messages[index].clientId,
			question: previous?.source === ChatMessageSource.USER ? previous.message : undefined,
			sources: sortSourcesByCitation(messages[index].sources ?? [])
		};
	});
	protected readonly empty = computed(() => !this.documents().length && !this.attachments().length && !this.answer());
	/** Pièces jointes encore en traitement après la dernière vérification : rafraîchissement manuel proposé. */
	protected readonly timedOut = computed(() => this.chat.attachmentsPollingTimedOut() && this.attachments().some(item => item.status === 'PENDING'));
	protected readonly chat = inject(ChatStore);
	private readonly artifacts = inject(ArtifactsStore);
	private readonly attachmentsStore = inject(ChatAttachmentsStore);
	private readonly viewer = inject(SourceViewerStore);
	private readonly conversationService = inject(ConversationService);
	private readonly uploadService = inject(UploadService);
	private readonly notif = inject(ObNotificationService);
	private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

	constructor() {
		const focusTrap = inject(CdkTrapFocus, {self: true});
		effect(() => (focusTrap.enabled = this.overlay()));
		// À l'ouverture (et au retour d'un élément) : focus sur l'élément lu, sinon sur le titre.
		afterNextRender(
			() => {
				const key = this.store.lastKey();
				const item = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[data-key]')).find(element => element.dataset['key'] === key);
				(item ?? this.host.nativeElement.querySelector<HTMLElement>('#content-panel-title'))?.focus({preventScroll: !item});
			},
			{injector: inject(Injector)}
		);
	}

	protected isPresentation(artifact: Artifact): boolean {
		return artifact.type === PRESENTATION;
	}

	protected kind(attachment: Attachment): FileKind {
		return fileKind(attachment.fileName);
	}

	protected canOpen(attachment: Attachment): boolean {
		return attachment.status === 'PROCESSED' && attachment.id !== undefined;
	}

	protected failureKey(attachment: Attachment): string {
		return attachment.errorCode ? uploadErrorKey(attachment.errorCode) : 'attachment.failed';
	}

	protected opensInViewer(source: MessageSource): boolean {
		return SourceViewerStore.canOpen(source);
	}

	protected sourceTitle(source: MessageSource): string {
		return source.title || source.link?.split('/').pop() || source.link;
	}

	protected openArtifact(artifact: Artifact): void {
		this.store.opened(`artifact:${artifact.id}`);
		this.artifacts.open(artifact.id);
	}

	/** Pièce jointe ouverte dans le panneau des sources, avec les autres pièces jointes lisibles pour précédent / suivant. */
	protected openAttachment(attachment: Attachment): void {
		const conversationId = this.chat.currentConversation()?.conversationId;
		if (!conversationId || !this.canOpen(attachment)) return;
		const readable = this.attachments().filter(item => this.canOpen(item));
		this.store.opened(
			`attachment:${attachment.id}`,
			readable.map(item => `attachment:${item.id}`)
		);
		this.viewer.openFiles(
			readable.map(item => ({title: item.fileName ?? '', load: () => this.conversationService.downloadAttachment(conversationId, item.id)})),
			readable.indexOf(attachment)
		);
	}

	protected openSource(answer: AnswerSources, source: MessageSource, index: number): void {
		const keys = answer.sources.flatMap((item, i) => (SourceViewerStore.canOpen(item) ? [`source:${i}`] : []));
		this.store.opened(`source:${index}`, keys);
		this.viewer.open(
			source,
			answer.sources.filter(item => SourceViewerStore.canOpen(item)),
			answer.owner
		);
	}

	/** Fichier source que le panneau ne sait pas résoudre : téléchargé, comme dans la liste des sources de la réponse. */
	protected downloadSource(source: MessageSource): void {
		this.uploadService.downloadSourceDocument(source.link).subscribe({
			next: blob => openOrDownloadBlob(blob, source.link.split('/').pop() ?? source.link),
			error: () => this.notif.error('sourceList.download.error')
		});
	}
}
